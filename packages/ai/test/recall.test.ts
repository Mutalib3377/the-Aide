import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { bookBots, checkBots, createRecallClient, dueBotUsers, parseBot, recallTranscript, RecallError, type RecallBot, type RecallClient } from "../src/recall";

const transcriptFile = [
  { participant: { id: 1, name: "Femi Ade" }, words: [{ text: "I'll", start_timestamp: { relative: 65.2 } }, { text: "send" }, { text: "the" }, { text: "terms" }, { text: "." }] },
  { participant: { id: 1, name: "Femi Ade" }, words: [{ text: "By", start_timestamp: { relative: 70 } }, { text: "Monday" }] },
  { participant: { id: 2, name: null }, words: [{ text: "Great", start_timestamp: { relative: 72 } }] },
  { participant: { id: 3, name: "Kemi" }, words: [] },
];

describe("reading Recall.ai responses", () => {
  it("turns the transcript file into lines, joining a speaker's runs", () => {
    expect(recallTranscript(transcriptFile)).toEqual([
      { at: "00:01:05", speaker: "Femi Ade", text: "I'll send the terms. By Monday" },
      { at: "00:01:12", speaker: "Unknown", text: "Great" },
    ]);
    expect(recallTranscript({ nope: true })).toEqual([]);
  });

  it("finds the status history and transcript link on a bot", () => {
    const bot = parseBot({
      id: "b1",
      status_changes: [{ code: "joining_call", sub_code: null }, { code: "done", sub_code: null }],
      recordings: [{ id: "r1", media_shortcuts: { transcript: { data: { download_url: "https://files/t.json" } }, video_mixed: null } }],
    });
    expect(bot).toEqual({ id: "b1", statuses: [{ code: "joining_call", subCode: null }, { code: "done", subCode: null }], transcriptUrl: "https://files/t.json" });
    expect(parseBot({ id: "b2" })).toEqual({ id: "b2", statuses: [], transcriptUrl: null });
  });

  it("sends the key, the call link and a transcript request; treats 405 on cancel as already joined", async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      if (init.method === "DELETE") return new Response("", { status: 405 });
      return new Response(JSON.stringify({ id: "bot-9" }), { status: 201 });
    }) as unknown as typeof fetch;
    const c = createRecallClient({ apiKey: "k_test", region: "eu-central-1", fetch: fake });
    expect(await c.createBot({ meetingUrl: "https://meet.google.com/x", joinAt: new Date("2026-12-04T12:59:00Z"), botName: "Amaka's note-taker (Lunga)", chatMessage: "Hi", metadata: { meeting_id: "m1" } })).toEqual({ id: "bot-9" });
    expect(calls[0]!.url).toBe("https://eu-central-1.recall.ai/api/v1/bot/");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Token k_test");
    const body = JSON.parse(String(calls[0]!.init.body));
    expect(body).toMatchObject({ meeting_url: "https://meet.google.com/x", join_at: "2026-12-04T12:59:00.000Z", recording_config: { transcript: { provider: { recallai_streaming: {} } } } });
    expect(await c.deleteBot("bot-9")).toBe(false);
  });
});

