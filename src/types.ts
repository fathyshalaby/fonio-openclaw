// ── Domain types ──────────────────────────────────────────────────────────────

export type Practice = {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
  timezone: string;
  specialty: string | null;
  website: string | null;
};

export type Provider = {
  id: string;
  practice_id: string;
  name: string;
  specialty: string | null;
  active: number;
};

export type AppointmentType = {
  id: string;
  practice_id: string;
  name: string;
  duration_minutes: number;
  revenue_euros: number;
};

export type SlotStatus = "available" | "booked" | "cancelled" | "recovered";

export type Slot = {
  id: string;
  practice_id: string;
  provider_id: string;
  appointment_type_id: string;
  starts_at: string;
  ends_at: string;
  status: SlotStatus;
  cancelled_at: string | null;
  cancelled_reason: string | null;
};

export type Patient = {
  id: string;
  practice_id: string;
  name: string;
  phone: string;
  email: string | null;
  outbound_consent: number;
  consent_given_at: string | null;
  preferred_time_from: string;
  preferred_time_to: string;
  preferred_days: string; // JSON string
  language: string;
};

export type WaitlistStatus = "waiting" | "called" | "booked" | "expired";

export type WaitlistEntry = {
  id: string;
  practice_id: string;
  patient_id: string;
  appointment_type_id: string;
  provider_id: string | null;
  urgency: number; // 1 (urgent) to 10 (flexible)
  added_at: string;
  status: WaitlistStatus;
  notes: string | null;
};

export type Appointment = {
  id: string;
  slot_id: string;
  patient_id: string;
  waitlist_id: string | null;
  booked_at: string;
  booking_source: string;
  notes: string | null;
};

export type RecoveryJobStatus = "pending" | "calling" | "booked" | "failed" | "escalated";

export type ScoredCandidate = {
  waitlist_id: string;
  patient_id: string;
  patient_name: string;
  patient_phone: string;
  appointment_type_id: string;
  score: number;
  score_breakdown: ScoreBreakdown;
};

export type ScoreBreakdown = {
  treatment_match: number;
  time_match: number;
  day_match: number;
  urgency: number;
  wait_time: number;
  total: number;
};

export type RecoveryJob = {
  id: string;
  slot_id: string;
  status: RecoveryJobStatus;
  candidates: string; // JSON string of ScoredCandidate[]
  current_candidate_index: number;
  attempts: number;
  max_attempts: number;
  created_at: string;
  updated_at: string;
  booked_by_patient_id: string | null;
  escalated_reason: string | null;
};

export type CallAttemptStatus =
  | "initiated"
  | "answered"
  | "voicemail"
  | "no_answer"
  | "declined"
  | "booked"
  | "error";

export type CallAttemptOutcome =
  | "booked"
  | "declined_time"
  | "declined_service"
  | "callback_requested"
  | "voicemail_left"
  | "no_answer"
  | "error";

export type CallAttempt = {
  id: string;
  recovery_job_id: string;
  slot_id: string;
  patient_id: string;
  conversation_id: string | null;
  provider_call_id: string | null;
  status: CallAttemptStatus;
  outcome: CallAttemptOutcome | null;
  callback_requested_at: string | null;
  transcript: string | null; // JSON
  summary: string | null;
  duration_secs: number | null;
  initiated_at: string;
  completed_at: string | null;
};

// ── API / legacy types ────────────────────────────────────────────────────────

export type TelephonyProvider = "elevenlabs" | "fonio";

export type OutboundCallRequest = {
  toNumber: string;
  userId?: string;
  firstMessage?: string;
  prompt?: string;
  language?: string;
  dynamicVariables?: Record<string, string | number | boolean | null>;
  callRecordingEnabled?: boolean;
  ringingTimeoutSecs?: number;
};

export type OutboundCallResponse = {
  provider: TelephonyProvider;
  conversationId: string | null;
  providerCallId: string | null;
  message: string;
  raw: unknown;
};

// ── Enriched view types ────────────────────────────────────────────────────────

export type SlotWithDetails = Slot & {
  provider_name: string;
  provider_specialty: string | null;
  appointment_type_name: string;
  appointment_type_duration: number;
  appointment_type_revenue: number;
};

export type RecoveryJobWithDetails = RecoveryJob & {
  slot: SlotWithDetails;
  parsed_candidates: ScoredCandidate[];
  current_attempt: CallAttempt | null;
  all_attempts: CallAttempt[];
};

export type DayMetrics = {
  slots_cancelled: number;
  slots_recovered: number;
  slots_escalated: number;
  refill_rate: number;
  revenue_recovered_euros: number;
  total_attempts: number;
  avg_attempts_per_recovery: number;
};

export type DashboardMetrics = {
  today: DayMetrics;
  week: DayMetrics;
  all_time: DayMetrics;
};