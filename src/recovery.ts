/**
 * Recovery orchestration engine.
 *
 * triggerRecovery(slotId)       — cancels slot, scores waitlist, creates job, fires first call
 * processCallOutcome(...)        — handles post-call webhook → advances job
 */
import { randomUUID } from "node:crypto";
import {
  getSlot, getSlotWithDetails, cancelSlot, markSlotRecovered,
  getRecoveryJobBySlot, createRecoveryJob, updateRecoveryJob, getRecoveryJob,
  createCallAttempt, updateCallAttempt, getCallAttemptByConversationId,
  createAppointment, updateWaitlistStatus, getWaitlistEntry, getPatient,
  listCallAttemptsByJob, getPractice,
} from "./store.js";
import { rankCandidates } from "./scoring.js";
import type { ScoredCandidate, CallAttemptOutcome, CallAttemptStatus, RecoveryJob } from "./types.js";
import { buildAgentPrompt } from "./agent-prompt.js";
import { config } from "./config.js";

// Lazy-import the provider so we avoid circular imports at startup
async function getCallProvider() {
  // Prefer fonio native API when configured; fall back to ElevenLabs
  const { isFonioConfigured, FonioProvider } = await import("./providers/fonio.js");
  if (isFonioConfigured() && !config.DEMO_MODE) {
    return new FonioProvider();
  }
  const { ElevenLabsProvider } = await import("./providers/elevenlabs.js");
  return new ElevenLabsProvider();
}

// ── Trigger recovery for a freed slot ─────────────────────────────────────────
export async function triggerRecovery(slotId: string, cancelReason?: string): Promise<RecoveryJob> {
  const slot = getSlot(slotId);
  if (!slot) throw new Error(`Slot ${slotId} not found`);
  if (slot.status === "recovered") throw new Error(`Slot ${slotId} already recovered`);
  if (!["booked", "available"].includes(slot.status) && slot.status !== "cancelled") {
    // Allow re-triggering if already cancelled
  }

  // Cancel slot if not already cancelled
  const updatedSlot = slot.status !== "cancelled" ? cancelSlot(slotId, cancelReason) : slot;
  if (!updatedSlot) throw new Error("Failed to cancel slot");

  // Idempotent: if a job already exists, return it
  const existing = getRecoveryJobBySlot(slotId);
  if (existing && ["calling", "booked"].includes(existing.status)) {
    return existing;
  }

  // Score + rank candidates
  const candidates = rankCandidates(updatedSlot);

  if (candidates.length === 0) {
    // No candidates — create escalated job immediately
    const job = createRecoveryJob(slotId, []);
    updateRecoveryJob(job.id, { status: "escalated", escalated_reason: "No eligible candidates on waitlist" });
    return getRecoveryJob(job.id)!;
  }

  // Create or reuse job
  let job = existing ?? createRecoveryJob(slotId, candidates);
  if (existing) {
    // Re-score existing job
    job = updateRecoveryJob(job.id, { status: "pending" });
    // Update candidates JSON
    import("./db.js").then(({ db }) => {
      db.prepare("UPDATE recovery_jobs SET candidates = ?, current_candidate_index = 0, updated_at = ? WHERE id = ?")
        .run(JSON.stringify(candidates), new Date().toISOString(), job.id);
    });
  }

  // Fire the first call
  await fireNextCall(job.id);

  return getRecoveryJob(job.id)!;
}

// ── Fire a call to the next candidate ─────────────────────────────────────────
async function fireNextCall(jobId: string): Promise<void> {
  const job = getRecoveryJob(jobId);
  if (!job) return;

  const candidates: ScoredCandidate[] = JSON.parse(job.candidates);
  const idx = job.current_candidate_index;

  if (idx >= candidates.length || job.attempts >= job.max_attempts) {
    updateRecoveryJob(jobId, {
      status: "escalated",
      escalated_reason: idx >= candidates.length
        ? "All candidates contacted — no booking"
        : `Reached max attempts (${job.max_attempts})`,
    });
    return;
  }

  const candidate = candidates[idx];
  if (!candidate) {
    updateRecoveryJob(jobId, { status: "escalated", escalated_reason: "Candidate list exhausted" });
    return;
  }

  const slot = getSlotWithDetails(job.slot_id);
  if (!slot) return;

  const patient = getPatient(candidate.patient_id);
  if (!patient) {
    // skip to next
    updateRecoveryJob(jobId, { current_candidate_index: idx + 1 });
    await fireNextCall(jobId);
    return;
  }

  const prompt = buildAgentPrompt(patient, slot, slot);
  const firstMessage = buildFirstMessage(patient, slot);

  updateRecoveryJob(jobId, { status: "calling", attempts: job.attempts + 1 });

  // Create attempt record first (we'll fill in conversation_id after)
  const attempt = createCallAttempt(jobId, job.slot_id, candidate.patient_id, null, null);

  try {
    if (config.DEMO_MODE) {
      // Demo mode: no real call, simulate in-progress
      updateCallAttempt(attempt.id, { conversation_id: `demo_${randomUUID()}` });
      console.log(`[recovery] DEMO: would call ${patient.name} at ${patient.phone}`);
      return;
    }

    const provider = await getCallProvider();
    const result = await provider.initiateOutboundCall({
      toNumber: patient.phone,
      firstMessage,
      prompt,
      language: patient.language,
      dynamicVariables: {
        patient_name: patient.name,
        slot_date: formatSlotDate(slot.starts_at),
        slot_time: formatSlotTime(slot.starts_at),
        provider_name: slot.provider_name,
        appointment_type: slot.appointment_type_name,
        practice_name: getPractice()?.name ?? "Our Practice",
        practice_phone: getPractice()?.phone ?? "",
      },
    });

    updateCallAttempt(attempt.id, {
      conversation_id: result.conversationId,
      provider_call_id: result.providerCallId,
    });

    console.log(`[recovery] Call initiated to ${patient.name}: conversationId=${result.conversationId}`);
  } catch (err) {
    console.error(`[recovery] Call failed for ${patient.name}:`, err);
    updateCallAttempt(attempt.id, {
      status: "error",
      outcome: "error",
      completed_at: new Date().toISOString(),
    });
    // Auto-advance to next candidate
    updateRecoveryJob(jobId, { current_candidate_index: idx + 1 });
    await fireNextCall(jobId);
  }
}

