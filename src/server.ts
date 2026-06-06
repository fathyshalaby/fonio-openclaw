import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler } from "express";
import { config, getMissingElevenLabsConfig, isCallConfigured } from "./config.js";
import { ConfigurationError, UpstreamProviderError } from "./providers/elevenlabs.js";
import {
  getPractice, updatePractice, listSlots, getSlotWithDetails, cancelSlot,
  listActiveWaitlist, listAllWaitlist, listRecoveryJobs, getRecoveryJob, getRecoveryJobWithDetails,
  listCallAttemptsByJob, getDashboardMetrics, listProviders, listAppointmentTypes,
  getCallAttemptByConversationId, updateCallAttempt,
  listPatients, getPatient, getPatientByPhone, createPatient, updatePatient,
  getWaitlistEntry, addToWaitlist, updateWaitlistEntry, removeFromWaitlist,
  getAgentConfig, updateAgentConfig, logToolCall, listToolCallLogs,
} from "./store.js";
import { seedDemoData } from "./db.js";
import { triggerRecovery, processCallOutcome, simulateCallOutcome } from "./recovery.js";
import { parseElevenLabsWebhook } from "./webhooks/elevenlabs.js";
import type { CallAttemptOutcome } from "./types.js";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, "../public");
const app = express();

// Seed demo data on startup
seedDemoData();

// ── Static files ──────────────────────────────────────────────────────────────
app.use(express.static(publicDir));

// ── Webhook (raw body required for HMAC) ──────────────────────────────────────
app.post("/webhooks/elevenlabs",
  express.text({ type: "application/json", limit: "25mb" }),
  async (request, response, next) => {
    try {
      const event = await parseElevenLabsWebhook(request.body, request.header("elevenlabs-signature") ?? undefined);
      const eventType = String(event.type ?? "unknown");
      const data = (event.data ?? {}) as Record<string, unknown>;
      const conversationId = typeof data.conversation_id === "string" ? data.conversation_id : undefined;

      const isPostCall = eventType === "post_call_transcription" || eventType === "call_completed";
      const isFailure  = eventType === "call_initiation_failure";

      if (conversationId && isPostCall) {
        const analysis = (data.analysis ?? {}) as Record<string, unknown>;
        const transcript = data.transcript;
        const summary = typeof analysis.transcript_summary === "string" ? analysis.transcript_summary : undefined;
        const durationSecs = typeof data.metadata === "object" && data.metadata !== null
          ? Number((data.metadata as Record<string, unknown>).call_duration_secs ?? 0)
          : undefined;

        // Detect outcome from analysis
        const callSuccessful = analysis.call_successful === true;
        const dataCollection = (analysis.data_collection_results ?? {}) as Record<string, { value: unknown }>;
        const bookingConfirmed = dataCollection.booking_confirmed?.value === true || dataCollection.booking_confirmed?.value === "true";
        const declined = dataCollection.declined?.value === true || dataCollection.declined?.value === "true";
        const callbackRequested = dataCollection.callback_requested?.value === true;

        let outcome: CallAttemptOutcome = "no_answer";
        if (bookingConfirmed || callSuccessful) outcome = "booked";
        else if (callbackRequested) outcome = "callback_requested";
        else if (declined) outcome = "declined_time";

        await processCallOutcome(conversationId, outcome, transcript, summary, durationSecs);
      }

      if (isFailure && conversationId) {
        const attempt = getCallAttemptByConversationId(conversationId);
        if (attempt) {
          updateCallAttempt(attempt.id, { status: "error", outcome: "error", completed_at: new Date().toISOString() });
        }
      }

      response.json({ received: true, type: eventType, conversationId: conversationId ?? null });
    } catch (error) {
      next(error);
    }
  }
);

app.use(express.json({ limit: "1mb" }));

