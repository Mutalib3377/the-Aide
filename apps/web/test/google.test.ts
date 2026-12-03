import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { buildAuthUrl, CONNECT_SCOPES, missingScopes, newOAuthState } from "../src/lib/google";

describe("Google OAuth URL", () => {
  it("asks only for identity when signing in", () => {
    const u = new URL(buildAuthUrl({ clientId: "cid", redirectUri: "http://localhost:3000/cb", intent: "login", state: "s", challenge: "c" }));
    expect(u.searchParams.get("scope")).toBe("openid email profile");
    expect(u.searchParams.get("access_type")).toBeNull();
    expect(u.searchParams.get("code_challenge_method")).toBe("S256");
  });
  it("asks for read-only Gmail and Calendar with offline access when connecting", () => {
    const u = new URL(buildAuthUrl({ clientId: "cid", redirectUri: "r", intent: "connect", state: "s", challenge: "c" }));
    expect(u.searchParams.get("scope")).toContain("gmail.readonly");
    expect(u.searchParams.get("scope")).toContain("calendar.readonly");
    expect(u.searchParams.get("scope")).not.toContain("gmail.send");
    expect(u.searchParams.get("access_type")).toBe("offline");
    expect(u.searchParams.get("prompt")).toBe("consent");
  });
  it("makes a valid PKCE pair", () => {
    const { verifier, challenge, state } = newOAuthState();
    expect(createHash("sha256").update(verifier).digest("base64url")).toBe(challenge);
    expect(state.length).toBeGreaterThan(15);
  });
  it("spots scopes the user unticked", () => {
    expect(missingScopes(CONNECT_SCOPES.join(" "))).toEqual([]);
    expect(missingScopes("openid email https://www.googleapis.com/auth/gmail.readonly")).toEqual(["https://www.googleapis.com/auth/calendar.readonly"]);
  });
});
