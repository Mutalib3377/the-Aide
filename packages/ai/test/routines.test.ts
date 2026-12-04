import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { clashes, cleanRoutine, describeDays, isDone, logRoutine, routinesFor, streak } from "../src/routines";
import { completeReminder, remindUser } from "../src/reminders";
import { gatherBrief } from "../src/brief";

const base = { kind: "check" as const, target: null, days: [0, 1, 2, 3, 4, 5, 6], createdAt: new Date("2026-11-01T00:00:00Z") };

describe("routine rules", () => {
  it("knows when the goal is met", () => {
    expect(isDone({ kind: "check", target: null }, 1)).toBe(true);
    expect(isDone({ kind: "count", target: 8 }, 5)).toBe(false);
    expect(isDone({ kind: "count", target: 8 }, 8)).toBe(true);
    expect(isDone({ kind: "minutes", target: 20 }, 25)).toBe(true);
    expect(isDone({ kind: "rating", target: null }, 2)).toBe(true);
    expect(isDone({ kind: "check", target: null }, undefined)).toBe(false);
  });

  it("counts a streak over the days it applies, and doesn't break it before today is over", () => {
    // 2026-12-04 is a Friday. Weekdays only: Mon 30 Nov to Thu 3 Dec done, the weekend skipped, Fri 27 Nov done.
    const weekdays = { ...base, days: [1, 2, 3, 4, 5] };
    const v = new Map([["2026-11-27", 1], ["2026-11-30", 1], ["2026-12-01", 1], ["2026-12-02", 1], ["2026-12-03", 1]]);
    expect(streak(weekdays, v, "2026-12-04", "UTC")).toBe(5);
    v.set("2026-12-04", 1);
    expect(streak(weekdays, v, "2026-12-04", "UTC")).toBe(6);
    v.delete("2026-12-01");
    expect(streak(weekdays, v, "2026-12-04", "UTC")).toBe(3);
    expect(streak(base, new Map(), "2026-12-04", "UTC")).toBe(0);
  });

  it("cleans up what she typed", () => {
    expect(cleanRoutine({ name: "  Drink   water ", kind: "count", target: 8, days: [], remindAt: "" })).toEqual({ name: "Drink water", kind: "count", target: 8, days: [0, 1, 2, 3, 4, 5, 6], remindAt: null });
    expect(cleanRoutine({ name: "Gym", kind: "check", target: 5, days: [5, 1, 1], remindAt: "07:00" })).toMatchObject({ target: null, days: [1, 5], remindAt: "07:00" });
    expect(() => cleanRoutine({ name: "Read", kind: "minutes", target: 0 })).toThrow("minutes");
    expect(() => cleanRoutine({ name: "Gym", kind: "check", remindAt: "7am" })).toThrow("07:30");
    expect(() => cleanRoutine({ name: " ", kind: "check" })).toThrow("name");
  });

  it("describes days plainly", () => {
    expect(describeDays([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(describeDays([5, 4, 3, 2, 1])).toBe("Weekdays");
    expect(describeDays([6, 0])).toBe("Weekends");
    expect(describeDays([1, 3, 5])).toBe("Mon, Wed, Fri");
  });

  it("spots a meeting on top of a routine's time", () => {
    const routines = [{ name: "Gym", remindAt: "07:00", days: [5] }, { name: "Read", remindAt: "21:00", days: [5] }, { name: "Water", remindAt: null, days: [5] }];
    const events = [
      { title: "Early call", startsAt: new Date("2026-12-04T07:15:00Z"), endsAt: new Date("2026-12-04T08:00:00Z"), allDay: false },
      { title: "Offsite", startsAt: new Date("2026-12-04T00:00:00Z"), endsAt: new Date("2026-12-05T00:00:00Z"), allDay: true },
    ];
    expect(clashes(routines, events, "2026-12-04", "UTC")).toEqual([{ routine: "Gym", at: "07:00", meeting: "Early call" }]);
    expect(clashes(routines, events, "2026-12-05", "UTC")).toEqual([]); // Saturday: not scheduled
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Routines in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let otherId: string;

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
    [{ id: userId }, { id: otherId }] = (await owner.db
      .insert(schema.users)
      .values([{ email: "amaka@aster.ng", name: "Amaka", timezone: "Africa/Lagos", quietFrom: "22:00", quietTo: "06:00" }, { email: "other@x.com" }])
      .returning({ id: schema.users.id })) as [{ id: string }, { id: string }];
  });

  const user = async () => (await owner.db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!;

  it("logs progress, adds up a day, and keeps other people's routines out of sight", async () => {
    const [water] = await owner.db.insert(schema.routines).values({ userId, name: "Water", kind: "count", target: 8, createdAt: new Date("2026-12-01T00:00:00Z") }).returning();
    await owner.db.insert(schema.routines).values({ userId: otherId, name: "Not hers" });
    await withUser(app.db, userId, (tx) => logRoutine(tx, { id: userId }, water!, "2026-12-03", 8));
    await withUser(app.db, userId, (tx) => logRoutine(tx, { id: userId }, water!, "2026-12-04", 5));
    const list = await withUser(app.db, userId, async (tx) => routinesFor(tx, await user(), "2026-12-04"));
    expect(list.map((r) => r.name)).toEqual(["Water"]);
    expect(list[0]).toMatchObject({ value: 5, done: false, streak: 1 });
    expect(list[0]!.week.map((d) => d.done)).toEqual([false, false, false, false, false, true, false]);
    // Logging 0 clears the day.
    await withUser(app.db, userId, (tx) => logRoutine(tx, { id: userId }, water!, "2026-12-04", 0));
    expect((await owner.db.select().from(schema.routineLogs)).map((l) => l.day)).toEqual(["2026-12-03"]);
  });

  it("reminds her at the time she set, stops once it's done, and Done on the reminder logs it", async () => {
    const [gym] = await owner.db.insert(schema.routines).values({ userId, name: "Gym", kind: "check", remindAt: "07:00", days: [5] }).returning();
    const [read] = await owner.db.insert(schema.routines).values({ userId, name: "Read", kind: "minutes", target: 20, remindAt: "21:00" }).returning();
    // Friday 4 Dec, 07:05 in Lagos (06:05 UTC).
    const morning = new Date("2026-12-04T06:05:00Z");
    await remindUser(userId, { appDb: app.db, now: () => morning });
    const rows = await owner.db.select().from(schema.reminders);
    expect(rows.map((r) => [r.text, r.status]).sort()).toEqual([
      ["Read: today's goal is 20 min.", "scheduled"],
      ["Time for: Gym.", "sent"],
    ]);

    // She reads 20 minutes before 9pm: that reminder is cancelled.
    await withUser(app.db, userId, (tx) => logRoutine(tx, { id: userId }, read!, "2026-12-04", 20));
    expect((await owner.db.select().from(schema.reminders).where(eq(schema.reminders.routineId, read!.id)))[0]!.status).toBe("cancelled");

    // Done on the gym reminder logs the gym.
    const gymReminder = rows.find((r) => r.routineId === gym!.id)!;
    await withUser(app.db, userId, async (tx) => completeReminder(tx, await user(), gymReminder.id, "done"));
    expect((await owner.db.select().from(schema.routineLogs).where(eq(schema.routineLogs.routineId, gym!.id)))[0]).toMatchObject({ day: "2026-12-04", value: 1 });

    // Moving the gym to 18:00 replaces any open reminder for it.
    await owner.db.delete(schema.routineLogs);
    await owner.db.update(schema.reminders).set({ status: "sent" }).where(eq(schema.reminders.id, gymReminder.id));
    await owner.db.update(schema.routines).set({ remindAt: "18:00" }).where(eq(schema.routines.id, gym!.id));
    await remindUser(userId, { appDb: app.db, now: () => new Date(morning.getTime() + 60_000) });
    const gymRows = await owner.db.select().from(schema.reminders).where(eq(schema.reminders.routineId, gym!.id));
    expect(gymRows.map((r) => [r.dedupeKey!.split(":")[3], r.status]).sort()).toEqual([["0700", "cancelled"], ["1800", "scheduled"]]);
  });

  it("doesn't remind hours late for a routine added in the evening", async () => {
    await owner.db.insert(schema.routines).values({ userId, name: "Vitamins", remindAt: "07:00" });
    await remindUser(userId, { appDb: app.db, now: () => new Date("2026-12-04T19:00:00Z") });
    expect(await owner.db.select().from(schema.reminders)).toEqual([]);
  });

  it("puts today's routines and clashes in the morning brief", async () => {
    await owner.db.insert(schema.routines).values([
      { userId, name: "Gym", remindAt: "07:00", days: [5] },
      { userId, name: "Long run", remindAt: "07:00", days: [6] },
    ]);
    await owner.db.insert(schema.events).values({ userId, externalId: "e1", title: "Board call", startsAt: new Date("2026-12-04T06:15:00Z"), endsAt: new Date("2026-12-04T07:00:00Z"), attendees: [] });
    const data = await gatherBrief(app.db, await user(), new Date("2026-12-04T05:00:00Z"));
    expect(data.routines).toEqual([{ name: "Gym", at: "07:00", goal: "Tick when done" }]);
    expect(data.routineClashes).toEqual([{ routine: "Gym", at: "07:00", meeting: "Board call" }]);
  });
});
