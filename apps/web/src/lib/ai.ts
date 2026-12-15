import "server-only";
import { aiConfigFromEnv, createChatModel, createLlm, type AiConfig } from "@aide/ai";
import { env } from "./env";

let cached: AiConfig | null | undefined;

/** The AI settings, or null when AI is off. */
export function aiConfig(): AiConfig | null {
  if (cached === undefined) cached = aiConfigFromEnv(env() as unknown as Record<string, string | undefined>);
  return cached;
}

export const aiReady = () => aiConfig() !== null;

/** The model for reading and drafting, or null when AI is off. */
export function llm() {
  const c = aiConfig();
  return c ? createLlm(c) : null;
}

export function chatModel() {
  const c = aiConfig();
  return c ? createChatModel(c) : null;
}

/** Shown where a feature needs AI and it isn't set up. */
export const AI_OFF = "Lunga's AI isn't set up yet. Add an AI key to the server's settings (see docs/ai-providers.md).";