// ── Health ────────────────────────────────────────────────────────────────────
app.get("/health", (_req, res) => {
  res.json({
    ok: true,
    demoMode: config.DEMO_MODE,
    callConfigured: isCallConfigured(),
    missingConfig: getMissingElevenLabsConfig(),
    webhookVerification: Boolean(config.ELEVENLABS_WEBHOOK_SECRET),
  });
});

// ── Overview / metrics ────────────────────────────────────────────────────────
app.get("/api/metrics", (_req, res) => {
  res.json(getDashboardMetrics());
});

app.get("/api/overview", (_req, res) => {
  const practice = getPractice();
  const metrics = getDashboardMetrics();
  res.json({
    practice,
    callConfigured: isCallConfigured(),
    demoMode: config.DEMO_MODE,
    metrics,
  });
});

// ── Practice data ─────────────────────────────────────────────────────────────
app.get("/api/practice", (_req, res) => {
  res.json({ practice: getPractice(), providers: listProviders(), appointmentTypes: listAppointmentTypes() });
});

app.get("/api/slots", (_req, res) => {
  res.json({ slots: listSlots() });
});

app.get("/api/waitlist", (_req, res) => {
  res.json({ waitlist: listActiveWaitlist() });
});

// ── Cancellation + recovery ───────────────────────────────────────────────────
app.post("/api/cancellations", async (req, res, next) => {
  try {
    const schema = z.object({ slot_id: z.string(), reason: z.string().optional() });
    const { slot_id, reason } = schema.parse(req.body);
    const job = await triggerRecovery(slot_id, reason);
    res.status(202).json({ job_id: job.id, status: job.status, message: "Recovery job started" });
  } catch (error) {
    next(error);
  }
});

// ── Recovery jobs ─────────────────────────────────────────────────────────────
app.get("/api/recovery-jobs", (_req, res) => {
  const jobs = listRecoveryJobs();
  const enriched = jobs.map(job => {
    const slot = getSlotWithDetails(job.slot_id);
    return { ...job, parsed_candidates: JSON.parse(job.candidates), slot };
  });
  res.json({ jobs: enriched });
});

app.get("/api/recovery-jobs/:id", (req, res) => {
  const job = getRecoveryJobWithDetails(req.params.id);
  if (!job) { res.status(404).json({ error: "Job not found" }); return; }
  res.json(job);
});

// ── Demo endpoints ────────────────────────────────────────────────────────────
app.post("/api/demo/simulate-cancellation", async (req, res, next) => {
  try {
    const schema = z.object({ slot_id: z.string().optional(), reason: z.string().optional() });
    const { slot_id, reason } = schema.parse(req.body);

    // Pick a booked slot if none specified
    let targetSlotId = slot_id;
    if (!targetSlotId) {
      const slots = listSlots();
      const booked = slots.find(s => s.status === "booked");
      if (!booked) { res.status(409).json({ error: "No booked slots available to simulate cancellation" }); return; }
      targetSlotId = booked.id;
    }

    const job = await triggerRecovery(targetSlotId, reason ?? "Patient cancelled via demo");
    const detail = getRecoveryJobWithDetails(job.id);
    res.status(202).json({
      message: "Cancellation simulated — recovery job started",
      job_id: job.id,
      status: job.status,
      detail,
    });
  } catch (error) {
    next(error);
  }
});

app.post("/api/demo/simulate-call-outcome", async (req, res, next) => {
  try {
    const outcomeValues = ["booked","declined_time","declined_service","callback_requested","voicemail_left","no_answer","error"] as const;
    const schema = z.object({
      job_id: z.string(),
      outcome: z.enum(outcomeValues),
    });
    const { job_id, outcome } = schema.parse(req.body);
    await simulateCallOutcome(job_id, outcome);
    const detail = getRecoveryJobWithDetails(job_id);
    res.json({ message: `Outcome '${outcome}' applied`, detail });
  } catch (error) {
    next(error);
  }
});

app.post("/api/demo/reset", (_req, res) => {
  res.json({ message: "Server restart required to fully reset seed data" });
});

