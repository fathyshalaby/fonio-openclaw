import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  // ElevenLabs (voice calls)
  ELEVENLABS_API_KEY: z.string().optional(),
  ELEVENLABS_AGENT_ID: z.string().optional(),
  ELEVENLABS_AGENT_PHONE_NUMBER_ID: z.string().optional(),
  ELEVENLABS_TELEPHONY_PROVIDER: z.enum(["twilio", "sip"]).default("twilio"),
  ELEVENLABS_BASE_URL: z.string().url().default("https://api.elevenlabs.io"),
  ELEVENLABS_WEBHOOK_SECRET: z.string().optional(),
  // fonio outbound calls (Public API — https://app.fonio.ai/api/docs)
  FONIO_API_KEY: z.string().optional(),
  FONIO_BASE_URL: z.string().url().default("https://app.fonio.ai"),
  // ID of the fonio assistant — informational only (assistant is tied to fromNumber in fonio)
  FONIO_AGENT_ID: z.string().optional(),
  // Phone number (E.164) registered in fonio to place outbound calls from
  FONIO_FROM_NUMBER: z.string().optional(),
  // HMAC secret for verifying inbound fonio webhooks
  FONIO_WEBHOOK_SECRET: z.string().optional(),
  // OpenAI (optional — powers prompt enhancement in Agent Studio)
  OPENAI_API_KEY: z.string().optional(),
  // When true, no real calls are made — perfect for demo / judging
  DEMO_MODE: z.preprocess(v => (v === "true" || v === true), z.boolean()).default(false),
});

export const config = envSchema.parse(process.env);

export function getMissingElevenLabsConfig(): string[] {
  const required: Array<[string, string | undefined]> = [
    ["ELEVENLABS_API_KEY", config.ELEVENLABS_API_KEY],
    ["ELEVENLABS_AGENT_ID", config.ELEVENLABS_AGENT_ID],
    ["ELEVENLABS_AGENT_PHONE_NUMBER_ID", config.ELEVENLABS_AGENT_PHONE_NUMBER_ID]
  ];
  return required.filter(([, value]) => !value).map(([key]) => key);
}

export function isCallConfigured(): boolean {
  return config.DEMO_MODE || getMissingElevenLabsConfig().length === 0;
}