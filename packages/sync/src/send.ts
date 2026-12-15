import { and, eq } from "drizzle-orm";
import { schema, withUser, type Db } from "@aide/db";
import { createGoogleApi, GoogleApiError, type GoogleApi } from "./google-api";
import { createTokenProvider, ReauthRequired } from "./tokens";

const BASE = "https://gmail.googleapis.com/gmail/v1/users/me";
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";

export type OutgoingEmail = {
  to: string[];
  cc?: string[];
  subject: string;
  body: string;
  /** Gmail thread to reply in. */
  threadId?: string | null;
  /** Gmail id of the email being answered; its Message-ID is used so the reply threads for everyone. */
  replyToExternalId?: string | null;
};

/** RFC 2047 encoding for headers that are not plain ASCII (names, subjects). */
function encodeHeader(v: string): string {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

const ADDRESS = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
/** Rejects anything that could smuggle extra headers or recipients. */
export function assertAddresses(list: string[]): void {
  for (const a of list) if (!ADDRESS.test(a)) throw new Error(`Not a valid email address: ${a}`);
}

/** Builds the raw email Gmail expects (base64url of an RFC 2822 message). */
export function buildMime(e: OutgoingEmail & { from: string; inReplyTo?: string | null; references?: string | null }): string {
  assertAddresses([e.from, ...e.to, ...(e.cc ?? [])]);
  if (!e.to.length) throw new Error("An email needs at least one recipient");
  const clean = (v: string) => v.replace(/[\r\n]+/g, " ").trim();
  const headers = [
    `From: ${e.from}`,
    `To: ${e.to.join(", ")}`,
    ...(e.cc?.length ? [`Cc: ${e.cc.join(", ")}`] : []),
    `Subject: ${encodeHeader(clean(e.subject))}`,
    ...(e.inReplyTo ? [`In-Reply-To: ${clean(e.inReplyTo)}`, `References: ${clean(e.references ? `${e.references} ${e.inReplyTo}` : e.inReplyTo)}`] : []),
    "MIME-Version: 1.0",
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
  ];
  const body = Buffer.from(e.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").replace(/.{76}/g, "$&\r\n");
  return Buffer.from(`${headers.join("\r\n")}\r\n\r\n${body}`, "utf8").toString("base64url");
}

export async function replyHeaders(api: GoogleApi, externalId: string): Promise<{ messageId: string | null; references: string | null }> {
  const m = await api.get<{ payload?: { headers?: { name: string; value: string }[] } }>(
    `${BASE}/messages/${encodeURIComponent(externalId)}?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References`,
  );
  const h = (n: string) => m.payload?.headers?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? null;
  return { messageId: h("Message-ID"), references: h("References") };
}

export type SendDeps = {
  appDb: Db;
  /** Demo mode: nothing goes to Google. Emails are recorded as sent and events get an add-to-calendar link. */
  demo?: boolean;
  key: Buffer;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
};

export class SendNotAllowed extends Error {}

/**
 * Sends an email from her connected Gmail. The caller is responsible for having
 * her approval (see approvals); this function only sends.
 */
export async function sendGmail(userId: string, email: OutgoingEmail, deps: SendDeps): Promise<{ id: string; threadId: string }> {
  if (deps.demo) {
    const id = `demo-${crypto.randomUUID()}`;
    return { id, threadId: email.threadId ?? `demo-thread-${id.slice(5, 13)}` };
  }
  const [conn] = await withUser(deps.appDb, userId, (tx) =>
    tx
      .select()
      .from(schema.connections)
      .where(and(eq(schema.connections.provider, "google"), eq(schema.connections.status, "active"))),
  );
  if (!conn) throw new SendNotAllowed("Google is not connected. Connect it in Settings.");
  if (!conn.scopes.includes(GMAIL_SEND_SCOPE)) throw new SendNotAllowed("Lunga does not have permission to send email yet. Grant it in Settings.");

  const api = createGoogleApi({
    getToken: createTokenProvider({ appDb: deps.appDb, userId, connectionId: conn.id, key: deps.key, clientId: deps.clientId, clientSecret: deps.clientSecret, fetchImpl: deps.fetchImpl, now: deps.now }),
    fetchImpl: deps.fetchImpl,
  });
  try {
    const reply = email.replyToExternalId ? await replyHeaders(api, email.replyToExternalId) : { messageId: null, references: null };
    const raw = buildMime({ ...email, from: conn.accountEmail, inReplyTo: reply.messageId, references: reply.references });
    return await api.post<{ id: string; threadId: string }>(`${BASE}/messages/send`, { raw, ...(email.threadId ? { threadId: email.threadId } : {}) });
  } catch (e) {
    if (e instanceof ReauthRequired) {
      await withUser(deps.appDb, userId, (tx) => tx.update(schema.connections).set({ status: "error", lastError: e.message }).where(eq(schema.connections.id, conn.id)));
    }
    if (e instanceof GoogleApiError && e.status === 403) throw new SendNotAllowed("Google refused to send. Grant Lunga permission to send email in Settings.");
    throw e;
  }
}
