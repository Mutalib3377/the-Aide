import { describe, expect, it } from "vitest";
import { signSession, verifySession } from "../src/lib/session";

const secret = "x".repeat(40);
describe("session cookie", () => {
  it("round-trips a user id", async () => {
    const t = await signSession("6f1c0d1e-0000-4000-8000-000000000001", secret);
    expect(await verifySession(t, secret)).toBe("6f1c0d1e-0000-4000-8000-000000000001");
  });
  it("rejects a wrong secret, a tampered token and nothing", async () => {
    const t = await signSession("u1", secret);
    expect(await verifySession(t, "y".repeat(40))).toBeNull();
    expect(await verifySession(t.slice(0, -2) + "aa", secret)).toBeNull();
    expect(await verifySession(undefined, secret)).toBeNull();
  });
  it("rejects an expired token", async () => {
    const t = await signSession("u1", secret, new Date(Date.now() - 31 * 86400000));
    expect(await verifySession(t, secret)).toBeNull();
  });
});
