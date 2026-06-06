import { z } from "zod";

export const outboundCallSchema = z.object({
  toNumber: z.string().min(6),
  userId: z.string().optional(),
  firstMessage: z.string().optional(),
  prompt: z.string().optional(),
  language: z.string().optional(),
  dynamicVariables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])).optional(),
  callRecordingEnabled: z.boolean().optional(),
  ringingTimeoutSecs: z.number().int().positive().max(120).optional()
});