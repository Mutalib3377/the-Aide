import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { decideJoin, meetingPrep, parseTranscript, planJoins, writeMinutes, type MinutesResult } from "../src/meetings";

const me = { email: "amaka@aster.ng", meetingJoin: "external" as const, meetingSkipWords: ["1:1", "personal"] };
const call = (over: Partial<Parameters<typeof decideJoin>[0]> = {}) => ({
  title: "SOW review",
  allDay: false,
  videoLink: "https://meet.google.com/abc-defg-hij",
  attendees: [{ email: "amaka@aster.ng" }, { email: "femi@northwind.com", name: "Femi Ade" }],
  ...over,
});

describe("which meetings the note-taker joins", () => {
  it("joins calls with people outside her company", () => {
    expect(decideJoin(call(), me)).toEqual({ decision: "join", reason: "With Femi Ade from outside your company." });
  });
  it("skips colleagues-only calls in external mode, but joins them in all mode", () => {
    const internal = call({ attendees: [{ email: "amaka@aster.ng" }, { email: "tunde@aster.ng" }] });
    expect(decideJoin(internal, me).decision).toBe("skip");
    expect(decideJoin(internal, { ...me, meetingJoin: "all" }).decision).toBe("join");
  });
  it("treats everyone as outside when she uses a personal address", () => {
    expect(decideJoin(call({ attendees: [{ email: "amaka@gmail.com" }, { email: "kemi@gmail.com" }] }), { ...me, email: "amaka@gmail.com" }).decision).toBe("join");
  });
  it("never joins without a link, all-day events, declined ones, skip words, or when off", () => {
    expect(decideJoin(call({ videoLink: null }), me).decision).toBe("skip");
    expect(decideJoin(call({ allDay: true }), me).decision).toBe("skip");
    expect(decideJoin(call({ attendees: [{ email: "amaka@aster.ng", response: "declined" }, { email: "femi@northwind.com" }] }), me).reason).toBe("You declined it.");
    expect(decideJoin(call({ title: "Femi / Amaka 1:1" }), me).reason).toContain("1:1");
    expect(decideJoin(call(), { ...me, meetingJoin: "off" }).decision).toBe("skip");
    expect(decideJoin(call(), { ...me, meetingJoin: "ask" }).decision).toBe("ask");
  });
});

