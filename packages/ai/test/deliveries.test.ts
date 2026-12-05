import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { cleanDelivery, dueText, safeTrackingUrl, saveFoundDelivery, scanDeliveries, trackingLink, type FoundDelivery } from "../src/deliveries";
import { completeReminder, remindUser } from "../src/reminders";
import { gatherBrief } from "../src/brief";

describe("delivery rules", () => {
  it("only keeps tracking links it can trust", () => {
    expect(safeTrackingUrl("https://www.dhl.com/track?id=1")).toBe("https://www.dhl.com/track?id=1");
    expect(safeTrackingUrl("http://www.dhl.com/track")).toBeNull();
    expect(safeTrackingUrl("https://dhl-parcel-verify.xyz/pay")).toBeNull();
    expect(safeTrackingUrl("https://user:pw@dhl.com/")).toBeNull();
    expect(safeTrackingUrl("https://track.shopnaija.com/o/55", "orders@shopnaija.com")).toBe("https://track.shopnaija.com/o/55");
    expect(safeTrackingUrl("https://track.shopnaija.com/o/55", "noreply@other.com")).toBeNull();
    // Built from the carrier and number rather than taken from an email.
    expect(trackingLink({ carrier: "DHL Express", trackingNumber: "1234567890", trackingUrl: "https://evil.example/x" })).toBe("https://www.dhl.com/global-en/home/tracking/tracking-express.html?submit=1&tracking-id=1234567890");
    expect(trackingLink({ carrier: "GIG Logistics", trackingNumber: "GIG123456", trackingUrl: null })).toBeNull();
  });

  it("tidies what she typed and says when it's due", () => {
    expect(cleanDelivery({ title: " Office  chair ", merchant: "Jumia", expectedDay: "2026-12-09", trackingNumber: "GIG 1234 56" })).toEqual({ title: "Office chair", merchant: "Jumia", carrier: null, trackingNumber: "GIG123456", orderRef: null, expectedDay: "2026-12-09", note: null });
    expect(cleanDelivery({ merchant: "Konga" }).title).toBe("Konga order");
    expect(() => cleanDelivery({ title: "" })).toThrow("Say what it is");
    expect(() => cleanDelivery({ title: "Chair", expectedDay: "Friday" })).toThrow("day it's due");
    expect(dueText({ expectedDay: "2026-12-05", status: "shipped" }, "2026-12-05")).toBe("today");
    expect(dueText({ expectedDay: "2026-12-03", status: "shipped" }, "2026-12-05")).toBe("2 days late");
    expect(dueText({ expectedDay: "2026-12-09", status: "ordered" }, "2026-12-05")).toBe("Wed 9 Dec");
    expect(dueText({ expectedDay: "2026-12-03", status: "delivered" }, "2026-12-05")).toBeNull();
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

const found = (o: Partial<FoundDelivery> = {}): FoundDelivery => ({
  title: "Office chair",
  merchant: "Jumia",
  carrier: null,
  tracking_number: null,
  tracking_url: null,
  order_ref: "JM-339201",
  status: "ordered",
  status_note: null,
  expected_date: "2026-12-09",
  excerpt: "Estimated delivery 9 December",
  ...o,
});

run("Deliveries in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  const user = () => ({ id: userId, timezone: "Africa/Lagos" });
  const today = "2026-12-05";
  // Saturday 5 Dec 2026, 10:00 in Lagos.
  const now = new Date("2026-12-05T09:00:00Z");
  const save = (f: FoundDelivery, at = "2026-12-01T10:00:00Z") => withUser(app.db, userId, (tx) => saveFoundDelivery(tx, user(), f, { id: null, receivedAt: new Date(at), fromAddress: "orders@jumia.com.ng" }, today));
  const mine = async () => owner.db.select().from(schema.deliveries).where(eq(schema.deliveries.userId, userId));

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
    await owner.db.insert(schema.deliveries).values({ userId: other!.id, title: "Not hers", status: "shipped", expectedDay: today });
  });

  it("follows one order from confirmation to delivered, and never backwards", async () => {
    expect(await save(found())).toBe("added");
    expect(await save(found({ status: "shipped", carrier: "GIG Logistics", tracking_number: "GIG77812", tracking_url: "https://track.jumia.com.ng/GIG77812", expected_date: "2026-12-08" }), "2026-12-03T10:00:00Z")).toBe("updated");
    // The order confirmation is read again later (oldest first): nothing goes backwards.
    expect(await save(found(), "2026-12-01T10:00:00Z")).toBe("skipped");
    let [d] = await mine();
    expect(d).toMatchObject({ title: "Office chair", status: "shipped", carrier: "GIG Logistics", trackingNumber: "GIG77812", trackingUrl: "https://track.jumia.com.ng/GIG77812", expectedDay: "2026-12-08", source: "email" });

    // Matched by tracking number even with a different name.
    expect(await save(found({ title: "1 item", order_ref: null, tracking_number: "GIG77812", status: "problem", status_note: "Delivery attempted, no one home", expected_date: null }), "2026-12-08T15:00:00Z")).toBe("updated");
    [d] = await mine();
    expect([d!.status, d!.statusNote]).toEqual(["problem", "Delivery attempted, no one home"]);
    expect(await save(found({ status: "delivered", expected_date: null }), "2026-12-09T12:00:00Z")).toBe("updated");
    [d] = await mine();
    expect([d!.status, d!.deliveredAt?.toISOString()]).toEqual(["delivered", "2026-12-09T12:00:00.000Z"]);
    expect(await mine()).toHaveLength(1);

    // A "delivered" email for something she wasn't tracking adds nothing; a dismissed one stays dismissed.
    expect(await save(found({ order_ref: "OTHER", title: "Phone case", status: "delivered" }))).toBe("skipped");
    await owner.db.update(schema.deliveries).set({ status: "dismissed" });
    expect(await save(found({ status: "out_for_delivery" }))).toBe("skipped");
  });

  it("only sends likely delivery emails to the model, once each", async () => {
    await owner.db.insert(schema.messages).values([
      { userId, externalId: "a", subject: "Your order has shipped", snippet: "Office chair", fromAddress: "orders@jumia.com.ng", receivedAt: new Date("2026-12-03T10:00:00Z") },
      { userId, externalId: "b", subject: "Board pack draft", snippet: "Attached", receivedAt: new Date("2026-12-02T10:00:00Z") },
    ]);
    const seen: string[] = [];
    const llm: Llm = { structured: async (req: any) => (seen.push(req.user), { results: [{ ref: "e1", deliveries: [found({ status: "shipped" })] }] }) as any };
    expect(await scanDeliveries(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ checked: 1, added: 1 });
    expect(await scanDeliveries(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ checked: 0 });
    expect(seen).toHaveLength(1);
    expect(seen[0]).not.toContain("Board pack");
  });

  it("reminds her when it's arriving, late, has a problem, or comes while she's away", async () => {
    await owner.db.insert(schema.trips).values({ userId, title: "Trip to London", destination: "London", startDay: "2026-12-08", endDay: "2026-12-12" });
    await owner.db.insert(schema.deliveries).values([
      { userId, title: "Printer ink", merchant: "Konga", status: "out_for_delivery", expectedDay: "2026-12-05", carrier: "Kwik" },
      { userId, title: "Books", merchant: "Amazon", status: "shipped", expectedDay: "2026-12-03" },
      { userId, title: "Office chair", merchant: "Jumia", status: "shipped", expectedDay: "2026-12-09" },
      { userId, title: "Lamp", status: "problem", statusNote: "Address incomplete" },
      { userId, title: "Old parcel", status: "shipped", expectedDay: "2026-11-01" },
    ]);
    await remindUser(userId, { appDb: app.db, now: () => now });
    const rows = async () => (await owner.db.select().from(schema.reminders).where(eq(schema.reminders.kind, "delivery"))).filter((r) => r.status !== "cancelled");
    const list = await rows();
    expect(list.map((r) => [r.dedupeKey!.split(":")[2], r.text]).sort()).toEqual([
      ["away", "Office chair from Jumia is due Wed 9 Dec, while you're in London. Ask someone to take it in, or change the day."],
      ["late", "Books from Amazon was due Thu 3 Dec and hasn't arrived. Worth chasing Amazon?"],
      ["problem", "Problem with Lamp: Address incomplete."],
      ["today", "Arriving today: Printer ink from Konga with Kwik."],
    ]);
    expect(list.find((r) => r.dedupeKey!.includes(":away:"))!.fireAt.toISOString()).toBe("2026-12-07T17:00:00.000Z");

    // Done on "arriving today" means it came; the reminder is cleared and the parcel is delivered.
    const [u] = await owner.db.select().from(schema.users).where(eq(schema.users.id, userId));
    const todayR = list.find((r) => r.dedupeKey!.includes(":today:"))!;
    await withUser(app.db, userId, (tx) => completeReminder(tx, u!, todayR.id, "done"));
    const [ink] = await owner.db.select().from(schema.deliveries).where(eq(schema.deliveries.title, "Printer ink"));
    expect(ink!.status).toBe("delivered");

    // The books arrive: the late reminder goes on the next pass.
    await owner.db.update(schema.deliveries).set({ status: "delivered" }).where(eq(schema.deliveries.title, "Books"));
    await remindUser(userId, { appDb: app.db, now: () => new Date(now.getTime() + 60_000) });
    expect((await rows()).map((r) => r.dedupeKey!.split(":")[2]).sort()).toEqual(["away", "problem"]);

    const brief = await gatherBrief(app.db, u!, now);
    expect(brief.deliveries).toEqual([{ what: "Lamp", status: "Problem", when: null, note: "Address incomplete" }]);
  });
});