// ── Process call outcome from webhook ─────────────────────────────────────────
export async function processCallOutcome(
  conversationId: string,
  outcome: CallAttemptOutcome,
  transcript?: unknown,
  summary?: string,
  durationSecs?: number
): Promise<void> {
  const attempt = getCallAttemptByConversationId(conversationId);
  if (!attempt) {
    console.warn(`[recovery] No attempt found for conversationId ${conversationId}`);
    return;
  }

  const now = new Date().toISOString();
  const statusMap: Record<CallAttemptOutcome, string> = {
    booked: "booked",
    declined_time: "declined",
    declined_service: "declined",
    callback_requested: "answered",
    voicemail_left: "voicemail",
    no_answer: "no_answer",
    error: "error",
  };

  updateCallAttempt(attempt.id, {
    status: statusMap[outcome] as CallAttemptStatus,
    outcome,
    transcript: transcript ? JSON.stringify(transcript) : null,
    summary: summary ?? null,
    duration_secs: durationSecs ?? null,
    completed_at: now,
    ...(outcome === "callback_requested" ? { callback_requested_at: now } : {}),
  });

  const job = getRecoveryJob(attempt.recovery_job_id);
  if (!job) return;

  if (outcome === "booked") {
    // Book the slot
    const candidate = (JSON.parse(job.candidates) as ScoredCandidate[]).find(c => c.patient_id === attempt.patient_id);
    createAppointment(job.slot_id, attempt.patient_id, candidate?.waitlist_id ?? null, "recovery");
    markSlotRecovered(job.slot_id);
    updateWaitlistStatus(candidate?.waitlist_id ?? "", "booked");
    updateRecoveryJob(job.id, { status: "booked", booked_by_patient_id: attempt.patient_id });
    console.log(`[recovery] Slot ${job.slot_id} RECOVERED → patient ${attempt.patient_id}`);
    return;
  }

  if (outcome === "callback_requested") {
    // Keep job calling, don't advance yet
    console.log(`[recovery] Callback requested by patient ${attempt.patient_id}`);
    return;
  }

  // On no_answer / voicemail / declined / error → advance to next candidate
  const candidates: ScoredCandidate[] = JSON.parse(job.candidates);
  const nextIdx = job.current_candidate_index + 1;

  if (nextIdx >= candidates.length || job.attempts >= job.max_attempts) {
    updateRecoveryJob(job.id, {
      status: "escalated",
      escalated_reason: nextIdx >= candidates.length
        ? "All candidates contacted — no booking"
        : `Max attempts reached (${job.max_attempts})`,
    });
    console.log(`[recovery] Job ${job.id} escalated to human`);
    return;
  }

  updateRecoveryJob(job.id, { current_candidate_index: nextIdx });
  await fireNextCall(job.id);
}

// ── Simulate a call outcome (for demo / testing) ───────────────────────────────
export async function simulateCallOutcome(jobId: string, outcome: CallAttemptOutcome): Promise<void> {
  const job = getRecoveryJob(jobId);
  if (!job) throw new Error(`Job ${jobId} not found`);

  const attempts = listCallAttemptsByJob(jobId);
  const activeAttempt = attempts.find(a => a.status === "initiated");
  if (!activeAttempt?.conversation_id) throw new Error("No active attempt to simulate");

  await processCallOutcome(
    activeAttempt.conversation_id,
    outcome,
    [{ role: "agent", message: "Demo transcript line" }],
    `Simulated outcome: ${outcome}`,
    45
  );
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function buildFirstMessage(patient: { name: string; language: string }, slot: { provider_name: string; appointment_type_name: string; starts_at: string }): string {
  const firstName = patient.name.split(" ")[0];
  const day = formatSlotDate(slot.starts_at);
  const time = formatSlotTime(slot.starts_at);
  const practiceName = getPractice()?.name ?? "Our Practice";
  if (patient.language === "de") {
    return `Hallo ${firstName}, hier ist ${practiceName}. Wir haben einen kurzfristig frei gewordenen Termin für eine ${slot.appointment_type_name} — ${day} um ${time} bei ${slot.provider_name}. Wäre das für Sie möglich?`;
  }
  return `Hi ${firstName}, this is ${practiceName}. We just had a cancellation and you're on our waiting list for a ${slot.appointment_type_name}. We have a slot on ${day} at ${time} with ${slot.provider_name} — would that work for you?`;
}

function formatSlotDate(isoString: string): string {
  return new Date(isoString).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function formatSlotTime(isoString: string): string {
  return new Date(isoString).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}
