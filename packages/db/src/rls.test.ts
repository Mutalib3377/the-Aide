import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, withUser, type Db } from "./client";
import { runMigrations } from "./migrate";
import { deleteAccount, exportAccount } from "./account";
import { approvals, connections, users } from "./schema";

/**
 * Needs a disposable Postgres 16 with pgvector:
 *   TEST_DATABASE_URL      owner role, the database is wiped and migrated
 *   TEST_DATABASE_APP_URL  the aide_app role (must be able to log in)
 * Skipped when they are not set.
 */
const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("row-level security", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let amaka: string;
  let other: string;

  beforeAll(async () => {
    const raw = postgres(ownerUrl!, { max: 1, onnotice: () => {} });
    await raw.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
    await raw.end();
    await runMigrations(ownerUrl!);
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
    [{ id: amaka }] = (await owner.db.insert(users).values({ email: "amaka@example.com", name: "Amaka" }).returning({ id: users.id })) as [{ id: string }];
    [{ id: other }] = (await owner.db.insert(users).values({ email: "other@example.com", name: "Other" }).returning({ id: users.id })) as [{ id: string }];
  });

  afterAll(async () => {
    await owner?.close();
    await app?.close();
  });

  it("a user sees only their own rows", async () => {
    await withUser(app.db, amaka, (tx) => tx.insert(approvals).values({ userId: amaka, kind: "Email draft", title: "Reply to Femi", action: "gmail.send" }));
    await withUser(app.db, other, (tx) => tx.insert(approvals).values({ userId: other, kind: "Email draft", title: "Someone else", action: "gmail.send" }));
    const mine = await withUser(app.db, amaka, (tx) => tx.select().from(approvals));
    expect(mine.map((a) => a.title)).toEqual(["Reply to Femi"]);
    const me = await withUser(app.db, amaka, (tx) => tx.select().from(users));
    expect(me.map((u) => u.email)).toEqual(["amaka@example.com"]);
  });

  it("without a user context the app role sees nothing", async () => {
    expect(await app.db.select().from(approvals)).toEqual([]);
    expect(await app.db.select().from(users)).toEqual([]);
  });

  it("a user cannot write rows for someone else", async () => {
    await expect(
      withUser(app.db, amaka, (tx) => tx.insert(connections).values({ userId: other, provider: "google", accountEmail: "x@example.com" })),
    ).rejects.toThrow();
  });

  it("a user cannot change someone else's rows", async () => {
    const res = await withUser(app.db, amaka, (tx) =>
      tx.update(approvals).set({ title: "hacked" }).where(eq(approvals.userId, other)).returning(),
    );
    expect(res).toEqual([]);
    const theirs = await owner.db.select().from(approvals).where(eq(approvals.userId, other));
    expect(theirs[0]?.title).toBe("Someone else");
  });

  it("deleting a user removes their data", async () => {
    await owner.db.delete(users).where(eq(users.id, other));
    const left = await owner.db.select().from(approvals).where(eq(approvals.userId, other));
    expect(left).toEqual([]);
  });

  it("rejects a malformed user id", async () => {
    await expect(withUser(app.db, "1; drop table users", async () => 1)).rejects.toThrow(/invalid user id/);
  });
});

run("account export and deletion", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  beforeAll(async () => {
    owner = createDb(ownerUrl!);
    app = createDb(appUrl!);
  });
  afterAll(async () => {
    await owner?.close();
    await app?.close();
  });

  it("exports her data without secrets, and deletion removes only her rows", async () => {
    const [a] = await owner.db.insert(users).values({ email: "leaving@example.com" }).returning();
    const [b] = await owner.db.insert(users).values({ email: "staying@example.com" }).returning();
    for (const u of [a!, b!]) {
      await owner.db.insert(connections).values({ userId: u.id, provider: "google", accountEmail: u.email, accessTokenEnc: "secret-a", refreshTokenEnc: "secret-r" });
      await owner.db.insert(approvals).values({ userId: u.id, kind: "Email draft", title: `Draft for ${u.email}`, action: "send_email" });
    }
    const data = await exportAccount(app.db, a!.id);
    expect(data.user?.email).toBe("leaving@example.com");
    expect(data.approvals.map((x) => x.title)).toEqual(["Draft for leaving@example.com"]);
    expect(JSON.stringify(data)).not.toContain("secret-");

    expect(await deleteAccount(app.db, a!.id)).toBe(true);
    expect(await owner.db.select().from(users).where(eq(users.id, a!.id))).toEqual([]);
    expect(await owner.db.select().from(connections).where(eq(connections.userId, a!.id))).toEqual([]);
    expect((await owner.db.select().from(approvals).where(eq(approvals.userId, b!.id))).length).toBe(1);
    // One user can't delete another, even by id.
    expect(await withUser(app.db, a!.id, (tx) => tx.delete(users).where(eq(users.id, b!.id)).returning())).toEqual([]);
  });
});
