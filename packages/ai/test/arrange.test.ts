import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { cancelMeetingRequest, cleanArrange, confirmEmail, findSlots, followMeetingRequests, newPart, nudgeEmail, offerEmail, slotText, startArrangement, type ReplyReading } from "../src/arrange";

const TZ = "Africa/Lagos";
// Monday 7 December 2026, 09:00 in Lagos.
const MONDAY = new Date("2026-12-07T08:00:00Z");
const at = (iso: string) => new Date(iso);
const lagos = (s: { start: string }) => slotText({ start: s.start, end: s.start }, TZ).replace(/ to .*/, "");
const search = (o: Partial<Parameters<typeof findSlots>[0]> = {}) =>
  findSlots({ busy: [], awayDays: new Set(), fromDay: "2026-12-07", toDay: "2026-12-11", durationMin: 30, timeZone: TZ, workFrom: "09:00", workTo: "17:30", now: MONDAY, ...o });

describe("finding free times", () => {
  it("offers nice times on three different days, at least 3 hours ahead", () => {
    expect(search().map(lagos)).toEqual(["Monday 7 December, 14:00", "Tuesday 8 December, 10:00", "Wednesday 9 December, 10:00"]);
  });
  it("steps around meetings (with a gap), trips, weekends and her working hours", () => {
    const busy = [{ start: at("2026-12-08T08:30:00Z"), end: at("2026-12-08T09:30:00Z") }]; // Tue 09:30 to 10:30 Lagos
    const slots = search({ busy, awayDays: new Set(["2026-12-09"]), fromDay: "2026-12-05" });
    expect(slots.map(lagos)).toEqual(["Monday 7 December, 14:00", "Tuesday 8 December, 14:00", "Thursday 10 December, 10:00"]);
    expect(search({ workFrom: "15:00", workTo: "16:00", durationMin: 60 }).map(lagos)).toEqual(["Monday 7 December, 15:00", "Tuesday 8 December, 15:00", "Wednesday 9 December, 15:00"]);
  });
  it("uses a second time on a day only when there aren't enough days, and never repeats one offered", () => {
    const one = search({ fromDay: "2026-12-08", toDay: "2026-12-08" });
    expect(one.map(lagos)).toEqual(["Tuesday 8 December, 10:00", "Tuesday 8 December, 14:00"]);
    expect(search({ fromDay: "2026-12-08", toDay: "2026-12-08", avoid: one }).map(lagos)).toEqual(["Tuesday 8 December, 11:00", "Tuesday 8 December, 15:00"]);
    expect(search({ fromDay: "2026-12-12", toDay: "2026-12-13" })).toEqual([]);
  });
});

