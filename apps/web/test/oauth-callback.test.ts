import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { decryptSecret, parseKey } from "@aide/core";
import { createDb, schema, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { handleGoogleCallback } from "../src/lib/oauth-callback";
import { CONNECT_SCOPES } from "../src/lib/google";

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

/** A fake Google: token endpoint and userinfo endpoint. */
function fakeGoogle(opts: { scope: string; refresh?: string; email?: string }): typeof fetch {
  return (async (url: string | URL) => {
    const u = String(url);
    if (u.includes("/token")) {
      return new Response(JSON.stringify({ access_token: "ya29.access", expires_in: 3600, refresh_token: opts.refresh, scope: opts.scope, token_type: "Bearer" }));
    }
    if (u.includes("userinfo")) {
      return new Response(JSON.stringify({ sub: "google-sub-1", email: opts.email ?? "Amaka@Example.com", email_verified: true, name: "Amaka Obi" }));
    }
    return new Response("not found", { status: 404 });
  }) as typeof fetch;
}

run("Google callback", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  const key = parseKey(randomBytes(32).toString("base64"));
  const base = () => ({ appDb: app.db, systemDb: owner.db, encryptionKey: key, clientId: "cid", clientSecret: "secret", redirectUri: "http://localhost/cb" });

  beforeAll(async () => {
    const raw = postgres(ownerUrl!, { max: 1, onnotice: () => {} });
    await raw.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
    await raw.end();
    await runMigrations(ownerUrl!);
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
  });
  afterAll(async () => {
    await owner?.close();
    await app?.close();
  });

  let userId = "";
  it("signs in a new user and logs it", async () => {
    const r = await handleGoogleCallback({ code: "c", verifier: "v", intent: "login", sessionUserId: null }, { ...base(), fetchImpl: fakeGoogle({ scope: "openid email profile" }) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    userId = r.userId;
    const [u] = await owner.db.select().from(schema.users);
    expect(u?.email).toBe("amaka@example.com");
    const log = await owner.db.select().from(schema.actionsLog);
    expect(log.map((l) => l.action)).toEqual(["auth.login"]);
  });

  it("signing in again finds the same user", async () => {
    const r = await handleGoogleCallback({ code: "c", verifier: "v", intent: "login", sessionUserId: null }, { ...base(), fetchImpl: fakeGoogle({ scope: "openid" }) });
    expect(r.ok && r.userId).toBe(userId);
    expect(await owner.db.select().from(schema.users)).toHaveLength(1);
  });

  it("connects Google and stores tokens encrypted", async () => {
    const r = await handleGoogleCallback(
      { code: "c", verifier: "v", intent: "connect", sessionUserId: userId },
      { ...base(), fetchImpl: fakeGoogle({ scope: CONNECT_SCOPES.join(" "), refresh: "1//refresh" }) },
    );
    expect(r).toMatchObject({ ok: true, redirectTo: "/settings?connected=google" });
    const [c] = await owner.db.select().from(schema.connections);
    expect(c?.refreshTokenEnc).not.toContain("refresh");
    expect(decryptSecret(c!.refreshTokenEnc!, key)).toBe("1//refresh");
    expect(c?.status).toBe("active");
  });

  it("keeps the old refresh token when Google sends none on reconnect", async () => {
    await handleGoogleCallback({ code: "c", verifier: "v", intent: "connect", sessionUserId: userId }, { ...base(), fetchImpl: fakeGoogle({ scope: CONNECT_SCOPES.join(" ") }) });
    const all = await owner.db.select().from(schema.connections);
    expect(all).toHaveLength(1);
    expect(decryptSecret(all[0]!.refreshTokenEnc!, key)).toBe("1//refresh");
  });

  it("refuses to connect when the user unticked Gmail or Calendar", async () => {
    const r = await handleGoogleCallback(
      { code: "c", verifier: "v", intent: "connect", sessionUserId: userId },
      { ...base(), fetchImpl: fakeGoogle({ scope: "openid email https://www.googleapis.com/auth/gmail.readonly", refresh: "x" }) },
    );
    expect(r).toMatchObject({ ok: false, reason: "missing_scopes" });
  });

  it("refuses to connect without a signed-in user", async () => {
    const r = await handleGoogleCallback({ code: "c", verifier: "v", intent: "connect", sessionUserId: null }, { ...base(), fetchImpl: fakeGoogle({ scope: CONNECT_SCOPES.join(" ") }) });
    expect(r).toMatchObject({ ok: false, reason: "not_signed_in" });
  });
});
