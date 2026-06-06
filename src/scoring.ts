/**
 * Candidate scoring algorithm.
 *
 * Scores each waitlist entry against a freed slot.
 * Higher is better. Candidates with no outbound consent are excluded.
 *
 * Max score: 100 points
 *   treatment_match  0-40  exact = 40, none = 0
 *   time_match       0-25  within preferred hours = 25, ±1h = 10
 *   day_match        0-15  preferred day = 15
 *   urgency          0-10  urgency 1 = 9, urgency 10 = 0
 *   wait_time        0-10  1 pt / week waited, max 10
 *
 * Penalties:
 *   -5 per call attempt in the last 24 h (avoid hammering)
 */
import type { Slot, Patient, WaitlistEntry, ScoredCandidate, ScoreBreakdown } from "./types.js";
import { listRecentCallAttemptsByPatient } from "./store.js";

type WLWithPatient = WaitlistEntry & { patient: Patient };

export function scoreCandidate(entry: WLWithPatient, slot: Slot): ScoredCandidate {
  const { patient } = entry;

  // Disqualify: no consent
  if (!patient.outbound_consent) {
    return {
      waitlist_id: entry.id,
      patient_id: patient.id,
      patient_name: patient.name,
      patient_phone: patient.phone,
      appointment_type_id: entry.appointment_type_id,
      score: -999,
      score_breakdown: { treatment_match: 0, time_match: 0, day_match: 0, urgency: 0, wait_time: 0, total: -999 },
    };
  }

  const breakdown: ScoreBreakdown = {
    treatment_match: 0,
    time_match: 0,
    day_match: 0,
    urgency: 0,
    wait_time: 0,
    total: 0,
  };

  // Treatment match (0-40)
  if (entry.appointment_type_id === slot.appointment_type_id) {
    breakdown.treatment_match = 40;
  }

  // Time preference (0-25)
  const slotHour = new Date(slot.starts_at).getHours();
  const [fromH] = entry.patient.preferred_time_from.split(":").map(Number);
  const [toH]   = entry.patient.preferred_time_to.split(":").map(Number);
  if (slotHour >= fromH && slotHour < toH) {
    breakdown.time_match = 25;
  } else if (slotHour >= fromH - 1 && slotHour < toH + 1) {
    breakdown.time_match = 10;
  }

  // Day preference (0-15)
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const slotDay = days[new Date(slot.starts_at).getDay()];
  let preferredDays: string[] = [];
  try { preferredDays = JSON.parse(patient.preferred_days); } catch { /* ok */ }
  if (preferredDays.includes(slotDay)) {
    breakdown.day_match = 15;
  }

  // Urgency (0-10): urgency 1 = most urgent = 9 pts, urgency 10 = least urgent = 0 pts
  breakdown.urgency = Math.max(0, 10 - entry.urgency);

  // Wait time bonus (0-10): 1 pt per week waited
  const waitDays = Math.floor((Date.now() - new Date(entry.added_at).getTime()) / 86_400_000);
  breakdown.wait_time = Math.min(10, Math.floor(waitDays / 7));

  // Recent attempts penalty
  const recentAttempts = listRecentCallAttemptsByPatient(patient.id, 24);
  const penalty = recentAttempts.length * 5;

  breakdown.total = breakdown.treatment_match + breakdown.time_match + breakdown.day_match
    + breakdown.urgency + breakdown.wait_time - penalty;

  return {
    waitlist_id: entry.id,
    patient_id: patient.id,
    patient_name: patient.name,
    patient_phone: patient.phone,
    appointment_type_id: entry.appointment_type_id,
    score: breakdown.total,
    score_breakdown: breakdown,
  };
}

/**
 * Score all eligible waitlist entries against a slot, return sorted descending.
 * Entries with score <= 0 and no consent are excluded.
 */
import { listActiveWaitlist, getPatient } from "./store.js";

export function rankCandidates(slot: Slot): ScoredCandidate[] {
  const waitlist = listActiveWaitlist();
  const scored: ScoredCandidate[] = [];

  for (const entry of waitlist) {
    const patient = getPatient(entry.patient_id);
    if (!patient) continue;
    if (!patient.outbound_consent) continue;

    const candidate = scoreCandidate({ ...entry, patient }, slot);
    if (candidate.score > 0) scored.push(candidate);
  }

  return scored.sort((a, b) => b.score - a.score);
}
