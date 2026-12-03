import { NextResponse, type NextRequest } from "next/server";
import { buildAuthUrl, newOAuthState, type Intent } from "@/lib/google";
import { env } from "@/lib/env";

const OAUTH_COOKIE = "aide_oauth";

/** Starts Google OAuth. ?intent=login (default) or ?intent=connect */
export async function GET(req: NextRequest) {
  const e = env();
  const intent: Intent = req.nextUrl.searchParams.get("intent") === "connect" ? "connect" : "login";
  const { state, verifier, challenge } = newOAuthState();
  const url = buildAuthUrl({ clientId: e.GOOGLE_CLIENT_ID, redirectUri: `${e.APP_URL}/api/auth/google/callback`, intent, state, challenge });
  const res = NextResponse.redirect(url);
  res.cookies.set(OAUTH_COOKIE, JSON.stringify({ state, verifier, intent }), {
    httpOnly: true,
    secure: e.APP_URL.startsWith("https://"),
    sameSite: "lax",
    path: "/api/auth/google",
    maxAge: 600,
  });
  return res;
}