// ── fonio webhook ─────────────────────────────────────────────────────────────
// Handles two distinct flows from the same fonio "API request after the call":
//   1. Inbound cancellation: patient called fonio → AI extracted slot_id → trigger recovery
//   2. Outbound result: OpenCall fired a fonio outbound call → handle booking/decline outcome
// Auth: optional HMAC via FONIO_WEBHOOK_SECRET (x-fonio-signature or x-signature header).
app.post("/webhooks/fonio",
  express.text({ type: "application/json", limit: "25mb" }),
  async (request, response, next) => {
    try {
      // Optional HMAC signature verification
      if (config.FONIO_WEBHOOK_SECRET) {
        const sig = request.header("x-fonio-signature") ?? request.header("x-signature") ?? "";
        if (sig) {
          const { createHmac } = await import("node:crypto");
          const expected = "sha256=" + createHmac("sha256", config.FONIO_WEBHOOK_SECRET)
            .update(typeof request.body === "string" ? request.body : "")
            .digest("hex");
          if (sig !== expected) {
            response.status(401).json({ error: "Invalid webhook signature" });
            return;
          }
        }
      }

      const body = typeof request.body === "string"
        ? JSON.parse(request.body || "{}") as Record<string, unknown>
        : (request.body ?? {}) as Record<string, unknown>;
      const event = String(body.type ?? body.event ?? "post_call_transcription");

      // fonio post-call payload: { type, data: { conversation_id, analysis, metadata, transcript } }
      const data = (body.data ?? body) as Record<string, unknown>;
      const analysis = (data.analysis ?? {}) as Record<string, unknown>;
      const conversationId = typeof data.conversation_id === "string" ? data.conversation_id : null;

      // ── Flow 1: Outbound recovery call result ──────────────────────────────
      // If we have a conversation_id matching a call attempt, process the outcome
      if (conversationId) {
        const attempt = getCallAttemptByConversationId(conversationId);
        if (attempt) {
          const callSuccessful = analysis.call_successful === "success" || analysis.call_successful === true;
          const dataCollection = (analysis.data_collection_results ?? {}) as Record<string, { value: unknown }>;
          const bookingConfirmed = dataCollection.booking_confirmed?.value === true || dataCollection.booking_confirmed?.value === "true" || callSuccessful;
          const declined = dataCollection.declined?.value === true || dataCollection.declined?.value === "true";
          const callbackRequested = dataCollection.callback_requested?.value === true;

          let outcome: CallAttemptOutcome = "no_answer";
          if (bookingConfirmed) outcome = "booked";
          else if (callbackRequested) outcome = "callback_requested";
          else if (declined) outcome = "declined_time";

          const durationSecs = typeof data.metadata === "object" && data.metadata !== null
            ? Number((data.metadata as Record<string, unknown>).call_duration_secs ?? 0)
            : undefined;
          const summary = typeof analysis.transcript_summary === "string" ? analysis.transcript_summary : undefined;

          await processCallOutcome(conversationId, outcome, data.transcript, summary, durationSecs);
          console.log(`[fonio-webhook] Outbound outcome: conversationId=${conversationId} outcome=${outcome}`);
          response.json({ received: true, action: "outcome_processed", conversation_id: conversationId, outcome });
          return;
        }
      }

      // ── Flow 2: Inbound cancellation detection ─────────────────────────────
      // fonio AI extracted slot_id during an inbound call → trigger recovery
      const vars = (body.variables ?? analysis ?? {}) as Record<string, unknown>;
      const slotId = typeof vars.slot_id === "string" ? vars.slot_id
        : typeof data.slot_id === "string" ? data.slot_id
        : typeof body.slot_id === "string" ? body.slot_id
        : null;

      if (!slotId) {
        response.json({ received: true, action: "ignored", reason: "no slot_id and no matching conversation_id", event });
        return;
      }

      const job = await triggerRecovery(slotId, `Cancelled via fonio inbound call (event=${event})`);
      console.log(`[fonio-webhook] Recovery triggered for slot=${slotId} event=${event} job=${job.id}`);
      response.json({ received: true, action: "recovery_triggered", job_id: job.id, event });
    } catch (error) {
      next(error);
    }
  }
);

