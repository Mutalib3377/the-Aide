import { NextResponse, type NextRequest } from "next/server";
import { getHealth } from "@/lib/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * For uptime monitors. 200 when the database is reachable. With ?strict=1 it also returns 503 when no
 * worker has checked in recently, so one monitor can watch both. Contains no user data.
 */
export async function GET(req: NextRequest) {
  const h = await getHealth();
  const strict = req.nextUrl.searchParams.get("strict") === "1";
  const healthy = h.ok && (!strict || h.worker.status === "running");
  return NextResponse.json(h, { status: healthy ? 200 : 503, headers: { "cache-control": "no-store" } });
}
