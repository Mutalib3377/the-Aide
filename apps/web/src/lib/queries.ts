import "server-only";
import { and, asc, count, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import { schema, withUser } from "@aide/db";
import { billsFor, meetingRequestsFor, snapReceipt, snapsFor, tripOnDay, tripReceipts, calendarSuggestions, datesFor, deliveriesFor, deliveriesForBrief, meetingPrep, meetingsWhileAway, passportWarning, routinesFor, tripById, tripsFor, upcomingTrips } from "@aide/ai";
import { CALENDAR_EVENTS_SCOPE, GMAIL_SEND_SCOPE } from "@aide/sync";
import { appDb } from "./db";
import { dayBounds } from "./time";

const { approvals, connections, events, messages, promises, actionsLog, people, organisations, reminders, briefs } = schema;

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
        lastError: connections.lastError,
        syncRequestedAt: connections.syncRequestedAt,
        syncStartedAt: connections.syncStartedAt,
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
    const needsReply = await tx.select().from(messages).where(eq(messages.triage, "needs_reply")).orderBy(desc(messages.receivedAt)).limit(5);
    const [unsorted] = await tx.select({ n: count() }).from(messages).where(and(isNull(messages.triage), eq(messages.isBulk, false)));
    const [due] = await tx.select({ n: count() }).from(reminders).where(eq(reminders.status, "sent"));
    const triageCounts = await tx
      .select({ triage: messages.triage, n: count() })
      .from(messages)
      .where(and(eq(messages.isFromUser, false), sql`${messages.triage} in ('urgent', 'needs_reply')`))
      .groupBy(messages.triage);
    const triageCount = (k: string) => triageCounts.find((c) => c.triage === k)?.n ?? 0;
    return {
      reminderCount: due?.n ?? 0,
      urgentCount: triageCount("urgent"),
      needsReplyCount: triageCount("needs_reply"),
      pending,
      schedule,
      oweCount: owe[0]?.n ?? 0,
      owedCount: owed[0]?.n ?? 0,
      urgent,
      needsReply,
      unsortedCount: unsorted?.n ?? 0,
      googleConnected: conns.some((c) => c.provider === "google" && c.status === "active"),
      googleNeedsReconnect: conns.some((c) => c.provider === "google" && c.status === "error"),
    };
  });
}

export type InboxTab = "all" | "urgent" | "needs_reply" | "handled" | "fyi";

/** Received email only: what she sent is in Gmail and feeds promises, not the inbox. */
export function getInbox(userId: string, tab: InboxTab) {
  return withUser(appDb(), userId, async (tx) => {
    const received = and(eq(messages.source, "email"), eq(messages.isFromUser, false));
    const [list, counts] = await Promise.all([
      tx
        .select()
        .from(messages)
        .where(tab === "all" ? received : and(received, eq(messages.triage, tab)))
        .orderBy(desc(messages.receivedAt))
        .limit(100),
      tx.select({ triage: messages.triage, n: count() }).from(messages).where(received).groupBy(messages.triage),
    ]);
    const byTriage = Object.fromEntries(counts.map((c) => [c.triage ?? "unsorted", c.n])) as Record<string, number>;
    const total = counts.reduce((a, c) => a + c.n, 0);
    return { list, counts: { all: total, ...byTriage } as Record<InboxTab | "unsorted", number | undefined> };
  });
}

export function getPeople(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({
        id: people.id,
        name: people.name,
        emails: people.emails,
        lastContactAt: people.lastContactAt,
        cadenceDays: people.cadenceDays,
        org: organisations.name,
      })
      .from(people)
      .leftJoin(organisations, eq(people.orgId, organisations.id))
      .orderBy(sql`${people.lastContactAt} desc nulls last`, asc(people.name))
      .limit(500),
  );
}

export function getUpcomingEvents(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx.select().from(events).where(gte(events.endsAt, new Date())).orderBy(asc(events.startsAt)).limit(100),
  );
}

