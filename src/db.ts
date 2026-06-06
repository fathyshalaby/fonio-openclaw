import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DB_PATH = process.env.DB_PATH ?? path.join(__dirname, "../opencall.db");

export const db = new DatabaseSync(DB_PATH);
db.exec("PRAGMA journal_mode = WAL");
db.exec("PRAGMA foreign_keys = ON");

// ── Schema ────────────────────────────────────────────────────────────────────
db.exec(`
CREATE TABLE IF NOT EXISTS practice (
  id       TEXT PRIMARY KEY,
  name     TEXT NOT NULL,
  phone    TEXT,
  address  TEXT,
  timezone TEXT DEFAULT 'Europe/Vienna',
  specialty TEXT DEFAULT 'General Practice',
  website  TEXT
);

CREATE TABLE IF NOT EXISTS providers (
  id          TEXT PRIMARY KEY,
  practice_id TEXT NOT NULL,
  name        TEXT NOT NULL,
  specialty   TEXT,
  active      INTEGER DEFAULT 1,
  FOREIGN KEY (practice_id) REFERENCES practice(id)
);

CREATE TABLE IF NOT EXISTS appointment_types (
  id               TEXT PRIMARY KEY,
  practice_id      TEXT NOT NULL,
  name             TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  revenue_euros    REAL NOT NULL,
  FOREIGN KEY (practice_id) REFERENCES practice(id)
);

CREATE TABLE IF NOT EXISTS slots (
  id                   TEXT PRIMARY KEY,
  practice_id          TEXT NOT NULL,
  provider_id          TEXT NOT NULL,
  appointment_type_id  TEXT NOT NULL,
  starts_at            TEXT NOT NULL,
  ends_at              TEXT NOT NULL,
  status               TEXT NOT NULL DEFAULT 'available',
  cancelled_at         TEXT,
  cancelled_reason     TEXT,
  FOREIGN KEY (practice_id)         REFERENCES practice(id),
  FOREIGN KEY (provider_id)         REFERENCES providers(id),
  FOREIGN KEY (appointment_type_id) REFERENCES appointment_types(id)
);

CREATE TABLE IF NOT EXISTS patients (
  id                    TEXT PRIMARY KEY,
  practice_id           TEXT NOT NULL,
  name                  TEXT NOT NULL,
  phone                 TEXT NOT NULL,
  email                 TEXT,
  outbound_consent      INTEGER DEFAULT 1,
  consent_given_at      TEXT,
  preferred_time_from   TEXT DEFAULT '09:00',
  preferred_time_to     TEXT DEFAULT '18:00',
  preferred_days        TEXT DEFAULT '["Mon","Tue","Wed","Thu","Fri"]',
  language              TEXT DEFAULT 'en',
  FOREIGN KEY (practice_id) REFERENCES practice(id)
);

CREATE TABLE IF NOT EXISTS waitlist (
  id                  TEXT PRIMARY KEY,
  practice_id         TEXT NOT NULL,
  patient_id          TEXT NOT NULL,
  appointment_type_id TEXT NOT NULL,
  provider_id         TEXT,
  urgency             INTEGER DEFAULT 5,
  added_at            TEXT NOT NULL,
  status              TEXT DEFAULT 'waiting',
  notes               TEXT,
  FOREIGN KEY (practice_id)         REFERENCES practice(id),
  FOREIGN KEY (patient_id)          REFERENCES patients(id),
  FOREIGN KEY (appointment_type_id) REFERENCES appointment_types(id)
);

CREATE TABLE IF NOT EXISTS appointments (
  id             TEXT PRIMARY KEY,
  slot_id        TEXT NOT NULL,
  patient_id     TEXT NOT NULL,
  waitlist_id    TEXT,
  booked_at      TEXT NOT NULL,
  booking_source TEXT DEFAULT 'direct',
  notes          TEXT,
  FOREIGN KEY (slot_id)    REFERENCES slots(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id)
);

CREATE TABLE IF NOT EXISTS recovery_jobs (
  id                      TEXT PRIMARY KEY,
  slot_id                 TEXT NOT NULL UNIQUE,
  status                  TEXT DEFAULT 'pending',
  candidates              TEXT NOT NULL DEFAULT '[]',
  current_candidate_index INTEGER DEFAULT 0,
  attempts                INTEGER DEFAULT 0,
  max_attempts            INTEGER DEFAULT 6,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL,
  booked_by_patient_id    TEXT,
  escalated_reason        TEXT
);

CREATE TABLE IF NOT EXISTS call_attempts (
  id                    TEXT PRIMARY KEY,
  recovery_job_id       TEXT NOT NULL,
  slot_id               TEXT NOT NULL,
  patient_id            TEXT NOT NULL,
  conversation_id       TEXT,
  provider_call_id      TEXT,
  status                TEXT DEFAULT 'initiated',
  outcome               TEXT,
  callback_requested_at TEXT,
  transcript            TEXT,
  summary               TEXT,
  duration_secs         INTEGER,
  initiated_at          TEXT NOT NULL,
  completed_at          TEXT,
  FOREIGN KEY (recovery_job_id) REFERENCES recovery_jobs(id)
);

CREATE TABLE IF NOT EXISTS agent_config (
  id              TEXT PRIMARY KEY DEFAULT 'default',
  practice_id     TEXT NOT NULL,
  prompt_template TEXT NOT NULL,
  enabled_tools   TEXT NOT NULL DEFAULT '["lookup_patient","register_patient","add_to_waitlist","available_slots","cancel_appointment"]',
  updated_at      TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tool_calls_log (
  id          TEXT PRIMARY KEY,
  tool_name   TEXT NOT NULL,
  method      TEXT NOT NULL,
  path        TEXT NOT NULL,
  request     TEXT,
  response    TEXT,
  status_code INTEGER,
  duration_ms INTEGER,
  called_at   TEXT NOT NULL
);
`);

