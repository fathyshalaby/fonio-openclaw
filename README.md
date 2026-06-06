# OpenClaw — AI Cancellation Clawback Voice Agent

> **START Hack Vienna '26 · fonio.ai Case**  
> "A cancellation comes in, and your system picks the right person from the waitlist — not just the first — calls them, and fills the slot."

---

## One-line pitch

OpenClaw is an AI voice agent that helps clinics claw back lost revenue from cancellations: it detects cancelled appointments, scores the waiting list, calls the best-fit patient, and books the slot before the gap becomes dead time.

---

## The Problem

A dental practice with 20 slots/day loses an average of 3–4 to late cancellations. Manual follow-up takes 15–30 minutes per slot. Many practices recover fewer than 40% of those slots. At €120–350 per appointment, that's **€180–500 lost every single day**.

---

## Why this fits fonio.ai

fonio already gives businesses an AI phone assistant for inbound calls, appointment scheduling, post-call processing, calendar/CRM integrations, outbound calls on Team/Scale, and API requests after calls. OpenClaw turns those primitives into a vertical cancellation-recovery product for clinics: fonio answers the cancellation call, extracts the cancelled slot, and OpenClaw automatically refills it from the waitlist.

## The Solution

```
Patient calls fonio to cancel
  ↓
fonio AI handles the call and extracts the slot
  ↓
fonio post-call API request triggers OpenClaw
       ↓
Score every patient on the waitlist
  (treatment match · time preference · urgency · wait time)
       ↓
Call candidate #1 with a personal, natural-language opener
       ↓
  YES → book slot, update everything, close job
  NO / voicemail / no-answer → move to candidate #2
       ↓
All candidates tried → escalate to receptionist
       ↓
Live dashboard shows every step in real time
```

---

## Features

| Feature | Status |
|---|---|
| fonio inbound cancellation webhook | ✅ |
| Cancellation webhook / API trigger | ✅ |
| Waitlist scoring algorithm (100-pt scale) | ✅ |
| Recovery job orchestration (up to 6 candidates) | ✅ |
| Dynamic agent prompt per patient + slot | ✅ |
| fonio outbound voice call integration | ✅ |
| Post-call webhook → outcome processing | ✅ |
| Slot booking + waitlist status update | ✅ |
| Escalation on queue exhaustion | ✅ |
| Operator's Cockpit dashboard (live) | ✅ |
| Demo mode (no real calls needed) | ✅ |
| SQLite persistence via Node 24 built-in | ✅ |
| Seed data — Vienna Dental Centre, 12 patients | ✅ |

---

## Scoring Algorithm

Each waitlist candidate is scored 0–100 against the freed slot:

| Factor | Points |
|---|---|
| Treatment type match (exact) | 40 |
| Preferred time window match | 25 |
| Preferred day match | 15 |
| Urgency (1 = most urgent) | 0–10 |
| Wait time bonus (1pt/week, max 10) | 0–10 |
| Recent attempt penalty | −5 per attempt in last 24h |
| No outbound consent | Disqualified |

---

## Tech Stack

| Layer | Choice |
|---|---|
| Runtime | Node.js 24 (ESM, TypeScript 5) |
| Web framework | Express 5 |
| Voice calls | fonio Public API (inbound + outbound) |
| Database | Node built-in `node:sqlite` (zero native deps) |
| Validation | Zod |
| Dashboard | Vanilla HTML/CSS/JS (no framework) |

---

## Quick Start

> 📘 For a full walkthrough — every env variable, fonio webhook/tool wiring, the
> assistant prompt snippet, and the complete API reference — see
> [**docs/SETUP.md**](docs/SETUP.md).

```bash
# 1. Clone and install
cd fonio
npm install

# 2. Configure environment
cp .env.example .env
# Edit .env with your fonio credentials (optional for demo mode)

# 3. Start in demo mode (no real calls)
DEMO_MODE=true npm run dev

# 4. Open the dashboard
open http://localhost:3000
```

---

## Demo Walkthrough (judges / CTO)

1. Open **http://localhost:3000**
2. Click **Trigger via fonio** in the top-right corner
3. Watch the Operator's Cockpit:
  - Pipeline strip: patient calls fonio → cancellation detected → OpenClaw recovery
  - Left panel: cancelled slot details + recovery job status
  - Centre: scored candidate queue with visible score breakdowns
  - Right: live outbound call panel
4. Click **✓ Booked** (or ✗ Declined, 📳 Voicemail, 📵 No answer) to simulate the call outcome
5. Watch the job advance to the next candidate (or close as booked)
6. Check the **Metrics strip** — refill rate and revenue recovered update in real time
7. Switch to **Slots**, **Waitlist**, and **History** tabs to explore the data

---

## Live Calls (with fonio credentials)

Set these in your `.env`:

```
FONIO_API_KEY=...                      # app.fonio.ai → Settings → API
FONIO_FROM_NUMBER=+43...               # outbound-enabled number registered in fonio
FONIO_WEBHOOK_SECRET=...               # optional but recommended (HMAC verification)
```

Then start without `DEMO_MODE=true` and the system will place real calls through fonio.

---

## API Reference

| Method | Path | Description |
|---|---|---|
| `GET` | `/health` | Health + config status |
| `GET` | `/api/slots` | All appointment slots |
| `GET` | `/api/waitlist` | Active waiting list |
| `GET` | `/api/recovery-jobs` | All recovery jobs |
| `GET` | `/api/recovery-jobs/:id` | Single job with attempts |
| `GET` | `/api/metrics` | Dashboard metrics |
| `POST` | `/api/cancellations` | Trigger recovery for a slot |
| `POST` | `/webhooks/fonio` | Receive fonio post-call cancellation + outcome events |
| `POST` | `/api/demo/simulate-fonio-trigger` | Demo: fonio inbound call detected a cancellation |
| `POST` | `/api/demo/simulate-cancellation` | Demo: cancel a slot + start job |
| `POST` | `/api/demo/simulate-call-outcome` | Demo: apply call outcome to job |

---

## What's Real vs. Mocked

| Component | Real | Mocked in Demo |
|---|---|---|
| Waitlist scoring algorithm | ✅ | — |
| Recovery orchestration logic | ✅ | — |
| SQLite data model | ✅ | — |
| Agent prompt generation | ✅ | — |
| fonio post-call webhook integration | ✅ | Simulated trigger endpoint |
| fonio outbound call API | ✅ (with creds) | Logged only |
| Actual voice call | With fonio creds | Skipped (DEMO_MODE) |
| Vienna Dental Centre data | ✅ Seed data | — |
| Webhook HMAC verification | ✅ (if secret set) | Skipped |

---

## Project Structure

```
src/
  server.ts          Express routes + startup
  config.ts          Zod-validated environment config
  db.ts              SQLite schema + seed data
  store.ts           Data access layer
  types.ts           Domain types
  scoring.ts         Candidate scoring algorithm
  recovery.ts        Recovery orchestration engine
  agent-prompt.ts    Dynamic agent prompt builder
  providers/
    fonio.ts         fonio Public API voice client
public/
  index.html         Operator's Cockpit UI
  styles.css         Dark sidebar, Cockpit layout
  app.js             Real-time polling + rendering
```

---

## Built with ❤️ for START Hack Vienna '26 · fonio.ai case

[fonio.ai](https://fonio.ai) · MIT License
