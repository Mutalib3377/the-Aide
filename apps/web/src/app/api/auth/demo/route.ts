import { NextResponse, type NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { DEMO_EMAIL, seedDemo } from "@aide/ai";
import { schema } from "@aide/db";
import { appDb, systemDb } from "@/lib/db";
import { env } from "@/lib/env";
import { SESSION_COOKIE, sessionCookieOptions, signSession } from "@/lib/session";
import { createRateLimiter } from "@/lib/rate-limit";

const limiter = createRateLimiter({ limit: 30, windowMs: 60_000 });

/**
 * Demo mode only: signs in as the demo account (building it the first time), or with ?reset=1 rebuilds
 * it from scratch so the next person sees it fresh. Off (404) unless DEMO_MODE=1.
 */
export async function POST(req: NextRequest) {
  const e = env();
  if (!e.DEMO_MODE) return new NextResponse("Not found", { status: 404 });
  if (limiter.take(req.headers.get("x-forwarded-for") ?? "local")) return new NextResponse("Too many requests", { status: 429 });
  const reset = req.nextUrl.searchParams.get("reset") === "1";
  const [existing] = await systemDb().select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, DEMO_EMAIL));
  const userId = existing && !reset ? existing.id : await seedDemo(systemDb(), appDb());
  const res = NextResponse.redirect(new URL(reset ? "/?reset=1" : "/", e.APP_URL), 303);
  res.cookies.set(SESSION_COOKIE, await signSession(userId, e.SESSION_SECRET), sessionCookieOptions(e.APP_URL.startsWith("https://")));
  return res;
}
