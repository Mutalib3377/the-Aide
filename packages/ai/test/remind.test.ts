import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { encryptSecret, parseKey } from "@aide/core";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { GMAIL_SEND_SCOPE } from "@aide/sync";
import { addDays, atLocal, inQuietHours, localDay } from "../src/localtime";
import { completeReminder, remindUser, snoozeReminder } from "../src/reminders";
import { briefIsDue, generateBrief } from "../src/brief";
import { draftNudge } from "../src/drafts";
import type { Llm } from "../src/llm";

describe("her local time", () => {
  const u = { timezone: "Africa/Lagos", quietFrom: "21:00", quietTo: "07:00" };
  it("finds local times and dates", () => {
    expect(atLocal("2026-12-04", "09:00", "Africa/Lagos").toISOString()).toBe("2026-12-04T08:00:00.000Z");
    expect(atLocal("2026-03-29", "09:00", "Europe/London").toISOString()).toBe("2026-03-29T08:00:00.000Z"); // the morning clocks go forward
    expect(localDay(new Date("2026-12-03T23:30:00Z"), "Africa/Lagos")).toBe("2026-12-04");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("handles quiet hours that cross midnight", () => {
    expect(inQuietHours(new Date("2026-12-03T21:30:00Z"), u)).toBe(true); // 22:30 local
    expect(inQuietHours(new Date("2026-12-03T05:30:00Z"), u)).toBe(true); // 06:30
    expect(inQuietHours(new Date("2026-12-03T06:30:00Z"), u)).toBe(false); // 07:30
    expect(inQuietHours(new Date("2026-12-03T12:00:00Z"), { ...u, quietFrom: "12:00", quietTo: "14:00" })).toBe(true);
  });
  it("brief is due from her brief time", () => {
    expect(briefIsDue({ timezone: "Africa/Lagos", briefTime: "07:30" }, new Date("2026-12-03T06:00:00Z"))).toBe(false);
    expect(briefIsDue({ timezone: "Africa/Lagos", briefTime: "07:30" }, new Date("2026-12-03T06:45:00Z"))).toBe(true);
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Reminders, brief and nudges", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let femiId: string;
  let toluId: string;
  let askId: string;
  let oweId: string;
  let owedId: string;
  const key = parseKey(randomBytes(32).toString("base64"));
  // Thursday 3 Dec 2026, 10:00 in Lagos.
  const now = new Date("2026-12-03T09:00:00Z");
  const reminders = () => owner.db.select().from(schema.reminders);
  const byKind = async (k: string) => (await reminders()).filter((r) => r.kind === k);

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
    [{ id: femiId }] = (await owner.db.insert(schema.people).values({ userId, name: "Femi Ade", emails: ["femi@northwind.com"], lastContactAt: new Date("2026-12-01T09:00:00Z") }).returning()) as unknown as [{ id: string }];
    [{ id: toluId }] = (await owner.db.insert(schema.people).values({ userId, name: "Tolu Bankole", emails: ["tolu@gmail.com"], cadenceDays: 30, lastContactAt: new Date("2026-10-20T09:00:00Z") }).returning()) as unknown as [{ id: string }];
    const [ask] = await owner.db
      .insert(schema.messages)
      .values({ userId, externalId: "s1", threadId: "t1", fromAddress: "amaka@aster.ng", isFromUser: true, toAddresses: ["femi@northwind.com"], subject: "Pricing", bodyText: "Hi Femi, can you confirm the pricing by Monday?", receivedAt: new Date("2026-11-28T10:00:00Z") })
      .returning();
    askId = ask!.id;
    // A sent email with no question doesn't need chasing.
    await owner.db.insert(schema.messages).values({ userId, externalId: "s2", threadId: "t2", fromAddress: "amaka@aster.ng", isFromUser: true, toAddresses: ["femi@northwind.com"], subject: "Thanks", bodyText: "Thanks for today.", receivedAt: new Date("2026-11-28T11:00:00Z") });
    [{ id: oweId }] = (await owner.db.insert(schema.promises).values({ userId, direction: "owe", text: "Send Femi the signed SOW", personId: femiId, dueAt: new Date("2026-12-04T16:00:00Z") }).returning()) as unknown as [{ id: string }];
    [{ id: owedId }] = (await owner.db.insert(schema.promises).values({ userId, direction: "owed", text: "Femi shares the pricing schedule", personId: femiId, dueAt: new Date("2026-12-02T16:00:00Z"), sourceType: "email", sourceId: askId }).returning()) as unknown as [{ id: string }];
  });

  it("plans one reminder per cause, at sensible local times, and only once", async () => {
    const s = await remindUser(userId, { appDb: app.db, now: () => now });
    expect(s).toMatchObject({ created: 4, cancelled: 0 });
    const [due] = await byKind("promise_due");
    expect(due).toMatchObject({ text: "You promised Femi Ade: Send Femi the signed SOW", promiseId: oweId });
    expect(due!.fireAt.toISOString()).toBe("2026-12-04T08:00:00.000Z"); // 9am Friday, the day it's due
    const [owed] = await byKind("promise_owed");
    expect(owed!.fireAt.toISOString()).toBe("2026-12-03T08:00:00.000Z"); // 9am the day after it was due
    const [fu] = await byKind("follow_up");
    expect(fu).toMatchObject({ messageId: askId, personId: femiId, text: 'No reply from Femi Ade to "Pricing" since 28 Nov.' });
    const [touch] = await byKind("keep_in_touch");
    expect(touch).toMatchObject({ personId: toluId });
    expect(touch!.fireAt.toISOString()).toBe("2026-11-19T09:00:00.000Z"); // 30 days after last contact, 10am

    // Due ones show now; Friday's waits.
    expect(s!.fired).toBe(3);
    expect((await byKind("promise_due"))[0]!.status).toBe("scheduled");
    expect(await remindUser(userId, { appDb: app.db, now: () => now })).toMatchObject({ created: 0, fired: 0 });
  });

  it("waits for the end of quiet hours", async () => {
    const late = new Date("2026-12-03T21:30:00Z"); // 22:30 in Lagos
    expect(await remindUser(userId, { appDb: app.db, now: () => late })).toMatchObject({ fired: 0 });
    expect(await remindUser(userId, { appDb: app.db, now: () => new Date("2026-12-04T06:05:00Z") })).toMatchObject({ fired: 3 }); // Friday's promise waits for 9am
  });

  it("cancels reminders when the reason goes away", async () => {
    await remindUser(userId, { appDb: app.db, now: () => now });
    await owner.db.update(schema.promises).set({ status: "done" }).where(eq(schema.promises.id, owedId));
    await owner.db.insert(schema.messages).values({ userId, externalId: "r1", threadId: "t1", fromAddress: "femi@northwind.com", subject: "Re: Pricing", receivedAt: new Date("2026-12-03T08:00:00Z") });
    await owner.db.update(schema.people).set({ lastContactAt: new Date("2026-12-03T08:30:00Z") }).where(eq(schema.people.id, toluId));
    const s = await remindUser(userId, { appDb: app.db, now: () => now });
    expect(s?.cancelled).toBe(3);
    const live = (await reminders()).filter((r) => r.status !== "cancelled");
    expect(live.map((r) => r.kind).sort()).toEqual(["keep_in_touch", "promise_due"]); // a new keep-in-touch for the new date, still in the future
    expect(live.find((r) => r.kind === "keep_in_touch")!.status).toBe("scheduled");
  });

  it("snooze moves it to 9am tomorrow; done closes the promise too", async () => {
    await remindUser(userId, { appDb: app.db, now: () => now });
    const [fu] = await byKind("follow_up");
    const user = (await owner.db.select().from(schema.users))[0]!;
    await withUser(app.db, userId, (tx) => snoozeReminder(tx, user, fu!.id, now));
    const [snoozed] = await byKind("follow_up");
    expect(snoozed).toMatchObject({ status: "scheduled" });
    expect(snoozed!.fireAt.toISOString()).toBe("2026-12-04T08:00:00.000Z");

    const [owed] = await byKind("promise_owed");
    await withUser(app.db, userId, (tx) => completeReminder(tx, user, owed!.id, "done"));
    const [p] = await owner.db.select().from(schema.promises).where(eq(schema.promises.id, owedId));
    expect(p!.status).toBe("done");
  });

  it("morning brief: once a day after her brief time, with a summary, emailed to her if asked", async () => {
    await owner.db.insert(schema.events).values({ userId, externalId: "e1", title: "Northwind partnership", startsAt: new Date("2026-12-03T13:00:00Z"), endsAt: new Date("2026-12-03T14:00:00Z"), attendees: [{ email: "femi@northwind.com", name: "Femi Ade" }] });
    await owner.db.insert(schema.connections).values({ userId, provider: "google", accountEmail: "amaka@aster.ng", scopes: [GMAIL_SEND_SCOPE], accessTokenEnc: encryptSecret("a", key), refreshTokenEnc: encryptSecret("r", key), expiresAt: new Date(Date.now() + 3600_000) });
    await owner.db.update(schema.users).set({ briefByEmail: true });
    const prompts: string[] = [];
    const llm: Llm = { structured: async (req: any) => (prompts.push(req.user), { headline: "One meeting, and Femi's pricing is overdue.", top_three: [{ text: "Chase Femi", why: "overdue" }], meeting_prep: [] }) as any };
    const sent: any[] = [];
    const fetchImpl = (async (url: string, init?: RequestInit) => (sent.push({ url, body: JSON.parse(String(init?.body ?? "{}")) }), Response.json({ id: "x", threadId: "y" }))) as typeof fetch;
    const deps = { appDb: app.db, llm, send: { appDb: app.db, key, clientId: "c", clientSecret: "s", fetchImpl } };

    expect(await generateBrief(userId, { ...deps, now: () => new Date("2026-12-03T06:00:00Z") })).toBeNull(); // 07:00, before 07:30
    expect(await generateBrief(userId, { ...deps, now: () => now })).toEqual({ day: "2026-12-03", summarised: true, emailed: true });
    expect(await generateBrief(userId, { ...deps, now: () => new Date(now.getTime() + 3600_000) })).toBeNull();

    const [b] = await owner.db.select().from(schema.briefs);
    expect(b!.data).toMatchObject({ day: "2026-12-03", meetings: [{ title: "Northwind partnership", start: "14:00", attendees: ["Femi Ade"], lastEmail: { subject: "Thanks" } }], owedOverdue: [{ text: "Femi shares the pricing schedule", person: "Femi Ade" }], oweToday: [] });
    expect(prompts[0]).toContain("Northwind partnership");
    const mime = Buffer.from(sent.find((s) => s.url.endsWith("/send")).body.raw, "base64url").toString();
    expect(mime).toContain("To: amaka@aster.ng");
    expect(mime).toContain("Subject: Your brief for 2026-12-03");
  });

  it("nudge: drafts a follow-up in the original thread and clears the reminder", async () => {
    await remindUser(userId, { appDb: app.db, now: () => now });
    const [fu] = await byKind("follow_up");
    const llm: Llm = { structured: async () => ({ subject: "ignored", body: "Hi Femi, just checking in on the pricing. Amaka" }) as any };
    const { approvalId } = await draftNudge(userId, fu!.id, { appDb: app.db, llm });
    const [a] = await owner.db.select().from(schema.approvals).where(eq(schema.approvals.id, approvalId));
    expect(a).toMatchObject({ status: "pending", kind: "email_reply", sourceId: `nudge:${fu!.id}`, title: "Follow up with Femi Ade: Re: Pricing" });
    expect(a!.payload).toMatchObject({ to: ["femi@northwind.com"], subject: "Re: Pricing", threadId: "t1", replyToExternalId: "s1" });
    expect((await byKind("follow_up"))[0]!.status).toBe("cancelled");

    const [touch] = await byKind("keep_in_touch");
    const r2 = await draftNudge(userId, touch!.id, { appDb: app.db, llm: { structured: async () => ({ subject: "Long time!", body: "Hi Tolu..." }) as any } });
    const [a2] = await owner.db.select().from(schema.approvals).where(eq(schema.approvals.id, r2.approvalId));
    expect(a2!.payload).toMatchObject({ to: ["tolu@gmail.com"], subject: "Long time!", threadId: null });

    const [due] = await byKind("promise_due");
    await expect(draftNudge(userId, due!.id, { appDb: app.db, llm })).rejects.toThrow(/yours to do/);
  });
});
