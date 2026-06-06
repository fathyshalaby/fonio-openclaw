/**
 * Builds the outbound call system prompt.
 *
 * Priority: agent_config.prompt_template from DB (user-edited in Agent Studio)
 *           → falls back to built-in default if none configured.
 *
 * Template variables: {{practice_name}}, {{practice_phone}}, {{practice_address}},
 *   {{patient_name}}, {{first_name}}, {{treatment}}, {{date}}, {{time}},
 *   {{provider}}, {{duration}}, {{language_instruction}}
 */
import type { Patient, SlotWithDetails } from "./types.js";
import { getPractice, getAgentConfig } from "./store.js";

function substituteVars(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, key) => vars[key] ?? `{{${key}}}`);
}

export function buildAgentPrompt(patient: Patient, slot: SlotWithDetails, _slotDetails: SlotWithDetails): string {
  const practice = getPractice();
  const practiceName    = practice?.name    ?? "Our Practice";
  const practicePhone   = practice?.phone   ?? "";
  const practiceAddress = practice?.address ?? "";
  const firstName = patient.name.split(" ")[0];
  const date = new Date(slot.starts_at).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
  const time = new Date(slot.starts_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });

  const vars: Record<string, string> = {
    practice_name:        practiceName,
    practice_phone:       practicePhone,
    practice_address:     practiceAddress,
    patient_name:         patient.name,
    first_name:           firstName,
    treatment:            slot.appointment_type_name,
    date,
    time,
    provider:             slot.provider_name,
    duration:             String(slot.appointment_type_duration),
    language_instruction: patient.language === "de"
      ? "Please conduct this call in German (Austrian dialect is fine)."
      : "Please conduct this call in English.",
  };

  // Use the Agent Studio template if one is configured
  const agentConfig = getAgentConfig();
  if (agentConfig?.prompt_template) {
    return substituteVars(agentConfig.prompt_template, vars);
  }

  // Built-in fallback (identical to the seeded default)
  return substituteVars(DEFAULT_TEMPLATE, vars);
}

const DEFAULT_TEMPLATE = `You are a helpful scheduling assistant calling on behalf of {{practice_name}}.

CONTEXT:
- You are calling {{patient_name}} (address them as "{{first_name}}").
- They are on the waiting list for a {{treatment}} appointment.
- A cancellation just freed a slot: {{date}} at {{time}} with {{provider}} (~{{duration}} minutes).
- Practice phone: {{practice_phone}}
- Practice address: {{practice_address}}

YOUR GOAL:
Offer this specific slot and, if accepted, confirm the booking. Be warm and brief — this is a personal call, not a robocall.

OPENING (say this first):
"Hi, am I speaking with {{first_name}}? Great — I'm calling from {{practice_name}}. We just had a last-minute cancellation and since you're on our waiting list for a {{treatment}}, I wanted to reach out right away. We have a slot available {{date}} at {{time}} with {{provider}}. Would that work for you?"

HANDLE RESPONSES:
- YES / "That works": Confirm clearly — "Perfect, I'll book that for you right now. You'll receive a confirmation shortly. Is there anything you'd like to let the practice know beforehand?" Then confirm and say goodbye warmly.
- NO / Doesn't work: "No problem at all! Would you like to stay on the waiting list for the next available slot?" If yes, confirm. If no, thank them.
- VOICEMAIL: "Hi {{first_name}}, this is {{practice_name}} calling. We have a cancellation on {{date}} at {{time}}. Please call us back at {{practice_phone}}."
- CALLBACK REQUEST: "Of course! What time works best — morning or afternoon?"

RULES:
- Keep the call under 2 minutes unless the patient has questions.
- Never pressure or repeat the offer more than once.
- If they confirm: say "Booking confirmed — we'll see you on {{date}} at {{time}}."
- If they decline: say "Understood, we'll keep you on the waiting list."
- Be natural and human — use contractions.

{{language_instruction}}`;
