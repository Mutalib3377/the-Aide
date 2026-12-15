import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import type { z } from "zod";

/** Models Lunga uses. The fast, cheap model does the high-volume reading; the strongest one writes. */
export const MODELS = {
  /** Triage and promise extraction: runs on every email. */
  triage: "claude-haiku-5-5",
  /** Drafting, minutes and chat (Sprint 4 onwards). */
  main: "claude-opus-5-5",
} as const;

export type StructuredRequest<T extends z.ZodType> = {
  model: string;
  /** Kept identical between calls so the API can cache it. */
  system: string;
  user: string;
  /** Pictures to read along with the text (a photo she took). Base64, with their type. */
  images?: { mediaType: "image/jpeg" | "image/png" | "image/webp"; data: string }[];
  schema: T;
  maxTokens: number;
  effort?: "low" | "medium" | "high";
};

/** Beta flag for server-side refusal fallbacks (used with the main model). */
export const FALLBACK_BETA = "server-side-fallback-2026-07-01";

/** What the rest of Lunga needs from a language model: a prompt in, typed JSON out. Tests swap in a fake. */
export interface Llm {
  structured<T extends z.ZodType>(req: StructuredRequest<T>): Promise<z.infer<T>>;
}

/** The model declined to answer. Not retried: the same input would be declined again. */
export class LlmRefused extends Error {
  constructor(public category: string | null) {
    super(`Model declined the request${category ? ` (${category})` : ""}`);
  }
}

/** The answer was cut off or did not match the schema. Worth a retry later. */
export class LlmBadOutput extends Error {}

/** The provider is rate-limiting us (common on free tiers). Nothing is wrong with the input: wait and try again later. */
export class LlmBusy extends Error {}

/**
 * The real implementation, using the Anthropic SDK with structured outputs.
 * Credentials come from ANTHROPIC_API_KEY unless a key is passed. The SDK
 * already retries rate limits and server errors (twice by default).
 */
export function createClaudeLlm(opts: { apiKey?: string; client?: Anthropic } = {}): Llm {
  const client = opts.client ?? new Anthropic(opts.apiKey ? { apiKey: opts.apiKey } : {});
  return {
    async structured(req) {
      const params = {
        model: req.model,
        max_tokens: req.maxTokens,
        system: [{ type: "text" as const, text: req.system, cache_control: { type: "ephemeral" as const } }],
        messages: [
          {
            role: "user" as const,
            content: req.images?.length
              ? [...req.images.map((im) => ({ type: "image" as const, source: { type: "base64" as const, media_type: im.mediaType, data: im.data } })), { type: "text" as const, text: req.user }]
              : req.user,
          },
        ],
        output_config: { format: zodOutputFormat(req.schema), effort: req.effort ?? "low" },
      };
      // The main model gets server-side fallbacks: if it declines, the API re-runs the
      // request on a fallback model chosen for the refusal category, inside the same call.
      const res =
        req.model === MODELS.main
          ? await client.beta.messages.parse({ ...params, betas: [FALLBACK_BETA], fallbacks: "default" })
          : await client.messages.parse(params);
      if (res.stop_reason === "refusal") throw new LlmRefused(res.stop_details?.category ?? null);
      if (res.stop_reason === "max_tokens") throw new LlmBadOutput("Answer was cut off (max_tokens)");
      if (res.parsed_output == null) throw new LlmBadOutput("Answer did not match the expected shape");
      return res.parsed_output;
    },
  };
}
