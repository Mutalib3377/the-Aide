import { parseAddressList, type Address } from "./address";
import { GoogleApiError, mapLimit, type GoogleApi } from "./google-api";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
const MAX_BODY = 20_000;

type Header = { name: string; value: string };
type Part = { mimeType?: string; filename?: string; headers?: Header[]; body?: { data?: string; size?: number }; parts?: Part[] };
export type GmailMessage = { id: string; threadId: string; labelIds?: string[]; snippet?: string; historyId?: string; internalDate?: string; payload?: Part };

export type ParsedMessage = {
  externalId: string;
  threadId: string;
  from: Address | null;
  to: Address[];
  cc: Address[];
  subject: string | null;
  snippet: string | null;
  bodyText: string | null;
  labels: string[];
  receivedAt: Date;
  isFromUser: boolean;
  isBulk: boolean;
};

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Finds the readable body: text/plain if there is one, else text/html turned into text. Attachments are skipped. */
export function extractBody(part: Part | undefined): string | null {
  if (!part) return null;
  let plain: string | null = null;
  let html: string | null = null;
  const walk = (p: Part) => {
    if (p.filename) return;
    if (p.body?.data) {
      if (p.mimeType === "text/plain" && plain === null) plain = decode(p.body.data);
      else if (p.mimeType === "text/html" && html === null) html = decode(p.body.data);
    }
    p.parts?.forEach(walk);
  };
  walk(part);
  const text = plain ?? (html !== null ? htmlToText(html) : null);
  return text === null ? null : text.slice(0, MAX_BODY);
}

const BULK_LABELS = ["CATEGORY_PROMOTIONS", "CATEGORY_SOCIAL", "CATEGORY_UPDATES", "CATEGORY_FORUMS"];

export function parseGmailMessage(m: GmailMessage, accountEmail: string): ParsedMessage {
  const headers = m.payload?.headers ?? [];
  const h = (name: string) => headers.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value;
  const from = parseAddressList(h("From"))[0] ?? null;
  const labels = m.labelIds ?? [];
  return {
    externalId: m.id,
    threadId: m.threadId,
    from,
    to: parseAddressList(h("To")),
    cc: parseAddressList(h("Cc")),
    subject: h("Subject") ?? null,
    snippet: m.snippet ?? null,
    bodyText: extractBody(m.payload),
    labels,
    receivedAt: new Date(Number(m.internalDate ?? Date.now())),
    isFromUser: labels.includes("SENT") || from?.email === accountEmail.toLowerCase(),
    isBulk: Boolean(h("List-Unsubscribe")) || labels.some((l) => BULK_LABELS.includes(l)),
  };
}

export const getMessage = (api: GoogleApi, id: string) => api.get<GmailMessage>(`${BASE}/messages/${id}?format=full`);

/** Ids of messages from the last `days` days, newest first, up to `max`. Chats and drafts are left out. */
export async function listRecentMessageIds(api: GoogleApi, days: number, max: number): Promise<string[]> {
  const ids: string[] = [];
  let pageToken: string | undefined;
  do {
    const q = new URLSearchParams({ q: `newer_than:${days}d -in:chats -in:drafts`, maxResults: "500" });
    if (pageToken) q.set("pageToken", pageToken);
    const page = await api.get<{ messages?: { id: string }[]; nextPageToken?: string }>(`${BASE}/messages?${q}`);
    for (const m of page.messages ?? []) ids.push(m.id);
    pageToken = page.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

export const getProfile = (api: GoogleApi) => api.get<{ emailAddress: string; historyId: string }>(`${BASE}/profile`);

type HistoryPage = {
  history?: {
    messagesAdded?: { message: { id: string } }[];
    messagesDeleted?: { message: { id: string } }[];
    labelsAdded?: { message: { id: string } }[];
    labelsRemoved?: { message: { id: string } }[];
  }[];
  nextPageToken?: string;
  historyId: string;
};

/** Thrown when Gmail no longer has history that old (about a week). A full sync is needed. */
export class HistoryExpired extends Error {}

/** What changed since `startHistoryId`: messages to (re)fetch, messages to delete, and the new history id. */
export async function listChanges(api: GoogleApi, startHistoryId: string) {
  const changed = new Set<string>();
  const deleted = new Set<string>();
  let pageToken: string | undefined;
  let latest = startHistoryId;
  do {
    const q = new URLSearchParams({ startHistoryId });
    for (const t of ["messageAdded", "messageDeleted", "labelAdded", "labelRemoved"]) q.append("historyTypes", t);
    if (pageToken) q.set("pageToken", pageToken);
    let page: HistoryPage;
    try {
      page = await api.get<HistoryPage>(`${BASE}/history?${q}`);
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 404) throw new HistoryExpired();
      throw e;
    }
    for (const h of page.history ?? []) {
      for (const x of [...(h.messagesAdded ?? []), ...(h.labelsAdded ?? []), ...(h.labelsRemoved ?? [])]) changed.add(x.message.id);
      for (const x of h.messagesDeleted ?? []) {
        deleted.add(x.message.id);
        changed.delete(x.message.id);
      }
    }
    latest = page.historyId ?? latest;
    pageToken = page.nextPageToken;
  } while (pageToken);
  return { changed: [...changed], deleted: [...deleted], historyId: latest };
}

/**
 * Fetches messages, skipping ones deleted in the meantime (404) and single messages Gmail refuses to
 * return (400), so one odd email can't stop the whole inbox from syncing. If Gmail refuses most of a
 * batch, something bigger is wrong and the error is raised instead.
 */
export async function fetchMessages(api: GoogleApi, ids: string[], concurrency = 5): Promise<GmailMessage[]> {
  let refused: GoogleApiError | null = null;
  let refusedCount = 0;
  const res = await mapLimit(ids, concurrency, async (id) => {
    try {
      return await getMessage(api, id);
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 404) return null;
      if (e instanceof GoogleApiError && e.status === 400) {
        refused ??= e;
        refusedCount++;
        return null;
      }
      throw e;
    }
  });
  if (refused && refusedCount >= 5 && refusedCount > ids.length / 2) throw refused;
  if (refused) console.warn(JSON.stringify({ msg: "gmail skipped emails it could not read", count: refusedCount, status: 400 }));
  return res.filter((m): m is GmailMessage => m !== null);
}