// ── Demo: simulate a fonio inbound cancellation trigger ───────────────────────
// Simulates the full fonio → OpenCall pipeline for demos / judges:
//   patient calls fonio → AI detects cancellation → webhook fires → OpenCall recovers
app.post("/api/demo/simulate-fonio-trigger", async (req, res, next) => {
  try {
    const schema = z.object({ slot_id: z.string().optional() });
    const { slot_id } = schema.parse(req.body);

    let targetSlotId = slot_id;
    if (!targetSlotId) {
      const slots = listSlots();
      const booked = slots.find(s => s.status === "booked");
      if (!booked) { res.status(409).json({ error: "No booked slots available to cancel" }); return; }
      targetSlotId = booked.id;
    }

    const job = await triggerRecovery(targetSlotId, "Patient cancelled via fonio inbound call");
    const detail = getRecoveryJobWithDetails(job.id);
    res.status(202).json({
      message: "fonio inbound trigger simulated — recovery job started",
      job_id: job.id,
      status: job.status,
      fonio_context: {
        call_id: `fonio_demo_${Date.now()}`,
        event: "call.completed",
        channel: "inbound",
        transcript_snippet: "Patient: Guten Tag, ich müsste meinen Donnerstag-Termin leider absagen.\nfonio KI: Kein Problem, ich storniere Ihren Termin. Sie erhalten eine Bestätigung per E-Mail.",
        intent_detected: "cancellation",
        slot_id: targetSlotId,
        triggered_opencall: true,
      },
      detail,
    });
  } catch (error) {
    next(error);
  }
});

// ── Patient management ────────────────────────────────────────────────────────
app.get("/api/patients", (_req, res) => {
  res.json({ patients: listPatients() });
});

app.post("/api/patients", (req, res, next) => {
  try {
    const schema = z.object({
      name: z.string().min(1),
      phone: z.string().min(1),
      email: z.string().email().optional().nullable(),
      language: z.enum(["de", "en"]).default("de"),
      outbound_consent: z.coerce.number().int().min(0).max(1).default(1),
      preferred_time_from: z.string().default("08:00"),
      preferred_time_to: z.string().default("18:00"),
      preferred_days: z.string().default(JSON.stringify(["Mon","Tue","Wed","Thu","Fri"])),
    });
    const data = schema.parse(req.body);
    const patient = createPatient(data);
    res.status(201).json({ patient });
  } catch (error) { next(error); }
});

app.patch("/api/patients/:id", (req, res, next) => {
  try {
    const patient = getPatient(req.params.id);
    if (!patient) { res.status(404).json({ error: "Patient not found" }); return; }
    const schema = z.object({
      name: z.string().min(1).optional(),
      phone: z.string().min(1).optional(),
      email: z.string().email().optional().nullable(),
      language: z.enum(["de", "en"]).optional(),
      outbound_consent: z.coerce.number().int().min(0).max(1).optional(),
      preferred_time_from: z.string().optional(),
      preferred_time_to: z.string().optional(),
      preferred_days: z.string().optional(),
    });
    const patch = schema.parse(req.body);
    const updated = updatePatient(req.params.id, patch);
    res.json({ patient: updated });
  } catch (error) { next(error); }
});

// ── Waitlist management ───────────────────────────────────────────────────────
// Full waitlist (all statuses, ranked by urgency)
app.get("/api/waitlist/all", (_req, res) => {
  res.json({ waitlist: listAllWaitlist() });
});

app.post("/api/waitlist", (req, res, next) => {
  try {
    const schema = z.object({
      patient_id: z.string(),
      appointment_type_id: z.string(),
      provider_id: z.string().optional().nullable(),
      urgency: z.coerce.number().int().min(1).max(10).default(5),
      notes: z.string().optional().nullable(),
    });
    const data = schema.parse(req.body);
    const entry = addToWaitlist(data);
    res.status(201).json({ entry });
  } catch (error) { next(error); }
});

