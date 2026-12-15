import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { logAction, schema, type Routine, type RoutineKind, type Tx, type User } from "@aide/db";
import { addDays, atLocal, localDay } from "./localtime";

/*
 * Daily routines: things she wants to do on certain days (gym, vitamins, 8 glasses of water,
 * read 20 minutes, rate her sleep). She logs each day; Lunga shows streaks, reminds her at the
 * time she set, and points out when a meeting lands on a routine's slot.
 */

export const MAX_ROUTINES = 30;
export const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;

/** 0 = Sunday ... 6 = Saturday, for a YYYY-MM-DD day. */
export const weekday = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();

export const isScheduled = (r: Pick<Routine, "days">, day: string) => r.days.includes(weekday(day));

/** Has the day's goal been met? A rating counts once it's given. */
export function isDone(r: Pick<Routine, "kind" | "target">, value: number | undefined): boolean {
  if (value === undefined || value <= 0) return false;
  if (r.kind === "count" || r.kind === "minutes") return value >= (r.target ?? 1);
  return true;
}

/**
 * Days in a row she met the goal, counting only the days the routine applies. Today counts once it's
 * done; if today isn't done yet the streak still stands from yesterday.
 */
export function streak(r: Pick<Routine, "kind" | "target" | "days" | "createdAt">, values: Map<string, number>, today: string, timeZone: string): number {
  const born = localDay(r.createdAt, timeZone);
  let n = 0;
  let day = today;
  if (!isDone(r, values.get(today))) day = addDays(today, -1);
  for (let i = 0; i < 400 && day >= born; i++, day = addDays(day, -1)) {
    if (!isScheduled(r, day)) continue;
    if (!isDone(r, values.get(day))) break;
    n++;
  }
  return n;
}

/** "Every day", "Weekdays", "Weekends" or "Mon, Wed, Fri". */
export function describeDays(days: number[]): string {
  const set = [...new Set(days)].sort();
  if (set.length === 7) return "Every day";
  if (set.join() === "1,2,3,4,5") return "Weekdays";
  if (set.join() === "0,6") return "Weekends";
  return set.map((d) => DAY_NAMES[d]).join(", ");
}

/** "8 glasses" style goal text. */
export function describeGoal(r: Pick<Routine, "kind" | "target">): string {
  if (r.kind === "minutes") return `${r.target ?? 0} min`;
  if (r.kind === "count") return `${r.target ?? 0} times`;
  if (r.kind === "rating") return "Rate 1 to 5";
  return "Tick when done";
}

/** The value logged when she just says "done". */
export const doneValue = (r: Pick<Routine, "kind" | "target">) => (r.kind === "count" || r.kind === "minutes" ? (r.target ?? 1) : r.kind === "rating" ? 3 : 1);

export type RoutineInput = { name: string; kind: RoutineKind; target: number | null; days: number[]; remindAt: string | null };

