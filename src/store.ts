import { db } from "./db.js";
import { randomUUID } from "node:crypto";
import type {
  Practice, Provider, AppointmentType, Slot, SlotWithDetails,
  Patient, WaitlistEntry, Appointment, RecoveryJob, RecoveryJobStatus,
  CallAttempt, CallAttemptStatus, CallAttemptOutcome,
  ScoredCandidate, RecoveryJobWithDetails, DashboardMetrics, DayMetrics
} from "./types.js";

// ── Practice ──────────────────────────────────────────────────────────────────
export const getPractice = (): Practice | undefined =>
  db.prepare("SELECT * FROM practice LIMIT 1").get() as Practice | undefined;

export function updatePractice(patch: Partial<Pick<Practice, "name" | "phone" | "address" | "specialty" | "website">>): Practice {
  const updates = Object.entries(patch).filter(([, v]) => v !== undefined);
  if (updates.length > 0) {
    const setClause = updates.map(([k]) => `${k} = ?`).join(", ");
    db.prepare(`UPDATE practice SET ${setClause} WHERE id = 'practice_1'`)
      .run(...updates.map(([, v]) => v));
  }
  return db.prepare("SELECT * FROM practice LIMIT 1").get() as Practice;
}

// ── Providers ─────────────────────────────────────────────────────────────────
export const getProvider = (id: string): Provider | undefined =>
  db.prepare("SELECT * FROM providers WHERE id = ?").get(id) as Provider | undefined;

export const listProviders = (): Provider[] =>
  db.prepare("SELECT * FROM providers WHERE active = 1").all() as Provider[];

export function createProvider(data: { name: string; specialty?: string | null }): Provider {
  const id = `prov_${randomUUID().slice(0, 8)}`;
  db.prepare("INSERT INTO providers (id, practice_id, name, specialty, active) VALUES (?,?,?,?,1)")
    .run(id, "practice_1", data.name, data.specialty ?? null);
  return db.prepare("SELECT * FROM providers WHERE id = ?").get(id) as Provider;
}

export function deleteProvider(id: string): void {
  db.prepare("UPDATE providers SET active = 0 WHERE id = ?").run(id);
}

// ── Appointment types ─────────────────────────────────────────────────────────
export const getAppointmentType = (id: string): AppointmentType | undefined =>
  db.prepare("SELECT * FROM appointment_types WHERE id = ?").get(id) as AppointmentType | undefined;

export const listAppointmentTypes = (): AppointmentType[] =>
  db.prepare("SELECT * FROM appointment_types WHERE practice_id = (SELECT id FROM practice LIMIT 1)").all() as AppointmentType[];

export function createAppointmentType(data: { name: string; duration_minutes: number; revenue_euros: number }): AppointmentType {
  const id = `at_${randomUUID().slice(0, 8)}`;
  db.prepare("INSERT INTO appointment_types (id, practice_id, name, duration_minutes, revenue_euros) VALUES (?,?,?,?,?)")
    .run(id, "practice_1", data.name, data.duration_minutes, data.revenue_euros);
  return db.prepare("SELECT * FROM appointment_types WHERE id = ?").get(id) as AppointmentType;
}

export function deleteAppointmentType(id: string): void {
  db.prepare("DELETE FROM appointment_types WHERE id = ?").run(id);
}

// ── Slots ─────────────────────────────────────────────────────────────────────
export const getSlot = (id: string): Slot | undefined =>
  db.prepare("SELECT * FROM slots WHERE id = ?").get(id) as Slot | undefined;

export const getSlotWithDetails = (id: string): SlotWithDetails | undefined =>
  db.prepare(`
    SELECT s.*, p.name AS provider_name, p.specialty AS provider_specialty,
           at.name AS appointment_type_name, at.duration_minutes AS appointment_type_duration,
           at.revenue_euros AS appointment_type_revenue
    FROM slots s
    JOIN providers p ON p.id = s.provider_id
    JOIN appointment_types at ON at.id = s.appointment_type_id
    WHERE s.id = ?
  `).get(id) as SlotWithDetails | undefined;