/** Open promises with who they involve and the email they came from. */
export function getPromises(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({
        id: promises.id,
        direction: promises.direction,
        text: promises.text,
        dueAt: promises.dueAt,
        sourceType: promises.sourceType,
        sourceExcerpt: promises.sourceExcerpt,
        person: people.name,
        sourceSubject: sql<string | null>`coalesce(${messages.subject}, ${schema.meetings.title})`,
        sourceAt: sql<Date | null>`coalesce(${messages.receivedAt}, ${schema.meetings.startedAt})`.mapWith(messages.receivedAt),
        meetingId: schema.meetings.id,
      })
      .from(promises)
      .leftJoin(people, eq(promises.personId, people.id))
      .leftJoin(messages, and(eq(promises.sourceType, "email"), sql`${promises.sourceId} = ${messages.id}::text`))
      .leftJoin(schema.meetings, and(eq(promises.sourceType, "meeting"), sql`${promises.sourceId} = ${schema.meetings.id}::text`))
      .where(eq(promises.status, "open"))
      .orderBy(sql`${promises.dueAt} asc nulls last`, desc(promises.createdAt))
      .limit(200),
  );
}

export function getActivity(userId: string) {
  return withUser(appDb(), userId, (tx) => tx.select().from(actionsLog).orderBy(desc(actionsLog.createdAt)).limit(200));
}

/** Email drafts waiting for her, newest first. */
export function getPendingApprovals(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select()
      .from(approvals)
      .where(eq(approvals.status, "pending"))
      .orderBy(desc(approvals.createdAt))
      .limit(50),
  );
}

export function getRecentDecisions(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select()
      .from(approvals)
      .where(sql`${approvals.status} in ('executed', 'rejected')`)
      .orderBy(desc(approvals.decidedAt))
      .limit(10),
  );
}

export function getConversations(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx.select().from(schema.conversations).orderBy(desc(schema.conversations.updatedAt)).limit(30),
  );
}

export function getConversationMessages(userId: string, conversationId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({ role: schema.chatMessages.role, content: schema.chatMessages.content })
      .from(schema.chatMessages)
      .where(eq(schema.chatMessages.conversationId, conversationId))
      .orderBy(asc(schema.chatMessages.position)),
  );
}

/** Today's morning brief, if the worker has written it (day is her local date, YYYY-MM-DD). */
export function getBrief(userId: string, day: string) {
  return withUser(appDb(), userId, async (tx) => (await tx.select().from(briefs).where(eq(briefs.day, day)).limit(1))[0] ?? null);
}

/** Reminders showing now: due, outside quiet hours, not yet dealt with. */
export function getActiveReminders(userId: string) {
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({ id: reminders.id, kind: reminders.kind, text: reminders.text, fireAt: reminders.fireAt, dedupeKey: reminders.dedupeKey, person: people.name, hasEmail: sql<boolean>`coalesce(cardinality(${people.emails}) > 0, false)` })
      .from(reminders)
      .leftJoin(people, eq(reminders.personId, people.id))
      .where(eq(reminders.status, "sent"))
      .orderBy(asc(reminders.fireAt))
      .limit(20),
  );
}

/** Meetings with notes, newest first. */
export function getMeetings(userId: string) {
  const m = schema.meetings;
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({ id: m.id, title: m.title, status: m.status, startedAt: m.startedAt, createdAt: m.createdAt, summary: m.summary, eventId: m.eventId, actions: sql<number>`coalesce(jsonb_array_length(${m.minutes}->'actionItems'), 0)::int` })
      .from(m)
      .orderBy(desc(sql`coalesce(${m.startedAt}, ${m.createdAt})`))
      .limit(100),
  );
}

export function getMeeting(userId: string, id: string) {
  return withUser(appDb(), userId, async (tx) => {
    const [meeting] = await tx.select().from(schema.meetings).where(eq(schema.meetings.id, id));
    if (!meeting) return null;
    const [event] = meeting.eventId ? await tx.select().from(events).where(eq(events.id, meeting.eventId)) : [];
    const [recap] = await tx.select({ id: schema.approvals.id, status: schema.approvals.status }).from(schema.approvals).where(eq(schema.approvals.sourceId, `meeting:${id}`));
    const openPromises = await tx.select({ id: promises.id, status: promises.status }).from(promises).where(and(eq(promises.sourceType, "meeting"), eq(promises.sourceId, id)));
    return { meeting, event: event ?? null, recap: recap ?? null, promiseCount: openPromises.filter((p) => p.status === "open").length };
  });
}

