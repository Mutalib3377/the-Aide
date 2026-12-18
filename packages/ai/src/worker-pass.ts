import { eq } from "drizzle-orm";
import { createReporter } from "@aide/core";
import { schema, type Db } from "@aide/db";
import { dueGoogleConnections, syncGoogleConnection, type SendDeps } from "@aide/sync";
import { checkBots, bookBots, dueBotUsers, type RecallClient } from "./recall";
import { dueMinutesUsers, planJoinsForUser, writeMinutes } from "./meetings";
import { dueThinkUsers, thinkForUser } from "./think";
import { draftReplies, dueDraftUsers } from "./drafts";
import { allUserIds, remindUser } from "./reminders";
import { generateBrief } from "./brief";
import { generateReview } from "./review";
import { scanBills } from "./bills";
import { scanTrips } from "./trips";
import { scanDeliveries } from "./deliveries";
import { dueArrangeUsers, followMeetingRequests } from "./arrange";
import type { Llm } from "./llm";
import type { Embedder } from "./memory";

export type WorkerPassDeps = {
  systemDb: Db;
  appDb: Db;
  /** Google client and encryption key, for syncing and for anything that sends. */
  google: Omit<SendDeps, "appDb"> & { systemDb?: Db };
  llm?: Llm;
  embed?: Embedder;
  recall?: RecallClient | null;
  syncEveryMinutes: number;
  syncConcurrency: number;
  workerId: string;
  alertWebhookUrl?: string;
  log?: (msg: string, extra?: Record<string, unknown>) => void;
};

const defaultLog = (msg: string, extra: Record<string, unknown> = {}) => console.log(JSON.stringify({ at: new Date().toISOString(), msg, ...extra }));

/**
 * One round of Lunga's background work: sync Google, sort and draft, remind, brief, review, arrange,
 * note-taker. The always-on worker runs it every few seconds; on free hosting the web app runs it when
 * an outside timer calls /api/cron/tick. Safe to run in several places at once: each piece claims its work.
 */
