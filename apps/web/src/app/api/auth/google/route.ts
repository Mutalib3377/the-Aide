import { NextResponse, type NextRequest } from "next/server";
import { buildAuthUrl, newOAuthState, type Intent } from "@/lib/google";
import { env } from "@/lib/env";

const OAUTH_COOKIE = "aide_oauth";

/** Starts Google OAuth. ?intent=login (default), ?intent=connect (read mail and calendar) or ?intent=send (also send email) */
export async function GET(req: NextRequest) {
  const e = env();
  const asked = req.nextUrl.searchParams.get("intent");
  const intent: Intent = asked === "connect" || asked === "send" ? asked : "login";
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