/** A pretend Recall.ai that remembers its bots. */
function fakeRecall() {
  const bots = new Map<string, RecallBot & { meetingUrl: string; joinAt: Date; deleted?: boolean }>();
  const files = new Map<string, unknown>();
  let n = 0;
  let failNext: RecallError | null = null;
  const client: RecallClient = {
    async createBot(p) {
      if (failNext) {
        const e = failNext;
        failNext = null;
        throw e;
      }
      const id = `bot-${++n}`;
      bots.set(id, { id, statuses: [], transcriptUrl: null, meetingUrl: p.meetingUrl, joinAt: p.joinAt });
      return { id };
    },
    async deleteBot(id) {
      const b = bots.get(id);
      if (b && b.statuses.length) return false;
      if (b) b.deleted = true;
      return true;
    },
    async getBot(id) {
      return bots.get(id)!;
    },
    async downloadTranscript(url) {
      return files.get(url);
    },
  };
  return { client, bots, files, fail: (e: RecallError) => (failNext = e) };
}

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("The note-taker bot", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let eventId: string;
  const start = new Date("2026-12-04T13:00:00Z");
  const before = new Date("2026-12-04T09:00:00Z");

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
    const attendees = [{ email: "amaka@aster.ng" }, { email: "femi@northwind.com", name: "Femi Ade" }];
    const [ev] = await owner.db
      .insert(schema.events)
      .values({ userId, externalId: "e1", title: "SOW review", startsAt: start, endsAt: new Date(start.getTime() + 30 * 60_000), attendees, videoLink: "https://meet.google.com/x", joinDecision: "join" })
      .returning();
    eventId = ev!.id;
    await owner.db.insert(schema.events).values([
      { userId, externalId: "e2", title: "Skipped", startsAt: start, endsAt: new Date(start.getTime() + 3600_000), attendees, videoLink: "https://meet.google.com/y", joinDecision: "skip" },
      { userId, externalId: "e3", title: "Next week", startsAt: new Date(start.getTime() + 7 * 86400_000), endsAt: new Date(start.getTime() + 7 * 86400_000 + 3600_000), attendees, videoLink: "https://meet.google.com/z", joinDecision: "join" },
    ]);
  });

  const meeting = async () => (await owner.db.select().from(schema.meetings))[0];

  it("books one bot a minute early for meetings marked join in the next day, and only once", async () => {
    const r = fakeRecall();
    expect(await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before })).toEqual({ booked: 1, cancelled: 0, errors: [] });
    expect([...r.bots.values()].map((b) => [b.meetingUrl, b.joinAt.toISOString()])).toEqual([["https://meet.google.com/x", "2026-12-04T12:59:00.000Z"]]);
    const m = await meeting();
    expect(m).toMatchObject({ eventId, source: "recall", status: "scheduled", botId: "bot-1", botStatus: "ready" });
    expect((await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before })).booked).toBe(0);
  });

  it("cancels the bot when she skips the meeting or it moves, then books a new one for the new time", async () => {
    const r = fakeRecall();
    await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before });
    await owner.db.update(schema.events).set({ startsAt: new Date(start.getTime() + 3600_000), endsAt: new Date(start.getTime() + 5400_000) }).where(eq(schema.events.id, eventId));
    expect(await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before })).toEqual({ booked: 1, cancelled: 1, errors: [] });
    expect(r.bots.get("bot-1")!.deleted).toBe(true);
    expect(r.bots.get("bot-2")!.joinAt.toISOString()).toBe("2026-12-04T13:59:00.000Z");

    await owner.db.update(schema.events).set({ joinDecision: "skip" }).where(eq(schema.events.id, eventId));
    expect(await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before })).toEqual({ booked: 0, cancelled: 1, errors: [] });
    expect(await meeting()).toBeUndefined();
  });

  it("sends the bot straight away when the meeting has already started, and keeps it", async () => {
    const r = fakeRecall();
    const late = new Date(start.getTime() + 5 * 60_000);
    await bookBots(userId, { appDb: app.db, recall: r.client, now: () => late });
    expect(r.bots.get("bot-1")!.joinAt).toEqual(late);
    expect((await bookBots(userId, { appDb: app.db, recall: r.client, now: () => new Date(late.getTime() + 60_000) })).cancelled).toBe(0);
  });

  it("tries again when Recall is busy, but shows a refusal", async () => {
    const r = fakeRecall();
    r.fail(new RecallError("no bots free", 507));
    expect((await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before })).errors).toHaveLength(1);
    expect(await meeting()).toBeUndefined();
    expect((await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before })).booked).toBe(1);

    await owner.db.delete(schema.meetings);
    r.fail(new RecallError("bad meeting url", 400));
    await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before });
    expect(await meeting()).toMatchObject({ status: "failed", lastError: "The note-taker couldn’t be booked for this call." });
  });

  it("follows the bot through the call and hands the transcript to the minutes writer", async () => {
    const r = fakeRecall();
    await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before });
    expect(await dueBotUsers(owner.db, before)).toEqual([]);
    const during = new Date(start.getTime() + 10 * 60_000);
    expect(await dueBotUsers(owner.db, during)).toEqual([userId]);

    const bot = r.bots.get("bot-1")!;
    bot.statuses.push({ code: "joining_call", subCode: null }, { code: "in_call_recording", subCode: null });
    await checkBots(userId, { appDb: app.db, recall: r.client, now: () => during });
    expect(await meeting()).toMatchObject({ status: "recording", botStatus: "in_call_recording" });

    // Done, but the transcript isn't ready yet: keep waiting.
    bot.statuses.push({ code: "done", subCode: null });
    const after = new Date(start.getTime() + 40 * 60_000);
    expect((await checkBots(userId, { appDb: app.db, recall: r.client, now: () => after })).transcripts).toBe(0);
    expect((await meeting())!.status).toBe("recording");

    bot.transcriptUrl = "https://files/t.json";
    r.files.set(bot.transcriptUrl, transcriptFile);
    const later = new Date(after.getTime() + 5 * 60_000);
    expect(await checkBots(userId, { appDb: app.db, recall: r.client, now: () => later })).toEqual({ transcripts: 1, failed: 0, errors: [] });
    const m = await meeting();
    expect(m).toMatchObject({ status: "processing", botStatus: "done", aiAttempts: 0 });
    expect(m!.transcript![0]!.speaker).toBe("Femi Ade");
    expect(await dueBotUsers(owner.db, later)).toEqual([]);
  });

  it("explains why when the bot couldn't get in", async () => {
    const r = fakeRecall();
    await bookBots(userId, { appDb: app.db, recall: r.client, now: () => before });
    r.bots.get("bot-1")!.statuses.push({ code: "in_waiting_room", subCode: null }, { code: "fatal", subCode: "bot_kicked_from_waiting_room" });
    expect((await checkBots(userId, { appDb: app.db, recall: r.client, now: () => new Date(start.getTime() + 20 * 60_000) })).failed).toBe(1);
    expect(await meeting()).toMatchObject({ status: "failed", lastError: "Nobody let the note-taker in." });
  });
});
