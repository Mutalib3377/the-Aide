import { eq } from "drizzle-orm";
import { z } from "zod";
import { hostname } from "node:os";
import { createReporter, parseKey } from "@aide/core";
import { createDb, schema } from "@aide/db";
import { dueGoogleConnections, syncGoogleConnection } from "@aide/sync";
import { allUserIds, bookBots, generateReview, scanBills, scanTrips, scanDeliveries, checkBots, createRecallClient, dueBotUsers, RECALL_REGIONS, aiConfigFromEnv, createLlm, createVoyageEmbedder, draftReplies, dueArrangeUsers, dueDraftUsers, followMeetingRequests, dueMinutesUsers, dueThinkUsers, generateBrief, planJoinsForUser, remindUser, thinkForUser, writeMinutes } from "@aide/ai";

/**
 * Background worker. Every TICK_SECONDS it finds Google connections that are due
 * (never synced, "Sync now" pressed, or not synced for SYNC_EVERY_MINUTES) and syncs them.
 * Several workers can run at once: each connection is claimed before it is synced.
 * After syncing, it sorts new email with Claude (triage, promises, memory) and drafts
 * replies to urgent and waiting email for her approval, when an AI provider is set up (docs/ai-providers.md).
 * About once a minute it also plans and shows reminders (promises, follow-ups, keep in touch) and writes
 * each user's morning brief once her brief time has passed (emailed to herself only if she turned that on).
 * It also applies her meeting rules (which calls the note-taker should join) and writes minutes for
 * meetings with a new transcript, saving action items as promises and drafting a recap for approval.
 * With RECALL_API_KEY set, it books the Recall.ai note-taker for meetings marked "take notes", cancels it
 * when plans change, and collects the transcript after the call (all by polling: no public URL needed).
 * Nothing is ever sent to anyone else from here: sending happens only when she approves in the dashboard. VOYAGE_API_KEY is optional and adds vector memory search.
 * `--once` runs a single pass and exits (handy locally and for cron-style hosting).
 */
const env = z
  .object({
    DATABASE_URL: z.string().url(),
    DATABASE_APP_URL: z.string().url(),
    TOKEN_ENCRYPTION_KEY: z.string().min(1),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    TICK_SECONDS: z.coerce.number().int().positive().default(15),
    SYNC_EVERY_MINUTES: z.coerce.number().int().positive().default(2),
    SYNC_CONCURRENCY: z.coerce.number().int().positive().default(3),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    AI_PROVIDER: z.string().optional(),
    AI_API_KEY: z.string().optional(),
    AI_MODEL: z.string().optional(),
    AI_MODEL_FAST: z.string().optional(),
    AI_BASE_URL: z.string().optional(),
    AI_MAX_OUTPUT_TOKENS: z.string().optional(),
    VOYAGE_API_KEY: z.string().min(1).optional(),
    ALERT_WEBHOOK_URL: z.string().url().optional(),
    RECALL_API_KEY: z.string().min(1).optional(),
    RECALL_REGION: z.enum(RECALL_REGIONS).default("us-east-1"),
  })
  .parse(process.env);

const system = createDb(env.DATABASE_URL, { max: 2 });
const app = createDb(env.DATABASE_APP_URL, { max: 10 });
const deps = {
  appDb: app.db,
  systemDb: system.db,
  key: parseKey(env.TOKEN_ENCRYPTION_KEY),
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
};

const ai = aiConfigFromEnv(process.env);
const thinkDeps = ai
  ? {
      appDb: app.db,
      systemDb: system.db,
      llm: createLlm(ai),
      ...(env.VOYAGE_API_KEY ? { embed: createVoyageEmbedder(env.VOYAGE_API_KEY) } : {}),
    }
  : null;

const recall = env.RECALL_API_KEY ? createRecallClient({ apiKey: env.RECALL_API_KEY, region: env.RECALL_REGION }) : null;

const report = createReporter({ service: "worker", webhookUrl: env.ALERT_WEBHOOK_URL });
const workerId = `${hostname()}:${process.pid}`;
const startedAt = new Date();

/** Lets /api/health see that a worker is alive (and its last error). */
async function heartbeat(error?: unknown) {
  const now = new Date();
  const err = error === undefined ? {} : { lastError: (error instanceof Error ? error.message : String(error)).slice(0, 300), lastErrorAt: now };
  await system.db
    .insert(schema.workerHeartbeats)
    .values({ id: workerId, startedAt, lastTickAt: now, ...err })
    .onConflictDoUpdate({ target: schema.workerHeartbeats.id, set: { lastTickAt: now, ...err } });
}

const log = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }));

async function tick() {
  const due = await dueGoogleConnections(system.db, env.SYNC_EVERY_MINUTES);
  for (let i = 0; i < due.length; i += env.SYNC_CONCURRENCY) {
    await Promise.all(
      due.slice(i, i + env.SYNC_CONCURRENCY).map(async (id) => {
        const started = Date.now();
        try {
          const s = await syncGoogleConnection(id, deps);
          if (s) log(s.error ? "sync failed" : "sync done", { ...s, ms: Date.now() - started });
        } catch (e) {
          report("sync", e, { connectionId: id });
        }
      }),
    );
  }
  if (recall) await followBots();
  if (thinkDeps) await think();
  if (Date.now() - lastRemind >= 60_000) {
    lastRemind = Date.now();
    await remind();
  }
}