// ── Migrations (safe — ignore if column already exists) ──────────────────────
for (const migration of [
  `ALTER TABLE practice ADD COLUMN specialty TEXT DEFAULT 'General Practice'`,
  `ALTER TABLE practice ADD COLUMN website TEXT`,
]) {
  try { db.exec(migration); } catch { /* already exists */ }
}

// ── Seed demo data ─────────────────────────────────────────────────────────────
export function seedDemoData(): void {
  const existing = db.prepare("SELECT id FROM practice WHERE id = 'practice_1'").get();
  if (existing) return; // already seeded

  const now = new Date().toISOString();
  const today = new Date();
  const tomorrow = new Date(today); tomorrow.setDate(tomorrow.getDate() + 1);
  const dayAfter = new Date(today); dayAfter.setDate(dayAfter.getDate() + 2);

  const fmt = (d: Date, h: number, m = 0) => {
    const x = new Date(d);
    x.setHours(h, m, 0, 0);
    return x.toISOString();
  };

  // Practice
  db.prepare(`INSERT INTO practice (id,name,phone,address,timezone,specialty,website) VALUES (?,?,?,?,?,?,?)`).run(
    "practice_1", "Vienna Dental Centre", "+43 1 234 5678",
    "Mariahilfer Strasse 55, 1060 Wien", "Europe/Vienna",
    "Dental Practice", "https://viennadental.at"
  );

  // Providers
  const providers = [
    ["prov_1", "practice_1", "Dr. Anna Müller", "General Dentistry"],
    ["prov_2", "practice_1", "Dr. Thomas Berger", "Orthodontics"],
    ["prov_3", "practice_1", "Dr. Sarah Klein", "Cosmetic Dentistry"],
  ];
  const insertProvider = db.prepare(`INSERT INTO providers VALUES (?,?,?,?,1)`);
  for (const p of providers) insertProvider.run(...p);

  // Appointment types
  const types = [
    ["at_checkup",      "practice_1", "Routine Checkup",     30,  85],
    ["at_filling",      "practice_1", "Filling",             45, 180],
    ["at_cleaning",     "practice_1", "Professional Cleaning",60, 120],
    ["at_whitening",    "practice_1", "Teeth Whitening",     90, 350],
    ["at_orthodontic",  "practice_1", "Orthodontic Consult", 45, 150],
    ["at_emergency",    "practice_1", "Emergency Visit",     30, 200],
  ];
  const insertType = db.prepare(`INSERT INTO appointment_types VALUES (?,?,?,?,?)`);
  for (const t of types) insertType.run(...t);

  // Slots (tomorrow + day after)
  const slots = [
    ["slot_1", "practice_1", "prov_1", "at_checkup",   fmt(tomorrow, 9),  fmt(tomorrow, 9, 30),  "booked"],
    ["slot_2", "practice_1", "prov_1", "at_filling",   fmt(tomorrow, 10), fmt(tomorrow, 10, 45), "booked"],
    ["slot_3", "practice_1", "prov_2", "at_orthodontic",fmt(tomorrow, 11), fmt(tomorrow, 11, 45),"available"],
    ["slot_4", "practice_1", "prov_3", "at_whitening",  fmt(tomorrow, 14), fmt(tomorrow, 15, 30),"available"],
    ["slot_5", "practice_1", "prov_1", "at_checkup",   fmt(dayAfter, 9),  fmt(dayAfter, 9, 30),  "available"],
    ["slot_6", "practice_1", "prov_2", "at_filling",   fmt(dayAfter, 10), fmt(dayAfter, 10, 45), "available"],
    ["slot_7", "practice_1", "prov_3", "at_cleaning",  fmt(dayAfter, 14), fmt(dayAfter, 15),     "available"],
  ];
  const insertSlot = db.prepare(`INSERT INTO slots (id,practice_id,provider_id,appointment_type_id,starts_at,ends_at,status) VALUES (?,?,?,?,?,?,?)`);
  for (const s of slots) insertSlot.run(...s);

  // Patients
  const patients = [
    ["pat_1", "practice_1", "Emma Weber",     "+43 699 1111001", "emma.weber@mail.at",    1, now, "08:00", "17:00", '["Mon","Tue","Wed","Thu","Fri"]', "en"],
    ["pat_2", "practice_1", "Lukas Schmidt",  "+43 699 1111002", "lukas.s@mail.at",       1, now, "09:00", "18:00", '["Mon","Wed","Fri"]',             "de"],
    ["pat_3", "practice_1", "Sophie Huber",   "+43 699 1111003", "sophie.h@mail.at",      1, now, "08:30", "12:00", '["Tue","Thu","Sat"]',             "en"],
    ["pat_4", "practice_1", "Jonas Fischer",  "+43 699 1111004", "jonas.f@mail.at",       1, now, "10:00", "18:00", '["Mon","Tue","Wed","Thu","Fri"]', "de"],
    ["pat_5", "practice_1", "Laura Bauer",    "+43 699 1111005", "laura.b@mail.at",       0, now, "09:00", "17:00", '["Mon","Tue","Wed"]',             "en"],
    ["pat_6", "practice_1", "Felix Wagner",   "+43 699 1111006", "felix.w@mail.at",       1, now, "07:00", "19:00", '["Mon","Tue","Wed","Thu","Fri"]', "en"],
    ["pat_7", "practice_1", "Mia Gruber",     "+43 699 1111007", "mia.g@mail.at",         1, now, "09:00", "16:00", '["Tue","Wed","Thu"]',             "de"],
    ["pat_8", "practice_1", "Noah Richter",   "+43 699 1111008", "noah.r@mail.at",        1, now, "12:00", "18:00", '["Mon","Wed","Fri"]',             "en"],
    ["pat_9", "practice_1", "Lea Keller",     "+43 699 1111009", "lea.k@mail.at",         1, now, "08:00", "14:00", '["Mon","Tue","Wed","Thu","Fri"]', "de"],
    ["pat_10","practice_1", "Ben Schäfer",    "+43 699 1111010", "ben.s@mail.at",         1, now, "09:00", "17:00", '["Mon","Tue","Thu","Fri"]',       "en"],
    ["pat_11","practice_1", "Anna Hoffmann",  "+43 699 1111011", "anna.h@mail.at",        1, now, "10:00", "18:00", '["Tue","Wed","Fri"]',             "de"],
    ["pat_12","practice_1", "Tom Zimmermann", "+43 699 1111012", "tom.z@mail.at",         1, now, "08:00", "16:00", '["Mon","Tue","Wed","Thu","Fri"]', "en"],
  ];
  const insertPatient = db.prepare(`INSERT INTO patients VALUES (?,?,?,?,?,?,?,?,?,?,?)`);
  for (const p of patients) insertPatient.run(...p);

  // Waitlist (matching appointment types to encourage good scores)
  const threeWeeksAgo = new Date(today); threeWeeksAgo.setDate(threeWeeksAgo.getDate() - 21);
  const twoWeeksAgo  = new Date(today); twoWeeksAgo.setDate(twoWeeksAgo.getDate() - 14);
  const oneWeekAgo   = new Date(today); oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
  const twoDaysAgo   = new Date(today); twoDaysAgo.setDate(twoDaysAgo.getDate() - 2);

  const waitlistItems = [
    ["wl_1",  "practice_1", "pat_1",  "at_checkup",   "prov_1", 2, threeWeeksAgo.toISOString(), "waiting", "Mild toothache, wants earliest slot"],
    ["wl_2",  "practice_1", "pat_2",  "at_filling",   null,     3, twoWeeksAgo.toISOString(),   "waiting", null],
    ["wl_3",  "practice_1", "pat_3",  "at_checkup",   null,     5, twoWeeksAgo.toISOString(),   "waiting", "Annual checkup overdue"],
    ["wl_4",  "practice_1", "pat_4",  "at_orthodontic","prov_2",4, oneWeekAgo.toISOString(),    "waiting", null],
    ["wl_5",  "practice_1", "pat_6",  "at_checkup",   null,     6, oneWeekAgo.toISOString(),    "waiting", null],
    ["wl_6",  "practice_1", "pat_7",  "at_filling",   null,     3, twoWeeksAgo.toISOString(),   "waiting", "Pain, urgent"],
    ["wl_7",  "practice_1", "pat_8",  "at_checkup",   "prov_1", 7, twoDaysAgo.toISOString(),    "waiting", null],
    ["wl_8",  "practice_1", "pat_9",  "at_cleaning",  null,     5, oneWeekAgo.toISOString(),    "waiting", null],
    ["wl_9",  "practice_1", "pat_10", "at_checkup",   null,     4, twoWeeksAgo.toISOString(),   "waiting", null],
    ["wl_10", "practice_1", "pat_11", "at_whitening",  "prov_3",6, threeWeeksAgo.toISOString(), "waiting", null],
    ["wl_11", "practice_1", "pat_12", "at_filling",   null,     2, threeWeeksAgo.toISOString(), "waiting", "Broken filling"],
    ["wl_12", "practice_1", "pat_2",  "at_checkup",   null,     5, oneWeekAgo.toISOString(),    "waiting", null],
  ];
  const insertWL = db.prepare(`INSERT INTO waitlist VALUES (?,?,?,?,?,?,?,?,?)`);
  for (const w of waitlistItems) insertWL.run(...w);

  // Book slot_1 and slot_2 to give them existing appointments (these are candidates for cancellation)
  db.prepare(`INSERT INTO appointments VALUES (?,?,?,?,?,?,?)`).run(
    "appt_1", "slot_1", "pat_3", null, now, "direct", null
  );
  db.prepare(`INSERT INTO appointments VALUES (?,?,?,?,?,?,?)`).run(
    "appt_2", "slot_2", "pat_8", null, now, "direct", null
  );

  // Default agent config
  const defaultPrompt = `You are a helpful scheduling assistant calling on behalf of {{practice_name}}.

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

LANGUAGE: Conduct this call in the patient's preferred language.`;

  db.prepare(`INSERT OR IGNORE INTO agent_config VALUES ('default','practice_1',?,?,?)`)
    .run(defaultPrompt,
      JSON.stringify(["lookup_patient","register_patient","add_to_waitlist","available_slots","cancel_appointment"]),
      now);
}

// ── Reset demo data ────────────────────────────────────────────────────────────
// Wipes every table and reseeds the original demo dataset so a live demo can be
// replayed from a clean state. Powers the "Reset demo" button in the dashboard.
export function resetDemoData(): void {
  // Delete in FK-safe order (children before parents); foreign_keys pragma is ON.
  const tables = [
    "appointments", "call_attempts", "recovery_jobs", "waitlist",
    "slots", "patients", "appointment_types", "providers",
    "agent_config", "tool_calls_log", "practice",
  ];
  for (const table of tables) {
    db.exec(`DELETE FROM ${table}`);
  }
  seedDemoData();
}

export { randomUUID };
