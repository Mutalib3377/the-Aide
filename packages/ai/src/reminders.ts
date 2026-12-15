import { and, eq, gt, inArray, isNotNull, lt, sql } from "drizzle-orm";
import { schema, withUser, type Db, type ReminderKind, type Tx, type User } from "@aide/db";
import { isAutomatedAddress } from "@aide/sync";
import { addDays, atLocal, inQuietHours, localDay } from "./localtime";
import { stripQuoted } from "./triage";
import { completeRoutineReminder, routineReminders, staleRoutineReminder } from "./routines";
import { billReminders, completeBillReminder, staleBillReminder } from "./bills";
import { dateReminders } from "./dates";
import { tripReminders } from "./trips";
import { completeDeliveryReminder, deliveryReminders } from "./deliveries";
import { textArray } from "./sql";

/** Days without a reply before Lunga mentions an email she sent. */
export const FOLLOW_UP_AFTER_DAYS = 3;
/** Older than this, a silent thread is probably not worth chasing. */
export const FOLLOW_UP_WINDOW_DAYS = 14;

/** "2026-11-28" → "28 Nov". */
const niceDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

type NewReminder = { kind: ReminderKind; dedupeKey: string; text: string; fireAt: Date; promiseId?: string; personId?: string | null; messageId?: string; routineId?: string; billId?: string; dateId?: string; tripId?: string; deliveryId?: string };


/**
 * Works out which reminders she should have, from the current state of her
 * promises, sent email and people. Safe to run any number of times: each cause
 * has one dedupe key, and reminders whose cause has gone away are cancelled.
 */
export async function planReminders(tx: Tx, user: User, now: Date): Promise<{ created: number; cancelled: number }> {
  const tz = user.timezone;
  const want: NewReminder[] = [];

  // Promises with a date: hers on the morning they are due, theirs the morning after.
  const promises = await tx
    .select({ id: schema.promises.id, direction: schema.promises.direction, text: schema.promises.text, dueAt: schema.promises.dueAt, personId: schema.promises.personId, person: schema.people.name })
    .from(schema.promises)
    .leftJoin(schema.people, eq(schema.promises.personId, schema.people.id))
    .where(and(eq(schema.promises.userId, user.id), eq(schema.promises.status, "open"), isNotNull(schema.promises.dueAt)));
  for (const p of promises) {
    const dueDay = localDay(p.dueAt!, tz);
    if (p.direction === "owe") {
      const morning = atLocal(dueDay, "09:00", tz);
      want.push({
        kind: "promise_due",
        dedupeKey: `promise:${p.id}`,
        text: p.person ? `You promised ${p.person}: ${p.text}` : `You promised: ${p.text}`,
        fireAt: morning < p.dueAt! ? morning : new Date(p.dueAt!.getTime() - 2 * 3600_000),
        promiseId: p.id,
        personId: p.personId,
      });
    } else {
      want.push({
        kind: "promise_owed",
        dedupeKey: `owed:${p.id}`,
        text: `${p.person ?? "Someone"} was due to send this by ${niceDay(dueDay)}: ${p.text}`,
        fireAt: atLocal(addDays(dueDay, 1), "09:00", tz),
        promiseId: p.id,
        personId: p.personId,
      });
    }
  }

  // Questions she sent that nobody answered: the last email in its thread, sent 3 to 14 days ago.
  const m = schema.messages;
  const sent = await tx
    .select()
    .from(m)
    .where(
      and(
        eq(m.userId, user.id),
        eq(m.isFromUser, true),
        lt(m.receivedAt, new Date(now.getTime() - FOLLOW_UP_AFTER_DAYS * 86400_000)),
        gt(m.receivedAt, new Date(now.getTime() - FOLLOW_UP_WINDOW_DAYS * 86400_000)),
        sql`not exists (select 1 from messages later where later.user_id = ${m.userId} and later.thread_id = ${m.threadId} and later.received_at > ${m.receivedAt})`,
      ),
    )
    .limit(50);
  const recipients = [...new Set(sent.map((s) => s.toAddresses[0]).filter((x): x is string => !!x))];
  const people = recipients.length
    ? await tx.select({ id: schema.people.id, name: schema.people.name, emails: schema.people.emails }).from(schema.people).where(and(eq(schema.people.userId, user.id), sql`${schema.people.emails} && array[${sql.join(recipients.map((r) => sql`${r}`), sql`, `)}]::text[]`))
    : [];
  for (const s of sent) {
    const to = s.toAddresses[0];
    if (!to || isAutomatedAddress(to) || !stripQuoted(s.bodyText ?? "").includes("?")) continue;
    const person = people.find((p) => p.emails.includes(to));
    want.push({
      kind: "follow_up",
      dedupeKey: `followup:${s.id}`,
      text: `No reply from ${person?.name ?? to} to "${s.subject ?? "(no subject)"}" since ${niceDay(localDay(s.receivedAt, tz))}.`,
      fireAt: atLocal(addDays(localDay(s.receivedAt, tz), FOLLOW_UP_AFTER_DAYS), "09:00", tz),
      messageId: s.id,
      personId: person?.id ?? null,
    });
  }

  // People she wants to keep in touch with, once the gap passes the rhythm she set.
  const touch = await tx
    .select()
    .from(schema.people)
    .where(and(eq(schema.people.userId, user.id), isNotNull(schema.people.cadenceDays), isNotNull(schema.people.lastContactAt)));
  for (const p of touch) {
    const lastDay = localDay(p.lastContactAt!, tz);
    want.push({
      kind: "keep_in_touch",
      dedupeKey: `touch:${p.id}:${lastDay}`,
      text: `It's been a while since you were in touch with ${p.name} (last contact ${niceDay(lastDay)}).`,
      fireAt: atLocal(addDays(lastDay, p.cadenceDays!), "10:00", tz),
      personId: p.id,
    });
  }

  // Her routines that have a reminder time and aren't done today.
  want.push(...(await routineReminders(tx, user, now)));

  // Bills, renewals and trials, a few days before they're due.
  want.push(...(await billReminders(tx, user, now)));

  // Birthdays, anniversaries and expiry dates: a few days before and on the day.
  const dates = await dateReminders(tx, user, now);
  want.push(...dates);

  // Trips: pack the evening before, check in, leave for the airport.
  const trips = await tripReminders(tx, user, now);
  want.push(...trips);

  // Deliveries: arriving today, late, a problem, or due while she's away.
  const parcels = await deliveryReminders(tx, user, now);
  want.push(...parcels);

  let created = 0;
  if (want.length) {
    const rows = await tx
      .insert(schema.reminders)
      .values(want.map((w) => ({ ...w, userId: user.id })))
      .onConflictDoNothing()
      .returning({ id: schema.reminders.id });
    created = rows.length;
  }

  // Cancel reminders whose reason has gone: promise closed, a reply arrived, she got back in touch.
  const r = schema.reminders;
  const open = sql`${r.status} in ('scheduled', 'sent')`;
  const cancelled = await tx
    .update(r)
    .set({ status: "cancelled" })
    .where(
      and(
        eq(r.userId, user.id),
        open,
        sql`(
          (${r.promiseId} is not null and not exists (select 1 from promises p where p.id = ${r.promiseId} and p.status = 'open'))
          or (${r.kind} = 'follow_up' and exists (select 1 from messages o join messages later on later.user_id = o.user_id and later.thread_id = o.thread_id and later.received_at > o.received_at where o.id = ${r.messageId}))
          or ${staleRoutineReminder(r, user.timezone, localDay(now, tz))}
          or ${staleBillReminder(r)}
          or (${r.kind} = 'date' and not (${r.dedupeKey} = any(${textArray(dates.length ? dates.map((d) => d.dedupeKey) : ["-"])})))
          or (${r.kind} = 'trip' and not (${r.dedupeKey} = any(${textArray(trips.length ? trips.map((d) => d.dedupeKey) : ["-"])})))
          or (${r.kind} = 'delivery' and not (${r.dedupeKey} = any(${textArray(parcels.length ? parcels.map((d) => d.dedupeKey) : ["-"])})))
          or (${r.kind} = 'keep_in_touch' and exists (select 1 from people pe where pe.id = ${r.personId} and (pe.cadence_days is null or pe.last_contact_at is null or ${r.dedupeKey} <> 'touch:' || pe.id || ':' || to_char(pe.last_contact_at at time zone ${user.timezone}, 'YYYY-MM-DD'))))
        )`,
      ),
    )
    .returning({ id: r.id });
  return { created, cancelled: cancelled.length };
}

