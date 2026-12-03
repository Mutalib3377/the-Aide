import { and, eq, sql } from "drizzle-orm";
import { encryptSecret } from "@aide/core";
import { logAction, schema, withUser, type Db } from "@aide/db";
import { exchangeCode, fetchProfile, missingScopes, scopesFor, type Intent } from "./google";

export type CallbackDeps = {
  appDb: Db;
  systemDb: Db;
  encryptionKey: Buffer;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
};

export type CallbackResult =
  | { ok: true; userId: string; redirectTo: string }
  | { ok: false; redirectTo: string; reason: string };

/**
 * Finishes a Google sign-in or account connection.
 * Sign-in finds the user by Google id, then by email, or creates them.
 * Connect stores encrypted tokens on the signed-in user's account.
 */
export async function handleGoogleCallback(
  input: { code: string; verifier: string; intent: Intent; sessionUserId: string | null },
  deps: CallbackDeps,
): Promise<CallbackResult> {
  const tokens = await exchangeCode(
    { code: input.code, verifier: input.verifier, clientId: deps.clientId, clientSecret: deps.clientSecret, redirectUri: deps.redirectUri },
    deps.fetchImpl,
  );
  const profile = await fetchProfile(tokens.access_token, deps.fetchImpl);

  if (input.intent === "login") {
    const [user] = await deps.systemDb
      .insert(schema.users)
      .values({ email: profile.email.toLowerCase(), name: profile.name, googleSub: profile.sub })
      .onConflictDoUpdate({
        target: schema.users.email,
        set: { googleSub: profile.sub, name: sql`coalesce(${schema.users.name}, excluded.name)` },
      })
      .returning({ id: schema.users.id });
    const userId = user!.id;
    await withUser(deps.appDb, userId, (tx) => logAction(tx, { userId, actor: "user", action: "auth.login", summary: "Signed in with Google" }));
    return { ok: true, userId, redirectTo: "/" };
  }

  // connect, or send (connect plus permission to send email)
  if (!input.sessionUserId) return { ok: false, reason: "not_signed_in", redirectTo: "/login?error=signin_first" };
  const userId = input.sessionUserId;
  const missing = missingScopes(tokens.scope, scopesFor(input.intent));
  if (missing.length) return { ok: false, reason: "missing_scopes", redirectTo: "/settings?error=scopes" };

  const accountEmail = profile.email.toLowerCase();
  await withUser(deps.appDb, userId, async (tx) => {
    const [existing] = await tx
      .select({ id: schema.connections.id, refreshTokenEnc: schema.connections.refreshTokenEnc })
      .from(schema.connections)
      .where(and(eq(schema.connections.provider, "google"), eq(schema.connections.accountEmail, accountEmail)));
    const values = {
      scopes: tokens.scope.split(/\s+/),
      accessTokenEnc: encryptSecret(tokens.access_token, deps.encryptionKey),
      // Google only sends a refresh token on first consent; keep the old one if none came back.
      refreshTokenEnc: tokens.refresh_token ? encryptSecret(tokens.refresh_token, deps.encryptionKey) : (existing?.refreshTokenEnc ?? null),
      expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
      status: "active" as const,
    };
    if (existing) await tx.update(schema.connections).set(values).where(eq(schema.connections.id, existing.id));
    else await tx.insert(schema.connections).values({ userId, provider: "google", accountEmail, ...values });
    await logAction(tx, {
      userId,
      actor: "user",
      action: "connection.google.connected",
      summary: `Connected Gmail and Calendar (${accountEmail})`,
      reason: "Read-only access for Phase 1",
    });
  });
  return { ok: true, userId, redirectTo: "/settings?connected=google" };
}
