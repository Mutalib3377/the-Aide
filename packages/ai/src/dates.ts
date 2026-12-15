import { and, asc, eq, sql } from "drizzle-orm";
import { logAction, schema, type DateKind, type ImportantDate, type Tx, type User } from "@aide/db";
import { addDays, atLocal, localDay } from "./localtime";

/*
 * Important dates: birthdays, anniversaries, things that expire (passport, licence, visa), and
 * anything else she wants to remember. Yearly ones roll on by themselves. Lunga reminds her a few
 * days before and on the day, and can draft a message for a person it has an email for.
 */

export const DATE_KINDS = ["birthday", "anniversary", "expiry", "other"] as const;
export const DATE_KIND_LABEL: Record<DateKind, string> = { birthday: "Birthday", anniversary: "Anniversary", expiry: "Expires", other: "Date" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
const daysIn = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
const pad = (n: number) => String(n).padStart(2, "0");

/** The day this date falls in a given year (29 Feb becomes 28 Feb outside leap years). */
export function inYear(d: Pick<ImportantDate, "month" | "day">, year: number): string {
  const day = d.month === 2 && d.day === 29 && !isLeap(year) ? 28 : Math.min(d.day, daysIn(year, d.month));
  return `${year}-${pad(d.month)}-${pad(day)}`;
}

/** The next time it comes round, on or after today. Null for a one-off date that has passed. */
export function nextOccurrence(d: Pick<ImportantDate, "month" | "day" | "year" | "repeats">, today: string): string | null {
  if (!d.repeats) {
    if (!d.year) return null;
    const day = inYear(d, d.year);
    return day >= today ? day : null;
  }
  const y = Number(today.slice(0, 4));
  const thisYear = inYear(d, y);
  return thisYear >= today ? thisYear : inYear(d, y + 1);
}

/** Whole days from today to `day`. */
export const daysUntil = (day: string, today: string) => Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400_000);

/** "turns 40", "12 years" (anniversary), or null when the year isn't known. */
export function milestone(d: Pick<ImportantDate, "kind" | "year" | "repeats">, occurrence: string): string | null {
  if (!d.year || !d.repeats) return null;
  const n = Number(occurrence.slice(0, 4)) - d.year;
  if (n <= 0) return null;
  if (d.kind === "birthday") return `turns ${n}`;
  if (d.kind === "anniversary") return `${n} ${n === 1 ? "year" : "years"}`;
  return null;
}

/** "12 March", or "12 March 2027" for a one-off. */
export function describeDate(d: Pick<ImportantDate, "month" | "day" | "year" | "repeats">): string {
  return `${d.day} ${MONTHS[d.month - 1]}${!d.repeats && d.year ? ` ${d.year}` : ""}`;
}

/** "today", "tomorrow", "in 5 days", "in 3 weeks", "in 4 months". */
export function untilText(days: number): string {
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days < 14) return `in ${days} days`;
  if (days < 60) return `in ${Math.round(days / 7)} weeks`;
  return `in ${Math.round(days / 30.4)} months`;
}

export type DateInput = { title: string; kind: DateKind; personId: string | null; month: number; day: number; year: number | null; repeats: boolean; remindDays: number; note: string | null };

/** Tidies what she typed (or the model sent). Throws a plain message when it can't be used. */
export function cleanDate(input: { title: string; kind?: string | null; personId?: string | null; month?: number | string | null; day?: number | string | null; year?: number | string | null; repeats?: boolean | null; remindDays?: number | string | null; note?: string | null }): DateInput {
  const title = input.title.trim().replace(/\s+/g, " ").slice(0, 100);
  if (!title) throw new Error("Give it a name, e.g. Tolu's birthday.");
  const kind = DATE_KINDS.find((k) => k === input.kind) ?? "other";
  const month = Math.round(Number(input.month));
  const day = Math.round(Number(input.day));
  if (!(month >= 1 && month <= 12)) throw new Error("Pick the month.");
  if (!(day >= 1 && day <= (month === 2 ? 29 : daysIn(2024, month)))) throw new Error("That day doesn't exist in that month.");
  const rawYear = input.year === null || input.year === undefined || input.year === "" ? null : Math.round(Number(input.year));
  if (rawYear !== null && !(rawYear >= 1900 && rawYear <= 2200)) throw new Error("The year should look like 1985.");
  const repeats = input.repeats ?? kind !== "expiry";
  if (!repeats && rawYear === null) throw new Error("A one-off date needs a year.");
  if (rawYear !== null && month === 2 && day === 29 && !isLeap(rawYear) && !repeats) throw new Error(`${rawYear} has no 29 February.`);
  const remindDays = Math.round(Number(input.remindDays ?? (kind === "expiry" ? 30 : 7)));
  if (!(remindDays >= 0 && remindDays <= 120)) throw new Error("Remind me between 0 and 120 days before.");
  return { title, kind, personId: input.personId || null, month, day, year: rawYear, repeats, remindDays, note: input.note?.trim().slice(0, 300) || null };
}

export type DateWithNext = ImportantDate & { next: string | null; inDays: number | null; milestone: string | null; person: string | null; personEmail: string | null };

/** Her dates with when each next comes round, soonest first (past one-offs last). */
export async function datesFor(tx: Tx, user: Pick<User, "id">, today: string, opts: { includeArchived?: boolean } = {}): Promise<DateWithNext[]> {
  const rows = await tx
    .select({ d: schema.importantDates, person: schema.people.name, emails: schema.people.emails })
    .from(schema.importantDates)
    .leftJoin(schema.people, eq(schema.importantDates.personId, schema.people.id))
    .where(and(eq(schema.importantDates.userId, user.id), opts.includeArchived ? sql`true` : eq(schema.importantDates.archived, false)))
    .orderBy(asc(schema.importantDates.month), asc(schema.importantDates.day));
  return rows
    .map(({ d, person, emails }) => {
      const next = nextOccurrence(d, today);
      return { ...d, next, inDays: next ? daysUntil(next, today) : null, milestone: next ? milestone(d, next) : null, person, personEmail: emails?.[0] ?? null };
    })
    .sort((a, b) => (a.inDays ?? 1e6) - (b.inDays ?? 1e6));
}

