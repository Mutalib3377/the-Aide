import type { Intent } from "@/lib/google";
import { NextResponse, type NextRequest } from "next/server";
import { parseKey } from "@aide/core";
import { appDb, systemDb } from "@/lib/db";
import { env } from "@/lib/env";
import { handleGoogleCallback } from "@/lib/oauth-callback";
import { SESSION_COOKIE, sessionCookieOptions, signSession, verifySession } from "@/lib/session";

export async function GET(req: NextRequest) {
  const e = env();
  const back = (path: string) => NextResponse.redirect(new URL(path, e.APP_URL));
  const params = req.nextUrl.searchParams;
  const raw = req.cookies.get("aide_oauth")?.value;
  let saved: { state: string; verifier: string; intent: Intent } | null = null;
  try {
    saved = raw ? JSON.parse(raw) : null;
  } catch {
    saved = null;
  }

  if (params.get("error")) return back(saved && saved.intent !== "login" ? "/settings?error=denied" : "/login?error=denied");
  const code = params.get("code");
  if (!saved || !code || params.get("state") !== saved.state) return back("/login?error=state");

  const sessionUserId = await verifySession(req.cookies.get(SESSION_COOKIE)?.value, e.SESSION_SECRET);
  try {
    const result = await handleGoogleCallback(
      { code, verifier: saved.verifier, intent: saved.intent, sessionUserId },
      {
        appDb: appDb(),
        systemDb: systemDb(),
        encryptionKey: parseKey(e.TOKEN_ENCRYPTION_KEY),
        clientId: e.GOOGLE_CLIENT_ID,
        clientSecret: e.GOOGLE_CLIENT_SECRET,
        redirectUri: `${e.APP_URL}/api/auth/google/callback`,
      },
    );
    const res = back(result.redirectTo);
    res.cookies.delete({ name: "aide_oauth", path: "/api/auth/google" });
    if (result.ok && saved.intent === "login") {
      res.cookies.set(SESSION_COOKIE, await signSession(result.userId, e.SESSION_SECRET), sessionCookieOptions(e.APP_URL.startsWith("https://")));
    }
    return res;
  } catch (err) {
    console.error("Google callback failed", err);
    return back(saved.intent !== "login" ? "/settings?error=google" : "/login?error=google");
  }
}