/** One calendar event, its notes if any, and what she should know walking in. */
export function getEventDetail(userId: string, user: { email: string }, id: string) {
  return withUser(appDb(), userId, async (tx) => {
    const [event] = await tx.select().from(events).where(eq(events.id, id));
    if (!event) return null;
    const [meeting] = await tx.select({ id: schema.meetings.id, status: schema.meetings.status, summary: schema.meetings.summary, botId: schema.meetings.botId, botStatus: schema.meetings.botStatus, lastError: schema.meetings.lastError }).from(schema.meetings).where(eq(schema.meetings.eventId, id));
    return { event, meeting: meeting ?? null, prep: await meetingPrep(tx, user, event) };
  });
}

/** Meetings from the last few days, newest first, so she can add notes after the fact. */
export function getRecentEvents(userId: string, days = 5) {
  const now = new Date();
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({ id: events.id, title: events.title, startsAt: events.startsAt, hasNotes: sql<boolean>`exists (select 1 from meetings m where m.event_id = ${events.id} and m.status <> 'scheduled')` })
      .from(events)
      .where(and(lt(events.endsAt, now), gte(events.startsAt, new Date(now.getTime() - days * 86400_000)), eq(events.allDay, false)))
      .orderBy(desc(events.startsAt))
      .limit(20),
  );
}

/** Her email rules, oldest first (the order they are checked), with how many emails each has matched. */
export function getRules(userId: string) {
  const r = schema.rules;
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({ id: r.id, name: r.name, enabled: r.enabled, condition: r.condition, action: r.action, matched: sql<number>`(select count(*)::int from messages m where m.rule_id = ${r.id})` })
      .from(r)
      .where(eq(r.trigger, "email"))
      .orderBy(asc(r.createdAt)),
  );
}

/** Emails in and emails that needed her, per local day, for the last 7 days (oldest first). */
export function getWeek(userId: string, timeZone: string) {
  const { start: todayStart } = dayBounds(timeZone);
  const from = new Date(todayStart.getTime() - 6 * 86400_000);
  return withUser(appDb(), userId, async (tx) => {
    const rows = await tx
      .select({
        day: sql<string>`to_char(${messages.receivedAt} at time zone ${timeZone}, 'YYYY-MM-DD')`,
        total: count(),
        needs: sql<number>`count(*) filter (where ${messages.triage} in ('urgent', 'needs_reply'))`.mapWith(Number),
      })
      .from(messages)
      .where(and(eq(messages.isFromUser, false), gte(messages.receivedAt, from)))
      .groupBy(sql`1`);
    const days: { day: string; total: number; needs: number }[] = [];
    for (let i = 0; i < 7; i++) {
      const at = new Date(from.getTime() + i * 86400_000 + 12 * 3600_000);
      const key = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
      const r = rows.find((x) => x.day === key);
      days.push({ day: key, total: r?.total ?? 0, needs: r?.needs ?? 0 });
    }
    return days;
  });
}

/** Promises she made in the last 30 days: kept, open, overdue. */
export function getPromiseStats(userId: string) {
  const since = new Date(Date.now() - 30 * 86400_000);
  return withUser(appDb(), userId, async (tx) => {
    const [r] = await tx
      .select({
        done: sql<number>`count(*) filter (where ${promises.status} = 'done')`.mapWith(Number),
        open: sql<number>`count(*) filter (where ${promises.status} = 'open' and (${promises.dueAt} is null or ${promises.dueAt} >= now()))`.mapWith(Number),
        overdue: sql<number>`count(*) filter (where ${promises.status} = 'open' and ${promises.dueAt} < now())`.mapWith(Number),
      })
      .from(promises)
      .where(and(eq(promises.direction, "owe"), sql`(${promises.status} = 'open' or ${promises.updatedAt} >= ${since.toISOString()}::timestamptz)`));
    return { done: r?.done ?? 0, open: r?.open ?? 0, overdue: r?.overdue ?? 0 };
  });
}