export function createWorkerPass(d: WorkerPassDeps) {
  const log = d.log ?? defaultLog;
  const report = createReporter({ service: "worker", webhookUrl: d.alertWebhookUrl });
  const startedAt = new Date();
  const syncDeps = { appDb: d.appDb, systemDb: d.systemDb, ...d.google, log } as Parameters<typeof syncGoogleConnection>[1];
  const send = { appDb: d.appDb, ...d.google } as SendDeps;
  const ai = d.llm ? { appDb: d.appDb, systemDb: d.systemDb, llm: d.llm, ...(d.embed ? { embed: d.embed } : {}) } : null;
  let lastRemind = 0;

  async function heartbeat(error?: unknown) {
    const now = new Date();
    const err = error === undefined ? {} : { lastError: (error instanceof Error ? error.message : String(error)).slice(0, 300), lastErrorAt: now };
    await d.systemDb
      .insert(schema.workerHeartbeats)
      .values({ id: d.workerId, startedAt, lastTickAt: now, ...err })
      .onConflictDoUpdate({ target: schema.workerHeartbeats.id, set: { lastTickAt: now, ...err } });
  }

  async function sync() {
    const due = await dueGoogleConnections(d.systemDb, d.syncEveryMinutes);
    for (let i = 0; i < due.length; i += d.syncConcurrency) {
      await Promise.all(
        due.slice(i, i + d.syncConcurrency).map(async (id) => {
          const started = Date.now();
          try {
            const s = await syncGoogleConnection(id, syncDeps);
            if (s) log(s.error ? "sync failed" : "sync done", { ...s, ms: Date.now() - started });
          } catch (e) {
            report("sync", e, { connectionId: id });
          }
        }),
      );
    }
  }

  async function remind() {
    for (const userId of await allUserIds(d.systemDb)) {
      try {
        if (d.llm) {
          const bills = await scanBills(userId, { appDb: d.appDb, llm: d.llm });
          if (bills.checked || bills.failed) log("bills checked", { userId, ...bills });
          const trips = await scanTrips(userId, { appDb: d.appDb, llm: d.llm });
          if (trips.checked || trips.failed) log("trips checked", { userId, ...trips });
          const parcels = await scanDeliveries(userId, { appDb: d.appDb, llm: d.llm });
          if (parcels.checked || parcels.failed) log("deliveries checked", { userId, ...parcels });
        }
        const r = await remindUser(userId, { appDb: d.appDb });
        if (r && (r.created || r.cancelled || r.fired)) log("reminders", r);
        const joins = await planJoinsForUser(userId, { appDb: d.appDb });
        if (joins) log("meeting rules applied", { userId, changed: joins });
        if (d.recall) {
          const bots = await bookBots(userId, { appDb: d.appDb, recall: d.recall });
          if (bots.booked || bots.cancelled || bots.errors.length) log(bots.errors.length ? "note-taker booking had errors" : "note-taker booked", { userId, ...bots });
        }
        const withLlm = d.llm ? { llm: d.llm } : {};
        const b = await generateBrief(userId, { appDb: d.appDb, send, ...withLlm });
        if (b) log("brief ready", { userId, ...b });
        const w = await generateReview(userId, { appDb: d.appDb, send, ...withLlm });
        if (w) log("weekly review ready", { userId, ...w });
      } catch (e) {
        report("remind", e, { userId });
      }
    }
    // Meetings Lunga is arranging: notice approvals, read replies, book, nudge.
    for (const userId of await dueArrangeUsers(d.systemDb)) {
      try {
        const m = await followMeetingRequests(userId, { appDb: d.appDb, send, ...(d.llm ? { llm: d.llm } : {}) });
        if (m.sent || m.replies || m.booked || m.nudged || m.errors.length) log(m.errors.length ? "arranging had errors" : "arranging", { userId, ...m });
      } catch (e) {
        report("arrange", e, { userId });
      }
    }
  }

  /** Checks on note-taker bots that are due or in a call. */
  async function followBots() {
    for (const userId of await dueBotUsers(d.systemDb)) {
      try {
        const s = await checkBots(userId, { appDb: d.appDb, recall: d.recall! });
        if (s.transcripts || s.failed || s.errors.length) log(s.errors.length ? "note-taker check had errors" : "note-taker update", { userId, ...s });
      } catch (e) {
        report("bots", e, { userId });
      }
    }
  }

  async function think() {
    const users = new Set([...(await dueThinkUsers(d.systemDb)), ...(await dueDraftUsers(d.systemDb))]);
    for (const userId of users) {
      const started = Date.now();
      try {
        const s = await thinkForUser(userId, ai!);
        if (!s) continue; // another worker has this user
        if (s.sorted || s.autoFiled || s.failed) log(s.errors.length ? "triage had errors" : "triage done", { ...s, ms: Date.now() - started });
        const dr = await draftReplies(userId, ai!);
        if (dr.drafted || dr.skipped || dr.errors.length) log(dr.errors.length ? "drafting had errors" : "drafts ready", { userId, ...dr });
      } catch (e) {
        report("think", e, { userId });
      }
    }
    for (const userId of await dueMinutesUsers(d.systemDb)) {
      try {
        const s = await writeMinutes(userId, ai!);
        if (s.written || s.failed) log(s.errors.length ? "minutes had errors" : "minutes ready", { userId, ...s });
      } catch (e) {
        report("minutes", e, { userId });
      }
    }
  }

  /** One full pass. Records a heartbeat (with the error, if the pass failed) so Settings can show the worker is alive. */
  async function tick() {
    try {
      await sync();
      if (d.recall) await followBots();
      if (ai) await think();
      if (Date.now() - lastRemind >= 60_000) {
        lastRemind = Date.now();
        await remind();
      }
      await heartbeat();
    } catch (e) {
      report("tick", e);
      await heartbeat(e).catch(() => {});
      throw e;
    }
  }

  async function stop() {
    await d.systemDb.delete(schema.workerHeartbeats).where(eq(schema.workerHeartbeats.id, d.workerId)).catch(() => {});
  }

  return { tick, stop, log };
}