describe("the emails", () => {
  const user = { name: "Amaka Obi", email: "amaka@aster.ng", timezone: TZ };
  const req = { withName: "Femi Ade", withEmail: "femi@northwind-logistics.com", title: "Northwind partnership", durationMin: 30, mode: "video" as const, location: null, note: null };
  const slots = search();
  it("offers the times in her time zone, signed with her first name", () => {
    const e = offerEmail(req, user, slots);
    expect(e.subject).toBe("Northwind partnership");
    expect(e.body).toContain("Hi Femi,");
    expect(e.body).toContain("our Northwind partnership (30 minutes by video)");
    expect(e.body).toContain("- Monday 7 December, 14:00 to 14:30");
    expect(e.body).toContain("(Lagos time.)");
    expect(e.body.trim().endsWith("Best,\nAmaka")).toBe(true);
  });
  it("confirms, and nudges with only the times still ahead", () => {
    expect(confirmEmail(req, user, slots[1]!).body).toContain("Tuesday 8 December, 10:00 to 10:30 (Lagos time) it is. I'll send you a calendar invite with a video link.");
    const nudge = nudgeEmail(req, user, slots, at("2026-12-08T10:00:00Z"));
    expect(nudge.body).not.toContain("Monday");
    expect(nudge.body).toContain("Wednesday 9 December");
  });
  it("reads only the new part of a reply", () => {
    expect(newPart("Tuesday works.\n\nOn Mon, 7 Dec 2026 at 09:00, Amaka wrote:\n> Would one of these work?")).toBe("Tuesday works.");
    expect(newPart("Sounds good\n> quoted")).toBe("Sounds good");
  });
  it("checks what she asked for", () => {
    const ok = { withEmail: "Femi@Northwind-Logistics.com", title: "Catch up", durationMin: 30, fromDay: "2026-12-07", toDay: "2026-12-11" };
    expect(cleanArrange(ok, "2026-12-05")).toMatchObject({ withEmail: "femi@northwind-logistics.com", mode: "video" });
    expect(() => cleanArrange({ ...ok, withEmail: "femi" }, "2026-12-05")).toThrow("email address");
    expect(() => cleanArrange({ ...ok, durationMin: 5 }, "2026-12-05")).toThrow("15 minutes");
    expect(() => cleanArrange({ ...ok, toDay: "2026-12-01" }, "2026-12-05")).toThrow("before the first");
    expect(() => cleanArrange({ ...ok, fromDay: "2026-11-01", toDay: "2026-11-03" }, "2026-12-05")).toThrow("passed");
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Arranging a meeting in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  const tx = <T,>(fn: (tx: any) => Promise<T>) => withUser(app.db, userId, fn);
  const getUser = async () => (await owner.db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!;
  const request = async () => (await owner.db.select().from(schema.meetingRequests).where(eq(schema.meetingRequests.userId, userId)))[0]!;
  const approvals = () => owner.db.select().from(schema.approvals).where(eq(schema.approvals.userId, userId));
  const send = async (sourceId: string, at: Date, result: Record<string, unknown> = { gmailId: "g1", threadId: "t-1" }) =>
    owner.db.update(schema.approvals).set({ status: "executed", executedAt: at, decidedAt: at, result }).where(eq(schema.approvals.sourceId, sourceId));
  const reader = (r: ReplyReading, seen: any[] = []) => ({ structured: async (q: any) => (seen.push(q), r) }) as unknown as Llm;
  const reply = (body: string, receivedAt: Date, n = 1) =>
    owner.db.insert(schema.messages).values({ userId, externalId: `reply-${n}`, threadId: "t-1", fromAddress: "femi@northwind-logistics.com", fromName: "Femi Ade", subject: "Re: Northwind partnership", bodyText: body, receivedAt });
  const begin = async (input: Partial<Parameters<typeof startArrangement>[2]> = {}) => {
    const user = await getUser();
    return tx((t) => startArrangement(t, user, { withEmail: "femi@northwind-logistics.com", title: "Northwind partnership", durationMin: 30, fromDay: "2026-12-07", toDay: "2026-12-11", ...input }, MONDAY));
  };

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
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka Obi", timezone: TZ }).returning({ id: schema.users.id })) as [{ id: string }];
    await owner.db.insert(schema.people).values({ userId, name: "Femi Ade", emails: ["femi@northwind-logistics.com"] });
  });

  it("offers times, reads the reply, confirms, and books (with a link when Lunga can't write to her calendar)", async () => {
    await owner.db.insert(schema.events).values({ userId, externalId: "e1", title: "Board prep", startsAt: at("2026-12-07T12:45:00Z"), endsAt: at("2026-12-07T14:00:00Z") }); // Mon 13:45 to 15:00
    const req = await begin();
    expect(req.withName).toBe("Femi Ade");
    expect(req.slots.map(lagos)).toEqual(["Monday 7 December, 16:00", "Tuesday 8 December, 10:00", "Wednesday 9 December, 10:00"]);
    const [offer] = await approvals();
    expect(offer).toMatchObject({ kind: "email_new", status: "pending", sourceId: `meetreq:${req.id}:offer:1` });
    expect((offer!.payload as any).to).toEqual(["femi@northwind-logistics.com"]);

    // Nothing happens until she sends it.
    await followMeetingRequests(userId, { appDb: app.db, now: () => MONDAY });
    expect((await request()).status).toBe("draft");
    const sentAt = at("2026-12-07T09:00:00Z");
    await send(`meetreq:${req.id}:offer:1`, sentAt);
    expect(await followMeetingRequests(userId, { appDb: app.db, now: () => sentAt })).toMatchObject({ sent: 1 });
    expect(await request()).toMatchObject({ status: "waiting", threadId: "t-1" });

    // Femi picks the second time.
    await reply("Tuesday at 10 is perfect, speak then.\n\nOn Mon, Amaka wrote:\n> Would one of these work?", at("2026-12-07T11:00:00Z"));
    const seen: any[] = [];
    const out = await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T11:05:00Z"), llm: reader({ outcome: "accepts_slot", slot_number: 2, times: [], summary: "Femi picked Tuesday." }, seen) });
    expect(out).toMatchObject({ replies: 1, confirming: 1 });
    expect(seen[0].user).toContain("Tuesday at 10 is perfect");
    expect(seen[0].user).not.toContain("Would one of these work");
    expect(seen[0].user).toContain("2. Tuesday 8 December, 10:00 to 10:30");
    const confirming = await request();
    expect(confirming).toMatchObject({ status: "confirming", chosen: req.slots[1] });
    const confirm = (await approvals()).find((a) => a.sourceId === `meetreq:${req.id}:confirm:1`)!;
    expect(confirm.kind).toBe("email_reply");
    expect(confirm.payload).toMatchObject({ threadId: "t-1", replyToExternalId: "reply-1", subject: "Re: Northwind partnership" });

    // She approves: no calendar permission, so it's booked with an add-to-calendar link.
    await send(`meetreq:${req.id}:confirm:1`, at("2026-12-07T11:10:00Z"));
    expect(await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T11:10:00Z") })).toMatchObject({ booked: 1 });
    const booked = await request();
    expect(booked.status).toBe("booked");
    expect(booked.eventLink).toContain("calendar.google.com/calendar/render?action=TEMPLATE");
    expect(booked.eventLink).toContain("femi%40northwind-logistics.com");
    expect(booked.history.map((h) => h.text)).toEqual([
      "Found 3 free times and drafted the email to Femi Ade.",
      "Sent the times to Femi Ade.",
      "Femi Ade picked Tuesday 8 December, 10:00 to 10:30.",
      "Agreed Tuesday 8 December, 10:00 to 10:30. Add it to your calendar to send the invite.",
    ]);
  });

  it("checks a time they suggest against her calendar, and offers new times when she's busy", async () => {
    const req = await begin();
    await send(`meetreq:${req.id}:offer:1`, at("2026-12-07T09:00:00Z"));
    await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T09:00:00Z") });
    // Thursday 11:00 Lagos is taken.
    await owner.db.insert(schema.events).values({ userId, externalId: "e2", title: "Bank", startsAt: at("2026-12-10T09:45:00Z"), endsAt: at("2026-12-10T11:00:00Z") });
    await reply("None of those work, how about Thursday at 11?", at("2026-12-07T12:00:00Z"));
    const busy = await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T12:05:00Z"), llm: reader({ outcome: "proposes_times", slot_number: null, times: [{ date: "2026-12-10", start: "11:00", end: null }], summary: "Femi asked for Thursday at 11." }) });
    expect(busy.confirming).toBe(0);
    const again = await request();
    expect(again).toMatchObject({ status: "draft", round: 2 });
    expect(again.slots.map(lagos)[0]).toBe("Thursday 10 December, 10:00"); // free until the 10:45 bank meeting
    expect(again.slots.some((s) => req.slots.some((o) => o.start === s.start))).toBe(false);
    const round2 = (await approvals()).find((a) => a.sourceId === `meetreq:${req.id}:offer:2`)!;
    expect((round2.payload as any).body).toContain("Sorry, that doesn't work on my side.");

    // Round two goes out; Femi suggests a time she is free.
    await send(`meetreq:${req.id}:offer:2`, at("2026-12-07T13:00:00Z"));
    await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T13:00:00Z") });
    await reply("Friday 3pm then?", at("2026-12-07T14:00:00Z"), 2);
    await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T14:05:00Z"), llm: reader({ outcome: "proposes_times", slot_number: null, times: [{ date: "2026-12-11", start: "15:00", end: null }], summary: "Femi suggested Friday 3pm." }) });
    const ok = await request();
    expect(ok.status).toBe("confirming");
    expect(lagos(ok.chosen!)).toBe("Friday 11 December, 15:00");
  });

  it("brings a decline back to her, nudges when there's no reply, and stops when she says so", async () => {
    const req = await begin();
    await send(`meetreq:${req.id}:offer:1`, at("2026-12-07T09:00:00Z"));
    await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T09:00:00Z") });
    // Days later, no reply, and every time offered has passed.
    const later = at("2026-12-11T10:00:00Z");
    const llm = reader({ outcome: "other", slot_number: null, times: [], summary: "x" });
    expect(await followMeetingRequests(userId, { appDb: app.db, now: () => later, llm })).toMatchObject({ nudged: 0 });
    expect((await request()).status).toBe("needs_you");

    // A fresh one: nudge after four days while times remain.
    await owner.db.delete(schema.meetingRequests);
    const r2 = await begin({ fromDay: "2026-12-14", toDay: "2026-12-18" });
    await send(`meetreq:${r2.id}:offer:1`, at("2026-12-07T09:00:00Z"));
    await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-07T09:00:00Z") });
    expect(await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-11T10:00:00Z"), llm })).toMatchObject({ nudged: 1 });
    expect(await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-11T11:00:00Z"), llm })).toMatchObject({ nudged: 0 });
    const nudge = (await approvals()).find((a) => a.sourceId === `meetreq:${r2.id}:nudge:1`)!;
    expect((nudge.payload as any).body).toContain("Just following up");

    await reply("Sorry, we've decided not to go ahead.", at("2026-12-11T12:00:00Z"), 3);
    await followMeetingRequests(userId, { appDb: app.db, now: () => at("2026-12-11T12:05:00Z"), llm: reader({ outcome: "declines", slot_number: null, times: [], summary: "Femi said they've decided not to go ahead." }) });
    expect(await request()).toMatchObject({ status: "needs_you", statusNote: "Femi said they've decided not to go ahead." });

    // Stopping withdraws the pending nudge.
    await tx((t) => cancelMeetingRequest(t, userId, r2.id));
    expect((await request()).status).toBe("cancelled");
    expect((await approvals()).find((a) => a.id === nudge.id)!.status).toBe("rejected");
  });

  it("stops if she doesn't send the first email, and keeps requests to their owner", async () => {
    const req = await begin();
    await owner.db.update(schema.approvals).set({ status: "rejected" }).where(eq(schema.approvals.sourceId, `meetreq:${req.id}:offer:1`));
    await followMeetingRequests(userId, { appDb: app.db, now: () => MONDAY });
    expect((await request()).status).toBe("cancelled");
    const [other] = await owner.db.insert(schema.users).values({ email: "other@x.com" }).returning();
    expect(await withUser(app.db, other!.id, (t) => t.select().from(schema.meetingRequests))).toHaveLength(0);
    await expect(begin({ fromDay: "2026-12-12", toDay: "2026-12-13" })).rejects.toThrow("no free time");
  });
});