export const listSlots = (): SlotWithDetails[] =>
  db.prepare(`
    SELECT s.*, p.name AS provider_name, p.specialty AS provider_specialty,
           at.name AS appointment_type_name, at.duration_minutes AS appointment_type_duration,
           at.revenue_euros AS appointment_type_revenue
    FROM slots s
    JOIN providers p ON p.id = s.provider_id
    JOIN appointment_types at ON at.id = s.appointment_type_id
    ORDER BY s.starts_at ASC
  `).all() as SlotWithDetails[];

export function cancelSlot(id: string, reason?: string): Slot | undefined {
  const now = new Date().toISOString();
  db.prepare(`UPDATE slots SET status = 'cancelled', cancelled_at = ?, cancelled_reason = ? WHERE id = ?`).run(now, reason ?? null, id);
  return getSlot(id);
}

export function markSlotRecovered(id: string): void {
  db.prepare(`UPDATE slots SET status = 'recovered' WHERE id = ?`).run(id);
}

// ── Patients ──────────────────────────────────────────────────────────────────
export const getPatient = (id: string): Patient | undefined =>
  db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as Patient | undefined;

export const getPatientByPhone = (phone: string): Patient | undefined =>
  db.prepare("SELECT * FROM patients WHERE phone = ? LIMIT 1").get(phone) as Patient | undefined;

export const listPatients = (): Patient[] =>
  db.prepare("SELECT * FROM patients ORDER BY name ASC").all() as Patient[];

