import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { cleanTrip, cleanTripItem, fromLocal, matchTrip, meetingsWhileAway, passportWarning, saveFoundTrip, scanTrips, timeDifference, tripDates, tripsFor, tripWhen, type FoundTripItem } from "../src/trips";
import { remindUser } from "../src/reminders";
import { gatherBrief } from "../src/brief";

describe("trip rules", () => {
  const dec = new Date("2026-12-08T12:00:00Z");
  it("works out times and time differences", () => {
    expect(fromLocal("2026-12-08T09:40", "Africa/Lagos")?.toISOString()).toBe("2026-12-08T08:40:00.000Z");
    expect(fromLocal("8 Dec 09:40", "Africa/Lagos")).toBeNull();
    expect(timeDifference("Africa/Lagos", "Europe/London", dec)).toBe("London is 1 hour behind Lagos");
    expect(timeDifference("Africa/Lagos", "Asia/Dubai", dec)).toBe("Dubai is 3 hours ahead of Lagos");
    expect(timeDifference("Africa/Lagos", "Asia/Kolkata", dec)).toBe("Kolkata is 4h 30m ahead of Lagos");
    expect(timeDifference("Africa/Lagos", "Africa/Kinshasa", dec)).toBeNull();
    expect(tripDates({ startDay: "2026-12-08", endDay: "2026-12-12" })).toBe("8 to 12 Dec");
    expect(tripDates({ startDay: "2026-12-28", endDay: "2027-01-03" })).toBe("28 Dec 2026 to 3 Jan 2027");
    expect(tripWhen({ startDay: "2026-12-08", endDay: "2026-12-12" }, "2026-12-05")).toBe("in 3 days");
    expect(tripWhen({ startDay: "2026-12-08", endDay: "2026-12-12" }, "2026-12-10")).toBe("you're away now");
  });

  it("cleans up what she typed", () => {
    expect(cleanTrip({ destination: " London ", startDay: "2026-12-08", endDay: "2026-12-12" })).toEqual({ title: "Trip to London", destination: "London", timezone: null, startDay: "2026-12-08", endDay: "2026-12-12", note: null });
    expect(() => cleanTrip({ destination: "London", startDay: "2026-12-08", endDay: "2026-12-01" })).toThrow("can't end before");
    expect(() => cleanTrip({ destination: "London", startDay: "2026-12-08", timezone: "Mars/Base" })).toThrow("time zone");

    // An overnight flight typed without the landing date lands the next day.
    const red = cleanTripItem({ kind: "flight", title: "VS 412", startDay: "2026-12-08", startTime: "22:30", startTz: "Africa/Lagos", endTime: "05:10", endTz: "Europe/London" }, "Africa/Lagos");
    expect([red.startsAt.toISOString(), red.endsAt?.toISOString()]).toEqual(["2026-12-08T21:30:00.000Z", "2026-12-09T05:10:00.000Z"]);
    // A hotel without times: check in at 3pm, out at 11am, in the hotel's time zone.
    const savoy = cleanTripItem({ kind: "hotel", title: "The Savoy", startDay: "2026-12-08", endDay: "2026-12-12", startTz: "Europe/London" }, "Africa/Lagos");
    expect([savoy.startsAt.toISOString(), savoy.endsAt?.toISOString(), savoy.endTz]).toEqual(["2026-12-08T15:00:00.000Z", "2026-12-12T11:00:00.000Z", "Europe/London"]);
    expect(() => cleanTripItem({ kind: "flight", title: "BA 75", startDay: "2026-12-08" }, "Africa/Lagos")).toThrow("departure time");
    expect(() => cleanTripItem({ kind: "hotel", title: "Savoy", startDay: "2026-12-08", endDay: "2026-12-07" }, "Africa/Lagos")).toThrow("Check-out");
  });

  it("puts a return flight with the trip it comes back from", () => {
    const london = { id: "t1", destination: "London", startDay: "2026-12-08", endDay: "2026-12-08" } as never;
    expect(matchTrip([london], { first: "2026-12-12", last: "2026-12-12", fromPlace: "London Heathrow (LHR)", toPlace: "Lagos (LOS)" })).toBe(london);
    expect(matchTrip([london], { first: "2026-12-12", last: "2026-12-12", fromPlace: "Paris (CDG)", toPlace: "Lagos (LOS)" })).toBeUndefined();
    expect(matchTrip([london], { first: "2026-12-09", last: "2026-12-09", fromPlace: null, toPlace: null })).toBe(london);
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

const flight = (o: Partial<FoundTripItem> = {}): FoundTripItem => ({
  kind: "flight",
  title: "BA 75 Lagos to London",
  provider: "British Airways",
  reference: "XK7Q2P",
  from_place: "Lagos (LOS)",
  to_place: "London Heathrow (LHR)",
  starts_at: "2026-12-08T09:40",
  start_timezone: "Africa/Lagos",
  ends_at: "2026-12-08T15:20",
  end_timezone: "Europe/London",
  details: "Seat 4A",
  cancelled: false,
  excerpt: "Departs Lagos 08 Dec 09:40",
  ...o,
});
const ret = (o: Partial<FoundTripItem> = {}) =>
  flight({ title: "BA 74 London to Lagos", from_place: "London Heathrow (LHR)", to_place: "Lagos (LOS)", starts_at: "2026-12-12T07:00", start_timezone: "Europe/London", ends_at: "2026-12-12T14:30", end_timezone: "Africa/Lagos", details: null, ...o });
const hotel = (o: Partial<FoundTripItem> = {}) =>
  flight({ kind: "hotel", title: "The Savoy", provider: "The Savoy", reference: "SV-88812", from_place: null, to_place: "London", starts_at: "2026-12-08T15:00", start_timezone: "Europe/London", ends_at: "2026-12-12T11:00", end_timezone: "Europe/London", details: "Deluxe King", ...o });

run("Trips in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  const user = () => ({ id: userId, timezone: "Africa/Lagos" });
  const msg = async (subject: string) => {
    const [m] = await owner.db.insert(schema.messages).values({ userId, externalId: subject, subject, receivedAt: new Date("2026-12-01T10:00:00Z") }).returning();
    return m!;
  };
  const today = "2026-12-05";
  // Saturday 5 Dec 2026, 10:00 in Lagos.
  const now = new Date("2026-12-05T09:00:00Z");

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
    const [other] = await owner.db.insert(schema.users).values({ email: "other@x.com" }).returning();
    await owner.db.insert(schema.trips).values({ userId: other!.id, title: "Not hers", startDay: "2026-12-08", endDay: "2026-12-10" });
  });

  it("groups bookings from separate emails into one trip, and follows changes and cancellations", async () => {
    const save = async (subject: string, items: FoundTripItem[], destination: string | null = "London") => withUser(app.db, userId, async (tx) => saveFoundTrip(tx, user(), { destination, destination_timezone: destination ? "Europe/London" : null, items }, await msg(subject), today));

    expect(await save("Your e-ticket", [flight()])).toEqual({ added: 1, updated: 0, cancelled: 0 });
    expect(await save("Hotel confirmed", [hotel()], null)).toEqual({ added: 1, updated: 0, cancelled: 0 });
    // The return leg comes in its own email: same trip, which now runs to the 12th.
    expect(await save("Return flight", [ret()])).toEqual({ added: 1, updated: 0, cancelled: 0 });
    // The airline moves the outbound by an hour: same booking, new time.
    expect(await save("Schedule change", [flight({ starts_at: "2026-12-08T10:40", ends_at: "2026-12-08T16:20" })])).toEqual({ added: 0, updated: 1, cancelled: 0 });

    let [trip] = await withUser(app.db, userId, (tx) => tripsFor(tx, user(), today));
    expect(trip).toMatchObject({ title: "Trip to London", destination: "London", timezone: "Europe/London", startDay: "2026-12-08", endDay: "2026-12-12", source: "email", when: "in 3 days" });
    expect(trip!.items.map((i) => [i.kind, i.title, i.startsAt.toISOString()])).toEqual([
      ["flight", "BA 75 Lagos to London", "2026-12-08T09:40:00.000Z"],
      ["hotel", "The Savoy", "2026-12-08T15:00:00.000Z"],
      ["flight", "BA 74 London to Lagos", "2026-12-12T07:00:00.000Z"],
    ]);

    expect(await save("Cancelled", [ret({ cancelled: true })])).toEqual({ added: 0, updated: 0, cancelled: 1 });
    [trip] = await withUser(app.db, userId, (tx) => tripsFor(tx, user(), today));
    expect(trip!.items.filter((i) => i.cancelled).map((i) => i.title)).toEqual(["BA 74 London to Lagos"]);
    expect(trip!.status).toBe("planned");

    // A trip she dismissed doesn't come back from another email about it.
    await owner.db.update(schema.trips).set({ status: "dismissed" }).where(eq(schema.trips.id, trip!.id));
    expect(await save("Reminder: your flight", [flight({ reference: "OTHER1", title: "BA 75" })])).toEqual({ added: 0, updated: 0, cancelled: 0 });
  });

  it("only sends likely travel emails to the model, once each", async () => {
    await owner.db.insert(schema.messages).values([
      { userId, externalId: "a", subject: "Your flight to London: e-ticket", snippet: "BA 75", receivedAt: new Date("2026-12-01T10:00:00Z") },
      { userId, externalId: "b", subject: "Board pack draft", snippet: "Attached", receivedAt: new Date("2026-12-02T10:00:00Z") },
    ]);
    const seen: string[] = [];
    const llm: Llm = {
      structured: async (req: any) => (seen.push(req.user), { results: [{ ref: "e1", destination: "London", destination_timezone: "Europe/London", items: [flight()] }] }) as any,
    };
    expect(await scanTrips(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ checked: 1, added: 1 });
    expect(await scanTrips(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ checked: 0 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("e-ticket");
    expect(seen[0]).not.toContain("Board pack");
  });

  it("reminds her to pack, check in and leave, moves an early start out of her quiet hours, and follows changes", async () => {
    await withUser(app.db, userId, (tx) => saveFoundTrip(tx, user(), { destination: "London", destination_timezone: "Europe/London", items: [flight(), ret()] }, { id: (null as unknown) as string }, today));
    await remindUser(userId, { appDb: app.db, now: () => now });
    const rows = async () =>
      (await owner.db.select().from(schema.reminders).where(eq(schema.reminders.kind, "trip")))
        .filter((r) => r.status !== "cancelled")
        .map((r) => [r.dedupeKey!.split(":").filter((x, i) => i !== 1 && i !== 2).join(":").replace(/^trip:?/, ""), r.fireAt.toISOString(), r.text])
        .sort((a, b) => a[1]!.localeCompare(b[1]!));
    const list = await rows();
    expect(list.map((r) => [r[1], r[2]])).toEqual([
      ["2026-12-07T08:40:00.000Z", "Online check-in for BA 75 Lagos to London leaves Tue 8 Dec at 09:40 usually opens about now. Booking ref XK7Q2P."],
      ["2026-12-07T18:00:00.000Z", "You travel to London tomorrow: BA 75 Lagos to London leaves Tue 8 Dec at 09:40. Time to pack."],
      // 06:40 is in her quiet hours (21:00 to 07:00), so she hears the evening before.
      ["2026-12-07T19:45:00.000Z", "Early start: BA 75 Lagos to London leaves Tue 8 Dec at 09:40. Leave by about 06:40."],
      ["2026-12-11T07:00:00.000Z", "Online check-in for BA 74 London to Lagos leaves Sat 12 Dec at 07:00 London time usually opens about now. Booking ref XK7Q2P."],
      ["2026-12-11T19:45:00.000Z", "Early start: BA 74 London to Lagos leaves Sat 12 Dec at 07:00 London time. Leave by about 04:00."],
    ]);

    // The flight moves: old reminders go, new ones come.
    await owner.db.update(schema.tripItems).set({ startsAt: new Date("2026-12-08T13:00:00Z") }).where(eq(schema.tripItems.title, "BA 75 Lagos to London"));
    await remindUser(userId, { appDb: app.db, now: () => new Date(now.getTime() + 60_000) });
    const after = await rows();
    expect(after.filter((r) => r[2]!.startsWith("BA 75") || r[2]!.includes("BA 75")).map((r) => r[1])).toEqual(["2026-12-07T13:00:00.000Z", "2026-12-07T18:00:00.000Z", "2026-12-08T10:00:00.000Z"]);
    expect(after.find((r) => r[1] === "2026-12-08T10:00:00.000Z")![2]).toBe("BA 75 Lagos to London leaves Tue 8 Dec at 14:00. Time to head to the airport.");
  });

  it("shows the meetings she'll miss, warns about her passport, and puts the trip in the brief", async () => {
    await withUser(app.db, userId, (tx) => saveFoundTrip(tx, user(), { destination: "London", destination_timezone: "Europe/London", items: [flight(), hotel(), ret()] }, { id: (null as unknown) as string }, today));
    const ev = (title: string, start: string, hours: number, extra: Record<string, unknown> = {}) => ({ userId, externalId: title, title, startsAt: new Date(start), endsAt: new Date(new Date(start).getTime() + hours * 3600_000), attendees: [], ...extra });
    await owner.db.insert(schema.events).values([
      ev("Ops standup", "2026-12-08T08:00:00Z", 0.5, { videoLink: "https://meet.google.com/x" }),
      ev("Lunch with Femi", "2026-12-09T12:00:00Z", 1, { location: "Radisson Blu, Ikeja" }),
      ev("Board call", "2026-12-10T14:00:00Z", 1, { videoLink: "https://zoom.us/j/1" }),
      ev("After the trip", "2026-12-14T09:00:00Z", 1),
    ]);
    const [trip] = await withUser(app.db, userId, (tx) => tripsFor(tx, user(), today));
    const away = await withUser(app.db, userId, (tx) => meetingsWhileAway(tx, user(), trip!, trip!.items));
    expect(away.map((m) => [m.title, m.clash])).toEqual([
      ["Ops standup", "travelling"],
      ["Lunch with Femi", "in_person"],
      ["Board call", null],
    ]);

    expect(await withUser(app.db, userId, (tx) => passportWarning(tx, user(), trip!, today))).toBeNull();
    await owner.db.insert(schema.importantDates).values({ userId, title: "Passport expires", kind: "expiry", month: 3, day: 1, year: 2027, repeats: false });
    expect(await withUser(app.db, userId, (tx) => passportWarning(tx, user(), trip!, today))).toBe("Passport expires: Mon 1 Mar, less than six months after this trip. Some countries won't let you in. Check before you fly.");

    const [u] = await owner.db.select().from(schema.users).where(eq(schema.users.id, userId));
    expect((await gatherBrief(app.db, u!, now)).trips).toEqual([{ title: "Trip to London", dates: "8 to 12 Dec", when: "in 3 days", next: [] }]);
    expect((await gatherBrief(app.db, u!, new Date("2026-12-07T09:00:00Z"))).trips).toEqual([{ title: "Trip to London", dates: "8 to 12 Dec", when: "tomorrow", next: ["BA 75 Lagos to London leaves Tue 8 Dec at 09:40", "The Savoy: check-in Tue 8 Dec at 15:00 London time"] }]);
  });
});
