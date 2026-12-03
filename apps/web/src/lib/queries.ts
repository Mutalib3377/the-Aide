import "server-only";
import { and, asc, count, desc, eq, gte, lt } from "drizzle-orm";
import { schema, withUser } from "@aide/db";
import { appDb } from "./db";
import { dayBounds } from "./time";

const { approvals, connections, events, messages, promises, actionsLog } = schema;

export function getConnections(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({
        id: connections.id,
        provider: connections.provider,
        accountEmail: connections.accountEmail,
        status: connections.status,
        scopes: connections.scopes,
        lastSyncAt: connections.lastSyncAt,
      })
      .from(connections)
      .orderBy(asc(connections.createdAt)),
  );
}

export function getToday(userId: string, timeZone: string) {
  const { start, end } = dayBounds(timeZone);
  return withUser(appDb(), userId, async (tx) => {
    const [pending, schedule, owe, owed, urgent, conns] = await Promise.all([
      tx.select().from(approvals).where(eq(approvals.status, "pending")).orderBy(desc(approvals.createdAt)).limit(10),
      tx.select().from(events).where(and(gte(events.startsAt, start), lt(events.startsAt, end))).orderBy(asc(events.startsAt)),
      tx.select({ n: count() }).from(promises).where(and(eq(promises.status, "open"), eq(promises.direction, "owe"))),
      tx.select({ n: count() }).from(promises).where(and(eq(promises.status, "open"), eq(promises.direction, "owed"))),
      tx.select().from(messages).where(eq(messages.triage, "urgent")).orderBy(desc(messages.receivedAt)).limit(5),
      tx.select({ provider: connections.provider, status: connections.status }).from(connections),
    ]);
    return {
      pending,
      schedule,
      oweCount: owe[0]?.n ?? 0,
      owedCount: owed[0]?.n ?? 0,
      urgent,
      googleConnected: conns.some((c) => c.provider === "google" && c.status === "active"),
    };
  });
}

export function getInbox(userId: string, tab: "urgent" | "handled" | "fyi") {
  return withUser(appDb(), userId, (tx) =>
    tx.select().from(messages).where(eq(messages.triage, tab)).orderBy(desc(messages.receivedAt)).limit(100),
  );
}

export function getUpcomingEvents(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx.select().from(events).where(gte(events.endsAt, new Date())).orderBy(asc(events.startsAt)).limit(100),
  );
}

export function getPromises(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx.select().from(promises).where(eq(promises.status, "open")).orderBy(asc(promises.dueAt)).limit(200),
  );
}

export function getActivity(userId: string) {
  return withUser(appDb(), userId, (tx) => tx.select().from(actionsLog).orderBy(desc(actionsLog.createdAt)).limit(200));
}