export function createPatient(data: {
  name: string; phone: string; email?: string | null;
  language?: string; outbound_consent?: number;
  preferred_time_from?: string; preferred_time_to?: string; preferred_days?: string;
}): Patient {
  const practice = getPractice();
  if (!practice) throw new Error("No practice found");
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO patients (id, practice_id, name, phone, email, outbound_consent, consent_given_at,
      preferred_time_from, preferred_time_to, preferred_days, language)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `).run(
    id, practice.id, data.name, data.phone, data.email ?? null,
    data.outbound_consent ?? 1, data.outbound_consent === 0 ? null : now,
    data.preferred_time_from ?? "08:00", data.preferred_time_to ?? "18:00",
    data.preferred_days ?? JSON.stringify(["Mon","Tue","Wed","Thu","Fri"]),
    data.language ?? "de"
  );
  return db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as Patient;
}

export function updatePatient(id: string, patch: Partial<Pick<Patient,
  "name" | "phone" | "email" | "outbound_consent" | "preferred_time_from" | "preferred_time_to" | "preferred_days" | "language"
>>): Patient {
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const fields = Object.keys(clean).map(k => `${k} = ?`).join(", ");
  if (!fields) return db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as Patient;
  db.prepare(`UPDATE patients SET ${fields} WHERE id = ?`).run(...Object.values(clean), id);
  return db.prepare("SELECT * FROM patients WHERE id = ?").get(id) as Patient;
}

// ── Waitlist ──────────────────────────────────────────────────────────────────
export const getWaitlistEntry = (id: string): WaitlistEntry | undefined =>
  db.prepare("SELECT * FROM waitlist WHERE id = ?").get(id) as WaitlistEntry | undefined;

export const listWaitlistForPractice = (practiceId: string): (WaitlistEntry & { patient_name: string; patient_phone: string; patient_language: string; outbound_consent: number; preferred_time_from: string; preferred_time_to: string; appointment_type_name: string })[] =>
  db.prepare(`
    SELECT w.*, pa.name AS patient_name, pa.phone AS patient_phone,
           pa.language AS patient_language, pa.outbound_consent,
           pa.preferred_time_from, pa.preferred_time_to,
           at.name AS appointment_type_name
    FROM waitlist w
    JOIN patients pa ON pa.id = w.patient_id
    JOIN appointment_types at ON at.id = w.appointment_type_id
    WHERE w.practice_id = ? AND w.status = 'waiting'
    ORDER BY w.urgency ASC, w.added_at ASC
  `).all(practiceId) as (WaitlistEntry & { patient_name: string; patient_phone: string; patient_language: string; outbound_consent: number; preferred_time_from: string; preferred_time_to: string; appointment_type_name: string })[];

export const listActiveWaitlist = (): (WaitlistEntry & { patient_name: string; patient_phone: string; patient_language: string; outbound_consent: number; preferred_time_from: string; preferred_time_to: string; appointment_type_name: string })[] => {
  const practice = getPractice();
  if (!practice) return [];
  return listWaitlistForPractice(practice.id);
};

export function updateWaitlistStatus(id: string, status: WaitlistEntry["status"]): void {
  db.prepare("UPDATE waitlist SET status = ? WHERE id = ?").run(status, id);
}

export function addToWaitlist(data: {
  patient_id: string; appointment_type_id: string;
  provider_id?: string | null; urgency?: number; notes?: string | null;
}): WaitlistEntry {
  const practice = getPractice();
  if (!practice) throw new Error("No practice found");
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO waitlist (id, practice_id, patient_id, appointment_type_id, provider_id, urgency, added_at, status, notes)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).run(id, practice.id, data.patient_id, data.appointment_type_id,
    data.provider_id ?? null, data.urgency ?? 5, now, "waiting", data.notes ?? null);
  return db.prepare("SELECT * FROM waitlist WHERE id = ?").get(id) as WaitlistEntry;
}

export function updateWaitlistEntry(id: string, patch: Partial<Pick<WaitlistEntry,
  "urgency" | "notes" | "appointment_type_id" | "provider_id" | "status"
>>): void {
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const fields = Object.keys(clean).map(k => `${k} = ?`).join(", ");
  if (!fields) return;
  db.prepare(`UPDATE waitlist SET ${fields} WHERE id = ?`).run(...Object.values(clean), id);
}

export function removeFromWaitlist(id: string): void {
  db.prepare("UPDATE waitlist SET status = 'expired' WHERE id = ?").run(id);
}

type WaitlistRow = WaitlistEntry & {
  patient_name: string; patient_phone: string; patient_language: string;
  outbound_consent: number; preferred_time_from: string; preferred_time_to: string;
  appointment_type_name: string;
};
const WAITLIST_SELECT = `
  SELECT w.*, pa.name AS patient_name, pa.phone AS patient_phone,
         pa.language AS patient_language, pa.outbound_consent,
         pa.preferred_time_from, pa.preferred_time_to,
         at.name AS appointment_type_name
  FROM waitlist w
  JOIN patients pa ON pa.id = w.patient_id
  JOIN appointment_types at ON at.id = w.appointment_type_id
  WHERE w.practice_id = ?`;

export const listAllWaitlist = (): WaitlistRow[] => {
  const practice = getPractice();
  if (!practice) return [];
  return db.prepare(`${WAITLIST_SELECT} ORDER BY w.urgency ASC, w.added_at ASC`)
    .all(practice.id) as WaitlistRow[];
};

// ── Appointments ──────────────────────────────────────────────────────────────
export function createAppointment(slotId: string, patientId: string, waitlistId: string | null, source: string): Appointment {
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(`INSERT INTO appointments VALUES (?,?,?,?,?,?,?)`).run(id, slotId, patientId, waitlistId, now, source, null);
  return db.prepare("SELECT * FROM appointments WHERE id = ?").get(id) as Appointment;
}

// ── Recovery Jobs ─────────────────────────────────────────────────────────────
export const getRecoveryJob = (id: string): RecoveryJob | undefined =>
  db.prepare("SELECT * FROM recovery_jobs WHERE id = ?").get(id) as RecoveryJob | undefined;

export const getRecoveryJobBySlot = (slotId: string): RecoveryJob | undefined =>
  db.prepare("SELECT * FROM recovery_jobs WHERE slot_id = ?").get(slotId) as RecoveryJob | undefined;

export const listRecoveryJobs = (): RecoveryJob[] =>
  db.prepare("SELECT * FROM recovery_jobs ORDER BY created_at DESC").all() as RecoveryJob[];

export const listActiveRecoveryJobs = (): RecoveryJob[] =>
  db.prepare("SELECT * FROM recovery_jobs WHERE status IN ('pending','calling') ORDER BY created_at DESC").all() as RecoveryJob[];

export function createRecoveryJob(slotId: string, candidates: ScoredCandidate[]): RecoveryJob {
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(`
    INSERT INTO recovery_jobs (id,slot_id,status,candidates,current_candidate_index,attempts,max_attempts,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).run(id, slotId, "pending", JSON.stringify(candidates), 0, 0, 6, now, now);
  return db.prepare("SELECT * FROM recovery_jobs WHERE id = ?").get(id) as RecoveryJob;
}

