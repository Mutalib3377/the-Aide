import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Bill, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { billReminderText, billTotals, cleanBill, formatMoney, nextDue, rollForward, scanBills, billsFor, type FoundBill } from "../src/bills";
import { completeReminder, remindUser } from "../src/reminders";
import { gatherBrief } from "../src/brief";

const bill = (b: Partial<Bill>): Bill => ({ id: "x", userId: "u", name: "X", kind: "bill", amount: null, currency: null, dueDay: "2026-12-10", repeat: "none", status: "upcoming", remindDays: 3, source: "manual", messageId: null, excerpt: null, note: null, paidAt: null, createdAt: new Date(), updatedAt: new Date(), ...b });

describe("bill rules", () => {
  it("works out the next date, keeping month ends", () => {
    expect(nextDue("2026-01-31", "monthly")).toBe("2026-02-28");
    expect(nextDue("2026-12-15", "monthly")).toBe("2027-01-15");
    expect(nextDue("2026-12-04", "weekly")).toBe("2026-12-11");
    expect(nextDue("2026-11-30", "quarterly")).toBe("2027-02-28");
    expect(nextDue("2024-02-29", "yearly")).toBe("2025-02-28");
    expect(rollForward("2026-09-01", "monthly", "2026-12-04")).toBe("2027-01-01");
    expect(rollForward("2026-09-01", "none", "2026-12-04")).toBe("2026-09-01");
  });

  it("shows money plainly", () => {
    expect(formatMoney(29500, "NGN")).toMatch(/29,500$/);
    expect(formatMoney("15.99", "USD")).toBe("$15.99");
    expect(formatMoney("1200", null)).toBe("1,200");
    expect(formatMoney(null, "USD")).toBeNull();
  });

  it("cleans up what she typed", () => {
    expect(cleanBill({ name: "  Office   rent ", amount: "₦2,500,000", currency: "ngn", dueDay: "2027-01-01", repeat: "monthly" })).toEqual({ name: "Office rent", kind: "bill", amount: "2500000.00", currency: "NGN", dueDay: "2027-01-01", repeat: "monthly", remindDays: 3, note: null });
    expect(() => cleanBill({ name: "DStv", dueDay: "" })).toThrow("date");
    expect(() => cleanBill({ name: "DStv", dueDay: "2026-12-10", amount: "lots" })).toThrow("number");
    expect(() => cleanBill({ name: "DStv", dueDay: "2026-12-10", currency: "naira" })).toThrow("3-letter");
  });

  it("adds up what's due and what subscriptions cost a month", () => {
    const t = billTotals(
      [
        bill({ name: "Rent", amount: "100000", currency: "NGN", dueDay: "2026-12-20" }),
        bill({ name: "Netflix", kind: "renewal", amount: "15.99", currency: "USD", dueDay: "2026-12-12", repeat: "monthly" }),
        bill({ name: "Domain", kind: "renewal", amount: "120", currency: "USD", dueDay: "2027-06-01", repeat: "yearly" }),
        bill({ name: "Gas", amount: "5000", currency: "NGN", dueDay: "2026-12-01" }),
      ],
      "2026-12-04",
    );
    expect(t.overdue).toBe(1);
    expect(t.dueSoon).toBe(3);
    expect(t.soon).toEqual([formatMoney(105000, "NGN"), formatMoney(15.99, "USD")]);
    expect(t.monthly).toEqual([formatMoney(25.99, "USD")]);
  });

  it("words reminders for each kind", () => {
    expect(billReminderText(bill({ name: "DStv", amount: "29500", currency: "NGN" }))).toBe(`DStv is due Thu 10 Dec: ${formatMoney(29500, "NGN")}.`);
    expect(billReminderText(bill({ name: "Canva", kind: "trial", amount: "12.99", currency: "USD" }))).toContain("free trial ends Thu 10 Dec and then costs $12.99");
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

/** Answers each email by its subject. */
function fakeLlm(bySubject: Record<string, FoundBill[]>): Llm & { calls: number } {
  const f = {
    calls: 0,
    async structured(req: any) {
      f.calls++;
      const results = [...req.user.matchAll(/<email ref="(e\d+)">[\s\S]*?Subject: (.*)\n/g)].map((m: RegExpMatchArray) => ({ ref: m[1], bills: bySubject[m[2]!] ?? [] }));
      return { results } as any;
    },
  };
  return f;
}
const found = (f: Partial<FoundBill>): FoundBill => ({ name: "X", kind: "bill", amount: null, currency: null, due_date: null, paid_on: null, repeat: "none", cancelled: false, excerpt: "", ...f });

run("Bills in the database", () => {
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

  beforeEach(async () => {
    await owner.db.delete(schema.users);
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka", timezone: "Africa/Lagos" }).returning({ id: schema.users.id })) as [{ id: string }];
    await owner.db.insert(schema.users).values({ email: "other@x.com" });
  });

  const user = async () => (await owner.db.select().from(schema.users).where(eq(schema.users.id, userId)))[0]!;
  const now = new Date("2026-12-04T10:00:00Z");
  const email = (subject: string, at: string, extra: Record<string, unknown> = {}) => ({ userId, externalId: subject, subject, fromAddress: "billing@example.com", bodyText: subject, receivedAt: new Date(at), toAddresses: ["amaka@aster.ng"], ...extra });

  it("finds bills in email once, merges repeats by name, and follows a cancellation", async () => {
    await owner.db.insert(schema.messages).values([
      email("Your DStv invoice", "2026-12-01T08:00:00Z"),
      email("Netflix receipt", "2026-11-12T08:00:00Z"),
      email("Lunch on Friday?", "2026-12-02T08:00:00Z"),
      email("Your Netflix subscription will renew", "2026-12-03T08:00:00Z"),
      email("Canva trial ending", "2026-12-02T09:00:00Z"),
      email("Sent invoice", "2026-12-02T09:00:00Z", { isFromUser: true }),
    ]);
    const llm = fakeLlm({
      "Your DStv invoice": [found({ name: "DStv Premium", amount: 29500, currency: "NGN", due_date: "2026-12-10", repeat: "monthly", excerpt: "due 10 December" })],
      "Netflix receipt": [found({ name: "Netflix", kind: "renewal", amount: 15.99, currency: "USD", paid_on: "2026-11-12", repeat: "monthly" })],
      "Your Netflix subscription will renew": [found({ name: "Netflix", kind: "renewal", amount: 17.99, currency: "USD", due_date: "2026-12-12", repeat: "monthly" })],
      "Canva trial ending": [found({ name: "Canva Pro", kind: "trial", amount: 12.99, currency: "USD", due_date: "2026-12-09", repeat: "monthly" })],
    });
    const s = await scanBills(userId, { appDb: app.db, llm, now: () => now });
    // "Lunch on Friday?" and her own email never reach the model.
    expect(s).toMatchObject({ checked: 4, added: 3, updated: 1 });
    expect(llm.calls).toBe(1);
    const rows = await owner.db.select().from(schema.bills).orderBy(schema.bills.dueDay);
    expect(rows.map((b) => [b.name, b.kind, b.amount, b.dueDay])).toEqual([
      ["Canva Pro", "trial", "12.99", "2026-12-09"],
      ["DStv Premium", "bill", "29500.00", "2026-12-10"],
      ["Netflix", "renewal", "17.99", "2026-12-12"],
    ]);
    // Already checked: nothing more to send.
    expect(await scanBills(userId, { appDb: app.db, llm, now: () => now })).toMatchObject({ checked: 0 });
    expect(llm.calls).toBe(1);

    // She dismisses DStv; a later DStv email doesn't bring it back. Netflix gets cancelled by email.
    await owner.db.update(schema.bills).set({ status: "dismissed" }).where(eq(schema.bills.name, "DStv Premium"));
    await owner.db.insert(schema.messages).values([email("DStv reminder", "2026-12-04T08:00:00Z"), email("Netflix cancellation", "2026-12-04T09:00:00Z")]);
    await scanBills(userId, {
      appDb: app.db,
      now: () => now,
      llm: fakeLlm({ "DStv reminder": [found({ name: "DStv", due_date: "2026-12-10" })], "Netflix cancellation": [found({ name: "Netflix", cancelled: true })] }),
    });
    const after = await owner.db.select().from(schema.bills);
    expect(after.filter((b) => b.status === "upcoming").map((b) => b.name)).toEqual(["Canva Pro"]);
    expect(after.find((b) => b.name === "Netflix")!.status).toBe("cancelled");
  });

  it("reminds her before the date, and Done on the reminder pays it and moves a monthly bill on", async () => {
    const [dstv] = await owner.db.insert(schema.bills).values({ userId, name: "DStv", amount: "29500", currency: "NGN", dueDay: "2026-12-06", repeat: "monthly" }).returning();
    await owner.db.insert(schema.bills).values({ userId, name: "Rent", dueDay: "2027-01-01", remindDays: 7 });
    await remindUser(userId, { appDb: app.db, now: () => now });
    const rows = await owner.db.select().from(schema.reminders);
    expect(rows.map((r) => [r.text.split(" ")[0], r.status]).sort()).toEqual([["DStv", "sent"], ["Rent", "scheduled"]]);

    await withUser(app.db, userId, async (tx) => completeReminder(tx, await user(), rows.find((r) => r.billId === dstv!.id)!.id, "done"));
    const [moved] = await owner.db.select().from(schema.bills).where(eq(schema.bills.id, dstv!.id));
    expect(moved).toMatchObject({ status: "upcoming", dueDay: "2027-01-06" });
    expect(moved!.paidAt).not.toBeNull();

    // Changing how early to be reminded replaces the open reminder.
    await owner.db.update(schema.bills).set({ remindDays: 10 }).where(eq(schema.bills.name, "Rent"));
    await remindUser(userId, { appDb: app.db, now: () => new Date(now.getTime() + 60_000) });
    const rent = await owner.db.select().from(schema.reminders).where(eq(schema.reminders.kind, "bill"));
    expect(rent.filter((r) => r.text.startsWith("Rent")).map((r) => [r.dedupeKey!.split(":")[3], r.status]).sort()).toEqual([["10", "scheduled"], ["7", "cancelled"]]);
  });

  it("rolls renewals forward once the date passes, and puts what's due in the brief", async () => {
    await owner.db.insert(schema.bills).values([
      { userId, name: "Spotify", kind: "renewal", dueDay: "2026-11-20", repeat: "monthly" },
      { userId, name: "Old trial", kind: "trial", dueDay: "2026-11-30" },
      { userId, name: "Electricity", amount: "18000", currency: "NGN", dueDay: "2026-12-03" },
      { userId, name: "School fees", dueDay: "2026-12-05" },
      { userId, name: "Insurance", dueDay: "2027-02-01" },
    ]);
    const list = await withUser(app.db, userId, (tx) => billsFor(tx, { id: userId }, "2026-12-04"));
    expect(list.map((b) => [b.name, b.dueDay])).toEqual([["Electricity", "2026-12-03"], ["School fees", "2026-12-05"], ["Spotify", "2026-12-20"], ["Insurance", "2027-02-01"]]);
    const data = await gatherBrief(app.db, await user(), now);
    expect(data.bills).toEqual([
      { name: "Electricity", kind: "bill", due: "yesterday", amount: formatMoney(18000, "NGN"), overdue: true },
      { name: "School fees", kind: "bill", due: "tomorrow", amount: null, overdue: false },
    ]);
  });
});