/** Her meetings in the next week (not all-day), with whether the note-taker is booked for each. */
export function getUpcomingMeetings(userId: string, days = 7) {
  const now = new Date();
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({
        id: events.id,
        title: events.title,
        startsAt: events.startsAt,
        endsAt: events.endsAt,
        videoLink: events.videoLink,
        joinDecision: events.joinDecision,
        joinReason: events.joinReason,
        meetingId: schema.meetings.id,
        meetingStatus: schema.meetings.status,
        botId: schema.meetings.botId,
        botStatus: schema.meetings.botStatus,
      })
      .from(events)
      .leftJoin(schema.meetings, eq(schema.meetings.eventId, events.id))
      .where(and(eq(events.allDay, false), gte(events.endsAt, now), lt(events.startsAt, new Date(now.getTime() + days * 86400_000))))
      .orderBy(asc(events.startsAt))
      .limit(30),
  );
}

/** Today's meetings without notes yet, for "which meeting is this?" on the recorder. */
export function getRecordableEvents(userId: string, timeZone: string) {
  const { start, end } = dayBounds(timeZone);
  return withUser(appDb(), userId, (tx) =>
    tx
      .select({ id: events.id, title: events.title, startsAt: events.startsAt, endsAt: events.endsAt })
      .from(events)
      .where(and(eq(events.allDay, false), gte(events.startsAt, start), lt(events.startsAt, end), sql`not exists (select 1 from meetings m where m.event_id = ${events.id} and m.status in ('processing', 'ready'))`))
      .orderBy(asc(events.startsAt)),
  );
}

/** Her routines with progress for one day (today by default), streaks and the last 7 days. */
export function getRoutines(userId: string, timeZone: string, day: string, includeArchived = false) {
  return withUser(appDb(), userId, (tx) => routinesFor(tx, { id: userId, timezone: timeZone }, day, { includeArchived }));
}

/** Her bills (upcoming, plus paid and cancelled ones), with the subject of the email each came from. */
export function getBills(userId: string, day: string) {
  return withUser(appDb(), userId, async (tx) => {
    const list = await billsFor(tx, { id: userId }, day, { includeClosed: true });
    const ids = list.map((b) => b.messageId).filter((x): x is string => !!x);
    const subjects = ids.length ? await tx.select({ id: messages.id, subject: messages.subject, from: messages.fromName, fromAddress: messages.fromAddress }).from(messages).where(inArray(messages.id, ids)) : [];
    const byId = new Map(subjects.map((s) => [s.id, s]));
    return list.map((b) => ({ ...b, email: b.messageId ? (byId.get(b.messageId) ?? null) : null }));
  });
}

/** Her weekly reviews (dates only, newest first) and one in full: the asked-for week, else the latest. */
export function getReviews(userId: string, weekEnd?: string) {
  return withUser(appDb(), userId, async (tx) => {
    const r = schema.weeklyReviews;
    const list = await tx.select({ id: r.id, weekEnd: r.weekEnd }).from(r).orderBy(desc(r.weekEnd)).limit(12);
    const pick = list.find((x) => x.weekEnd === weekEnd) ?? list[0];
    const [review] = pick ? await tx.select().from(r).where(eq(r.id, pick.id)) : [];
    if (review && !review.seenAt) await tx.update(r).set({ seenAt: new Date() }).where(eq(r.id, review.id));
    return { list, review: review ?? null };
  });
}

/** The latest review if it's from the last few days and she hasn't opened it. */
export function getUnseenReview(userId: string, sinceDay: string) {
  return withUser(appDb(), userId, async (tx) => {
    const r = schema.weeklyReviews;
    const [row] = await tx.select({ weekEnd: r.weekEnd, summary: r.summary }).from(r).where(and(isNull(r.seenAt), gte(r.weekEnd, sinceDay))).orderBy(desc(r.weekEnd)).limit(1);
    return row ?? null;
  });
}

/** Her important dates (with archived ones), birthdays spotted in her calendar, and her people for linking. */
export function getDates(userId: string, timeZone: string, today: string) {
  return withUser(appDb(), userId, async (tx) => {
    const list = await datesFor(tx, { id: userId }, today, { includeArchived: true });
    const suggestions = await calendarSuggestions(tx, { id: userId, timezone: timeZone }, today);
    const folks = await tx.select({ id: people.id, name: people.name }).from(people).orderBy(asc(people.name)).limit(500);
    return { list, suggestions, people: folks };
  });
}

/** Her trips with their bookings: current and coming first, then the past year's, cancelled ones too. */
export function getTrips(userId: string, today: string) {
  return withUser(appDb(), userId, (tx) => tripsFor(tx, { id: userId }, today, { includeClosed: true }));
}

