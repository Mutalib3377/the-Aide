import { createHash, randomBytes } from "node:crypto";

/**
 * Google OAuth, written against Google's documented endpoints so we control
 * scopes and token storage. Two intents:
 *   login   - who you are (openid, email, profile)
 *   connect - Gmail and Calendar access, with a refresh token (offline access)
 * Phase 1 starts read-only; send and calendar-write scopes are added in Sprint 4
 * with include_granted_scopes, so the user approves each step separately.
 */
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

export const LOGIN_SCOPES = ["openid", "email", "profile"];
export const CONNECT_SCOPES = [
  ...LOGIN_SCOPES,
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/calendar.readonly",
];

/** Acting for her (sending email, adding events she approved) is a separate, later step, so she approves it on its own screen. */
export const SEND_SCOPES = [...CONNECT_SCOPES, "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/calendar.events"];

export type Intent = "login" | "connect" | "send";

export const scopesFor = (intent: Intent) => (intent === "send" ? SEND_SCOPES : intent === "connect" ? CONNECT_SCOPES : LOGIN_SCOPES);

export function newOAuthState() {
  const state = randomBytes(16).toString("base64url");
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { state, verifier, challenge };
}

export function buildAuthUrl(opts: { clientId: string; redirectUri: string; intent: Intent; state: string; challenge: string; loginHint?: string }) {
  const p = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: scopesFor(opts.intent).join(" "),
    state: opts.state,
    code_challenge: opts.challenge,
    code_challenge_method: "S256",
    include_granted_scopes: "true",
  });
  if (opts.intent !== "login") {
    p.set("access_type", "offline");
    p.set("prompt", "consent"); // makes Google return a refresh token every time
  } else {
    p.set("prompt", "select_account");
  }
  if (opts.loginHint) p.set("login_hint", opts.loginHint);
  return `${GOOGLE_AUTH_URL}?${p.toString()}`;
}

export type GoogleTokens = {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope: string;
  token_type: string;
  id_token?: string;
};

export async function exchangeCode(opts: { code: string; verifier: string; clientId: string; clientSecret: string; redirectUri: string }, fetchImpl: typeof fetch = fetch): Promise<GoogleTokens> {
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code: opts.code,
      code_verifier: opts.verifier,
      client_id: opts.clientId,
      client_secret: opts.clientSecret,
      redirect_uri: opts.redirectUri,
      grant_type: "authorization_code",
    }),
  });
  if (!res.ok) throw new Error(`Google token exchange failed (${res.status})`);
  return (await res.json()) as GoogleTokens;
}

export type GoogleProfile = { sub: string; email: string; email_verified?: boolean; name?: string };

export async function fetchProfile(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<GoogleProfile> {
  const res = await fetchImpl(GOOGLE_USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`Google profile request failed (${res.status})`);
  const p = (await res.json()) as GoogleProfile;
  if (!p.sub || !p.email) throw new Error("Google profile is missing sub or email");
  if (p.email_verified === false) throw new Error("Google email is not verified");
  return p;
}

export async function revokeToken(token: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  await fetchImpl(GOOGLE_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }),
  });
}

/** Scopes Google actually granted can be fewer than asked for (the user can untick boxes). */
export function missingScopes(granted: string, wanted = CONNECT_SCOPES): string[] {
  const have = new Set(granted.split(/\s+/));
  return wanted.filter((s) => !["openid", "email", "profile"].includes(s) && !have.has(s));
}
