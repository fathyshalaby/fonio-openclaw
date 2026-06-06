# OpenCall — Setup & API Guide

This guide walks you from a fresh clone to a working install, then through wiring
**fonio** to OpenCall so the voice agent can read and modify your scheduling data
on live calls. fonio is the **only** voice provider — inbound and outbound.

- [1. Prerequisites](#1-prerequisites)
- [2. Install](#2-install)
- [3. Environment configuration (`.env`)](#3-environment-configuration-env)
- [4. Run it](#4-run-it)
- [5. Connect fonio to OpenCall](#5-connect-fonio-to-opencall)
- [6. fonio Assistant prompt snippet](#6-fonio-assistant-prompt-snippet)
- [7. API reference](#7-api-reference)
- [8. fonio APIs OpenCall talks to](#8-fonio-apis-opencall-talks-to)
- [9. Test the connection](#9-test-the-connection)
- [10. Demo & reset](#10-demo--reset)
- [11. Troubleshooting](#11-troubleshooting)

---

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| Node.js **24+** | Uses the built-in `node:sqlite` module — no native DB deps. |
| npm | Ships with Node. |
| A fonio account | For live calls only. Demo mode needs nothing. → https://app.fonio.ai |
| A public URL | For live webhooks (fonio can't reach `localhost`). Use ngrok or deploy. |

---

## 2. Install

```bash
git clone https://github.com/fathyshalaby/fonio-openclaw.git
cd fonio-openclaw      # (the working dir is "fonio")
npm install
```

---

## 3. Environment configuration (`.env`)

Copy the template and edit:

```bash
cp .env.example .env
```

`.env` is git-ignored. Every variable:

| Variable | Required | Default | What it does |
|---|---|---|---|
| `PORT` | no | `3000` | HTTP port for the server + dashboard. |
| `DEMO_MODE` | no | `false` | `true` = **no real calls** are placed (perfect for demos/judging). The recovery loop still runs end-to-end; the outbound call step is simulated. |
| `FONIO_API_KEY` | live only | — | Bearer token for the fonio Public API. Get it at **app.fonio.ai → Settings → API**. |
| `FONIO_BASE_URL` | no | `https://app.fonio.ai` | fonio API base. Only change for a staging environment. |
| `FONIO_FROM_NUMBER` | live only | — | E.164 number registered in fonio that places outbound calls (must be outbound-enabled). The fonio *assistant* is tied to this number. |
| `FONIO_AGENT_ID` | no | — | Informational/labelling only. |
| `FONIO_WEBHOOK_SECRET` | recommended | — | HMAC secret. If set, inbound `/webhooks/fonio` requests are verified (`x-fonio-signature` / `x-signature`, `sha256=<hex>`). |
| `OPENAI_API_KEY` | optional | — | Powers the "Enhance prompt" button in Agent Studio (`gpt-4o-mini`). Everything else works without it. |
| `DB_PATH` | optional | `./opencall.db` | Absolute path to the SQLite file. Handy for tests/throwaway DBs. |

> **Demo vs. live:** With `DEMO_MODE=true` you can leave all `FONIO_*` blank and the
> full dashboard + recovery loop works. For real calls, set `DEMO_MODE=false`,
> `FONIO_API_KEY`, and `FONIO_FROM_NUMBER`.

---

## 4. Run it

```bash
# Development (auto-reload on file changes)
npm run dev

# Production
npm run build && npm start
```

Open the dashboard at **http://localhost:3000**. The boot banner prints whether
calls are configured and whether demo mode is on.

---

## 5. Connect fonio to OpenCall

The dashboard's **Setup** view gives you one-click copy for everything below
(values shown are for `localhost:3000` — they reflect your actual host/port at
runtime).

### a) Inbound + post-call webhook

In fonio, add an **API Request** under **Post-Call Actions** (and/or the in-call
cancellation action) pointing at:

```
POST  http://<your-public-host>/webhooks/fonio
```

This one endpoint handles **two** flows automatically:

1. **Inbound cancellation** — fonio's assistant detected a cancellation and sends
   a `slot_id`. OpenCall cancels the slot and starts waitlist recovery.
2. **Outbound result** — a recovery call OpenCall placed has finished. OpenCall
   reads `conversation_id` + `analysis` and books / declines / advances.

If `FONIO_WEBHOOK_SECRET` is set, sign the body and send
`x-fonio-signature: sha256=<hmac>`.

### b) Tool API base (for in-call data access)

Give your fonio assistant this base URL so it can look up and modify data live
(fonio's "API request during the call", Team/Scale plans):

```
http://<your-public-host>/api/tools
```

### c) ⚠ localhost won't work for fonio

fonio is a cloud service and **cannot reach `localhost`**. For live calls, expose
a public URL first:

```bash
ngrok http 3000
# then use the https://<id>.ngrok.app URL everywhere above
```

The dashboard shows an amber warning while running on localhost outside demo mode.

---

## 6. fonio Assistant prompt snippet

Paste this into your fonio assistant's system prompt. The Setup view's **"Full
fonio Assistant Prompt Snippet"** copies the exact text with your real host:

```
## OpenCall Tool Integration
When a call starts, use these tools to serve the patient:

1. Identify caller:        GET  http://<host>/api/tools/patient?phone={caller_phone_number}
2. Check available slots:  GET  http://<host>/api/tools/slots?type={appointment_type}
3. Register new patient:   POST http://<host>/api/tools/patient
4. Add to waiting list:    POST http://<host>/api/tools/waitlist
5. Cancel appointment:     POST http://<host>/api/tools/cancel

Always call tool 1 first to identify the caller. Pass the result's patient_id to
other tools where needed.
```

---

## 7. API reference

### Tool endpoints (called by the fonio assistant during a call)

Every `/api/tools/*` call is logged to `tool_calls_log` and is visible in Agent
Studio.

| Tool | Method | Path | Purpose |
|---|---|---|---|
| `lookup_patient` | GET | `/api/tools/patient?phone={E164}` | Find a registered patient by phone. |
| `register_patient` | POST | `/api/tools/patient` | Register a new patient mid-call. |
| `add_to_waitlist` | POST | `/api/tools/waitlist` | Add a patient to the waitlist for a treatment. |
| `available_slots` | GET | `/api/tools/slots?type={name}` | List open slots, optionally filtered by type. |
| `cancel_appointment` | POST | `/api/tools/cancel` | Cancel a booked slot **and auto-trigger recovery**. |
| _(discovery)_ | GET | `/api/tools` | Machine-readable list of all tools + base URL. |

Example — cancel a slot and kick off recovery:

```bash
curl -X POST http://localhost:3000/api/tools/cancel \
  -H 'Content-Type: application/json' \
  -d '{"slot_id":"slot_1","reason":"Patient cancelled"}'
```

### Webhooks

| Method | Path | Purpose |
|---|---|---|
| POST | `/webhooks/fonio` | Inbound cancellation + outbound call results (see §5a). |

### Settings & practice config

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/settings` | Practice, fonio status, and copy-paste integration values. |
| PUT | `/api/settings` | Update practice `name`/`phone`/`address`/`specialty`/`website`. |
| POST | `/api/settings/test-fonio` | Validate `FONIO_API_KEY` against fonio. |
| POST | `/api/settings/providers` | Add a provider. |
| DELETE | `/api/settings/providers/:id` | Remove a provider. |
| POST | `/api/settings/appointment-types` | Add an appointment type. |
| DELETE | `/api/settings/appointment-types/:id` | Remove an appointment type. |
| GET | `/api/practice` | Practice + providers + appointment types. |

### Agent Studio

| Method | Path | Purpose |
|---|---|---|
| GET / PUT | `/api/agent/config` | Read/update the outbound prompt template + enabled tools. |
| GET | `/api/agent/tool-calls` | Recent tool-call log. |
| POST | `/api/agent/test-tool` | Dry-run a read-only tool from the UI. |
| POST | `/api/agent/enhance-prompt` | Improve the prompt with OpenAI (needs `OPENAI_API_KEY`). |

### Read & demo

| Method | Path | Purpose |
|---|---|---|
| GET | `/health` | Liveness + config status. |
| GET | `/api/overview`, `/api/metrics`, `/api/slots`, `/api/waitlist`, `/api/recovery-jobs` | Dashboard data. |
| POST | `/api/cancellations` | Trigger recovery for a slot. |
| POST | `/api/demo/simulate-fonio-trigger` | Simulate a fonio inbound cancellation. |
| POST | `/api/demo/simulate-cancellation` | Cancel a booked slot + start a job. |
| POST | `/api/demo/simulate-call-outcome` | Apply a call outcome to a job. |
| POST | `/api/demo/reset` | **Wipe everything and restore the original demo data.** |

---

## 8. fonio APIs OpenCall talks to

**Outbound call** — `POST {FONIO_BASE_URL}/api/public/v1/outbound_call`,
`Authorization: Bearer <FONIO_API_KEY>`. OpenCall sends `fromNumber`, `toNumber`,
and a `context` object (dynamic variables + prompt/first-message overrides). See
[`examples/outbound-call.json`](../examples/outbound-call.json).

**Test API key** — `POST {FONIO_BASE_URL}/api/public/v1/test-api-key` (used by the
Setup view's *Test connection* button).

**Post-call payload** — fonio posts a `post_call_transcription` event to
`/webhooks/fonio`. OpenCall reads `data.conversation_id`, `data.analysis`
(`call_successful`, `data_collection_results`, `transcript_summary`), and
`data.metadata.call_duration_secs`. See
[`examples/post-call-webhook.json`](../examples/post-call-webhook.json).

---

## 9. Test the connection

1. Set `FONIO_API_KEY` in `.env`, restart the server.
2. Open **Setup → fonio Connection → Test connection**, or:

```bash
curl -X POST http://localhost:3000/api/settings/test-fonio
# { "ok": true, "message": "API key is valid" }
```

---

## 10. Demo & reset

- **Run a recovery live:** dashboard → **Trigger via fonio** (or **⚡ Direct
  Cancel**) → watch the candidate queue score, call, and book. Use the outcome
  buttons (✓ Booked / ✗ Declined / 📳 Voicemail / 📵 No answer) to drive the loop.
- **Replay the demo:** click **↺ Reset demo** in the cockpit header (or
  `POST /api/demo/reset`). This wipes all slots, waitlist, jobs, and call history
  and restores the original seed data so you can present again from a clean state.

---

## 11. Troubleshooting

| Symptom | Fix |
|---|---|
| `demoMode: false` and calls error with "Missing required fonio config" | You're in live mode without creds. Set `DEMO_MODE=true` for demos, or fill `FONIO_API_KEY` + `FONIO_FROM_NUMBER`. |
| fonio webhooks never arrive | You're on `localhost`. Expose a public URL (ngrok / deploy) and update the webhook + tool base URLs. |
| Port 3000 already in use | `lsof -tiTCP:3000 -sTCP:LISTEN \| xargs kill`, or set `PORT` in `.env`. |
| Webhook returns 401 | `FONIO_WEBHOOK_SECRET` is set but the signature didn't match. Check the `x-fonio-signature: sha256=<hmac>` header. |
| Changed `.env` but nothing changed | dotenv loads at boot — restart the server. |
| "Enhance prompt" does nothing | Set `OPENAI_API_KEY` (optional feature). |
