import { NextResponse } from "next/server";
import { exportAccount } from "@aide/db";
import { currentUserId } from "@/lib/auth";
import { appDb } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Her data as one JSON file (no tokens). Read through row-level security, so only her rows. */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  const data = await exportAccount(appDb(), userId);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: { "content-type": "application/json; charset=utf-8", "content-disposition": `attachment; filename="aide-export-${day}.json"`, "cache-control": "no-store" },
  });
}
