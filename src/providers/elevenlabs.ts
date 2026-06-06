import { config, getMissingElevenLabsConfig } from "../config.js";
import type { OutboundCallRequest, OutboundCallResponse, TelephonyProvider } from "../types.js";

type ElevenLabsOutboundResponse = {
  success?: boolean;
  message?: string;
  conversation_id?: string | null;
  callSid?: string | null;
  sip_call_id?: string | null;
};

export class ConfigurationError extends Error {
  constructor(missingKeys: string[]) {
    super(`Missing required ElevenLabs config: ${missingKeys.join(", ")}`);
    this.name = "ConfigurationError";
  }
}

export class UpstreamProviderError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown
  ) {
    super(message);
    this.name = "UpstreamProviderError";
  }
}

export class ElevenLabsProvider {
  async initiateOutboundCall(request: OutboundCallRequest): Promise<OutboundCallResponse> {
    const missingConfig = getMissingElevenLabsConfig();
    if (missingConfig.length > 0) {
      throw new ConfigurationError(missingConfig);
    }

    const telephonyProvider = config.ELEVENLABS_TELEPHONY_PROVIDER;
    const endpoint = telephonyProvider === "twilio" ? "/v1/convai/twilio/outbound-call" : "/v1/convai/sip-trunk/outbound-call";
    const response = await fetch(`${config.ELEVENLABS_BASE_URL}${endpoint}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "xi-api-key": config.ELEVENLABS_API_KEY as string
      },
      body: JSON.stringify(this.buildOutboundPayload(request, telephonyProvider))
    });

    const text = await response.text();
    const body = parseJson(text);

    if (!response.ok) {
      throw new UpstreamProviderError("ElevenLabs outbound call request failed", response.status, body);
    }

    const data = body as ElevenLabsOutboundResponse;
    return {
      provider: "elevenlabs" as const,
      conversationId: data.conversation_id ?? null,
      providerCallId: data.callSid ?? data.sip_call_id ?? null,
      message: data.message ?? "Outbound call initiated",
      raw: data
    };
  }

  private buildOutboundPayload(request: OutboundCallRequest, provider: "twilio" | "sip"): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      agent_id: config.ELEVENLABS_AGENT_ID,
      agent_phone_number_id: config.ELEVENLABS_AGENT_PHONE_NUMBER_ID,
      to_number: request.toNumber,
      conversation_initiation_client_data: {
        user_id: request.userId,
        dynamic_variables: request.dynamicVariables ?? {},
        conversation_config_override: {
          agent: {
            first_message: request.firstMessage,
            language: request.language,
            prompt: request.prompt
              ? {
                  prompt: request.prompt
                }
              : undefined
          }
        }
      },
      telephony_call_config: {
        ringing_timeout_secs: request.ringingTimeoutSecs ?? 45
      }
    };

    if (provider === "twilio") {
      payload.call_recording_enabled = request.callRecordingEnabled ?? false;
    }

    return payload;
  }
}

function parseJson(text: string): unknown {
  if (!text) {
    return null;
  }

  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}