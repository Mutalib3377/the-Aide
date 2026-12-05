import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { calendarSuggestions, cleanDate, datesFor, milestone, nextOccurrence, untilText } from "../src/dates";
import { remindUser } from "../src/reminders";
import { gatherBrief } from "../src/brief";

describe("date rules", () => {
  it("finds the next time it comes round", () => {
    const bday = { month: 3, day: 12, year: 1986, repeats: true };
    expect(nextOccurrence(bday, "2026-12-05")).toBe("2027-03-12");
    expect(nextOccurrence({ ...bday, month: 12, day: 5 }, "2026-12-05")).toBe("2026-12-05");
    expect(nextOccurrence({ month: 2, day: 29, year: 2000, repeats: true }, "2026-12-05")).toBe("2027-02-28");
    expect(nextOccurrence({ month: 2, day: 29, year: 2000, repeats: true }, "2027-12-05")).toBe("2028-02-29");
    expect(nextOccurrence({ month: 9, day: 3, year: 2027, repeats: false }, "2026-12-05")).toBe("2027-09-03");
    expect(nextOccurrence({ month: 9, day: 3, year: 2026, repeats: false }, "2026-12-05")).toBeNull();
  });

  it("says who turns what", () => {
    expect(milestone({ kind: "birthday", year: 1986, repeats: true }, "2027-03-12")).toBe("turns 41");
    expect(milestone({ kind: "anniversary", year: 2015, repeats: true }, "2026-12-20")).toBe("11 years");
    expect(milestone({ kind: "birthday", year: null, repeats: true }, "2027-03-12")).toBeNull();
    expect(untilText(0)).toBe("today");
    expect(untilText(9)).toBe("in 9 days");
    expect(untilText(30)).toBe("in 4 weeks");
    expect(untilText(97)).toBe("in 3 months");
  });

  it("cleans up what she typed", () => {
    expect(cleanDate({ title: "  Tolu's   birthday ", kind: "birthday", month: "3", day: "12", year: "" })).toEqual({ title: "Tolu's birthday", kind: "birthday", personId: null, month: 3, day: 12, year: null, repeats: true, remindDays: 7, note: null });
    expect(cleanDate({ title: "Passport", kind: "expiry", month: 9, day: 3, year: 2027 })).toMatchObject({ repeats: false, remindDays: 30 });
    expect(() => cleanDate({ title: "Passport", kind: "expiry", month: 9, day: 3 })).toThrow("needs a year");
    expect(() => cleanDate({ title: "X", month: 2, day: 30 })).toThrow("doesn't exist");
    expect(() => cleanDate({ title: "X", month: 13, day: 1 })).toThrow("month");
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Important dates in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let toluId: string;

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
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka", timezone: "Africa/Lagos" }).returning({ id: schema.users.id })) as [{ id: string }];
    [{ id: toluId }] = (await owner.db.insert(schema.people).values({ userId, name: "Tolu Bakare", emails: ["tolu@x.com"] }).returning({ id: schema.people.id })) as [{ id: string }];
    const [other] = await owner.db.insert(schema.users).values({ email: "other@x.com" }).returning();
    await owner.db.insert(schema.importantDates).values({ userId: other!.id, title: "Not hers", month: 12, day: 6 });
  });

  // Saturday 5 Dec 2026, 10:00 in Lagos.
  const now = new Date("2026-12-05T09:00:00Z");

  it("lists hers soonest first, with the person and milestone", async () => {
    await owner.db.insert(schema.importantDates).values([
      { userId, title: "Passport expires", kind: "expiry", month: 1, day: 20, year: 2027, repeats: false, remindDays: 30 },
      { userId, title: "Tolu's birthday", kind: "birthday", month: 12, day: 9, year: 1986, personId: toluId },
      { userId, title: "Old visa", kind: "expiry", month: 6, day: 1, year: 2026, repeats: false },
    ]);
    const list = await withUser(app.db, userId, (tx) => datesFor(tx, { id: userId }, "2026-12-05"));
    expect(list.map((d) => [d.title, d.next, d.inDays, d.milestone, d.person])).toEqual([
      ["Tolu's birthday", "2026-12-09", 4, "turns 40", "Tolu Bakare"],
      ["Passport expires", "2027-01-20", 46, null, null],
      ["Old visa", null, null, null, null],
    ]);
  });

  it("reminds her before and on the day, and clears them once the day has passed or the date changes", async () => {
    const [bday] = await owner.db.insert(schema.importantDates).values({ userId, title: "Tolu's birthday", month: 12, day: 9, year: 1986, personId: toluId, remindDays: 7 }).returning();
    await remindUser(userId, { appDb: app.db, now: () => now });
    let rows = await owner.db.select().from(schema.reminders).where(eq(schema.reminders.dateId, bday!.id));
    expect(rows.map((r) => [r.dedupeKey!.split(":").slice(2).join(":"), r.status, r.text, r.personId]).sort()).toEqual([
      ["2026-12-09:day", "scheduled", "Today: Tolu's birthday (turns 40).", toluId],
      ["2026-12-09:early:7", "sent", "Tolu's birthday is in 4 days, Wed 9 Dec (turns 40).", toluId],
    ]);

    // She moves it to the 20th: the old ones go, new ones come.
    await owner.db.update(schema.importantDates).set({ day: 20 }).where(eq(schema.importantDates.id, bday!.id));
    await remindUser(userId, { appDb: app.db, now: () => new Date(now.getTime() + 60_000) });
    rows = await owner.db.select().from(schema.reminders).where(eq(schema.reminders.dateId, bday!.id));
    expect(rows.filter((r) => r.status !== "cancelled").map((r) => r.dedupeKey!.split(":").slice(2).join(":")).sort()).toEqual(["2026-12-20:day", "2026-12-20:early:7"]);

    // The day after, this year's are cleared and next year's aren't due yet (more than 120 days away).
    await remindUser(userId, { appDb: app.db, now: () => new Date("2026-12-21T09:00:00Z") });
    rows = await owner.db.select().from(schema.reminders).where(eq(schema.reminders.dateId, bday!.id));
    expect(rows.filter((r) => r.status !== "cancelled")).toEqual([]);
  });

  it("suggests birthdays from her calendar, linked to people, and puts the week's dates in the brief", async () => {
    await owner.db.insert(schema.events).values([
      { userId, externalId: "b1", title: "Tolu's birthday", allDay: true, startsAt: new Date("2026-12-09T00:00:00Z"), endsAt: new Date("2026-12-10T00:00:00Z"), attendees: [] },
      { userId, externalId: "b2", title: "Mum & Dad anniversary", allDay: true, startsAt: new Date("2027-01-14T00:00:00Z"), endsAt: new Date("2027-01-15T00:00:00Z"), attendees: [] },
      { userId, externalId: "b3", title: "Board meeting", allDay: true, startsAt: new Date("2026-12-10T00:00:00Z"), endsAt: new Date("2026-12-11T00:00:00Z"), attendees: [] },
    ]);
    const s = await withUser(app.db, userId, (tx) => calendarSuggestions(tx, { id: userId, timezone: "Africa/Lagos" }, "2026-12-05"));
    expect(s).toEqual([
      { title: "Tolu's birthday", kind: "birthday", month: 12, day: 9, personId: toluId, person: "Tolu Bakare" },
      { title: "Mum & Dad anniversary", kind: "anniversary", month: 1, day: 14, personId: null, person: null },
    ]);
    await owner.db.insert(schema.importantDates).values({ userId, title: "Tolu's birthday", month: 12, day: 9, year: 1986, personId: toluId });
    expect((await withUser(app.db, userId, (tx) => calendarSuggestions(tx, { id: userId, timezone: "Africa/Lagos" }, "2026-12-05"))).map((x) => x.title)).toEqual(["Mum & Dad anniversary"]);

    const [user] = await owner.db.select().from(schema.users).where(eq(schema.users.id, userId));
    const brief = await gatherBrief(app.db, user!, now);
    expect(brief.dates).toEqual([{ title: "Tolu's birthday", kind: "birthday", when: "in 4 days", milestone: "turns 40", person: "Tolu Bakare" }]);
  });
});
