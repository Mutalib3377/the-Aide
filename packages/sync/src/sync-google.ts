import { and, eq, gte, inArray, isNull, lt, notInArray, or, sql } from "drizzle-orm";
import { logAction, schema, withUser, type Db } from "@aide/db";
import { listEvents, parseEvent, SyncTokenExpired, type ParsedEvent } from "./calendar";
import { fetchMessages, getProfile, HistoryExpired, listChanges, listRecentMessageIds, parseGmailMessage, type ParsedMessage } from "./gmail";
import { createGoogleApi } from "./google-api";
import { collectContacts, upsertPeople } from "./people";
import { createTokenProvider, ReauthRequired } from "./tokens";

export type SyncDeps = {
  appDb: Db;
  systemDb: Db;
  key: Buffer;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** How far back the first sync goes. */
  fullSyncDays?: number;
  /** Cap on emails pulled by a first sync, newest first. */
  maxInitialMessages?: number;
  sleep?: (ms: number) => Promise<void>;
  /** Least time between two Google requests (default 50 ms). Tests set 0. */
  minIntervalMs?: number;
  /** Progress notes for the log (first-sync progress, Google asking to slow down). */
  log?: (msg: string, extra?: Record<string, unknown>) => void;
};

export type SyncSummary = {
  connectionId: string;
  firstSync: boolean;
  emailsSaved: number;
  emailsDeleted: number;
  eventsSaved: number;
  eventsDeleted: number;
  peopleCreated: number;
  error?: string;
};

/**
 * A worker that died mid-sync releases its claim after this long. A long first sync renews its claim
 * as it goes, so this only has to outlast the gap between two batches.
 */
const CLAIM_TIMEOUT = "5 minutes";

/**
 * Syncs one Google connection: Gmail, then Calendar, then people.
 * First run pulls the last `fullSyncDays` days; later runs fetch only what changed.
 * Returns null when another worker holds the connection or it is not active.
 */
