import { describe, expect, it } from "vitest";
import { z } from "zod";
import { aiConfigFromEnv, createOpenAiCompatChatModel, createOpenAiCompatLlm, LlmBadOutput, LlmBusy, LlmRefused, MODELS, toOpenAiMessages } from "../src";

type Call = { url: string; body: Record<string, unknown>; headers: Record<string, string> };

/** A fake provider: answers each request with the next reply. */
function fake(replies: (Response | (() => Response))[]) {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers as Record<string, string> });
    const r = replies.shift();
    if (!r) throw new Error("no more replies");
    return typeof r === "function" ? r() : r;
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}
const answer = (content: string, finish = "stop") => new Response(JSON.stringify({ choices: [{ finish_reason: finish, message: { content } }] }), { status: 200 });
const opts = { baseUrl: "https://ai.test/v1/", apiKey: "k", model: "big", fastModel: "small", sleep: async () => {} };
const schema = z.object({ label: z.enum(["urgent", "fyi"]), why: z.string() });
const req = (model: string = MODELS.triage) => ({ model, system: "sort it", user: "an email", schema, maxTokens: 64000 });

describe("OpenAI-compatible model", () => {
  it("asks for a JSON schema, picks the fast or main model, and caps the answer length", async () => {
    const f = fake([answer('{"label":"urgent","why":"deadline"}'), answer('```json\n{"label":"fyi","why":"x"}\n```')]);
    const llm = createOpenAiCompatLlm({ ...opts, fetchImpl: f.fetchImpl });
    expect(await llm.structured(req())).toEqual({ label: "urgent", why: "deadline" });
    expect(await llm.structured(req(MODELS.main))).toEqual({ label: "fyi", why: "x" });
    expect(f.calls[0]!.url).toBe("https://ai.test/v1/chat/completions");
    expect(f.calls[0]!.headers.authorization).toBe("Bearer k");
    expect(f.calls[0]!.body.model).toBe("small");
    expect(f.calls[1]!.body.model).toBe("big");
    expect(f.calls[0]!.body.max_tokens).toBe(8192);
    expect((f.calls[0]!.body.response_format as { type: string }).type).toBe("json_schema");
  });

  it("falls back to plain JSON with the schema in the prompt when the provider refuses schemas, and remembers", async () => {
    const f = fake([new Response("response_format json_schema not supported", { status: 400 }), answer('{"label":"fyi","why":"ok"}'), answer('{"label":"fyi","why":"again"}')]);
    const llm = createOpenAiCompatLlm({ ...opts, fetchImpl: f.fetchImpl });
    expect(await llm.structured(req())).toEqual({ label: "fyi", why: "ok" });
    await llm.structured(req());
    expect((f.calls[1]!.body.response_format as { type: string }).type).toBe("json_object");
    expect(JSON.stringify(f.calls[1]!.body.messages)).toContain("JSON Schema");
    expect(f.calls).toHaveLength(3);
  });

  it("retries rate limits, then reports them as busy (not the email's fault)", async () => {
    const busy = () => new Response("slow down", { status: 429 });
    const ok = fake([busy, answer('{"label":"fyi","why":"x"}')]);
    expect(await createOpenAiCompatLlm({ ...opts, fetchImpl: ok.fetchImpl }).structured(req())).toEqual({ label: "fyi", why: "x" });
    const never = fake([busy, busy, busy]);
    await expect(createOpenAiCompatLlm({ ...opts, fetchImpl: never.fetchImpl }).structured(req())).rejects.toBeInstanceOf(LlmBusy);
  });

  it("maps refusals, cut-off answers and wrong shapes to Lunga's errors", async () => {
    const f = fake([answer("", "content_filter"), answer('{"label":"urg', "length"), answer('{"label":"maybe","why":"x"}')]);
    const llm = createOpenAiCompatLlm({ ...opts, fetchImpl: f.fetchImpl });
    await expect(llm.structured(req())).rejects.toBeInstanceOf(LlmRefused);
    await expect(llm.structured(req())).rejects.toBeInstanceOf(LlmBadOutput);
    await expect(llm.structured(req())).rejects.toBeInstanceOf(LlmBadOutput);
  });

  it("sends pictures as data URLs", async () => {
    const f = fake([answer('{"label":"fyi","why":"x"}')]);
    await createOpenAiCompatLlm({ ...opts, fetchImpl: f.fetchImpl }).structured({ ...req(), images: [{ mediaType: "image/png", data: "AAAA" }] });
    expect(JSON.stringify(f.calls[0]!.body.messages)).toContain("data:image/png;base64,AAAA");
  });
});

