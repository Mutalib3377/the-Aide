import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, logAction, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { busiestDay, generateReview, gatherReview, reviewEmailText, reviewIsDue, routineRate, type ReviewData } from "../src/review";

describe("review rules", () => {
  const user = { timezone: "Africa/Lagos", reviewDay: 0, reviewTime: "18:00" };
  it("is due on her day once it's past her time", () => {
    // Sunday 6 Dec 2026. Lagos is UTC+1.
    expect(reviewIsDue(user, new Date("2026-12-06T16:59:00Z"))).toBe(false);
    expect(reviewIsDue(user, new Date("2026-12-06T17:00:00Z"))).toBe(true);
    expect(reviewIsDue(user, new Date("2026-12-05T20:00:00Z"))).toBe(false);
    expect(reviewIsDue({ ...user, reviewDay: null }, new Date("2026-12-06T20:00:00Z"))).toBe(false);
  });

  it("works out routine rate and the busiest day ahead", () => {
    const d = {
      routines: [
        { name: "Gym", done: 3, scheduled: 5, streak: 1, days: [] },
        { name: "Water", done: 7, scheduled: 7, streak: 9, days: [] },
      ],
      ahead: { days: [{ day: "2026-12-07", meetings: 2, hours: 1 }, { day: "2026-12-08", meetings: 1, hours: 3 }], meetings: [], promisesDue: [] },
    } as unknown as ReviewData;
    expect(routineRate(d)).toBe(83);
    expect(busiestDay(d)?.day).toBe("2026-12-08");
    expect(routineRate({ routines: [] })).toBeNull();
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Weekly review in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;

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

  // Sunday 6 Dec 2026, 18:30 in Lagos. The week looked back on is Mon 30 Nov to Sun 6 Dec.
  const sunday = new Date("2026-12-06T17:30:00Z");

  beforeEach(async () => {
    await owner.db.delete(schema.users);
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka", timezone: "Africa/Lagos" }).returning({ id: schema.users.id })) as [{ id: string }];
    const [other] = await owner.db.insert(schema.users).values({ email: "other@x.com" }).returning();
    const ev = (title: string, start: string, hours: number, u = userId) => ({ userId: u, externalId: title, title, startsAt: new Date(start), endsAt: new Date(new Date(start).getTime() + hours * 3600_000), attendees: [] });
    await owner.db.insert(schema.events).values([
      ev("Board call", "2026-12-01T09:00:00Z", 1),
      ev("Northwind review", "2026-12-03T13:00:00Z", 1.5),
      ev("Old one", "2026-11-25T09:00:00Z", 1),
      ev("Investor day", "2026-12-08T08:00:00Z", 3),
      ev("1:1 Chidi", "2026-12-09T10:00:00Z", 0.5),
      ev("Not hers", "2026-12-02T10:00:00Z", 1, other!.id),
    ]);
    const msg = (id: string, at: string, extra: Record<string, unknown>) => ({ userId, externalId: id, receivedAt: new Date(at), ...extra });
    await owner.db.insert(schema.messages).values([
      msg("a", "2026-12-01T08:00:00Z", { triage: "urgent" }),
      msg("b", "2026-12-02T08:00:00Z", { triage: "needs_reply" }),
      msg("c", "2026-12-04T08:00:00Z", { triage: "fyi" }),
      msg("d", "2026-12-04T09:00:00Z", { isFromUser: true, triage: "handled" }),
      msg("e", "2026-11-20T08:00:00Z", { triage: "fyi" }),
    ]);
    await owner.db.insert(schema.promises).values([
      { userId, direction: "owe", text: "Send Femi the SOW", status: "done", completedAt: new Date("2026-12-02T15:00:00Z"), createdAt: new Date("2026-12-01T10:00:00Z") },
      { userId, direction: "owe", text: "Board pack to Daniel", dueAt: new Date("2026-12-04T16:00:00Z"), createdAt: new Date("2026-11-20T10:00:00Z") },
      { userId, direction: "owe", text: "Budget to Kemi", dueAt: new Date("2026-12-10T16:00:00Z"), createdAt: new Date("2026-11-20T10:00:00Z") },
      { userId, direction: "owed", text: "Investor figures", dueAt: new Date("2026-12-03T16:00:00Z") },
    ]);
    const [gym] = await owner.db.insert(schema.routines).values({ userId, name: "Gym", days: [1, 2, 3, 4, 5], createdAt: new Date("2026-11-01T00:00:00Z") }).returning();
    await owner.db.insert(schema.routineLogs).values(["2026-11-30", "2026-12-01", "2026-12-03"].map((day) => ({ userId, routineId: gym!.id, day, value: 1 })));
    await owner.db.insert(schema.bills).values([
      { userId, name: "DStv", amount: "29500", currency: "NGN", dueDay: "2026-12-09" },
      { userId, name: "Rent", amount: "2500000", currency: "NGN", dueDay: "2027-01-01" },
    ]);
    await withUser(app.db, userId, (tx) => logAction(tx, { userId, actor: "user", action: "bill.paid", summary: "Paid Ikeja Electric (₦18,000)." }));
    // Logged "now"; move it into the week under review so the test doesn't depend on today's date.
    await owner.db.update(schema.actionsLog).set({ createdAt: new Date("2026-12-02T12:00:00Z") }).where(eq(schema.actionsLog.action, "bill.paid"));
  });

  it("adds up her week and the week ahead, and only hers", async () => {
    const [user] = await owner.db.select().from(schema.users).where(eq(schema.users.id, userId));
    const d = await gatherReview(app.db, user!, sunday);
    expect(d).toMatchObject({
      from: "2026-11-30",
      to: "2026-12-06",
      email: { received: 3, neededYou: 2, sent: 1 },
      meetings: { count: 2, hours: 2.5, withNotes: 0 },
      promises: { kept: 1, made: 1, keptList: ["Send Femi the SOW"], overdue: [{ text: "Board pack to Daniel", person: null, due: "2026-12-04" }], owedOverdue: [{ text: "Investor figures", person: null }] },
      routines: [{ name: "Gym", done: 3, scheduled: 5 }],
      bills: { paid: ["Paid Ikeja Electric (₦18,000)"], ahead: [{ name: "DStv", day: "2026-12-09", amount: "₦29,500", kind: "bill", overdue: false }], aheadTotal: ["₦29,500"] },
      ahead: { promisesDue: [{ text: "Budget to Kemi", person: null, day: "2026-12-10" }] },
      waiting: { needsReply: 1 },
    });
    expect(d.ahead.days.map((x) => [x.day, x.meetings, x.hours]).slice(0, 3)).toEqual([["2026-12-07", 0, 0], ["2026-12-08", 1, 3], ["2026-12-09", 1, 0.5]]);
    expect(busiestDay(d)?.day).toBe("2026-12-08");
    expect(reviewEmailText(d, null)).toContain("busiest Tue 8 Dec (1 meetings, 3 h)");
  });

  it("is made once at her review time, with the model's read of the facts", async () => {
    const prompts: string[] = [];
    const llm: Llm = {
      structured: async (req: any) => (prompts.push(req.user), { headline: "A full week.", wins: ["Kept the SOW promise", "a", "b", "c"], slipping: ["Board pack to Daniel is overdue"], next_week: ["Prepare for Investor day on Tuesday"] }) as any,
    };
    expect(await generateReview(userId, { appDb: app.db, llm, now: () => new Date("2026-12-05T18:00:00Z") })).toBeNull(); // Saturday
    expect(await generateReview(userId, { appDb: app.db, llm, now: () => sunday })).toEqual({ weekEnd: "2026-12-06", summarised: true, emailed: false });
    expect(await generateReview(userId, { appDb: app.db, llm, now: () => sunday })).toBeNull();
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toContain("Investor day");
    const [row] = await owner.db.select().from(schema.weeklyReviews);
    expect(row!.summary).toMatchObject({ headline: "A full week.", wins: ["Kept the SOW promise", "a", "b"] });

    // "Make it now" rebuilds today's with fresh facts.
    await owner.db.update(schema.weeklyReviews).set({ seenAt: new Date() });
    expect(await generateReview(userId, { appDb: app.db, now: () => sunday, force: true })).toMatchObject({ summarised: false });
    const rows = await owner.db.select().from(schema.weeklyReviews);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seenAt).toBeNull();
  });
});
