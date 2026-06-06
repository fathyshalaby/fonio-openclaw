/**
 * Fonio Public API provider for outbound calls.
 *
 * API reference: https://app.fonio.ai/api/docs
 *
 * OutboundCallPayloadDto:
 *   required: fromNumber (E.164), toNumber (E.164), context (object)
 *   optional: apiKey (can pass in header instead)
 *
 * Auth: Bearer <FONIO_API_KEY> in Authorization header.
 */

import { config } from "../config.js";
import type { OutboundCallRequest, OutboundCallResponse } from "../types.js";

export class FonioConfigurationError extends Error {
  constructor(missingKeys: string[]) {
    super(`Missing required fonio config: ${missingKeys.join(", ")}`);
    this.name = "FonioConfigurationError";
  }
}

export class FonioUpstreamError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly body: unknown
  ) {
    super(message);
    this.name = "FonioUpstreamError";
  }
}

export function getMissingFonioConfig(): string[] {
  const required: Array<[string, string | undefined]> = [
    ["FONIO_API_KEY", config.FONIO_API_KEY],
    ["FONIO_FROM_NUMBER", config.FONIO_FROM_NUMBER],
  ];
  return required.filter(([, v]) => !v).map(([k]) => k);
}

export function isFonioConfigured(): boolean {
  return config.DEMO_MODE || getMissingFonioConfig().length === 0;
}

type FonioOutboundResponse = {
  status: "success" | "error";
  message: string;
};

export class FonioProvider {
  async initiateOutboundCall(request: OutboundCallRequest): Promise<OutboundCallResponse> {
    const missing = getMissingFonioConfig();
    if (missing.length > 0) {
      throw new FonioConfigurationError(missing);
    }

    const url = `${config.FONIO_BASE_URL}/api/public/v1/outbound_call`;
    const body = {
      fromNumber: config.FONIO_FROM_NUMBER as string,
      toNumber: request.toNumber,
      // context keys are injected as variables into the assistant's conversation
      context: {
        ...(request.dynamicVariables ?? {}),
        ...(request.prompt ? { systemPromptOverride: request.prompt } : {}),
        ...(request.firstMessage ? { firstMessage: request.firstMessage } : {}),
      } as Record<string, unknown>,
    };

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.FONIO_API_KEY}`,
      },
      body: JSON.stringify(body),
    });

    const text = await response.text();
    let data: FonioOutboundResponse;
    try {
      data = JSON.parse(text) as FonioOutboundResponse;
    } catch {
      data = { status: "error", message: text };
    }

    if (!response.ok || data.status === "error") {
      throw new FonioUpstreamError(
        `fonio outbound call failed: ${data.message}`,
        response.status,
        data
      );
    }

    return {
      provider: "fonio" as const,
      conversationId: null,
      providerCallId: null,
      message: data.message,
      raw: data,
    };
  }
}
