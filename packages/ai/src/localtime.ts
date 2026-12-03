import { zonedMidnight } from "@aide/sync";

/** Her local calendar date (YYYY-MM-DD) at an instant. */
export function localDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
}

/** Minutes since local midnight. */
export function localMinutes(at: Date, timeZone: string): number {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at).split(":").map(Number);
  return h! * 60 + m!;
}

export const hhmmToMinutes = (v: string) => {
  const [h, m] = v.split(":").map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** The instant of a local wall-clock time on a local date, e.g. 09:00 on 2026-12-04 in Lagos. */
export function atLocal(day: string, hhmm: string, timeZone: string): Date {
  const midnight = zonedMidnight(day, timeZone);
  const guess = new Date(midnight.getTime() + hhmmToMinutes(hhmm) * 60_000);
  // Correct for a daylight-saving change between midnight and that time.
  const drift = localMinutes(guess, timeZone) - hhmmToMinutes(hhmm);
  return drift ? new Date(guess.getTime() - drift * 60_000) : guess;
}

/** Quiet hours may wrap past midnight (21:00 to 07:00). */
export function inQuietHours(at: Date, user: { timezone: string; quietFrom: string; quietTo: string }): boolean {
  const now = localMinutes(at, user.timezone);
  const from = hhmmToMinutes(user.quietFrom);
  const to = hhmmToMinutes(user.quietTo);
  if (from === to) return false;
  return from < to ? now >= from && now < to : now >= from || now < to;
}
