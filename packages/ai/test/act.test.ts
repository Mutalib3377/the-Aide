import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { asc, eq } from "drizzle-orm";
import { encryptSecret, parseKey } from "@aide/core";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { buildMime, GMAIL_SEND_SCOPE } from "@aide/sync";
import { displayMessages, runChatTurn, type ChatEvent, type ChatModel } from "../src/agent";
import { approveAndSend, rejectApproval } from "../src/approvals";
import { draftReplies } from "../src/drafts";
import type { Llm } from "../src/llm";

describe("raw email", () => {
  const decode = (raw: string) => Buffer.from(raw, "base64url").toString("utf8");
  it("builds a threaded reply with encoded subject and body", () => {
    const mime = decode(buildMime({ from: "amaka@aster.ng", to: ["femi@northwind.com"], subject: "Re: Délai", body: "Hi Femi,\nDone.", inReplyTo: "<abc@mail>", references: "<root@mail>" }));
    expect(mime).toContain("To: femi@northwind.com");
    expect(mime).toContain("Subject: =?UTF-8?B?");
    expect(mime).toContain("In-Reply-To: <abc@mail>");
    expect(mime).toContain("References: <root@mail> <abc@mail>");
    expect(Buffer.from(mime.split("\r\n\r\n")[1]!.replace(/\r\n/g, ""), "base64").toString()).toBe("Hi Femi,\r\nDone.");
  });
  it("refuses addresses that could inject headers", () => {
    expect(() => buildMime({ from: "a@b.co", to: ["x@y.com\r\nBcc: evil@z.com"], subject: "s", body: "b" })).toThrow(/valid email/);
    expect(() => buildMime({ from: "a@b.co", to: [], subject: "s", body: "b" })).toThrow();
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Acting: chat, drafts, approvals and sending", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let msgId: string;
  const key = parseKey(randomBytes(32).toString("base64"));
  const now = new Date("2026-12-03T08:00:00Z");

  beforeAll(async () => {
    const raw = postgres(ownerUrl!, { max: 1, onnotice: () => {} });
    await raw.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
    await raw.end();
    await runMigrations(ownerUrl!);
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
  });
  afterAll(async () => {
    await owner?.close();
    await app?.close();
  });

  beforeEach(async () => {
    await owner.db.delete(schema.users);
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka Obi" }).returning({ id: schema.users.id })) as [{ id: string }];
    await owner.db.insert(schema.connections).values({
      userId,
      provider: "google",
      accountEmail: "amaka@aster.ng",
      scopes: ["https://www.googleapis.com/auth/gmail.readonly", GMAIL_SEND_SCOPE],
      accessTokenEnc: encryptSecret("access", key),
      refreshTokenEnc: encryptSecret("refresh", key),
      expiresAt: new Date(Date.now() + 3600_000),
    });
    const [m] = await owner.db
      .insert(schema.messages)
      .values({ userId, externalId: "g1", threadId: "t1", fromAddress: "femi@northwind.com", fromName: "Femi Ade", toAddresses: ["amaka@aster.ng"], subject: "SOW sign-off", bodyText: "Can you sign off the SOW by Friday?", receivedAt: new Date("2026-12-02T09:00:00Z"), triage: "urgent", triageReason: "Femi needs sign-off by Friday." })
      .returning();
    msgId = m!.id;
    await owner.db.insert(schema.messages).values({ userId, externalId: "g0", threadId: "t0", fromAddress: "amaka@aster.ng", isFromUser: true, toAddresses: ["x@y.com"], subject: "Old", bodyText: "Thanks so much, all sorted on my side. Best, Amaka", receivedAt: new Date("2026-11-20T09:00:00Z") });
  });

  /** Plays back scripted model replies and records each request. */
  const scripted = (replies: Partial<Parameters<ChatModel>[0] extends never ? never : any>[], seen: any[]): ChatModel => {
    let i = 0;
    return async (params, onText) => {
      seen.push(structuredClone(params));
      const r = replies[i++] ?? { content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" };
      for (const b of r.content) if (b.type === "text") onText(b.text);
      return { id: `msg_${i}`, type: "message", role: "assistant", model: "claude-opus-5-5", usage: {}, ...r } as never;
    };
  };

  it("chat: looks things up, drafts into the approval queue, never sends, and saves the turn for replay", async () => {
    const seen: any[] = [];
    const model = scripted(
      [
        {
          stop_reason: "tool_use",
          content: [
            { type: "thinking", thinking: "", signature: "sig1" },
            { type: "tool_use", id: "tu1", name: "search_email", input: { from: "femi" } },
            { type: "tool_use", id: "tu2", name: "read_email", input: { email_id: "not-a-uuid" } },
          ],
        },
        { stop_reason: "tool_use", content: [{ type: "tool_use", id: "tu3", name: "draft_email", input: { to: ["femi@northwind.com"], subject: "Re: SOW sign-off", body: "Hi Femi, signed. Amaka", reply_to_email_id: msgId } }] },
        { stop_reason: "end_turn", content: [{ type: "text", text: "Drafted a reply to Femi. It's waiting on the Approvals page." }] },
      ],
      seen,
    );
    const events: ChatEvent[] = [];
    const { conversationId } = await runChatTurn({ userId, text: "Reply to Femi saying the SOW is signed" }, { appDb: app.db, model, now: () => now }, (e) => events.push(e));

    // Request shape: main model, fallbacks on, streaming tools, cached prefix, time in the message.
    expect(seen[0]).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", betas: ["server-side-fallback-2026-07-01"], cache_control: { type: "ephemeral" }, output_config: { effort: "medium" } });
    expect(seen[0].tools.every((t: any) => t.eager_input_streaming === true && t.input_schema.type === "object")).toBe(true);
    expect(seen[0].system[0].text).not.toMatch(/\d{2}:\d{2}/);
    expect(seen[0].messages[0].content[0].text).toMatch(/^\[Thursday, 3 December 2026 at 09:00, Africa\/Lagos\]\nReply to Femi/);

    // Tool results went back in one user message; the bad input came back as an error, not a crash.
    const results = seen[1].messages[2].content;
    expect(results.map((r: any) => r.tool_use_id)).toEqual(["tu1", "tu2"]);
    expect(JSON.parse(results[0].content)[0]).toMatchObject({ email_id: msgId, subject: "SOW sign-off" });
    expect(results[1]).toMatchObject({ is_error: true });
    // The thinking block was passed back unchanged.
    expect(seen[1].messages[1].content[0]).toEqual({ type: "thinking", thinking: "", signature: "sig1" });

    const [a] = await owner.db.select().from(schema.approvals);
    expect(a).toMatchObject({ status: "pending", kind: "email_reply", action: "send_email" });
    expect(a!.payload).toMatchObject({ to: ["femi@northwind.com"], threadId: "t1", replyToExternalId: "g1", messageId: msgId });
    expect(events.map((e) => e.type)).toEqual(["conversation", "tool", "tool", "approval", "text", "done"]);

    // Saved in order and replayed unchanged on the next turn.
    const rows = await owner.db.select().from(schema.chatMessages).orderBy(asc(schema.chatMessages.position));
    expect(rows.map((r) => r.role)).toEqual(["user", "assistant", "user", "assistant", "user", "assistant"]);
    const seen2: any[] = [];
    await runChatTurn({ userId, conversationId, text: "thanks" }, { appDb: app.db, model: scripted([], seen2), now: () => now }, () => {});
    expect(seen2[0].messages.slice(0, 6)).toEqual(seen[2].messages.concat([{ role: "assistant", content: [{ type: "text", text: "Drafted a reply to Femi. It's waiting on the Approvals page." }] }]));
    expect(displayMessages(rows)).toEqual([
      { role: "user", text: "Reply to Femi saying the SOW is signed", tools: [] },
      { role: "assistant", text: "Drafted a reply to Femi. It's waiting on the Approvals page.", tools: ["search_email", "read_email", "draft_email"] },
    ]);
  });

  it("chat: another user can't continue her conversation", async () => {
    const { conversationId } = await runChatTurn({ userId, text: "hi" }, { appDb: app.db, model: scripted([], []) }, () => {});
    const [other] = await owner.db.insert(schema.users).values({ email: "x@y.com" }).returning();
    const events: ChatEvent[] = [];
    const r = await runChatTurn({ userId: other!.id, conversationId, text: "hi" }, { appDb: app.db, model: scripted([], []) }, (e) => events.push(e));
    expect(r.conversationId).not.toBe(conversationId);
    expect(events[0]?.type).toBe("conversation");
  });

  /** Gmail stand-in: returns the original's Message-ID and accepts sends. */
  const gmail = (opts: { sendStatus?: number } = {}) => {
    const sent: any[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => {
      if (url.includes("format=metadata")) return Response.json({ payload: { headers: [{ name: "Message-ID", value: "<orig@mail>" }] } });
      if (url.endsWith("/messages/send")) {
        if (opts.sendStatus) return new Response("nope", { status: opts.sendStatus });
        sent.push(JSON.parse(String(init!.body)));
        return Response.json({ id: "sent1", threadId: "t1" });
      }
      return new Response("unexpected", { status: 500 });
    }) as typeof fetch;
    return { sent, fetchImpl };
  };
  const sendDeps = (fetchImpl: typeof fetch) => ({ appDb: app.db, key, clientId: "c", clientSecret: "s", fetchImpl });
  const pendingApproval = async () => {
    let id = "";
    await runChatTurn(
      { userId, text: "draft it" },
      {
        appDb: app.db,
        model: scripted([{ stop_reason: "tool_use", content: [{ type: "tool_use", id: "t", name: "draft_email", input: { to: ["femi@northwind.com"], subject: "Re: SOW sign-off", body: "Signed.", reply_to_email_id: msgId } }] }], []),
      },
      (e) => e.type === "approval" && (id = e.id),
    );
    return id;
  };

  it("approve: sends once with her edits, in the thread, then marks the email handled", async () => {
    const id = await pendingApproval();
    const g = gmail();
    const r = await approveAndSend(userId, id, { body: "Signed and sent back. Amaka" }, sendDeps(g.fetchImpl));
    expect(r).toEqual({ ok: true, sentId: "sent1" });
    expect(g.sent).toHaveLength(1);
    expect(g.sent[0].threadId).toBe("t1");
    const mime = Buffer.from(g.sent[0].raw, "base64url").toString();
    expect(mime).toContain("In-Reply-To: <orig@mail>");
    expect(mime).toContain("From: amaka@aster.ng");

    expect(await approveAndSend(userId, id, {}, sendDeps(g.fetchImpl))).toEqual({ ok: false, error: "This was already handled." });
    expect(g.sent).toHaveLength(1);

    const [a] = await owner.db.select().from(schema.approvals).where(eq(schema.approvals.id, id));
    expect(a).toMatchObject({ status: "executed", result: { gmailId: "sent1", threadId: "t1" } });
    expect((a!.payload as any).body).toBe("Signed and sent back. Amaka");
    const [m] = await owner.db.select().from(schema.messages).where(eq(schema.messages.id, msgId));
    expect(m!.triage).toBe("handled");
    const logs = await owner.db.select().from(schema.actionsLog);
    expect(logs.some((l) => l.action === "email.sent")).toBe(true);
  });

  it("approve: a failed send goes back to pending with the reason; missing permission is explained", async () => {
    const id = await pendingApproval();
    const r = await approveAndSend(userId, id, {}, sendDeps(gmail({ sendStatus: 403 }).fetchImpl));
    expect(r.ok).toBe(false);
    const [a] = await owner.db.select().from(schema.approvals).where(eq(schema.approvals.id, id));
    expect(a).toMatchObject({ status: "pending" });
    expect((a!.result as any).error).toMatch(/permission to send/);

    await owner.db.update(schema.connections).set({ scopes: ["https://www.googleapis.com/auth/gmail.readonly"] });
    const r2 = await approveAndSend(userId, id, {}, sendDeps(gmail().fetchImpl));
    expect(r2).toEqual({ ok: false, error: "Lunga does not have permission to send email yet. Grant it in Settings." });
  });

  it("reject: declines it and nothing is sent", async () => {
    const id = await pendingApproval();
    expect(await withUser(app.db, userId, (tx) => rejectApproval(tx, userId, id))).toBe(true);
    expect(await approveAndSend(userId, id, {}, sendDeps(gmail().fetchImpl))).toMatchObject({ ok: false });
  });

  it("drafts: writes one reply per waiting email in her voice, and never twice", async () => {
    const calls: any[] = [];
    const llm: Llm = {
      async structured(req: any) {
        calls.push(req);
        return { should_draft: true, skip_reason: null, body: "Hi Femi,\n\nSigned. Sending it back today.\n\nAmaka", needs_her_input: null } as any;
      },
    };
    expect(await draftReplies(userId, { appDb: app.db, llm, now: () => now })).toEqual({ drafted: 1, skipped: 0, errors: [] });
    expect(calls[0].model).toBe("claude-opus-5-5");
    expect(calls[0].user).toContain("all sorted on my side"); // her sent mail as a voice sample
    expect(calls[0].user).toContain("Can you sign off the SOW by Friday?");
    const [a] = await owner.db.select().from(schema.approvals);
    expect(a).toMatchObject({ kind: "email_reply", status: "pending", sourceId: msgId, title: "Reply to Femi Ade: SOW sign-off" });
    expect(a!.payload).toMatchObject({ to: ["femi@northwind.com"], subject: "Re: SOW sign-off", threadId: "t1" });

    expect(await draftReplies(userId, { appDb: app.db, llm, now: () => now })).toEqual({ drafted: 0, skipped: 0, errors: [] });
    expect(calls).toHaveLength(1);
  });

  it("drafts: skips email she already answered, and remembers when the model says no draft", async () => {
    await owner.db.insert(schema.messages).values({ userId, externalId: "g2", threadId: "t1", fromAddress: "amaka@aster.ng", isFromUser: true, subject: "Re: SOW", receivedAt: new Date("2026-12-02T10:00:00Z") });
    const llm: Llm = { structured: async () => ({ should_draft: false, skip_reason: "x", body: "", needs_her_input: null }) as any };
    expect(await draftReplies(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ drafted: 0, skipped: 0 });

    await owner.db.delete(schema.messages).where(eq(schema.messages.externalId, "g2"));
    expect(await draftReplies(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ drafted: 0, skipped: 1 });
    expect(await draftReplies(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ skipped: 0 });
    const [a] = await owner.db.select().from(schema.approvals);
    expect(a!.status).toBe("expired");
  });
});
