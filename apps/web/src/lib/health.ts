import "server-only";
import { desc, sql } from "drizzle-orm";
import { schema } from "@aide/db";
import { systemDb } from "./db";
import type { Health } from "./monitor";

/**
 * A worker that hasn't ticked for this long is considered stuck. The always-on worker ticks every 15 seconds;
 * on free hosting (CRON_SECRET set) an outside timer runs a round about every 14 minutes, so allow 30.
 */
export const WORKER_STALE_SECONDS = process.env.CRON_SECRET ? 1800 : 300;

/** Database reachable, and when a worker last checked in. No user data. */
export async function getHealth(): Promise<Health> {
  try {
    await systemDb().execute(sql`select 1`);
  } catch {
    return { ok: false, database: "down", worker: { status: "none", lastTickSecondsAgo: null, lastErrorAt: null } };
  }
  const [w] = await systemDb().select().from(schema.workerHeartbeats).orderBy(desc(schema.workerHeartbeats.lastTickAt)).limit(1);
  if (!w) return { ok: true, database: "ok", worker: { status: "none", lastTickSecondsAgo: null, lastErrorAt: null } };
  const ago = Math.round((Date.now() - w.lastTickAt.getTime()) / 1000);
  return { ok: true, database: "ok", worker: { status: ago > WORKER_STALE_SECONDS ? "stale" : "running", lastTickSecondsAgo: ago, lastErrorAt: w.lastErrorAt?.toISOString() ?? null } };
}