export function updateRecoveryJob(id: string, patch: Partial<Pick<RecoveryJob, "status" | "current_candidate_index" | "attempts" | "booked_by_patient_id" | "escalated_reason">>): RecoveryJob {
  const now = new Date().toISOString();
  const cleanPatch = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as typeof patch;
  const fields = Object.keys(cleanPatch).map(k => `${k} = ?`).join(", ");
  const values = [...Object.values(cleanPatch), now, id];
  db.prepare(`UPDATE recovery_jobs SET ${fields}, updated_at = ? WHERE id = ?`).run(...values);
  return db.prepare("SELECT * FROM recovery_jobs WHERE id = ?").get(id) as RecoveryJob;
}

export function getRecoveryJobWithDetails(id: string): RecoveryJobWithDetails | undefined {
  const job = getRecoveryJob(id);
  if (!job) return undefined;
  const slot = getSlotWithDetails(job.slot_id);
  if (!slot) return undefined;
  const attempts = listCallAttemptsByJob(id);
  const currentAttempt = attempts.find(a => a.status === "initiated") ?? null;
  return {
    ...job,
    slot,
    parsed_candidates: JSON.parse(job.candidates) as ScoredCandidate[],
    current_attempt: currentAttempt,
    all_attempts: attempts,
  };
}

// ── Call Attempts ──────────────────────────────────────────────────────────────
export const getCallAttempt = (id: string): CallAttempt | undefined =>
  db.prepare("SELECT * FROM call_attempts WHERE id = ?").get(id) as CallAttempt | undefined;

export const getCallAttemptByConversationId = (conversationId: string): CallAttempt | undefined =>
  db.prepare("SELECT * FROM call_attempts WHERE conversation_id = ?").get(conversationId) as CallAttempt | undefined;

export const listCallAttemptsByJob = (jobId: string): CallAttempt[] =>
  db.prepare("SELECT * FROM call_attempts WHERE recovery_job_id = ? ORDER BY initiated_at DESC").all(jobId) as CallAttempt[];

export const listRecentCallAttemptsByPatient = (patientId: string, withinHours = 24): CallAttempt[] => {
  const since = new Date(Date.now() - withinHours * 3600_000).toISOString();
  return db.prepare("SELECT * FROM call_attempts WHERE patient_id = ? AND initiated_at > ?").all(patientId, since) as CallAttempt[];
};

export function createCallAttempt(
  jobId: string, slotId: string, patientId: string,
  conversationId: string | null, providerCallId: string | null
): CallAttempt {
  const now = new Date().toISOString();
  const id = randomUUID();
  db.prepare(`
    INSERT INTO call_attempts
    (id,recovery_job_id,slot_id,patient_id,conversation_id,provider_call_id,status,initiated_at)
    VALUES (?,?,?,?,?,?,?,?)
  `).run(id, jobId, slotId, patientId, conversationId, providerCallId, "initiated", now);
  return db.prepare("SELECT * FROM call_attempts WHERE id = ?").get(id) as CallAttempt;
}

export function updateCallAttempt(id: string, patch: Partial<Pick<CallAttempt, "status" | "outcome" | "transcript" | "summary" | "duration_secs" | "completed_at" | "callback_requested_at" | "conversation_id" | "provider_call_id">>): CallAttempt {
  const cleanPatch = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) as typeof patch;
  const fields = Object.keys(cleanPatch).map(k => `${k} = ?`).join(", ");
  const values = [...Object.values(cleanPatch), id];
  db.prepare(`UPDATE call_attempts SET ${fields} WHERE id = ?`).run(...values);
  return db.prepare("SELECT * FROM call_attempts WHERE id = ?").get(id) as CallAttempt;
}

