import { GoogleApiError, type GoogleApi } from "./google-api";

const BASE = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

type GDate = { dateTime?: string; date?: string; timeZone?: string };
export type GEvent = {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  start?: GDate;
  end?: GDate;
  hangoutLink?: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
  attendees?: { email?: string; displayName?: string; responseStatus?: string; self?: boolean; resource?: boolean }[];
  organizer?: { email?: string; displayName?: string; self?: boolean };
};

export type ParsedEvent = {
  externalId: string;
  title: string;
  startsAt: Date;
  endsAt: Date;
  allDay: boolean;
  attendees: { email: string; name?: string; response?: string }[];
  videoLink: string | null;
  location: string | null;
};

/** Minutes ahead of UTC for a zone at an instant. */
function offsetMinutes(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value);
  return Math.round((Date.UTC(g("year"), g("month") - 1, g("day"), g("hour"), g("minute")) - Math.floor(at.getTime() / 60000) * 60000) / 60000);
}

/** "2026-12-03" at local midnight in `timeZone`, as a UTC instant. */
export function zonedMidnight(date: string, timeZone: string): Date {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const guess = Date.UTC(y, m - 1, d);
  return new Date(guess - offsetMinutes(timeZone, new Date(guess)) * 60000);
}

const VIDEO_URL = /https:\/\/[^\s"<>]*(zoom\.us\/j\/|meet\.google\.com\/|teams\.microsoft\.com\/l\/meetup-join|teams\.live\.com\/meet)[^\s"<>]*/i;

export function findVideoLink(e: GEvent): string | null {
  const ep = e.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri;
  return ep ?? e.hangoutLink ?? e.location?.match(VIDEO_URL)?.[0] ?? e.description?.match(VIDEO_URL)?.[0] ?? null;
}

export function parseEvent(e: GEvent, calendarTimeZone: string): ParsedEvent | null {
  if (!e.start || !e.end) return null;
  const allDay = Boolean(e.start.date && !e.start.dateTime);
  const startsAt = allDay ? zonedMidnight(e.start.date!, calendarTimeZone) : new Date(e.start.dateTime!);
  const endsAt = allDay ? zonedMidnight(e.end.date!, calendarTimeZone) : new Date(e.end.dateTime!);
  return {
    externalId: e.id,
    title: e.summary?.trim() || "(no title)",
    startsAt,
    endsAt,
    allDay,
    attendees: (e.attendees ?? [])
      .filter((a) => a.email && !a.self && !a.resource)
      .map((a) => ({ email: a.email!.toLowerCase(), ...(a.displayName ? { name: a.displayName } : {}), ...(a.responseStatus ? { response: a.responseStatus } : {}) })),
    videoLink: findVideoLink(e),
    location: e.location ?? null,
  };
}

/** Google forgot the sync token (HTTP 410). A full sync is needed. */
export class SyncTokenExpired extends Error {}

type Page = { items?: GEvent[]; nextPageToken?: string; nextSyncToken?: string; timeZone?: string };

/**
 * Full sync (no token): events from `fullSyncDays` ago onwards, recurring events expanded.
 * Incremental (token): only what changed; cancelled events come back with status "cancelled".
 */
export async function listEvents(api: GoogleApi, opts: { syncToken?: string | null; fullSyncDays: number; now?: Date }) {
  const items: GEvent[] = [];
  let pageToken: string | undefined;
  let nextSyncToken: string | undefined;
  let timeZone = "UTC";
  do {
    const q = new URLSearchParams({ singleEvents: "true", maxResults: "250" });
    if (opts.syncToken) q.set("syncToken", opts.syncToken);
    else q.set("timeMin", new Date((opts.now ?? new Date()).getTime() - opts.fullSyncDays * 86400000).toISOString());
    if (pageToken) q.set("pageToken", pageToken);
    let page: Page;
    try {
      page = await api.get<Page>(`${BASE}?${q}`);
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 410) throw new SyncTokenExpired();
      throw e;
    }
    items.push(...(page.items ?? []));
    if (page.timeZone) timeZone = page.timeZone;
    pageToken = page.nextPageToken;
    nextSyncToken = page.nextSyncToken ?? nextSyncToken;
  } while (pageToken);
  return { items, nextSyncToken: nextSyncToken ?? null, timeZone };
}