app.patch("/api/waitlist/:id", (req, res, next) => {
  try {
    const entry = getWaitlistEntry(req.params.id);
    if (!entry) { res.status(404).json({ error: "Waitlist entry not found" }); return; }
    const schema = z.object({
      urgency: z.coerce.number().int().min(1).max(10).optional(),
      notes: z.string().optional().nullable(),
      appointment_type_id: z.string().optional(),
      provider_id: z.string().optional().nullable(),
      status: z.enum(["waiting","called","booked","expired"]).optional(),
    });
    const patch = schema.parse(req.body);
    updateWaitlistEntry(req.params.id, patch);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

app.delete("/api/waitlist/:id", (req, res, next) => {
  try {
    const entry = getWaitlistEntry(req.params.id);
    if (!entry) { res.status(404).json({ error: "Waitlist entry not found" }); return; }
    removeFromWaitlist(req.params.id);
    res.json({ ok: true });
  } catch (error) { next(error); }
});

// ── fonio Tool API ─────────────────────────────────────────────────────────────
// Middleware: log every /api/tools/* invocation to the tool_calls_log table
const TOOL_NAMES: Record<string, string> = {
  "GET /api/tools/patient":    "lookup_patient",
  "POST /api/tools/patient":   "register_patient",
  "POST /api/tools/waitlist":  "add_to_waitlist",
  "GET /api/tools/slots":      "available_slots",
  "POST /api/tools/cancel":    "cancel_appointment",
};
app.use("/api/tools", (req, res, next) => {
  const start = Date.now();
  const key = `${req.method} /api/tools${req.path === "/" ? "" : req.path}`;
  const toolName = TOOL_NAMES[key] ?? req.path.replace("/", "");
  const origJson = res.json.bind(res);
  // Intercept res.json to capture the response body
  (res as unknown as Record<string, unknown>).json = (body: unknown) => {
    const duration = Date.now() - start;
    logToolCall({
      tool_name: toolName,
      method: req.method,
      path: req.originalUrl.split("?")[0],
      request: Object.keys(req.body ?? {}).length ? JSON.stringify(req.body) : (Object.keys(req.query ?? {}).length ? JSON.stringify(req.query) : null),
      response: JSON.stringify(body),
      status_code: res.statusCode,
      duration_ms: duration,
    });
    return origJson(body);
  };
  next();
});
// via fonio's "API request during/after the call" feature (Team/Scale plans).
// The AI agent calls these to look up, create, or update patient/waitlist data.

// Tool: look up patient by phone number (called when a patient calls fonio)
app.get("/api/tools/patient", (req, res, next) => {
  try {
    const { phone } = z.object({ phone: z.string() }).parse(req.query);
    const patient = getPatientByPhone(phone);
    if (!patient) {
      res.json({ found: false, message: "Patient not found. Ask for their name and whether they'd like to be registered." });
      return;
    }
    res.json({ found: true, patient_id: patient.id, name: patient.name, language: patient.language,
      outbound_consent: patient.outbound_consent === 1,
      preferred_time: `${patient.preferred_time_from}–${patient.preferred_time_to}`,
    });
  } catch (error) { next(error); }
});

// Tool: register a new patient during a call
app.post("/api/tools/patient", (req, res, next) => {
  try {
    const schema = z.object({
      name: z.string().min(1),
      phone: z.string().min(1),
      email: z.string().email().optional().nullable(),
      language: z.enum(["de","en"]).default("de"),
      outbound_consent: z.coerce.boolean().default(true),
    });
    const data = schema.parse(req.body);
    const existing = getPatientByPhone(data.phone);
    if (existing) {
      res.json({ created: false, patient_id: existing.id, message: "Patient already registered.", name: existing.name });
      return;
    }
    const patient = createPatient({ ...data, outbound_consent: data.outbound_consent ? 1 : 0 });
    res.status(201).json({ created: true, patient_id: patient.id, name: patient.name,
      message: "Patient registered successfully." });
  } catch (error) { next(error); }
});

// Tool: add patient to waitlist during a call
app.post("/api/tools/waitlist", (req, res, next) => {
  try {
    const schema = z.object({
      patient_id: z.string(),
      appointment_type_id: z.string(),
      urgency: z.coerce.number().int().min(1).max(10).default(5),
      notes: z.string().optional().nullable(),
    });
    const data = schema.parse(req.body);
    const patient = getPatient(data.patient_id);
    if (!patient) { res.status(404).json({ error: "Patient not found" }); return; }
    const entry = addToWaitlist(data);
    res.status(201).json({ added: true, entry_id: entry.id,
      message: `${patient.name} has been added to the waitlist. They will be called when a matching slot opens.` });
  } catch (error) { next(error); }
});

// Tool: get available slots for an appointment type
app.get("/api/tools/slots", (req, res, next) => {
  try {
    const { type, limit } = z.object({
      type: z.string().optional(),
      limit: z.coerce.number().int().default(5),
    }).parse(req.query);
    const slots = listSlots()
      .filter(s => s.status === "available" && (!type || s.appointment_type_id === type || s.appointment_type_name.toLowerCase().includes(type.toLowerCase())))
      .slice(0, limit);
    res.json({ slots: slots.map(s => ({
      slot_id: s.id, date: s.starts_at, duration: s.appointment_type_duration,
      provider: s.provider_name, type: s.appointment_type_name,
    }))});
  } catch (error) { next(error); }
});

// Tool: cancel a slot and trigger OpenClaw recovery (called when patient cancels via fonio)
app.post("/api/tools/cancel", async (req, res, next) => {
  try {
    const schema = z.object({ slot_id: z.string(), reason: z.string().optional() });
    const { slot_id, reason } = schema.parse(req.body);
    const slot = getSlotWithDetails(slot_id);
    if (!slot) { res.status(404).json({ error: "Slot not found" }); return; }
    if (slot.status !== "booked") { res.json({ cancelled: false, message: "Slot is not booked." }); return; }
    const job = await triggerRecovery(slot_id, reason ?? "Cancelled via fonio AI call");
    res.json({ cancelled: true, recovery_job_id: job.id,
      message: "Appointment cancelled. OpenCall will now find a replacement patient from the waitlist." });
  } catch (error) { next(error); }
});

// Tool: describe all available tools (for fonio AI system prompt generation)
app.get("/api/tools", (req, res) => {
  res.json({ tools: [
    { name: "lookup_patient",    method: "GET",  path: "/api/tools/patient?phone={E164}", description: "Look up a registered patient by phone number." },
    { name: "register_patient",  method: "POST", path: "/api/tools/patient",              description: "Register a new patient during a call." },
    { name: "add_to_waitlist",   method: "POST", path: "/api/tools/waitlist",             description: "Add a patient to the waitlist for a specific treatment." },
    { name: "available_slots",   method: "GET",  path: "/api/tools/slots?type={name}",    description: "Return available appointment slots, optionally filtered by type." },
    { name: "cancel_appointment",method: "POST", path: "/api/tools/cancel",              description: "Cancel a booked slot and automatically trigger waitlist recovery." },
  ], base: `${req.protocol}://${req.get("host")}` });
});

// ── Settings (Practice config + fonio integration) ────────────────────────────
// This is the "make it a product" layer — any fonio customer configures here.
app.get("/api/settings", (req, res) => {
  const practice = getPractice();
  const baseUrl = `${req.protocol}://${req.get("host")}`;
  const fonioConnected = Boolean(config.FONIO_API_KEY);
  const fonioFromNumber = config.FONIO_FROM_NUMBER ?? null;
  const assistantSnippet = `## OpenCall Tool Integration
When a call starts, use these tools to serve the patient:

1. Identify caller: GET ${baseUrl}/api/tools/patient?phone={caller_phone_number}
2. Check available slots: GET ${baseUrl}/api/tools/slots?type={appointment_type}
3. Register new patient: POST ${baseUrl}/api/tools/patient
4. Add to waiting list: POST ${baseUrl}/api/tools/waitlist
5. Cancel appointment: POST ${baseUrl}/api/tools/cancel

Always call tool 1 first to identify the caller. Pass the result's patient_id to other tools where needed.`;

  res.json({
    practice: practice ?? null,
    fonio: {
      connected: fonioConnected,
      from_number: fonioFromNumber,
      agent_id: config.FONIO_AGENT_ID ?? null,
    },
    integration: {
      webhook_url: `${baseUrl}/webhooks/fonio`,
      tool_api_base: `${baseUrl}/api/tools`,
      assistant_snippet: assistantSnippet,
    },
    env: {
      demo_mode: config.DEMO_MODE,
      has_openai: Boolean(config.OPENAI_API_KEY),
    },
  });
});

app.put("/api/settings", (req, res, next) => {
  try {
    const schema = z.object({
      name:      z.string().min(1).max(200).optional(),
      phone:     z.string().max(30).optional(),
      address:   z.string().max(300).optional(),
      specialty: z.string().max(100).optional(),
      website:   z.string().url().max(300).optional().or(z.literal("")),
    });
    const patch = schema.parse(req.body);
    // Convert empty strings to null
    const cleanPatch = Object.fromEntries(
      Object.entries(patch).map(([k, v]) => [k, v === "" ? null : v])
    ) as Parameters<typeof updatePractice>[0];
    const updated = updatePractice(cleanPatch);
    res.json({ practice: updated });
  } catch (error) { next(error); }
});

app.post("/api/settings/test-fonio", async (_req, res, next) => {
  try {
    if (!config.FONIO_API_KEY) {
      res.status(503).json({ ok: false, error: "FONIO_API_KEY not set in environment" });
      return;
    }
    const response = await fetch(`${config.FONIO_BASE_URL}/api/public/v1/test-api-key`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.FONIO_API_KEY}`,
      },
      body: JSON.stringify({}),
    });
    const body = await response.json() as { status?: string; message?: string };
    if (body.status === "success") {
      res.json({ ok: true, message: body.message ?? "API key is valid" });
    } else {
      res.status(400).json({ ok: false, error: body.message ?? "API key invalid" });
    }
  } catch (error) { next(error); }
});

// ── Agent Studio ───────────────────────────────────────────────────────────────
app.get("/api/agent/config", (_req, res) => {
  const config = getAgentConfig();
  res.json({ config });
});

app.put("/api/agent/config", (req, res, next) => {
  try {
    const schema = z.object({
      prompt_template: z.string().min(1).optional(),
      enabled_tools: z.array(z.string()).optional(),
    });
    const body = schema.parse(req.body);
    const patch: Parameters<typeof updateAgentConfig>[0] = {};
    if (body.prompt_template !== undefined) patch.prompt_template = body.prompt_template;
    if (body.enabled_tools !== undefined) patch.enabled_tools = JSON.stringify(body.enabled_tools);
    const updated = updateAgentConfig(patch);
    res.json({ config: updated });
  } catch (error) { next(error); }
});

app.get("/api/agent/tool-calls", (req, res, next) => {
  try {
    const { limit } = z.object({ limit: z.coerce.number().int().max(200).default(50) }).parse(req.query);
    const logs = listToolCallLogs(limit);
    res.json({ logs });
  } catch (error) { next(error); }
});

// Agent Studio: test a tool call directly from the UI
app.post("/api/agent/test-tool", async (req, res, next) => {
  try {
    const schema = z.object({
      tool: z.enum(["lookup_patient","register_patient","add_to_waitlist","available_slots","cancel_appointment"]),
      params: z.record(z.string(), z.unknown()).default({}),
    });
    const { tool, params } = schema.parse(req.body);
    const start = Date.now();
    let result: unknown;
    // Route to the actual tool logic inline
    if (tool === "lookup_patient") {
      const phone = String(params.phone ?? "");
      const patient = getPatientByPhone(phone);
      result = patient
        ? { found: true, patient_id: patient.id, name: patient.name, language: patient.language, outbound_consent: patient.outbound_consent === 1 }
        : { found: false, message: "Patient not found." };
    } else if (tool === "available_slots") {
      const type = params.type ? String(params.type) : undefined;
      const slots = listSlots()
        .filter(s => s.status === "available" && (!type || s.appointment_type_name.toLowerCase().includes(type.toLowerCase())))
        .slice(0, 5);
      result = { slots: slots.map(s => ({ slot_id: s.id, date: s.starts_at, provider: s.provider_name, type: s.appointment_type_name })) };
    } else {
      result = { message: "Use the full tool endpoints for write operations in production. This test endpoint is read-only for safety.", tool };
    }
    const duration = Date.now() - start;
    logToolCall({ tool_name: tool, method: "TEST", path: `/api/agent/test-tool`, request: JSON.stringify(params), response: JSON.stringify(result), status_code: 200, duration_ms: duration });
    res.json({ result, duration_ms: duration });
  } catch (error) { next(error); }
});

// Agent Studio: enhance prompt with OpenAI
app.post("/api/agent/enhance-prompt", async (req, res, next) => {
  try {
    if (!config.OPENAI_API_KEY) {
      res.status(503).json({ error: "OPENAI_API_KEY not configured" });
      return;
    }
    const { prompt } = z.object({ prompt: z.string().min(10).max(8000) }).parse(req.body);
    const { default: OpenAI } = await import("openai");
    const openai = new OpenAI({ apiKey: config.OPENAI_API_KEY });
    const completion = await openai.chat.completions.create({
      model: "gpt-4o-mini",
      temperature: 0.4,
      max_tokens: 2000,
      messages: [
        {
          role: "system",
          content: `You are an expert voice AI prompt engineer for dental/medical scheduling assistants.
Improve the given system prompt to be:
- More natural, warm and human-sounding on the phone
- Clearer about handling edge cases (voicemail, refusals, language switching)
- Better structured with explicit sections
- Concise (callers don't want long calls)
Keep all {{variable}} placeholders exactly as they are. Return ONLY the improved prompt text, no explanation.`,
        },
        { role: "user", content: prompt },
      ],
    });
    const enhanced = completion.choices[0]?.message?.content ?? prompt;
    res.json({ enhanced, model: "gpt-4o-mini", tokens: completion.usage?.total_tokens });
  } catch (error) { next(error); }
});

// ── Error handler ─────────────────────────────────────────────────────────────
const errorHandler: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ConfigurationError) {
    res.status(500).json({ error: error.message });
    return;
  }
  if (error instanceof UpstreamProviderError) {
    res.status(502).json({ error: error.message, upstreamStatus: error.status, upstreamBody: error.body });
    return;
  }
  if (error?.name === "ZodError") {
    res.status(400).json({ error: "Invalid request body", details: error.issues });
    return;
  }
  console.error(error);
  res.status(500).json({ error: error instanceof Error ? error.message : "Unexpected error" });
};

app.use(errorHandler);

app.listen(config.PORT, () => {
  console.log(`
╔══════════════════════════════════════════════════╗
║  OpenCall  —  AI Scheduling Agent  ·  fonio.ai   ║
║  http://localhost:${config.PORT}                          ║
╚══════════════════════════════════════════════════╝

  Demo mode : ${config.DEMO_MODE ? "ON  (no real calls)" : "OFF (live calls)"}
  Calls     : ${isCallConfigured() ? "configured" : "not configured — set ELEVENLABS_API_KEY etc."}
  Dashboard : http://localhost:${config.PORT}
`);
});
