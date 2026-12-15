import { and, eq } from "drizzle-orm";
import { schema, withUser } from "@aide/db";
import { createGoogleApi, GoogleApiError } from "./google-api";
import { createTokenProvider, ReauthRequired } from "./tokens";
import { SendNotAllowed, type SendDeps } from "./send";

/** Lets Lunga add events to her calendar (and send the invites). Granted with the send permission. */
export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";

export type NewEvent = {
  title: string;
  start: Date;
  end: Date;
  timeZone: string;
  attendees: { email: string; name?: string | null }[];
  description?: string | null;
  location?: string | null;
  /** Add a Google Meet link. */
  video?: boolean;
  /** Stops a retry making a second copy: Google refuses an id it already has. Lowercase a-v and digits, 5 to 1024 long. */
  id?: string;
};

/** Can Lunga add events for her? */
export async function canWriteCalendar(appDb: SendDeps["appDb"], userId: string): Promise<boolean> {
  const [conn] = await withUser(appDb, userId, (tx) => tx.select({ scopes: schema.connections.scopes }).from(schema.connections).where(and(eq(schema.connections.provider, "google"), eq(schema.connections.status, "active"))));
  return !!conn?.scopes.includes(CALENDAR_EVENTS_SCOPE);
}

/**
 * Adds an event to her main calendar and has Google email the invites. The caller must have her
 * approval for this meeting. If the event already exists (same id), returns it instead.
 */
export async function createCalendarEvent(userId: string, ev: NewEvent, deps: SendDeps): Promise<{ id: string; htmlLink: string | null; videoLink: string | null }> {
  if (deps.demo) return { id: ev.id ?? `demo${Date.now()}`, htmlLink: calendarTemplateLink(ev), videoLink: null };
  const [conn] = await withUser(deps.appDb, userId, (tx) => tx.select().from(schema.connections).where(and(eq(schema.connections.provider, "google"), eq(schema.connections.status, "active"))));
  if (!conn) throw new SendNotAllowed("Google is not connected. Connect it in Settings.");
  if (!conn.scopes.includes(CALENDAR_EVENTS_SCOPE)) throw new SendNotAllowed("Lunga can't add events to your calendar yet. Allow it in Settings.");
  const api = createGoogleApi({
    getToken: createTokenProvider({ appDb: deps.appDb, userId, connectionId: conn.id, key: deps.key, clientId: deps.clientId, clientSecret: deps.clientSecret, fetchImpl: deps.fetchImpl, now: deps.now }),
    fetchImpl: deps.fetchImpl,
  });
  const base = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
  type Res = { id: string; htmlLink?: string; hangoutLink?: string };
  const body = {
    ...(ev.id ? { id: ev.id } : {}),
    summary: ev.title,
    description: ev.description ?? undefined,
    location: ev.location ?? undefined,
    start: { dateTime: ev.start.toISOString(), timeZone: ev.timeZone },
    end: { dateTime: ev.end.toISOString(), timeZone: ev.timeZone },
    attendees: ev.attendees.map((a) => ({ email: a.email, ...(a.name ? { displayName: a.name } : {}) })),
    reminders: { useDefault: true },
    ...(ev.video ? { conferenceData: { createRequest: { requestId: ev.id ?? `aide-${ev.start.getTime()}`, conferenceSolutionKey: { type: "hangoutsMeet" } } } } : {}),
  };
  try {
    const r = await api.post<Res>(`${base}?sendUpdates=all&conferenceDataVersion=1`, body);
    return { id: r.id, htmlLink: r.htmlLink ?? null, videoLink: r.hangoutLink ?? null };
  } catch (e) {
    if (e instanceof GoogleApiError && e.status === 409 && ev.id) {
      const r = await api.get<Res>(`${base}/${encodeURIComponent(ev.id)}`);
      return { id: r.id, htmlLink: r.htmlLink ?? null, videoLink: r.hangoutLink ?? null };
    }
    if (e instanceof ReauthRequired) await withUser(deps.appDb, userId, (tx) => tx.update(schema.connections).set({ status: "error", lastError: e.message }).where(eq(schema.connections.id, conn.id)));
    if (e instanceof GoogleApiError && e.status === 403) throw new SendNotAllowed("Google refused to add the event. Allow Lunga to add events in Settings.");
    throw e;
  }
}

/** A link that opens Google Calendar with the event filled in, for when Lunga can't add it herself. */
export function calendarTemplateLink(ev: Pick<NewEvent, "title" | "start" | "end" | "attendees" | "description" | "location">): string {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const q = new URLSearchParams({ action: "TEMPLATE", text: ev.title, dates: `${f(ev.start)}/${f(ev.end)}` });
  if (ev.description) q.set("details", ev.description);
  if (ev.location) q.set("location", ev.location);
  if (ev.attendees.length) q.set("add", ev.attendees.map((a) => a.email).join(","));
  return `https://calendar.google.com/calendar/render?${q}`;
}