let lastRemind = 0;
async function remind() {
  for (const userId of await allUserIds(system.db)) {
    try {
      if (thinkDeps) {
        const bills = await scanBills(userId, { appDb: app.db, llm: thinkDeps.llm });
        if (bills.checked || bills.failed) log("bills checked", { userId, ...bills });
        const trips = await scanTrips(userId, { appDb: app.db, llm: thinkDeps.llm });
        if (trips.checked || trips.failed) log("trips checked", { userId, ...trips });
        const parcels = await scanDeliveries(userId, { appDb: app.db, llm: thinkDeps.llm });
        if (parcels.checked || parcels.failed) log("deliveries checked", { userId, ...parcels });
      }
      const r = await remindUser(userId, { appDb: app.db });
      if (r && (r.created || r.cancelled || r.fired)) log("reminders", r);
      const joins = await planJoinsForUser(userId, { appDb: app.db });
      if (joins) log("meeting rules applied", { userId, changed: joins });
      if (recall) {
        const bots = await bookBots(userId, { appDb: app.db, recall });
        if (bots.booked || bots.cancelled || bots.errors.length) log(bots.errors.length ? "note-taker booking had errors" : "note-taker booked", { userId, ...bots });
      }
      const b = await generateBrief(userId, { appDb: app.db, send: deps, ...(thinkDeps ? { llm: thinkDeps.llm } : {}) });
      if (b) log("brief ready", { userId, ...b });
      const w = await generateReview(userId, { appDb: app.db, send: deps, ...(thinkDeps ? { llm: thinkDeps.llm } : {}) });
      if (w) log("weekly review ready", { userId, ...w });
    } catch (e) {
      report("remind", e, { userId });
    }
  }
  // Meetings Aide is arranging: notice approvals, read replies, book, nudge.
  for (const userId of await dueArrangeUsers(system.db)) {
    try {
      const m = await followMeetingRequests(userId, { appDb: app.db, send: deps, ...(thinkDeps ? { llm: thinkDeps.llm } : {}) });
      if (m.sent || m.replies || m.booked || m.nudged || m.errors.length) log(m.errors.length ? "arranging had errors" : "arranging", { userId, ...m });
    } catch (e) {
      report("arrange", e, { userId });
    }
  }
}

/** Checks on note-taker bots that are due or in a call (each at most every two minutes). */
async function followBots() {
  for (const userId of await dueBotUsers(system.db)) {
    try {
      const s = await checkBots(userId, { appDb: app.db, recall: recall! });
      if (s.transcripts || s.failed || s.errors.length) log(s.errors.length ? "note-taker check had errors" : "note-taker update", { userId, ...s });
    } catch (e) {
      report("bots", e, { userId });
    }
  }
}

async function think() {
  const users = new Set([...(await dueThinkUsers(system.db)), ...(await dueDraftUsers(system.db))]);
  for (const userId of users) {
    const started = Date.now();
    try {
      const s = await thinkForUser(userId, thinkDeps!);
      if (!s) continue; // another worker has this user
      if (s.sorted || s.autoFiled || s.failed) log(s.errors.length ? "triage had errors" : "triage done", { ...s, ms: Date.now() - started });
      const d = await draftReplies(userId, thinkDeps!);
      if (d.drafted || d.skipped || d.errors.length) log(d.errors.length ? "drafting had errors" : "drafts ready", { userId, ...d });
    } catch (e) {
      report("think", e, { userId });
    }
  }
  for (const userId of await dueMinutesUsers(system.db)) {
    try {
      const s = await writeMinutes(userId, thinkDeps!);
      if (s.written || s.failed) log(s.errors.length ? "minutes had errors" : "minutes ready", { userId, ...s });
    } catch (e) {
      report("minutes", e, { userId });
    }
  }
}

let stopping = false;
let wake: () => void = () => {};
async function main() {
  log("worker started", { tick: env.TICK_SECONDS, every: env.SYNC_EVERY_MINUTES, ai: ai ? `${ai.label}${ai.provider === "claude" ? "" : ` (${ai.model})`}${thinkDeps?.embed ? ", with vector memory" : ""}` : "off (see docs/ai-providers.md)", noteTaker: recall ? `on (${env.RECALL_REGION})` : "off (set RECALL_API_KEY)" });
  if (process.argv.includes("--once")) {
    await tick();
    await heartbeat();
  } else {
    while (!stopping) {
      try {
        await tick();
        await heartbeat();
      } catch (e) {
        report("tick", e);
        await heartbeat(e).catch(() => {});
      }
      await new Promise<void>((r) => {
        wake = r;
        setTimeout(r, env.TICK_SECONDS * 1000);
      });
    }
  }
  await system.db.delete(schema.workerHeartbeats).where(eq(schema.workerHeartbeats.id, workerId)).catch(() => {});
  await Promise.all([system.close(), app.close()]);
  log("worker stopped");
}

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    stopping = true;
    wake(); // don't wait out the sleep: hosts kill the process a few seconds after asking it to stop
  });
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
