import { z } from "zod";
import type { ChatModel } from "./agent";
import { LlmBadOutput, LlmBusy, LlmRefused, MODELS, type Llm } from "./llm";

/**
 * Talks to any provider that speaks the OpenAI "chat completions" format: Google Gemini, Groq, xAI (Grok),
 * DeepSeek, OpenRouter, OpenAI, or a model on your own machine (Ollama). Lets Lunga run on a cheaper or free
 * model and switch back to Claude by changing settings, not code.
 *
 * Uses plain fetch, so it adds no dependencies.
 */
export type OpenAiCompatOptions = {
  /** e.g. https://generativelanguage.googleapis.com/v1beta/openai */
  baseUrl: string;
  /** Empty for a local model that needs none. */
  apiKey?: string;
  /** The model for drafting, minutes and chat. */
  model: string;
  /** The model for sorting email (runs most often). Defaults to `model`. */
  fastModel?: string;
  /** Most tokens to ask for in one answer. Many providers reject Claude-sized limits. */
  maxOutputTokens?: number;
  fetchImpl?: typeof fetch;
  /** Waits between retries; tests pass a no-op. */
  sleep?: (ms: number) => Promise<void>;
};

/** An HTTP error from the provider. The chat loop doesn't retry these (same as Anthropic API errors). */
export class ProviderHttpError extends Error {
  constructor(
    public status: number,
    body: string,
  ) {
    super(`AI provider error ${status}: ${body.slice(0, 300)}`);
  }
}

type Msg =
  | { role: "system" | "user"; content: string | Part[] }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
type Part = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } };
type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };

const jsonSchema = (schema: z.ZodType) => {
  const { $schema: _drop, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
};

/** Pulls the JSON out of an answer, allowing for a ```json fence or a sentence around it. */
export function extractJson(text: string): unknown {
  const t = text.trim();
  const fenced = t.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1]!.trim() : t;
  try {
    return JSON.parse(body);
  } catch {
    const a = body.indexOf("{");
    const b = body.lastIndexOf("}");
    if (a >= 0 && b > a) return JSON.parse(body.slice(a, b + 1));
    throw new LlmBadOutput("Answer was not JSON");
  }
}