export async function syncGoogleConnection(connectionId: string, deps: SyncDeps): Promise<SyncSummary | null> {
  const now = deps.now ?? (() => new Date());
  const days = deps.fullSyncDays ?? 90;
  const maxInitial = deps.maxInitialMessages ?? 2000;

  const [conn] = await deps.systemDb
    .update(schema.connections)
    .set({ syncStartedAt: now(), syncRequestedAt: null })
    .where(
      and(
        eq(schema.connections.id, connectionId),
        eq(schema.connections.provider, "google"),
        eq(schema.connections.status, "active"),
        or(isNull(schema.connections.syncStartedAt), lt(schema.connections.syncStartedAt, sql`now() - interval '${sql.raw(CLAIM_TIMEOUT)}'`)),
      ),
    )
    .returning();
  if (!conn) return null;

  const userId = conn.userId;
  const summary: SyncSummary = { connectionId, firstSync: !conn.lastSyncAt, emailsSaved: 0, emailsDeleted: 0, eventsSaved: 0, eventsDeleted: 0, peopleCreated: 0 };
  const scoped = <T>(fn: Parameters<typeof withUser<T>>[2]) => withUser(deps.appDb, userId, fn);
  // Keep our claim fresh during a long sync so no other worker takes it over.
  const renewClaim = () =>
    deps.systemDb.update(schema.connections).set({ syncStartedAt: now() }).where(eq(schema.connections.id, connectionId)).catch(() => {});
  let lastSlowLog = 0;
  const api = createGoogleApi({
    getToken: createTokenProvider({ appDb: deps.appDb, userId, connectionId, key: deps.key, clientId: deps.clientId, clientSecret: deps.clientSecret, fetchImpl: deps.fetchImpl, now }),
    fetchImpl: deps.fetchImpl,
    sleep: deps.sleep,
    // At most 20 requests a second: a full message read costs 5 of Gmail's 15,000 units a minute per user,
    // so this stays at about a third of the limit and leaves room for the web app.
    minIntervalMs: deps.minIntervalMs ?? 50,
    onSlowDown: (waitMs) => {
      void renewClaim();
      if (Date.now() - lastSlowLog > 30_000) {
        lastSlowLog = Date.now();
        deps.log?.("google asked to slow down", { connectionId, waitSeconds: Math.round(waitMs / 1000) });
      }
    },
  });

  try {
    /* ---------- Gmail ---------- */
    const saveMessages = async (batch: ParsedMessage[]) => {
      for (let i = 0; i < batch.length; i += 200) {
        const chunk = batch.slice(i, i + 200);
        await scoped((tx) =>
          tx
            .insert(schema.messages)
            .values(
              chunk.map((m) => ({
                userId,
                connectionId,
                source: "email" as const,
                externalId: m.externalId,
                threadId: m.threadId,
                fromAddress: m.from?.email ?? null,
                fromName: m.from?.name ?? null,
                toAddresses: m.to.map((a) => a.email),
                ccAddresses: m.cc.map((a) => a.email),
                subject: m.subject,
                snippet: m.snippet,
                bodyText: m.bodyText,
                labels: m.labels,
                receivedAt: m.receivedAt,
                isFromUser: m.isFromUser,
                isBulk: m.isBulk,
              })),
            )
            .onConflictDoUpdate({
              target: [schema.messages.userId, schema.messages.source, schema.messages.externalId],
              set: { labels: sql`excluded.labels`, snippet: sql`excluded.snippet`, isBulk: sql`excluded.is_bulk` },
            }),
        );
      }
    };

    let historyId = conn.gmailHistoryId;
    let parsed: ParsedMessage[] = [];
    let incremental = false;
    if (historyId) {
      try {
        const changes = await listChanges(api, historyId);
        parsed = (await fetchMessages(api, changes.changed)).map((m) => parseGmailMessage(m, conn.accountEmail));
        if (changes.deleted.length) {
          const del = await scoped((tx) =>
            tx.delete(schema.messages).where(and(eq(schema.messages.source, "email"), inArray(schema.messages.externalId, changes.deleted))).returning({ id: schema.messages.id }),
          );
          summary.emailsDeleted = del.length;
        }
        historyId = changes.historyId;
        incremental = true;
      } catch (e) {
        if (!(e instanceof HistoryExpired)) throw e;
      }
    }
    if (!incremental) {
      const profile = await getProfile(api); // take the history id first so nothing that arrives during the import is missed
      const ids = await listRecentMessageIds(api, days, maxInitial);
      const have = new Set(
        (await scoped((tx) => tx.select({ id: schema.messages.externalId }).from(schema.messages).where(eq(schema.messages.source, "email")))).map((r) => r.id),
      );
      // Save as we go, 100 at a time: if Google stops us halfway, the next pass carries on from here
      // instead of starting the whole import again.
      const todo = ids.filter((id) => !have.has(id));
      for (let i = 0; i < todo.length; i += 100) {
        const batch = (await fetchMessages(api, todo.slice(i, i + 100))).map((m) => parseGmailMessage(m, conn.accountEmail));
        await saveMessages(batch);
        parsed.push(...batch);
        await renewClaim();
        deps.log?.("first sync progress", { connectionId, read: Math.min(i + 100, todo.length), of: todo.length, alreadyHad: have.size });
      }
      historyId = profile.historyId;
    }
    if (incremental) await saveMessages(parsed);
    summary.emailsSaved = parsed.length;

    /* ---------- Calendar ---------- */
    let calToken = conn.calendarSyncToken;
    let cal: Awaited<ReturnType<typeof listEvents>>;
    let fullCal = !calToken;
    try {
      cal = await listEvents(api, { syncToken: calToken, fullSyncDays: days, now: now() });
    } catch (e) {
      if (!(e instanceof SyncTokenExpired)) throw e;
      fullCal = true;
      cal = await listEvents(api, { syncToken: null, fullSyncDays: days, now: now() });
    }
    const cancelled = cal.items.filter((e) => e.status === "cancelled").map((e) => e.id);
    const events = cal.items.filter((e) => e.status !== "cancelled").map((e) => parseEvent(e, cal.timeZone)).filter((e): e is ParsedEvent => e !== null);
    await scoped(async (tx) => {
      for (let i = 0; i < events.length; i += 200) {
        await tx
          .insert(schema.events)
          .values(events.slice(i, i + 200).map((e) => ({ userId, connectionId, ...e })))
          .onConflictDoUpdate({
            target: [schema.events.userId, schema.events.externalId],
            set: {
              title: sql`excluded.title`,
              startsAt: sql`excluded.starts_at`,
              endsAt: sql`excluded.ends_at`,
              allDay: sql`excluded.all_day`,
              attendees: sql`excluded.attendees`,
              videoLink: sql`excluded.video_link`,
              location: sql`excluded.location`,
            },
          });
      }
      let removed = 0;
      if (cancelled.length) removed += (await tx.delete(schema.events).where(inArray(schema.events.externalId, cancelled)).returning({ id: schema.events.id })).length;
      if (fullCal) {
        // a full sync is the truth for its window: drop events Google no longer has
        const keep = events.map((e) => e.externalId);
        const since = new Date(now().getTime() - days * 86400000);
        const stale = await tx
          .delete(schema.events)
          .where(and(gte(schema.events.startsAt, since), eq(schema.events.connectionId, connectionId), keep.length ? notInArray(schema.events.externalId, keep) : sql`true`))
          .returning({ id: schema.events.id });
        removed += stale.length;
      }
      summary.eventsDeleted = removed;
    });
    summary.eventsSaved = events.length;
    calToken = cal.nextSyncToken;

    /* ---------- People ---------- */
    const contacts = collectContacts(parsed, events, conn.accountEmail, now());
    const people = await scoped((tx) => upsertPeople(tx, userId, contacts));
    summary.peopleCreated = people.created;

    /* ---------- done ---------- */
    await scoped(async (tx) => {
      await tx
        .update(schema.connections)
        .set({ lastSyncAt: now(), gmailHistoryId: historyId, calendarSyncToken: calToken, syncStartedAt: null, lastError: null })
        .where(eq(schema.connections.id, connectionId));
      if (summary.firstSync) {
        await logAction(tx, {
          userId,
          actor: "system",
          action: "sync.google.first",
          summary: `Imported ${summary.emailsSaved} emails and ${summary.eventsSaved} calendar events; found ${summary.peopleCreated} people`,
          reason: `First sync of the last ${days} days`,
        });
      }
    });
    return summary;
  } catch (e) {
    const reauth = e instanceof ReauthRequired;
    const message = reauth ? e.message : `Sync failed: ${e instanceof Error ? e.message : String(e)}`;
    await scoped(async (tx) => {
      await tx
        .update(schema.connections)
        .set({ syncStartedAt: null, lastError: message, ...(reauth ? { status: "error" as const } : {}) })
        .where(eq(schema.connections.id, connectionId));
      if (reauth) await logAction(tx, { userId, actor: "system", action: "connection.google.expired", summary: "Google access expired. Reconnect Google in Settings." });
    });
    return { ...summary, error: message };
  }
}

/** Connections that are due: never synced, asked for, or not synced for `everyMinutes`. */
export async function dueGoogleConnections(systemDb: Db, everyMinutes = 2): Promise<string[]> {
  const rows = await systemDb
    .select({ id: schema.connections.id })
    .from(schema.connections)
    .where(
      and(
        eq(schema.connections.provider, "google"),
        eq(schema.connections.status, "active"),
        or(
          isNull(schema.connections.lastSyncAt),
          sql`${schema.connections.syncRequestedAt} is not null`,
          lt(schema.connections.lastSyncAt, sql`now() - make_interval(mins => ${everyMinutes})`),
        ),
        or(isNull(schema.connections.syncStartedAt), lt(schema.connections.syncStartedAt, sql`now() - interval '${sql.raw(CLAIM_TIMEOUT)}'`)),
      ),
    );
  return rows.map((r) => r.id);
}
