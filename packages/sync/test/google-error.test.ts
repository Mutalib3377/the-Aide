import { describe, expect, it } from "vitest";
import { GoogleApiError, createGoogleApi, explainGoogleError } from "../src/google-api";

const body = (error: unknown) => JSON.stringify({ error });

describe("explainGoogleError", () => {
  it("names a switched-off API", () => {
    const b = body({ code: 403, status: "PERMISSION_DENIED", message: "Gmail API has not been used in project 123 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] });
    expect(explainGoogleError(403, b)).toContain("Gmail API is switched off");
    const c = body({ message: "Google Calendar API has not been used in project 9 before or it is disabled.", errors: [{ reason: "accessNotConfigured" }] });
    expect(explainGoogleError(403, c)).toContain("Google Calendar API is switched off");
  });
  it("spots a missing permission", () => {
    const b = body({ message: "Request had insufficient authentication scopes.", details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] });
    expect(explainGoogleError(403, b)).toContain("tick every box");
  });
  it("passes other 403 messages through, and ignores bodies it can't read", () => {
    expect(explainGoogleError(403, body({ message: "Something else" }))).toBe(": Something else");
    expect(explainGoogleError(403, "<html>")).toBe("");
    expect(explainGoogleError(500, body({ message: "Backend error" }))).toBe("");
    expect(explainGoogleError(400, body({ message: "Invalid id value" }))).toBe(": Invalid id value");
  });
  it("goes into the error message", () => {
    const e = new GoogleApiError(403, "https://gmail.googleapis.com/gmail/v1/users/me/profile?x=1", body({ details: [{ reason: "SERVICE_DISABLED" }], message: "Gmail API has not been used" }));
    expect(e.message).toMatch(/^Google API 403 for https:\/\/gmail.googleapis.com\/gmail\/v1\/users\/me\/profile: Gmail API is switched off/);
  });
});

describe("slowing down for Google", () => {
  const quota = JSON.stringify({ error: { code: 403, message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user' of service 'gmail.googleapis.com'", errors: [{ reason: "rateLimitExceeded" }] } });
  const reply = (status: number, text: string) => new Response(text, { status });

  it("explains a quota error", () => {
    expect(explainGoogleError(403, quota)).toContain("carries on by itself");
  });

  it("waits and retries when Google says slow down, then succeeds", async () => {
    const waits: number[] = [];
    let calls = 0;
    const api = createGoogleApi({
      getToken: async () => "t",
      sleep: async (ms) => { waits.push(ms); },
      fetchImpl: (async () => (++calls < 3 ? reply(403, quota) : reply(200, '{"ok":1}'))) as typeof fetch,
    });
    await expect(api.get("https://gmail.googleapis.com/x")).resolves.toEqual({ ok: 1 });
    expect(calls).toBe(3);
    expect(waits[0]).toBeGreaterThanOrEqual(15000);
    expect(waits[1]).toBeGreaterThanOrEqual(30000);
  });

  it("gives up after a few slow-downs and says why", async () => {
    const api = createGoogleApi({ getToken: async () => "t", sleep: async () => {}, maxRateLimitRetries: 2, fetchImpl: (async () => reply(403, quota)) as typeof fetch });
    await expect(api.get("https://gmail.googleapis.com/gmail/v1/users/me/profile")).rejects.toThrow(/limiting how fast/);
  });

  it("does not retry other 403s", async () => {
    let calls = 0;
    const api = createGoogleApi({ getToken: async () => "t", sleep: async () => {}, fetchImpl: (async () => (calls++, reply(403, JSON.stringify({ error: { message: "Forbidden" } })))) as typeof fetch });
    await expect(api.get("https://x")).rejects.toThrow(/Forbidden/);
    expect(calls).toBe(1);
  });

  it("spaces requests out", async () => {
    const waits: number[] = [];
    const api = createGoogleApi({ getToken: async () => "t", minIntervalMs: 50, sleep: async (ms) => { waits.push(ms); }, fetchImpl: (async () => reply(200, "{}")) as typeof fetch });
    await Promise.all([api.get("https://x/1"), api.get("https://x/2"), api.get("https://x/3")]);
    expect(waits.length).toBe(2);
    expect(Math.max(...waits)).toBeGreaterThan(50);
  });

  it("retries a read that got no answer", async () => {
    let calls = 0;
    const api = createGoogleApi({
      getToken: async () => "t",
      sleep: async () => {},
      fetchImpl: (async () => {
        if (++calls === 1) throw new DOMException("The operation was aborted due to timeout", "TimeoutError");
        return reply(200, '{"ok":2}');
      }) as typeof fetch,
    });
    await expect(api.get("https://x")).resolves.toEqual({ ok: 2 });
    expect(calls).toBe(2);
  });

  it("does not repeat a send that got no answer", async () => {
    let calls = 0;
    const api = createGoogleApi({ getToken: async () => "t", sleep: async () => {}, fetchImpl: (async () => { calls++; throw new Error("socket hang up"); }) as typeof fetch });
    await expect(api.post("https://x", {})).rejects.toThrow("socket hang up");
    expect(calls).toBe(1);
  });
});
