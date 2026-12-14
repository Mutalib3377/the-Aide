import { timingSafeEqual } from "node:crypto";
import { hostname } from "node:os";
import { NextResponse } from "next/server";
import { createVoyageEmbedder, createWorkerPass } from "@aide/ai";
import { parseKey } from "@aide/core";
import { aiConfig, llm } from "@/lib/ai";
import { appDb, systemDb } from "@/lib/db";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

/**
 * Free hosting has no always-on worker, so an outside timer (e.g. cron-job.org every 14 minutes) calls this
 * and the web app does one round of background work: sync Google, sort and draft, remind, brief.
 * It answers at once and works in the background; a call while a round is still running does nothing.
 * Needs CRON_SECRET, sent as "Authorization: Bearer <secret>" (or ?key=<secret> if the timer can't send headers).
 */
let pass: ReturnType<typeof createWorkerPass> | null = null;
let running: Promise<void> | null = null;
let lastRun: { at: string; ms: number; ok: boolean } | null = null;

function same(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function getPass() {
  if (pass) return pass;
  const e = env();
  const model = llm();
  pass = createWorkerPass({
    systemDb: systemDb(),
    appDb: appDb(),
    google: { key: parseKey(e.TOKEN_ENCRYPTION_KEY), clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET, demo: e.DEMO_MODE },
    ...(model ? { llm: model } : {}),
    ...(model && e.VOYAGE_API_KEY ? { embed: createVoyageEmbedder(e.VOYAGE_API_KEY) } : {}),
    syncEveryMinutes: 2,
    syncConcurrency: 2,
    workerId: `web:${hostname()}`,
    alertWebhookUrl: e.ALERT_WEBHOOK_URL,
  });
  return pass;
}

async function handle(req: Request) {
  const secret = env().CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "Not set up: add CRON_SECRET to the server's settings." }, { status: 404 });
  const auth = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? new URL(req.url).searchParams.get("key") ?? "";
  if (!same(auth, secret)) return NextResponse.json({ error: "Wrong key" }, { status: 401 });
  // Demo data is made up: there's nothing to sync.
  if (env().DEMO_MODE) return NextResponse.json({ ok: true, demo: true });

  if (running) return NextResponse.json({ ok: true, started: false, note: "Still working on the last round.", lastRun });
  const started = Date.now();
  const p = getPass();
  running = p
    .tick()
    .then(() => {
      lastRun = { at: new Date(started).toISOString(), ms: Date.now() - started, ok: true };
      p.log("round done", { ms: lastRun.ms, ai: aiConfig()?.label ?? "off" });
    })
    .catch(() => {
      lastRun = { at: new Date(started).toISOString(), ms: Date.now() - started, ok: false };
    })
    .finally(() => {
      running = null;
    });
  return NextResponse.json({ ok: true, started: true, lastRun }, { status: 202 });
}

export const GET = handle;
export const POST = handle;