function client(o: OpenAiCompatOptions) {
  const doFetch = o.fetchImpl ?? fetch;
  const sleep = o.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const url = `${o.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const headers = { "content-type": "application/json", ...(o.apiKey ? { authorization: `Bearer ${o.apiKey}` } : {}) };

  /** POSTs with two retries on rate limits and server errors. A rate limit that outlasts them becomes LlmBusy. */
  return async function post(body: Record<string, unknown>): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(url, { method: "POST", headers, body: JSON.stringify(body) });
      if (res.ok) return res;
      const text = await res.text().catch(() => "");
      const retryable = res.status === 429 || res.status >= 500;
      if (!retryable) throw new ProviderHttpError(res.status, text);
      if (attempt >= 2) {
        if (res.status === 429) throw new LlmBusy(`AI provider is rate-limiting (429): ${text.slice(0, 200)}`);
        throw new ProviderHttpError(res.status, text);
      }
      const after = Number(res.headers.get("retry-after"));
      await sleep(Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 20_000) : 1000 * 2 ** attempt);
    }
  };
}

export function createOpenAiCompatLlm(o: OpenAiCompatOptions): Llm {
  const post = client(o);
  const cap = o.maxOutputTokens ?? 8192;
  // Not every provider accepts a JSON schema. If one refuses, ask for plain JSON (with the schema in the prompt) from then on.
  let schemaMode: "json_schema" | "json_object" = "json_schema";

  return {
    async structured(req) {
      const model = req.model === MODELS.main ? o.model : (o.fastModel ?? o.model);
      const schema = jsonSchema(req.schema);
      const userContent: string | Part[] = req.images?.length
        ? [...req.images.map((im) => ({ type: "image_url" as const, image_url: { url: `data:${im.mediaType};base64,${im.data}` } })), { type: "text" as const, text: req.user }]
        : req.user;

      const call = (mode: typeof schemaMode) => {
        const system =
          mode === "json_schema"
            ? req.system
            : `${req.system}\n\nReply with one JSON object only, no other text, matching this JSON Schema:\n${JSON.stringify(schema)}`;
        return post({
          model,
          max_tokens: Math.min(req.maxTokens, cap),
          messages: [
            { role: "system", content: system },
            { role: "user", content: userContent },
          ] satisfies Msg[],
          response_format: mode === "json_schema" ? { type: "json_schema", json_schema: { name: "answer", schema } } : { type: "json_object" },
        });
      };

      let res: Response;
      try {
        res = await call(schemaMode);
      } catch (e) {
        if (!(e instanceof ProviderHttpError) || e.status !== 400 || schemaMode !== "json_schema") throw e;
        schemaMode = "json_object";
        res = await call(schemaMode);
      }

      const data = (await res.json()) as { choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] };
      const choice = data.choices?.[0];
      if (!choice) throw new LlmBadOutput("Provider returned no answer");
      if (choice.finish_reason === "content_filter" || choice.message?.refusal) throw new LlmRefused(choice.finish_reason === "content_filter" ? "content_filter" : null);
      if (choice.finish_reason === "length") throw new LlmBadOutput("Answer was cut off (max_tokens)");
      const parsed = req.schema.safeParse(extractJson(choice.message?.content ?? ""));
      if (!parsed.success) throw new LlmBadOutput("Answer did not match the expected shape");
      return parsed.data;
    },
  };
}

type Block = { type: string; text?: string; id?: string; name?: string; input?: unknown; tool_use_id?: string; content?: unknown; is_error?: boolean };

const textOf = (c: unknown): string =>
  typeof c === "string" ? c : Array.isArray(c) ? (c as Block[]).filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n") : "";

/** Turns the chat loop's messages (Anthropic's shape, which is how they're stored) into the OpenAI shape. */
export function toOpenAiMessages(system: unknown, messages: { role: string; content: unknown }[]): Msg[] {
  const out: Msg[] = [{ role: "system", content: textOf(system) }];
  for (const m of messages) {
    const blocks: Block[] = typeof m.content === "string" ? [{ type: "text", text: m.content }] : ((m.content as Block[]) ?? []);
    if (m.role === "assistant") {
      const text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("");
      const calls = blocks
        .filter((b) => b.type === "tool_use")
        .map((b) => ({ id: b.id!, type: "function" as const, function: { name: b.name!, arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: "assistant", content: text || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    // Tool results become "tool" messages; any text she wrote goes after them.
    for (const b of blocks.filter((b) => b.type === "tool_result")) {
      const body = textOf(b.content) || (typeof b.content === "string" ? b.content : "");
      out.push({ role: "tool", tool_call_id: b.tool_use_id!, content: b.is_error ? `ERROR: ${body}` : body });
    }
    const text = blocks.filter((b) => b.type === "text").map((b) => b.text ?? "").join("\n");
    if (text) out.push({ role: "user", content: text });
  }
  return out;
}

/**
 * The chat model for Ask Lunga. Takes and returns Anthropic-shaped messages, so the chat loop and the stored
 * conversations stay the same whichever provider runs them.
 */
export function createOpenAiCompatChatModel(o: OpenAiCompatOptions): ChatModel {
  const post = client(o);
  const cap = o.maxOutputTokens ?? 8192;
  return async (params, onText) => {
    const tools = (params.tools ?? []).map((t) => {
      const tool = t as { name: string; description?: string; input_schema?: unknown };
      return { type: "function", function: { name: tool.name, description: tool.description ?? "", parameters: tool.input_schema ?? { type: "object" } } };
    });
    const res = await post({
      model: o.model,
      max_tokens: Math.min(params.max_tokens, cap),
      messages: toOpenAiMessages(params.system, params.messages as { role: string; content: unknown }[]),
      ...(tools.length ? { tools } : {}),
      stream: true,
    });

    let text = "";
    let finish: string | null = null;
    const calls: { id: string; name: string; args: string }[] = [];
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line.startsWith("data:")) continue;
        const payload = line.slice(5).trim();
        if (payload === "[DONE]") continue;
        let chunk: { choices?: { delta?: { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] }; finish_reason?: string | null }[] };
        try {
          chunk = JSON.parse(payload);
        } catch {
          continue;
        }
        const c = chunk.choices?.[0];
        if (!c) continue;
        if (c.delta?.content) {
          text += c.delta.content;
          onText(c.delta.content);
        }
        for (const tc of c.delta?.tool_calls ?? []) {
          const i = tc.index ?? calls.length;
          const slot = (calls[i] ??= { id: "", name: "", args: "" });
          if (tc.id) slot.id = tc.id;
          if (tc.function?.name) slot.name += tc.function.name;
          if (tc.function?.arguments) slot.args += tc.function.arguments;
        }
        if (c.finish_reason) finish = c.finish_reason;
      }
    }

    const content: Block[] = [];
    if (text) content.push({ type: "text", text });
    for (const [n, c] of calls.filter(Boolean).entries()) {
      let input: unknown;
      try {
        input = c.args.trim() ? JSON.parse(c.args) : {};
      } catch {
        // Unreadable tool input: the chat loop retries the step.
        throw new LlmBadOutput(`Tool input for ${c.name} was not valid JSON`);
      }
      content.push({ type: "tool_use", id: c.id || `call_${n}`, name: c.name, input });
    }
    const stop_reason =
      finish === "content_filter" ? "refusal" : finish === "length" ? "max_tokens" : content.some((b) => b.type === "tool_use") ? "tool_use" : "end_turn";
    return { id: `msg_${Date.now()}`, type: "message", role: "assistant", model: o.model, content, stop_reason, stop_sequence: null, usage: { input_tokens: 0, output_tokens: 0 } } as unknown as Awaited<ReturnType<ChatModel>>;
  };
}