describe("chat over an OpenAI-compatible provider", () => {
  it("translates stored messages, including tool calls and results", () => {
    const out = toOpenAiMessages([{ type: "text", text: "be Lunga" }], [
      { role: "user", content: [{ type: "text", text: "what do I owe Femi?" }] },
      { role: "assistant", content: [{ type: "thinking", thinking: "..." }, { type: "text", text: "Checking." }, { type: "tool_use", id: "t1", name: "list_promises", input: { who: "Femi" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: '[{"title":"SOW"}]' }] },
    ]);
    expect(out).toEqual([
      { role: "system", content: "be Lunga" },
      { role: "user", content: "what do I owe Femi?" },
      { role: "assistant", content: "Checking.", tool_calls: [{ id: "t1", type: "function", function: { name: "list_promises", arguments: '{"who":"Femi"}' } }] },
      { role: "tool", tool_call_id: "t1", content: '[{"title":"SOW"}]' },
    ]);
  });

  it("streams text and assembles tool calls into the shape the chat loop expects", async () => {
    const sse = (chunks: unknown[]) =>
      new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200, headers: { "content-type": "text/event-stream" } });
    const f = fake([
      sse([
        { choices: [{ delta: { content: "Let me " } }] },
        { choices: [{ delta: { content: "look." } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "list_promises", arguments: '{"wh' } }] } }] },
        { choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: 'o":"Femi"}' } }] }, finish_reason: "tool_calls" }] },
      ]),
    ]);
    const model = createOpenAiCompatChatModel({ ...opts, fetchImpl: f.fetchImpl });
    const seen: string[] = [];
    const msg = await model(
      { model: MODELS.main, max_tokens: 64000, system: [{ type: "text", text: "be Lunga" }], messages: [{ role: "user", content: "hi" }], tools: [{ name: "list_promises", description: "d", input_schema: { type: "object" } }] },
      (d) => seen.push(d),
    );
    expect(seen.join("")).toBe("Let me look.");
    expect(msg.stop_reason).toBe("tool_use");
    expect(msg.content).toEqual([{ type: "text", text: "Let me look." }, { type: "tool_use", id: "c1", name: "list_promises", input: { who: "Femi" } }]);
    expect(f.calls[0]!.body.model).toBe("big");
    expect(f.calls[0]!.body.stream).toBe(true);
  });
});

describe("choosing the provider from settings", () => {
  it("keeps the old Claude setting working and turns AI off when nothing is set", () => {
    expect(aiConfigFromEnv({})).toBeNull();
    expect(aiConfigFromEnv({ ANTHROPIC_API_KEY: "a" })).toMatchObject({ provider: "claude", apiKey: "a" });
  });
  it("fills in a known provider's address and needs a model name", () => {
    expect(aiConfigFromEnv({ AI_PROVIDER: "gemini", AI_API_KEY: "g", AI_MODEL: "m", AI_MODEL_FAST: "f" })).toMatchObject({
      provider: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
      model: "m",
      fastModel: "f",
    });
    expect(() => aiConfigFromEnv({ AI_PROVIDER: "groq", AI_API_KEY: "g" })).toThrow(/AI_MODEL/);
    expect(() => aiConfigFromEnv({ AI_PROVIDER: "nope" })).toThrow(/isn't one Lunga knows/);
    expect(aiConfigFromEnv({ AI_PROVIDER: "xai", AI_MODEL: "m" })).toBeNull();
  });
});