// ── Metrics ────────────────────────────────────────────────────────────────────
function computeMetrics(since: string): DayMetrics {
  const cancelled = (db.prepare("SELECT COUNT(*) AS n FROM slots WHERE status IN ('cancelled','recovered') AND cancelled_at >= ?").get(since) as { n: number }).n;
  const recovered = (db.prepare("SELECT COUNT(*) AS n FROM slots WHERE status = 'recovered' AND cancelled_at >= ?").get(since) as { n: number }).n;
  const escalated = (db.prepare(`
    SELECT COUNT(*) AS n FROM recovery_jobs
    WHERE status = 'escalated' AND created_at >= ?
  `).get(since) as { n: number }).n;
  const revenue = (db.prepare(`
    SELECT COALESCE(SUM(at.revenue_euros),0) AS total
    FROM slots s
    JOIN appointment_types at ON at.id = s.appointment_type_id
    WHERE s.status = 'recovered' AND s.cancelled_at >= ?
  `).get(since) as { total: number }).total;
  const attempts = (db.prepare("SELECT COUNT(*) AS n FROM call_attempts WHERE initiated_at >= ?").get(since) as { n: number }).n;
  const recoveredJobs = (db.prepare("SELECT COUNT(*) AS n FROM recovery_jobs WHERE status = 'booked' AND created_at >= ?").get(since) as { n: number }).n;
  return {
    slots_cancelled: cancelled,
    slots_recovered: recovered,
    slots_escalated: escalated,
    refill_rate: cancelled > 0 ? Math.round((recovered / cancelled) * 100) : 0,
    revenue_recovered_euros: Math.round(revenue * 100) / 100,
    total_attempts: attempts,
    avg_attempts_per_recovery: recoveredJobs > 0 ? Math.round((attempts / recoveredJobs) * 10) / 10 : 0,
  };
}

export function getDashboardMetrics(): DashboardMetrics {
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const weekAgo = new Date(today); weekAgo.setDate(weekAgo.getDate() - 7);
  return {
    today: computeMetrics(today.toISOString()),
    week: computeMetrics(weekAgo.toISOString()),
    all_time: computeMetrics("1970-01-01T00:00:00.000Z"),
  };
}

// ── Agent Config ───────────────────────────────────────────────────────────────
export interface AgentConfig {
  id: string;
  practice_id: string;
  prompt_template: string;
  enabled_tools: string; // JSON array
  updated_at: string;
}

export function getAgentConfig(): AgentConfig | undefined {
  return db.prepare("SELECT * FROM agent_config WHERE id = 'default'").get() as unknown as AgentConfig | undefined;
}

export function updateAgentConfig(patch: Partial<Pick<AgentConfig, "prompt_template" | "enabled_tools">>): AgentConfig {
  const now = new Date().toISOString();
  const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
  const fields = Object.keys(clean).map(k => `${k} = ?`).join(", ");
  if (fields) {
    db.prepare(`UPDATE agent_config SET ${fields}, updated_at = ? WHERE id = 'default'`).run(...Object.values(clean), now);
  }
  return db.prepare("SELECT * FROM agent_config WHERE id = 'default'").get() as unknown as AgentConfig;
}

// ── Tool Calls Log ─────────────────────────────────────────────────────────────
export interface ToolCallLog {
  id: string;
  tool_name: string;
  method: string;
  path: string;
  request: string | null;
  response: string | null;
  status_code: number | null;
  duration_ms: number | null;
  called_at: string;
}

export function logToolCall(entry: Omit<ToolCallLog, "id" | "called_at">): void {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare(`
    INSERT INTO tool_calls_log (id, tool_name, method, path, request, response, status_code, duration_ms, called_at)
    VALUES (?,?,?,?,?,?,?,?,?)
  `).run(id, entry.tool_name, entry.method, entry.path,
    entry.request ?? null, entry.response ?? null,
    entry.status_code ?? null, entry.duration_ms ?? null, now);
}

export function listToolCallLogs(limit = 50): ToolCallLog[] {
  return db.prepare("SELECT * FROM tool_calls_log ORDER BY called_at DESC LIMIT ?").all(limit) as unknown as ToolCallLog[];
}