/** One trip in full: bookings (with the email each came from), meetings while she's away, and a passport warning. */
export function getTrip(userId: string, timeZone: string, id: string, today: string) {
  return withUser(appDb(), userId, async (tx) => {
    const found = await tripById(tx, { id: userId }, id);
    if (!found) return null;
    const user = { id: userId, timezone: timeZone };
    const ids = found.items.map((i) => i.messageId).filter((x): x is string => !!x);
    const subjects = ids.length ? await tx.select({ id: messages.id, subject: messages.subject }).from(messages).where(inArray(messages.id, ids)) : [];
    const byId = new Map(subjects.map((s) => [s.id, s.subject]));
    return {
      ...found,
      items: found.items.map((i) => ({ ...i, emailSubject: i.messageId ? (byId.get(i.messageId) ?? null) : null })),
      away: await meetingsWhileAway(tx, user, found.trip, found.items),
      passport: found.trip.endDay >= today ? await passportWarning(tx, user, found.trip, today) : null,
    };
  });
}

/** The trip she's on, or the next one in the coming week, for the Overview banner. */
export async function getNextTrip(userId: string, timeZone: string) {
  const list = await withUser(appDb(), userId, (tx) => upcomingTrips(tx, { id: userId, timezone: timeZone }, new Date(), 7));
  return list[0] ?? null;
}

/** Her deliveries: open ones and ones delivered or cancelled in the last two weeks, plus trips (to flag "you're away"). */
export function getDeliveries(userId: string, today: string) {
  return withUser(appDb(), userId, async (tx) => {
    const list = await deliveriesFor(tx, { id: userId }, new Date());
    const away = await tx.select({ title: schema.trips.title, destination: schema.trips.destination, startDay: schema.trips.startDay, endDay: schema.trips.endDay }).from(schema.trips).where(and(eq(schema.trips.status, "planned"), gte(schema.trips.endDay, today)));
    return { list, away };
  });
}

/** Parcels that need a look today (arriving, late, a problem), for the Overview banner. */
export function getParcelNews(userId: string, timeZone: string) {
  return withUser(appDb(), userId, (tx) => deliveriesForBrief(tx, { id: userId, timezone: timeZone }, new Date()));
}

export function getSnaps(userId: string) {
  return withUser(appDb(), userId, (tx) => snapsFor(tx, userId, 60));
}

/** One snap, a trip it might belong with, and trips she could keep a receipt with. */
export function getSnap(userId: string, id: string, today: string) {
  return withUser(appDb(), userId, async (tx) => {
    const [snap] = await tx.select().from(schema.snaps).where(eq(schema.snaps.id, id));
    if (!snap) return null;
    const t = schema.trips;
    const from = new Date(Date.parse(today) - 120 * 86400_000).toISOString().slice(0, 10);
    const trips = await tx.select({ id: t.id, title: t.title, startDay: t.startDay, endDay: t.endDay }).from(t).where(and(eq(t.status, "planned"), gte(t.endDay, from))).orderBy(desc(t.startDay)).limit(12);
    const receipt = snapReceipt(snap);
    const suggested = snap.tripId ? null : await tripOnDay(tx, userId, snap.day ?? receipt?.date ?? null);
    return { snap, trips, suggested };
  });
}

export function getTripReceipts(userId: string, tripId: string) {
  return withUser(appDb(), userId, (tx) => tripReceipts(tx, tripId));
}

/** Meetings Lunga is arranging (and ones finished in the last three weeks), the people she can pick from, and whether Lunga can book. */
export function getArrangements(userId: string) {
  return withUser(appDb(), userId, async (tx) => {
    const list = await meetingRequestsFor(tx, userId);
    const people = await tx.select({ name: schema.people.name, emails: schema.people.emails }).from(schema.people).where(sql`cardinality(${schema.people.emails}) > 0`).orderBy(schema.people.name).limit(300);
    const [conn] = await tx.select({ scopes: schema.connections.scopes }).from(schema.connections).where(and(eq(schema.connections.provider, "google"), eq(schema.connections.status, "active")));
    return { list, people, canBook: !!conn?.scopes.includes(CALENDAR_EVENTS_SCOPE), canSend: !!conn?.scopes.includes(GMAIL_SEND_SCOPE) };
  });
}