describe("reading a pasted transcript", () => {
  it("handles plain, timestamped and WebVTT styles", () => {
    expect(parseTranscript("Femi: Hi all\nAmaka: Morning.\nand welcome")).toEqual([
      { at: "", speaker: "Femi", text: "Hi all" },
      { at: "", speaker: "Amaka", text: "Morning. and welcome" },
    ]);
    expect(parseTranscript("[00:01:05] Femi Ade: The terms are 60 days")[0]).toEqual({ at: "00:01:05", speaker: "Femi Ade", text: "The terms are 60 days" });
    const vtt = "WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\nKemi: Can we start?\n\n2\n00:00:05.000 --> 00:00:07.000\nAmaka: Yes";
    expect(parseTranscript(vtt)).toEqual([
      { at: "00:00:01", speaker: "Kemi", text: "Can we start?" },
      { at: "00:00:05", speaker: "Amaka", text: "Yes" },
    ]);
  });
  it("keeps text with no speaker", () => {
    expect(parseTranscript("just some notes")).toEqual([{ at: "", speaker: "Unknown", text: "just some notes" }]);
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Meetings: rules, prep and minutes", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let eventId: string;
  let femiId: string;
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
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka Obi", meetingSkipWords: ["personal"] }).returning({ id: schema.users.id })) as [{ id: string }];
    [{ id: femiId }] = (await owner.db.insert(schema.people).values({ userId, name: "Femi Ade", emails: ["femi@northwind.com"] }).returning({ id: schema.people.id })) as [{ id: string }];
    const attendees = [{ email: "amaka@aster.ng" }, { email: "femi@northwind.com", name: "Femi Ade" }];
    const [ev] = await owner.db
      .insert(schema.events)
      .values({ userId, externalId: "e1", title: "SOW review", startsAt: new Date("2026-12-04T13:00:00Z"), endsAt: new Date("2026-12-04T13:30:00Z"), attendees, videoLink: "https://meet.google.com/x" })
      .returning();
    eventId = ev!.id;
    await owner.db.insert(schema.events).values([
      { userId, externalId: "e2", title: "Personal: dentist", startsAt: new Date("2026-12-04T15:00:00Z"), endsAt: new Date("2026-12-04T16:00:00Z"), attendees, videoLink: "https://meet.google.com/y" },
      { userId, externalId: "e3", title: "Chosen by her", startsAt: new Date("2026-12-05T10:00:00Z"), endsAt: new Date("2026-12-05T11:00:00Z"), attendees, videoLink: "https://meet.google.com/z", joinDecision: "skip", joinOverride: true },
    ]);
    await owner.db.insert(schema.messages).values({ userId, externalId: "g1", threadId: "t1", fromAddress: "femi@northwind.com", fromName: "Femi Ade", toAddresses: ["amaka@aster.ng"], subject: "SOW draft", receivedAt: new Date("2026-12-02T09:00:00Z") });
    await owner.db.insert(schema.promises).values({ userId, direction: "owed", personId: femiId, text: "Send revised payment terms", sourceType: "email" });
  });

  it("applies her rules to upcoming meetings but leaves ones she chose alone", async () => {
    const changed = await withUser(app.db, userId, async (tx) => planJoins(tx, (await tx.select().from(schema.users))[0]!, now));
    expect(changed).toBe(2);
    const rows = await owner.db.select().from(schema.events);
    const by = (t: string) => rows.find((r) => r.title === t)!;
    expect(by("SOW review").joinDecision).toBe("join");
    expect(by("Personal: dentist").joinDecision).toBe("skip");
    expect(by("Chosen by her").joinDecision).toBe("skip");
    expect(by("Chosen by her").joinReason).toBeNull();
    // Running again changes nothing.
    expect(await withUser(app.db, userId, async (tx) => planJoins(tx, (await tx.select().from(schema.users))[0]!, now))).toBe(0);
  });

  it("gathers who's coming, the last email and open promises", async () => {
    const prep = await withUser(app.db, userId, async (tx) => meetingPrep(tx, { email: "amaka@aster.ng" }, (await tx.select().from(schema.events).where(eq(schema.events.id, eventId)))[0]!));
    expect(prep.people).toHaveLength(1);
    expect(prep.people[0]!.lastEmail?.subject).toBe("SOW draft");
    expect(prep.theyOwe.map((p) => p.text)).toEqual(["Send revised payment terms"]);
  });

  it("writes minutes, saves action items as promises and drafts a recap", async () => {
    const [mtg] = await owner.db
      .insert(schema.meetings)
      .values({ userId, eventId, title: "SOW review", status: "processing", startedAt: new Date("2026-12-04T13:00:00Z"), transcript: parseTranscript("Femi: I'll send the revised terms by Monday.\nAmaka: Great, I'll sign by Friday.") })
      .returning();
    const result: MinutesResult = {
      summary: "Reviewed the SOW. Terms agreed.",
      decisions: ["60-day payment terms"],
      risks: [],
      action_items: [
        { owner: "Amaka", mine: true, text: "Sign the SOW", due_date: "2026-12-11", quote: "I'll sign by Friday." },
        { owner: "Femi", mine: false, text: "Send the revised terms", due_date: "2026-12-07", quote: "I'll send the revised terms by Monday." },
        { owner: "Not clear", mine: false, text: "Book the follow-up", due_date: null, quote: "someone book the follow-up" },
      ],
      follow_up: { subject: "SOW review: next steps", body: "Hi Femi,\nThanks for today.\nAmaka" },
    };
    const seen: string[] = [];
    const llm: Llm = { structured: async (req) => (seen.push(req.user), result as never) };
    expect(await writeMinutes(userId, { appDb: app.db, llm })).toEqual({ written: 1, failed: 0, errors: [] });
    expect(seen[0]).toContain("<transcript>");
    expect(seen[0]).toContain("Femi Ade <femi@northwind.com>");

    const [after] = await owner.db.select().from(schema.meetings).where(eq(schema.meetings.id, mtg!.id));
    expect(after!.status).toBe("ready");
    expect(after!.decisions).toEqual(["60-day payment terms"]);
    const promises = await owner.db.select().from(schema.promises).where(eq(schema.promises.sourceType, "meeting"));
    expect(promises.map((p) => [p.direction, p.text, p.personId])).toEqual(
      expect.arrayContaining([
        ["owe", "Sign the SOW", femiId],
        ["owed", "Femi: Send the revised terms", femiId],
      ]),
    );
    expect(promises).toHaveLength(2); // the "Not clear" item stays in the minutes only
    expect(after!.minutes!.actionItems).toHaveLength(3);
    const [recap] = await owner.db.select().from(schema.approvals);
    expect(recap!.sourceId).toBe(`meeting:${mtg!.id}`);
    expect((recap!.payload as { to: string[] }).to).toEqual(["femi@northwind.com"]);
    // Nothing left to do on the next pass.
    expect((await writeMinutes(userId, { appDb: app.db, llm })).written).toBe(0);
  });

  it("gives up after three failed tries", async () => {
    await owner.db.insert(schema.meetings).values({ userId, title: "Call", status: "processing", transcript: [{ at: "", speaker: "A", text: "hi" }] });
    const llm: Llm = { structured: async () => { throw new Error("overloaded"); } };
    for (let i = 0; i < 3; i++) await writeMinutes(userId, { appDb: app.db, llm });
    const [m] = await owner.db.select().from(schema.meetings);
    expect(m!.status).toBe("failed");
    expect(m!.lastError).toBe("overloaded");
  });
});
