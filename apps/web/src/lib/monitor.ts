import { createReporter, type Reporter } from "@aide/core";

/** One reporter per server process (see packages/core/src/monitor.ts). Reads the env directly so it also works in instrumentation. */
const g = globalThis as unknown as { __aideReport?: Reporter };
export const report: Reporter = (where, err, extra) => (g.__aideReport ??= createReporter({ service: "web", webhookUrl: process.env.ALERT_WEBHOOK_URL || undefined }))(where, err, extra);

export type Health = { ok: boolean; database: "ok" | "down"; worker: { status: "running" | "stale" | "none"; lastTickSecondsAgo: number | null; lastErrorAt: string | null } };
