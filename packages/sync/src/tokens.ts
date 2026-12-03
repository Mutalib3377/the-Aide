import { eq } from "drizzle-orm";
import { decryptSecret, encryptSecret } from "@aide/core";
import { schema, withUser, type Db } from "@aide/db";

export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";

/** Google refused the refresh token (revoked, expired or password changed). The user must reconnect. */
export class ReauthRequired extends Error {
  constructor() {
    super("Google access was revoked or expired. Reconnect Google in Settings.");
  }
}

export type TokenDeps = {
  appDb: Db;
  userId: string;
  connectionId: string;
  key: Buffer;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

/** Returns a token getter that refreshes when the token is about to expire, and saves the new one encrypted. */
export function createTokenProvider(deps: TokenDeps) {
  const f = deps.fetchImpl ?? fetch;
  const now = deps.now ?? (() => new Date());
  let cached: { token: string; expiresAt: Date | null } | null = null;

  const load = async () => {
    const [c] = await withUser(deps.appDb, deps.userId, (tx) =>
      tx.select().from(schema.connections).where(eq(schema.connections.id, deps.connectionId)),
    );
    if (!c) throw new Error("Connection not found");
    return c;
  };

  const refresh = async (): Promise<string> => {
    const c = await load();
    if (!c.refreshTokenEnc) throw new ReauthRequired();
    const res = await f(GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: deps.clientId,
        client_secret: deps.clientSecret,
        refresh_token: decryptSecret(c.refreshTokenEnc, deps.key),
        grant_type: "refresh_token",
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (res.status === 400 && body.includes("invalid_grant")) throw new ReauthRequired();
      throw new Error(`Google token refresh failed (${res.status})`);
    }
    const t = (await res.json()) as { access_token: string; expires_in: number };
    const expiresAt = new Date(now().getTime() + t.expires_in * 1000);
    await withUser(deps.appDb, deps.userId, (tx) =>
      tx
        .update(schema.connections)
        .set({ accessTokenEnc: encryptSecret(t.access_token, deps.key), expiresAt })
        .where(eq(schema.connections.id, deps.connectionId)),
    );
    cached = { token: t.access_token, expiresAt };
    return t.access_token;
  };

  return async function getToken(forceRefresh = false): Promise<string> {
    if (!forceRefresh) {
      if (!cached) {
        const c = await load();
        if (c.accessTokenEnc) cached = { token: decryptSecret(c.accessTokenEnc, deps.key), expiresAt: c.expiresAt };
      }
      if (cached && (!cached.expiresAt || cached.expiresAt.getTime() - now().getTime() > 60_000)) return cached.token;
    }
    return refresh();
  };
}