/** Tidies what she typed (or the model sent). Throws a plain message when it can't be used. */
export function cleanRoutine(input: { name: string; kind: string; target?: number | null; days?: number[] | null; remindAt?: string | null }): RoutineInput {
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 80);
  if (!name) throw new Error("Give the routine a name.");
  const kind = (["check", "count", "minutes", "rating"] as const).find((k) => k === input.kind) ?? "check";
  let target: number | null = null;
  if (kind === "count" || kind === "minutes") {
    target = Math.round(Number(input.target ?? 0));
    if (!Number.isFinite(target) || target < 1 || target > (kind === "minutes" ? 1440 : 1000)) throw new Error(kind === "minutes" ? "Set how many minutes a day (1 to 1440)." : "Set a daily goal (1 to 1000).");
  }
  const days = [...new Set((input.days?.length ? input.days : [0, 1, 2, 3, 4, 5, 6]).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  if (!days.length) throw new Error("Pick at least one day.");
  const remindAt = input.remindAt?.trim() || null;
  if (remindAt && !/^([01]\d|2[0-3]):[0-5]\d$/.test(remindAt)) throw new Error("Reminder time should look like 07:30.");
  return { name, kind, target, days, remindAt };
}

/** Saves her value for a routine on a day. A value of 0 clears it. */
export async function logRoutine(tx: Tx, user: Pick<User, "id">, routine: Pick<Routine, "id" | "kind" | "target">, day: string, value: number): Promise<void> {
  const max = routine.kind === "rating" ? 5 : routine.kind === "check" ? 1 : 100_000;
  const v = Math.max(0, Math.min(max, Math.round(value)));
  const l = schema.routineLogs;
  if (v === 0) {
    await tx.delete(l).where(and(eq(l.routineId, routine.id), eq(l.day, day)));
  } else {
    await tx.insert(l).values({ userId: user.id, routineId: routine.id, day, value: v }).onConflictDoUpdate({ target: [l.routineId, l.day], set: { value: v, updatedAt: new Date() } });
  }
  // A reminder for a routine she's now done is no longer needed.
  if (isDone(routine, v)) {
    await tx
      .update(schema.reminders)
      .set({ status: "cancelled" })
      .where(and(eq(schema.reminders.routineId, routine.id), sql`${schema.reminders.dedupeKey} like ${`routine:${routine.id}:${day}:%`}`, inArray(schema.reminders.status, ["scheduled", "sent"])));
  }
}

export type RoutineToday = Routine & { value: number | undefined; done: boolean; streak: number; week: { day: string; scheduled: boolean; done: boolean; value: number | undefined }[] };

/** Her routines with today's value, streak and the last 7 days. */
export async function routinesFor(tx: Tx, user: Pick<User, "id" | "timezone">, day: string, opts: { includeArchived?: boolean } = {}): Promise<RoutineToday[]> {
  const list = await tx
    .select()
    .from(schema.routines)
    .where(and(eq(schema.routines.userId, user.id), opts.includeArchived ? sql`true` : eq(schema.routines.archived, false)))
    .orderBy(sql`${schema.routines.remindAt} asc nulls last`, asc(schema.routines.createdAt));
  if (!list.length) return [];
  const logs = await tx
    .select({ routineId: schema.routineLogs.routineId, day: schema.routineLogs.day, value: schema.routineLogs.value })
    .from(schema.routineLogs)
    .where(and(eq(schema.routineLogs.userId, user.id), gte(schema.routineLogs.day, addDays(day, -400)), lte(schema.routineLogs.day, day)));
  const byRoutine = new Map<string, Map<string, number>>();
  for (const l of logs) {
    if (!byRoutine.has(l.routineId)) byRoutine.set(l.routineId, new Map());
    byRoutine.get(l.routineId)!.set(l.day, l.value);
  }
  return list.map((r) => {
    const values = byRoutine.get(r.id) ?? new Map<string, number>();
    const value = values.get(day);
    return {
      ...r,
      value,
      done: isDone(r, value),
      streak: streak(r, values, day, user.timezone),
      week: Array.from({ length: 7 }, (_, i) => {
        const d = addDays(day, i - 6);
        return { day: d, scheduled: isScheduled(r, d), done: isDone(r, values.get(d)), value: values.get(d) };
      }),
    };
  });
}

/** Routines with a time today that overlap a meeting (her routine slot is 30 minutes). */
export function clashes(
  routines: Pick<Routine, "name" | "remindAt" | "days">[],
  events: { title: string; startsAt: Date; endsAt: Date; allDay: boolean }[],
  day: string,
  timeZone: string,
): { routine: string; at: string; meeting: string }[] {
  const out: { routine: string; at: string; meeting: string }[] = [];
  for (const r of routines) {
    if (!r.remindAt || !isScheduled(r, day)) continue;
    const start = atLocal(day, r.remindAt, timeZone).getTime();
    const end = start + 30 * 60_000;
    const hit = events.find((e) => !e.allDay && e.startsAt.getTime() < end && e.endsAt.getTime() > start);
    if (hit) out.push({ routine: r.name, at: r.remindAt, meeting: hit.title });
  }
  return out;
}

/* ---------------------------------------------------------------- reminders */

export type RoutineReminder = { kind: "routine"; dedupeKey: string; text: string; fireAt: Date; routineId: string };

/**
 * The routine reminders she should have today: one at the time she set, for routines that apply
 * today and aren't done yet. Not created more than two hours late (e.g. a routine added at 9pm
 * with a 7am reminder waits for tomorrow).
 */
export async function routineReminders(tx: Tx, user: Pick<User, "id" | "timezone">, now: Date): Promise<RoutineReminder[]> {
  const day = localDay(now, user.timezone);
  const list = await tx.select().from(schema.routines).where(and(eq(schema.routines.userId, user.id), eq(schema.routines.archived, false), sql`${schema.routines.remindAt} is not null`));
  if (!list.length) return [];
  const logs = await tx
    .select()
    .from(schema.routineLogs)
    .where(and(eq(schema.routineLogs.userId, user.id), eq(schema.routineLogs.day, day)));
  const out: RoutineReminder[] = [];
  for (const r of list) {
    if (!isScheduled(r, day) || isDone(r, logs.find((l) => l.routineId === r.id)?.value)) continue;
    const fireAt = atLocal(day, r.remindAt!, user.timezone);
    if (now.getTime() > fireAt.getTime() + 2 * 3600_000) continue;
    out.push({
      kind: "routine",
      dedupeKey: `routine:${r.id}:${day}:${r.remindAt!.replace(":", "")}`,
      text: r.kind === "rating" ? `${r.name}: how was it today? Rate it 1 to 5.` : r.kind === "check" ? `Time for: ${r.name}.` : `${r.name}: today's goal is ${describeGoal(r)}.`,
      fireAt,
      routineId: r.id,
    });
  }
  return out;
}

/** SQL condition: a routine reminder that's no longer wanted (done, archived, moved to another time, or not today any more). */
export const staleRoutineReminder = (r: typeof schema.reminders, timeZone: string, today: string) => sql`(
  ${r.kind} = 'routine' and (
    split_part(${r.dedupeKey}, ':', 3) <> ${today}
    or not exists (
      select 1 from routines ro where ro.id = ${r.routineId} and not ro.archived and ro.remind_at is not null
        and ${r.dedupeKey} = 'routine:' || ro.id || ':' || ${today} || ':' || replace(ro.remind_at, ':', '')
    )
  )
)`;

/** Logs her routine from a reminder's Done button. */
export async function completeRoutineReminder(tx: Tx, user: Pick<User, "id">, routineId: string, day: string): Promise<void> {
  const [r] = await tx.select().from(schema.routines).where(eq(schema.routines.id, routineId));
  if (r) await logRoutine(tx, user, r, day, doneValue(r));
}

export async function addRoutine(tx: Tx, user: Pick<User, "id">, input: RoutineInput, actor: "user" | "aide" = "user"): Promise<Routine> {
  const [{ n }] = (await tx.select({ n: sql<number>`count(*)::int` }).from(schema.routines).where(and(eq(schema.routines.userId, user.id), eq(schema.routines.archived, false)))) as [{ n: number }];
  if (n >= MAX_ROUTINES) throw new Error(`You can have up to ${MAX_ROUTINES} routines. Archive one first.`);
  const [row] = await tx.insert(schema.routines).values({ userId: user.id, ...input }).returning();
  await logAction(tx, { userId: user.id, actor, action: "routine.added", summary: `Added routine: ${input.name} (${describeDays(input.days)}${input.remindAt ? ` at ${input.remindAt}` : ""})`, objectType: "routine", objectId: row!.id });
  return row!;
}
