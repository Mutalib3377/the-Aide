import { describe, expect, it, vi } from "vitest";
import { createReporter, maskEmails } from "./monitor";

describe("error reporter", () => {
  it("masks addresses and throttles alerts per place", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const sent: any[] = [];
    let t = 0;
    const report = createReporter({ service: "worker", webhookUrl: "https://hooks.example/x", now: () => t, fetchImpl: (async (_u: string, init: RequestInit) => (sent.push(JSON.parse(String(init.body))), new Response())) as typeof fetch });
    report("sync", new Error("token refresh failed for femi@northwind.com"), { userId: "u1", skipped: undefined });
    report("sync", new Error("again"));
    report("brief", new Error("other place"));
    t += 11 * 60_000;
    report("sync", new Error("later"));
    expect(sent.map((s) => s.text)).toEqual([
      "Lunga worker error in sync: token refresh failed for f***@northwind.com (userId=u1)",
      "Lunga worker error in brief: other place",
      "Lunga worker error in sync: later",
    ]);
    expect(maskEmails("a.b@c.io and x@y.com")).toBe("a***@c.io and x***@y.com");
  });
  it("only logs when no webhook is set", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    createReporter({ service: "web" })("chat", "boom");
    expect(JSON.parse(log.mock.calls.at(-1)![0] as string)).toMatchObject({ level: "error", service: "web", where: "chat", message: "boom" });
  });
});
