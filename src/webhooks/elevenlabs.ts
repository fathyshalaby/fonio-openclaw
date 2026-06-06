import { config } from "../config.js";

export async function parseElevenLabsWebhook(rawBody: string, signature: string | undefined): Promise<Record<string, unknown>> {
  if (!config.ELEVENLABS_WEBHOOK_SECRET) {
    return JSON.parse(rawBody) as Record<string, unknown>;
  }

  const module = await import("@elevenlabs/elevenlabs-js");
  const Client = module.ElevenLabsClient as unknown as new (args?: Record<string, unknown>) => {
    webhooks?: {
      constructEvent?: (payload: string, signature: string | undefined, secret: string) => Promise<Record<string, unknown>>;
    };
  };
  const client = new Client({ apiKey: config.ELEVENLABS_API_KEY });
  const constructEvent = client.webhooks?.constructEvent;

  if (!constructEvent) {
    throw new Error("ElevenLabs webhook verification helper is unavailable in the installed SDK version.");
  }

  return constructEvent(rawBody, signature, config.ELEVENLABS_WEBHOOK_SECRET);
}