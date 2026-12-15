import { createClaudeChatModel, type ChatModel } from "./agent";
import { createClaudeLlm, type Llm } from "./llm";
import { createOpenAiCompatChatModel, createOpenAiCompatLlm } from "./openai-compat";

/**
 * Which AI service runs Lunga, chosen in settings, not code:
 *
 *   AI_PROVIDER   claude (default) | gemini | groq | xai | deepseek | openrouter | openai | ollama | custom
 *   AI_API_KEY    the provider's key (for claude, ANTHROPIC_API_KEY works too)
 *   AI_MODEL      the model for drafting, minutes and chat (required for anything but claude)
 *   AI_MODEL_FAST optional cheaper model for sorting email
 *   AI_BASE_URL   only for custom (or to override a provider's address)
 *
 * With nothing set, AI is off and Lunga still syncs, lists and reminds.
 */
export const PROVIDERS = {
  claude: { label: "Claude (Anthropic)", baseUrl: "" },
  gemini: { label: "Google Gemini", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  xai: { label: "xAI Grok", baseUrl: "https://api.x.ai/v1" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1" },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  openai: { label: "OpenAI", baseUrl: "https://api.openai.com/v1" },
  ollama: { label: "Ollama (your own machine)", baseUrl: "http://localhost:11434/v1" },
  custom: { label: "Custom", baseUrl: "" },
} as const;
export type ProviderName = keyof typeof PROVIDERS;

export type AiConfig =
  | { provider: "claude"; label: string; apiKey: string }
  | { provider: Exclude<ProviderName, "claude">; label: string; apiKey: string; baseUrl: string; model: string; fastModel?: string; maxOutputTokens?: number };

type EnvLike = Record<string, string | undefined>;

/** Reads the AI settings. Returns null when AI is off; throws a plain-English error when they're half filled in. */
export function aiConfigFromEnv(env: EnvLike): AiConfig | null {
  const raw = (env.AI_PROVIDER ?? "").trim().toLowerCase();
  const provider = (raw || "claude") as ProviderName;
  if (!(provider in PROVIDERS)) throw new Error(`AI_PROVIDER "${raw}" isn't one Lunga knows. Use one of: ${Object.keys(PROVIDERS).join(", ")}.`);
  const label = PROVIDERS[provider].label;

  if (provider === "claude") {
    const apiKey = env.AI_API_KEY || env.ANTHROPIC_API_KEY;
    return apiKey ? { provider, label, apiKey } : null;
  }
  const apiKey = env.AI_API_KEY ?? "";
  if (!apiKey && provider !== "ollama" && provider !== "custom") return null;
  const baseUrl = env.AI_BASE_URL || PROVIDERS[provider].baseUrl;
  if (!baseUrl) throw new Error("AI_PROVIDER=custom needs AI_BASE_URL (the address that ends in /v1).");
  const model = env.AI_MODEL?.trim();
  if (!model) throw new Error(`AI_PROVIDER=${provider} needs AI_MODEL: the name of the model to use (see docs/ai-providers.md).`);
  const max = Number(env.AI_MAX_OUTPUT_TOKENS);
  return {
    provider,
    label,
    apiKey,
    baseUrl,
    model,
    ...(env.AI_MODEL_FAST?.trim() ? { fastModel: env.AI_MODEL_FAST.trim() } : {}),
    ...(Number.isFinite(max) && max > 0 ? { maxOutputTokens: max } : {}),
  };
}

export function createLlm(cfg: AiConfig): Llm {
  return cfg.provider === "claude" ? createClaudeLlm({ apiKey: cfg.apiKey }) : createOpenAiCompatLlm(cfg);
}

export function createChatModel(cfg: AiConfig): ChatModel {
  return cfg.provider === "claude" ? createClaudeChatModel({ apiKey: cfg.apiKey }) : createOpenAiCompatChatModel(cfg);
}
