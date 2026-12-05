import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db, type Snap } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { cleanAmount, fileCard, imageType, keepReceipt, readSnap, snapToBill, snapToPromises, tripOnDay, tripReceipts, type SnapResult } from "../src/snap";

describe("snap rules", () => {
  it("knows a photo by its first bytes, not its name", () => {
    expect(imageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe("image/jpeg");
    expect(imageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d]))).toBe("image/png");
    expect(imageType(new Uint8Array([...Buffer.from("RIFF"), 0, 0, 0, 0, ...Buffer.from("WEBP")]))).toBe("image/webp");
    expect(imageType(new Uint8Array([...Buffer.from("<svg onload=")]))).toBeNull();
    expect(imageType(new Uint8Array([]))).toBeNull();
  });
  it("tidies amounts read off a receipt", () => {
    expect(cleanAmount("₦45,000.00")).toBe("45000.00");
    expect(cleanAmount("£182.5")).toBe("182.50");
    expect(cleanAmount("12 500 NGN")).toBe("12500.00");
    expect(cleanAmount("about forty")).toBeNull();
    expect(cleanAmount(null)).toBeNull();
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

const reading = (o: Partial<SnapResult>): SnapResult => ({ kind: "other", title: "Photo", summary: "A photo.", text: "", unreadable: false, card: null, receipt: null, letter: null, notes: null, ...o });
const image = { mediaType: "image/jpeg" as const, data: "AAAA" };

run("Snaps in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  const user = () => ({ id: userId, timezone: "Africa/Lagos" });
  const now = new Date("2026-12-05T09:00:00Z");
  const read = (r: SnapResult, seen: unknown[] = []) => readSnap(user(), image, { appDb: app.db, now, llm: { structured: async (req: any) => (seen.push(req), r) } as Llm });
  const tx = <T,>(fn: (tx: any) => Promise<T>) => withUser(app.db, userId, fn);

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
  });

  it("reads a business card and adds the person, or updates the one she has", async () => {
    const seen: any[] = [];
    const snap = await read(reading({ kind: "card", title: "Tolu Bakare, Northwind", card: { name: "Tolu Bakare", job_title: "Head of Operations", company: "Northwind Logistics", emails: ["Tolu@northwind-logistics.com"], phones: ["+234 803 555 0101"], website: null, address: null } }), seen);
    expect(seen[0].images).toEqual([image]);
    expect(seen[0].user).toContain("2026-12-05");
    expect(snap).toMatchObject({ kind: "card", status: "new", title: "Tolu Bakare, Northwind" });

    const filed = await tx((t) => fileCard(t, user(), snap, { name: "Tolu Bakare", email: "Tolu@northwind-logistics.com", phone: "+234 803 555 0101", role: "Head of Operations, Northwind Logistics", note: "Met at AfCFTA summit" }, now));
    expect(filed.status).toBe("filed");
    expect(filed.filed[0]).toMatchObject({ type: "person", label: "Added Tolu Bakare to People" });
    let [p] = await owner.db.select().from(schema.people).where(eq(schema.people.userId, userId));
    expect(p).toMatchObject({ name: "Tolu Bakare", emails: ["tolu@northwind-logistics.com"], phones: ["+234 803 555 0101"], role: "Head of Operations, Northwind Logistics", tags: ["business card"] });
    expect(p!.summary).toContain("Met at AfCFTA summit");

    // A second card for the same email adds to her, not a duplicate.
    const again = await read(reading({ kind: "card", title: "Tolu Bakare" }));
    await tx((t) => fileCard(t, user(), again, { name: "Tolu B.", email: "tolu@northwind-logistics.com", phone: "+44 7700 900123", role: null, note: null }, now));
    const all = await owner.db.select().from(schema.people).where(eq(schema.people.userId, userId));
    expect(all).toHaveLength(1);
    expect(all[0]!.phones).toEqual(["+234 803 555 0101", "+44 7700 900123"]);
    await expect(tx((t) => fileCard(t, user(), again, { name: "X", email: "not-an-email", phone: null, role: null, note: null }))).rejects.toThrow("email");
  });

  it("matches a receipt to the trip she was on and totals the trip's receipts", async () => {
    const [trip] = await owner.db.insert(schema.trips).values({ userId, title: "Trip to London", destination: "London", startDay: "2026-11-10", endDay: "2026-11-14" }).returning();
    const snap = await read(reading({ kind: "receipt", title: "Receipt: Dishoom", receipt: { merchant: "Dishoom", total: "£48.60", currency: "GBP", date: "2026-11-12", category: "meals", to_pay: false, due_date: null } }));
    expect([snap.amount, snap.currency, snap.day]).toEqual(["48.60", "GBP", "2026-11-12"]);
    expect((await tx((t) => tripOnDay(t, userId, "2026-11-15")))?.id).toBe(trip!.id); // the day after still counts
    expect(await tx((t) => tripOnDay(t, userId, "2026-11-20"))).toBeNull();

    await tx((t) => keepReceipt(t, user(), snap, { merchant: "Dishoom", amount: "48.60", currency: "GBP", day: "2026-11-12", tripId: trip!.id }));
    const taxi = await read(reading({ kind: "receipt", title: "Receipt", receipt: { merchant: "Addison Lee", total: "35", currency: "GBP", date: "2026-11-13", category: "transport", to_pay: false, due_date: null } }));
    await tx((t) => keepReceipt(t, user(), taxi, { merchant: "Addison Lee", amount: "35", currency: "gbp", day: "2026-11-13", tripId: trip!.id }));
    const r = await tx((t) => tripReceipts(t, trip!.id));
    expect(r.receipts.map((x: Snap) => x.title)).toEqual(["Receipt: Dishoom", "Receipt: Addison Lee"]);
    expect(r.totals).toEqual(["£83.60"]);
    await expect(tx((t) => keepReceipt(t, user(), taxi, { merchant: "x", amount: "lots", currency: null, day: null, tripId: null }))).rejects.toThrow("number");
  });

  it("turns a letter and a whiteboard into promises, and an invoice into a bill", async () => {
    const letter = await read(reading({ kind: "letter", title: "Letter from Lagos State IRS", letter: { from: "Lagos State IRS", about: "Annual tax return", action: "File the annual tax return", deadline: "2027-01-31", amount: null, currency: null } }));
    await tx((t) => snapToPromises(t, user(), letter, [{ text: "File the annual tax return", dueDay: "2027-01-31", mine: true }]));
    const board = await read(reading({ kind: "notes", title: "Whiteboard: Q1 plan", notes: { actions: [] } }));
    await tx((t) => snapToPromises(t, user(), board, [{ text: "Draft Q1 budget", dueDay: null, mine: true }, { text: "Send hiring plan", dueDay: "2026-12-12", mine: false }]));
    const proms = await owner.db.select().from(schema.promises).where(eq(schema.promises.userId, userId));
    expect(proms.map((p) => [p.text, p.direction, p.sourceType, p.dueAt?.toISOString() ?? null]).sort()).toEqual([
      ["Draft Q1 budget", "owe", "snap", null],
      ["File the annual tax return", "owe", "snap", "2027-01-30T23:00:00.000Z"],
      ["Send hiring plan", "owed", "snap", "2026-12-11T23:00:00.000Z"],
    ]);
    await expect(tx((t) => snapToPromises(t, user(), board, [{ text: "  ", dueDay: null, mine: true }]))).rejects.toThrow("Tick at least one");

    const invoice = await read(reading({ kind: "receipt", title: "Invoice: Ikeja Electric", receipt: { merchant: "Ikeja Electric", total: "62,300", currency: "NGN", date: "2026-12-01", category: "office", to_pay: true, due_date: "2026-12-15" } }));
    const filed = await tx((t) => snapToBill(t, user(), invoice, { name: "Ikeja Electric", amount: "62300", currency: "NGN", dueDay: "2026-12-15" }));
    expect(filed.filed[0]).toMatchObject({ type: "bill", label: "Bill: Ikeja Electric" });
    const [bill] = await owner.db.select().from(schema.bills).where(eq(schema.bills.userId, userId));
    expect(bill).toMatchObject({ name: "Ikeja Electric", amount: "62300.00", currency: "NGN", dueDay: "2026-12-15", source: "snap" });
  });

  it("explains an unreadable photo, and keeps snaps to their owner", async () => {
    await expect(read(reading({ unreadable: true, summary: "The photo is too blurred to read." }))).rejects.toThrow("too blurred to read. Try again with more light");
    await read(reading({ kind: "notes", title: "Mine", text: "secret plan" }));
    const [other] = await owner.db.insert(schema.users).values({ email: "other@x.com" }).returning();
    const theirs = await withUser(app.db, other!.id, (t) => t.select().from(schema.snaps));
    expect(theirs).toHaveLength(0);
  });
});