/** Shows reminders that are due, unless it's her quiet hours (they wait until morning). */
export async function fireDueReminders(tx: Tx, user: User, now: Date): Promise<number> {
  if (inQuietHours(now, user)) return 0;
  const fired = await tx
    .update(schema.reminders)
    .set({ status: "sent", firedAt: now })
    .where(and(eq(schema.reminders.userId, user.id), eq(schema.reminders.status, "scheduled"), lt(schema.reminders.fireAt, new Date(now.getTime() + 1))))
    .returning({ id: schema.reminders.id });
  return fired.length;
}

export async function remindUser(userId: string, deps: { appDb: Db; now?: () => Date }) {
  const now = deps.now?.() ?? new Date();
  return withUser(deps.appDb, userId, async (tx) => {
    const [user] = await tx.select().from(schema.users).where(eq(schema.users.id, userId));
    if (!user) return null;
    const plan = await planReminders(tx, user, now);
    const fired = await fireDueReminders(tx, user, now);
    return { userId, ...plan, fired };
  });
}

/** Snooze: hide it until 9am tomorrow, her time. */
export async function snoozeReminder(tx: Tx, user: User, id: string, now = new Date()): Promise<boolean> {
  const until = atLocal(addDays(localDay(now, user.timezone), 1), "09:00", user.timezone);
  const r = await tx.update(schema.reminders).set({ status: "scheduled", fireAt: until, firedAt: null }).where(and(eq(schema.reminders.id, id), inArray(schema.reminders.status, ["sent", "scheduled"]))).returning({ id: schema.reminders.id });
  return r.length > 0;
}

/** Done: closes the reminder, and the promise behind it if there is one. */
export async function completeReminder(tx: Tx, user: User, id: string, mode: "done" | "dismiss"): Promise<boolean> {
  const [r] = await tx.update(schema.reminders).set({ status: "cancelled" }).where(and(eq(schema.reminders.id, id), inArray(schema.reminders.status, ["sent", "scheduled"]))).returning();
  if (!r) return false;
  if (mode === "done" && r.routineId && r.dedupeKey) {
    await completeRoutineReminder(tx, user, r.routineId, r.dedupeKey.split(":")[2]!);
  }
  if (mode === "done" && r.billId) await completeBillReminder(tx, user, r.billId);
  if (mode === "done" && r.deliveryId && r.dedupeKey) await completeDeliveryReminder(tx, user, r.deliveryId, r.dedupeKey);
  if (mode === "done" && r.promiseId) {
    await tx.update(schema.promises).set({ status: "done", completedAt: new Date() }).where(and(eq(schema.promises.id, r.promiseId), eq(schema.promises.status, "open")));
  }
  return true;
}

/** Every user, for the worker's reminder and brief pass (owner connection: reads ids only). */
export async function allUserIds(systemDb: Db): Promise<string[]> {
  return (await systemDb.select({ id: schema.users.id }).from(schema.users)).map((u) => u.id);
}