export async function addDate(tx: Tx, user: Pick<User, "id">, input: DateInput, source: "manual" | "chat" | "calendar" = "manual"): Promise<ImportantDate> {
  const [row] = await tx.insert(schema.importantDates).values({ userId: user.id, ...input, source }).returning();
  await logAction(tx, { userId: user.id, actor: source === "chat" ? "aide" : "user", action: "date.added", summary: `Added ${input.title} (${describeDate(input)}).`, objectType: "date", objectId: row!.id });
  return row!;
}

/* ---------------------------------------------------------------- reminders */

export type DateReminder = { kind: "date"; dedupeKey: string; text: string; fireAt: Date; dateId: string; personId: string | null };

function reminderText(d: DateWithNext, early: boolean): string {
  const extra = d.milestone ? ` (${d.milestone})` : "";
  const day = new Date(`${d.next}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  if (d.kind === "expiry") return early ? `${d.title} on ${day}, ${untilText(d.inDays!)}. Time to renew.` : `${d.title} today.`;
  return early ? `${d.title} is ${untilText(d.inDays!)}, ${day}${extra}.` : `Today: ${d.title}${extra}.`;
}

/**
 * For each date coming round in the next 120 days: one reminder `remindDays` before (9am), and one on the
 * day (8am). Keys carry the occurrence, so next year's are new and old ones can be cleared.
 */
export async function dateReminders(tx: Tx, user: Pick<User, "id" | "timezone">, now: Date): Promise<DateReminder[]> {
  const today = localDay(now, user.timezone);
  const out: DateReminder[] = [];
  for (const d of await datesFor(tx, user, today)) {
    if (!d.next || d.inDays === null || d.inDays > 120) continue;
    if (d.remindDays > 0 && d.inDays > 0) {
      const lead = Math.min(d.remindDays, d.inDays);
      out.push({ kind: "date", dedupeKey: `date:${d.id}:${d.next}:early:${d.remindDays}`, text: reminderText(d, true), fireAt: atLocal(addDays(d.next, -lead), "09:00", user.timezone), dateId: d.id, personId: d.personId });
    }
    out.push({ kind: "date", dedupeKey: `date:${d.id}:${d.next}:day`, text: reminderText({ ...d, inDays: 0 }, false), fireAt: atLocal(d.next, "08:00", user.timezone), dateId: d.id, personId: d.personId });
  }
  return out;
}

/* ---------------------------------------------------------------- from her calendar */

export type DateSuggestion = { title: string; kind: DateKind; month: number; day: number; personId: string | null; person: string | null };

const NAME_FROM_TITLE = /^(.+?)['’]s?\s+(birthday|bday|anniversary)\b/i;

/**
 * All-day calendar events that look like birthdays or anniversaries ("Tolu's birthday"), not already
 * saved. Linked to a person when the name matches one of her people.
 */
export async function calendarSuggestions(tx: Tx, user: Pick<User, "id" | "timezone">, today: string): Promise<DateSuggestion[]> {
  const events = await tx
    .select({ title: schema.events.title, startsAt: schema.events.startsAt })
    .from(schema.events)
    .where(and(eq(schema.events.userId, user.id), eq(schema.events.allDay, true), sql`${schema.events.title} ~* '(birthday|bday|anniversary)'`, sql`${schema.events.startsAt} > now() - interval '30 days'`))
    .orderBy(asc(schema.events.startsAt))
    .limit(200);
  if (!events.length) return [];
  const saved = await tx.select({ title: schema.importantDates.title, month: schema.importantDates.month, day: schema.importantDates.day }).from(schema.importantDates).where(eq(schema.importantDates.userId, user.id));
  const people = await tx.select({ id: schema.people.id, name: schema.people.name }).from(schema.people).where(eq(schema.people.userId, user.id));
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const seen = new Set<string>();
  const out: DateSuggestion[] = [];
  for (const e of events) {
    // All-day events are stored at midnight UTC of their date.
    const day = e.startsAt.toISOString().slice(0, 10);
    const [m, d] = [Number(day.slice(5, 7)), Number(day.slice(8, 10))];
    const title = e.title.trim().slice(0, 100);
    const key = `${norm(title)}:${m}:${d}`;
    if (seen.has(key) || saved.some((s) => s.month === m && s.day === d && (norm(s.title) === norm(title) || norm(title).includes(norm(s.title)) || norm(s.title).includes(norm(title))))) continue;
    seen.add(key);
    const name = title.match(NAME_FROM_TITLE)?.[1]?.trim();
    const person = name ? (people.find((p) => norm(p.name) === norm(name)) ?? people.find((p) => norm(p.name).startsWith(norm(name)) && norm(name).length >= 3)) : undefined;
    out.push({ title, kind: /anniversary/i.test(title) ? "anniversary" : "birthday", month: m, day: d, personId: person?.id ?? null, person: person?.name ?? null });
  }
  return out.slice(0, 12);
}

/** Her dates coming round within `days`, for the brief and the weekly review. */
export async function upcomingDates(tx: Tx, user: Pick<User, "id">, today: string, days: number) {
  return (await datesFor(tx, user, today))
    .filter((d) => d.inDays !== null && d.inDays <= days)
    .map((d) => ({ title: d.title, kind: d.kind, day: d.next!, inDays: d.inDays!, milestone: d.milestone, person: d.person }));
}
