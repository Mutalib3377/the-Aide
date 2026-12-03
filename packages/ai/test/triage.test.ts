import { describe, expect, it } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { buildTriagePrompt, parseDueDate, stripQuoted, trimBody, MAX_BODY_CHARS } from "../src/triage";
import { createClaudeLlm, LlmBadOutput, LlmRefused } from "../src/llm";
import { emailMemoryText } from "../src/memory";

describe("email cleanup", () => {
  it("drops quoted history and > lines", () => {
    expect(stripQuoted("Sounds good, Friday works.\n\nOn Tue, 1 Dec 2026 at 09:00, Femi Ade <femi@x.com> wrote:\n> Can we meet Friday?")).toBe("Sounds good, Friday works.");
    expect(stripQuoted("See below\n-----Original Message-----\nFrom: a")).toBe("See below");
    expect(stripQuoted("Keep this\n> quoted\nand this")).toBe("Keep this\nand this");
  });
  it("trims very long bodies and says so", () => {
    const t = trimBody("x".repeat(MAX_BODY_CHARS + 50));
    expect(t.length).toBeLessThan(MAX_BODY_CHARS + 60);
    expect(t).toContain("[... rest of email not shown]");
  });
});

describe("triage prompt", () => {
  it("includes today's date in her time zone and each email with its ref", () => {
    const p = buildTriagePrompt(
      [{ ref: "e1", from: "Femi <femi@x.com>", to: "amaka@aster.ng", subject: "SOW", receivedAt: new Date("2026-12-02T10:00:00Z"), body: "Please sign", sentByUser: false, repliedLater: true }],
      { now: new Date("2026-12-03T08:00:00Z"), timeZone: "Africa/Lagos", userName: "Amaka Obi", userEmail: "amaka@aster.ng" },
    );
    expect(p).toContain("Amaka Obi <amaka@aster.ng>");
    expect(p).toContain("(2026-12-03)");
    expect(p).toContain('<email ref="e1">');
    expect(p).toContain("She replied later: yes");
  });
  it("turns a due date into 5pm local, and ignores junk", () => {
    const midnightLagos = (d: string) => new Date(`${d}T00:00:00+01:00`);
    expect(parseDueDate("2026-12-11", midnightLagos)?.toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(parseDueDate("next Friday", midnightLagos)).toBeNull();
    expect(parseDueDate(null, midnightLagos)).toBeNull();
  });
  it("memory text says who, when and what", () => {
    const t = emailMemoryText({ fromName: "Femi Ade", fromAddress: "femi@x.com", toAddresses: ["amaka@aster.ng"], subject: "SOW", receivedAt: new Date("2026-12-02T10:00:00Z"), body: "Terms are 60 days", isFromUser: false });
    expect(t).toBe("2026-12-02: Femi Ade emailed amaka@aster.ng. Subject: SOW\nTerms are 60 days");
  });
});

describe("Claude client wrapper", () => {
  const fake = (res: Record<string, unknown>, seen: unknown[] = []) =>
    ({ messages: { parse: async (body: unknown) => (seen.push(body), res) } }) as unknown as Anthropic;
  const req = { model: "claude-haiku-5-5", system: "sys", user: "hi", schema: z.object({ ok: z.boolean() }), maxTokens: 100 };

  it("returns parsed output and sends a cacheable system prompt with low effort", async () => {
    const seen: any[] = [];
    const llm = createClaudeLlm({ client: fake({ stop_reason: "end_turn", parsed_output: { ok: true } } as never, seen) });
    expect(await llm.structured(req)).toEqual({ ok: true });
    expect(seen[0].system[0]).toMatchObject({ text: "sys", cache_control: { type: "ephemeral" } });
    expect(seen[0].output_config.effort).toBe("low");
    expect(seen[0].output_config.format.type).toBe("json_schema");
  });
  it("raises typed errors for refusals and cut-off answers", async () => {
    await expect(createClaudeLlm({ client: fake({ stop_reason: "refusal", stop_details: { type: "refusal", category: "cyber", explanation: null }, parsed_output: null } as never) }).structured(req)).rejects.toBeInstanceOf(LlmRefused);
    await expect(createClaudeLlm({ client: fake({ stop_reason: "max_tokens", parsed_output: null } as never) }).structured(req)).rejects.toBeInstanceOf(LlmBadOutput);
  });
});
