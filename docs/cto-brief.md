# Fonio AI Phone Agent / OpenClaw Feature Brief

Date: 2026-06-05

## Executive Recommendation

Yes, this feature is viable and already validated by the market. Competitors are not only offering voice synthesis; they are offering full AI phone-agent platforms with inbound calls, outbound calls, phone numbers, SIP/Twilio integration, tools, workflows, transcripts, analytics, testing, and post-call automation.

For the fastest Fonio proof of concept, build a thin Fonio backend around ElevenLabs ElevenAgents. ElevenLabs now has the required primitives: Twilio outbound calls, SIP trunk outbound calls, batch calling, phone-number management, post-call webhooks, knowledge bases, tools, conversation history, transcript search, and analytics. This avoids needing deep telephony infrastructure on day one while keeping Fonio in control of product UX, consent, CRM data, and customer records.

## Competitor Snapshot

| Vendor | What they appear to offer publicly | Strategic read |
| --- | --- | --- |
| ElevenLabs ElevenAgents | Voice agents, workflows, custom or hosted LLMs, 5k+ voices, knowledge base/RAG, tools, Twilio, SIP trunking, batch outbound calls, conversation APIs, post-call webhooks, analytics, retention controls, Reception AI. | Strongest fast PoC choice if voice quality and speed matter. Less phone-agent-specialist than Retell/Bland, but API surface is now broad enough. |
| Retell AI | Inbound/outbound phone agents, phone numbers, custom telephony, batch calls, conversation flows, tools/functions, knowledge base, transfers, voicemail/IVR handling, monitoring, webhooks, QA, versions, analytics. | Purpose-built phone-agent platform. Good benchmark for production reliability, testing, flow control, and telephony operations. |
| Vapi | Developer platform for voice AI agents with phone/web calls, assistants, squads, workflows, tools, knowledge bases, transfers, voicemail, campaigns, evals, scorecards, call artifacts, many STT/LLM/TTS providers including ElevenLabs. | Very developer-friendly and flexible. Strong alternative if Fonio wants provider choice across STT/LLM/TTS. |
| Bland AI | Enterprise voice AI for high-volume regulated phone workflows, inbound/outbound, pathways, tools, batches, call logs/transcripts, memory, warm transfers, SIP, guardrails, testing, post-call webhooks, compliance positioning. | Enterprise call-center angle. Benchmark for scale, compliance, visual flow builder, and regulated-industry sales messaging. |

## Does ElevenLabs Have This?

Yes. Public docs show ElevenLabs ElevenAgents supports the core pieces needed for a Fonio OpenClaw style feature:

- Outbound Twilio call endpoint: `POST /v1/convai/twilio/outbound-call` with `agent_id`, `agent_phone_number_id`, `to_number`, dynamic variables, prompt overrides, and optional recording.
- Outbound SIP trunk endpoint: `POST /v1/convai/sip-trunk/outbound-call` with similar request structure.
- Batch calling endpoint: `POST /v1/convai/batch-calling/submit` with recipients, scheduling, phone number, concurrency limits, and per-recipient context.
- Conversation retrieval: `GET /v1/convai/conversations/:conversation_id` returns status, metadata, transcript, analysis, audio flags, and initiation data.
- Post-call webhooks: `post_call_transcription`, `post_call_audio`, and `call_initiation_failure` events with HMAC signature validation.
- Platform features: workflows, knowledge base/RAG, tools, transfer to number/SIP URI, voicemail detection, DTMF, Twilio personalization, analytics, privacy/retention, A/B tests, and automated tests.

## PoC Architecture

```text
Patient calls fonio to cancel an appointment
  -> fonio AI handles the inbound call and extracts variables
  -> fonio API request after the call posts to /webhooks/fonio
  -> OpenClaw validates slot + cancellation context
  -> OpenClaw scores the waitlist: treatment, time, day, urgency, wait time
  -> OpenClaw starts outbound recovery call to the best candidate
  -> YES: book slot + update waitlist + close job
  -> NO/no-answer/voicemail: advance to the next candidate
  -> Exhausted/edge case: escalate to human receptionist
```

This repository implements the recovery layer that fits naturally behind fonio's inbound assistant and post-call API request capability.

## What To Demo To CTO

1. Start the backend with `DEMO_MODE=true npm run dev`.
2. Open the Operator's Cockpit at `http://localhost:3000`.
3. Click **Trigger via fonio** to simulate an inbound fonio cancellation call.
4. Show the pipeline strip: fonio call → cancellation detected → waitlist scored → best match called.
5. Show the top candidate score breakdown and explain why they were selected.
6. Click **Booked** and show metrics updating to 100% refill and recovered revenue.

## Build Vs Buy Recommendation

Start with ElevenLabs or Vapi/Retell for infrastructure, but own the Fonio orchestration layer.

Use vendor APIs for:

- Real-time speech stack and turn-taking.
- Telephony bridge through Twilio/SIP.
- Initial transcripts, summaries, and recordings.
- Fast testing of call flows and voices.

Own inside Fonio:

- Consent, compliance, call policies, and audit log.
- Customer-facing UX for creating agents/campaigns.
- CRM/calendar/support integrations.
- Prompt templates and business-specific workflows.
- Data retention and customer controls.
- Provider abstraction, so Fonio can swap vendors or multi-home later.

## Risks And CTO Questions

- Compliance: outbound calling needs consent, opt-out, quiet hours, jurisdiction-specific TCPA/GDPR/ePrivacy handling, disclosure that AI is calling, and retention controls.
- Reliability: phone agents fail differently from chat agents; need retries, failure classification, live transfer, no-answer/voicemail handling, and observability.
- Vendor lock-in: use a provider adapter from day one. Store normalized call records and do not expose vendor IDs in product APIs unless needed.
- Unit economics: compare per-minute all-in pricing, telephony costs, LLM usage, storage, concurrency, and support burden.
- Quality: measure pickup rate, latency, interruption handling, goal completion, hallucinations, transfer success, and human escalation rate.

## Suggested 2-Week Path

Week 1:

- Create one ElevenLabs agent for a narrow use case: appointment qualification or inbound receptionist callback.
- Connect Twilio or SIP number.
- Wire this PoC to persistent storage and webhook signature verification.
- Add admin-only endpoint to launch one call at a time.

Week 2:

- Add call records UI or export.
- Add consent/quiet-hours/rate-limit checks.
- Add post-call summary fields and CRM/calendar action.
- Run 20 to 50 internal test calls and compare ElevenLabs against Retell/Vapi on latency, transcript quality, flow control, and cost.

## Bottom Line

ElevenLabs now has enough phone-agent infrastructure to build a fast Fonio PoC without access to an existing Fonio phone stack. Retell, Vapi, and Bland show this is an active competitor category, so Fonio should move quickly, but keep the architecture provider-agnostic.