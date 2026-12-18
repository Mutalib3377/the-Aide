import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { encryptSecret, parseKey } from "@aide/core";
import { createDb, schema, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { dueGoogleConnections, syncGoogleConnection } from "../src/sync-google";
import { FakeGoogle } from "./fake-google";

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Google sync", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  const key = parseKey(randomBytes(32).toString("base64"));
  const now = new Date("2026-12-03T08:00:00Z");
  let google: FakeGoogle;
  let userId: string;
  let connectionId: string;

  const deps = () => ({ appDb: app.db, systemDb: owner.db, key, clientId: "cid", clientSecret: "s", fetchImpl: google.fetch, now: () => now, sleep: async () => {} });
  const conn = async () => (await owner.db.select().from(schema.connections).where(eq(schema.connections.id, connectionId)))[0]!;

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
    google = new FakeGoogle();
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka Obi" }).returning({ id: schema.users.id })) as [{ id: string }];
    [{ id: connectionId }] = (await owner.db
      .insert(schema.connections)
      .values({
        userId,
        provider: "google",
        accountEmail: "amaka@aster.ng",
        accessTokenEnc: encryptSecret("old-access", key),
        refreshTokenEnc: encryptSecret("refresh", key),
        expiresAt: new Date(now.getTime() - 1000), // expired: sync must refresh first
      })
      .returning({ id: schema.connections.id })) as [{ id: string }];

    google.addMessage({ id: "m1", from: `"Ade, Femi" <femi@northwind-logistics.com>`, subject: "SOW draft attached", body: "Payment terms are now 60 days." });
    google.addMessage({ id: "m2", from: "Amaka Obi <amaka@aster.ng>", to: "Daniel Okafor <daniel@okaforholdings.com>", labelIds: ["SENT"], subject: "Q3 forecast" });
    google.addMessage({ id: "m3", from: "Logistics Weekly <news@digest.example>", extraHeaders: { "List-Unsubscribe": "<mailto:x@digest.example>" } });
    google.addMessage({ id: "m4", from: "Uber Receipts <no-reply@uber.com>" });
    google.events.set("e1", {
      id: "e1",
      summary: "Northwind Logistics: partnership",
      start: { dateTime: "2026-12-03T14:00:00+01:00" },
      end: { dateTime: "2026-12-03T15:00:00+01:00" },
      hangoutLink: "https://meet.google.com/abc-defg-hij",
      attendees: [{ email: "femi@northwind-logistics.com", displayName: "Femi Ade" }, { email: "amaka@aster.ng", self: true }],
    });
    google.events.set("e2", { id: "e2", summary: "Founders day", start: { date: "2026-12-05" }, end: { date: "2026-12-06" } });
  });

  it("skips a single email Gmail refuses to return instead of failing the whole sync", async () => {
    google.badIds.add("m1");
    const s = await syncGoogleConnection(connectionId, deps());
    expect(s?.error).toBeUndefined();
    expect(s?.emailsSaved).toBe(3);
    expect((await conn()).lastSyncAt).not.toBeNull();
  });

  it("keeps what it already imported when Google's quota stops the first sync, and finishes next time", async () => {
    for (let i = 0; i < 150; i++) google.addMessage({ id: `bulk${i}`, from: "News <news@example.com>", internalDate: String(Date.parse("2026-11-20T09:00:00Z") - i * 60000) });
    google.quotaAfter = 120;
    const notes: string[] = [];
    const first = await syncGoogleConnection(connectionId, { ...deps(), log: (msg: string) => void notes.push(msg) });
    expect(notes).toContain("first sync progress");
    expect(notes).toContain("google asked to slow down");
    expect(first?.error).toMatch(/limiting how fast Lunga can read this inbox/);
    const saved = (await owner.db.select().from(schema.messages)).length;
    expect(saved).toBe(100);
    expect((await conn()).lastSyncAt).toBeNull();

    google.quotaAfter = null;
    const reads = google.calls.length;
    const second = await syncGoogleConnection(connectionId, deps());
    expect(second?.error).toBeUndefined();
    expect((await owner.db.select().from(schema.messages)).length).toBe(154);
    // only the 54 it didn't have yet were read again
    expect(google.calls.slice(reads).filter((c) => /\/messages\/./.test(c)).length).toBe(54);
  });

  it("first sync imports email, events and people, and refreshes the expired token", async () => {
    const s = await syncGoogleConnection(connectionId, deps());
    expect(s).toMatchObject({ firstSync: true, emailsSaved: 4, eventsSaved: 2 });
    expect(s?.error).toBeUndefined();
    expect(google.tokenRefreshes).toBe(1);

    const msgs = await owner.db.select().from(schema.messages);
    expect(msgs).toHaveLength(4);
    const m1 = msgs.find((m) => m.externalId === "m1")!;
    expect(m1).toMatchObject({ fromAddress: "femi@northwind-logistics.com", fromName: "Ade, Femi", bodyText: "Payment terms are now 60 days.", isBulk: false });
    expect(msgs.find((m) => m.externalId === "m3")!.isBulk).toBe(true);
    expect(msgs.find((m) => m.externalId === "m2")!.isFromUser).toBe(true);

    const evs = await owner.db.select().from(schema.events);
    expect(evs.find((e) => e.externalId === "e1")).toMatchObject({ videoLink: "https://meet.google.com/abc-defg-hij", allDay: false });
    expect(evs.find((e) => e.externalId === "e2")).toMatchObject({ allDay: true });

    const people = await owner.db.select().from(schema.people);
    expect(people.map((p) => p.emails[0]).sort()).toEqual(["daniel@okaforholdings.com", "femi@northwind-logistics.com"]);
    expect(people.find((p) => p.emails[0] === "femi@northwind-logistics.com")!.name).toBe("Ade, Femi");
    const orgs = await owner.db.select().from(schema.organisations);
    expect(orgs.map((o) => o.name).sort()).toEqual(["Northwind Logistics", "Okaforholdings"]);
    const femi = people.find((p) => p.emails[0] === "femi@northwind-logistics.com")!;
    expect((await owner.db.select().from(schema.messages).where(eq(schema.messages.externalId, "m1")))[0]!.fromPersonId).toBe(femi.id);

    const c = await conn();
    expect(c).toMatchObject({ gmailHistoryId: "1000", calendarSyncToken: "sync-1", syncStartedAt: null, lastError: null });
    expect(c.lastSyncAt).not.toBeNull();
    const log = await owner.db.select().from(schema.actionsLog);
    expect(log[0]!.summary).toBe("Imported 4 emails and 2 calendar events; found 2 people");
  });

  it("second sync fetches only what changed", async () => {
    await syncGoogleConnection(connectionId, deps());
    google.calls = [];
    google.addMessage({ id: "m5", from: "Chidi Nwosu <chidi@aster.ng>", subject: "Budget sign-off by 17:00" }, { recordHistory: true });
    google.deleteMessage("m4");
    google.changeEvent({ id: "e2", status: "cancelled" });
    google.changeEvent({ id: "e3", summary: "Lunch with Tolu", start: { dateTime: "2026-12-04T12:30:00+01:00" }, end: { dateTime: "2026-12-04T13:30:00+01:00" } });

    const s = await syncGoogleConnection(connectionId, deps());
    expect(s).toMatchObject({ firstSync: false, emailsSaved: 1, emailsDeleted: 1, eventsSaved: 1, eventsDeleted: 1, peopleCreated: 1 });
    expect(google.calls.filter((c) => c.includes("/messages/"))).toEqual(["GET /gmail/v1/users/me/messages/m5"]);
    expect(google.calls).not.toContain("GET /gmail/v1/users/me/messages");
    const ids = (await owner.db.select().from(schema.messages)).map((m) => m.externalId).sort();
    expect(ids).toEqual(["m1", "m2", "m3", "m5"]);
    const evs = (await owner.db.select().from(schema.events)).map((e) => e.externalId).sort();
    expect(evs).toEqual(["e1", "e3"]);
    expect((await conn()).calendarSyncToken).toBe("sync-2");
    expect(await owner.db.select().from(schema.actionsLog)).toHaveLength(1); // only the first sync is logged
  });

  it("falls back to a full sync when Gmail history or the calendar token has expired", async () => {
    await syncGoogleConnection(connectionId, deps());
    google.historyExpired = true;
    google.syncTokenValid = false;
    google.events.delete("e2"); // gone while we weren't looking
    google.addMessage({ id: "m6", from: "Kemi <kemi@bloompay.io>" });
    const s = await syncGoogleConnection(connectionId, deps());
    expect(s?.error).toBeUndefined();
    expect(s?.emailsSaved).toBe(1); // only the new one is fetched; the rest are already stored
    expect((await owner.db.select().from(schema.events)).map((e) => e.externalId)).toEqual(["e1"]);
  });

  it("marks the connection for reconnecting when Google refuses the refresh token", async () => {
    google.refreshFails = true;
    const s = await syncGoogleConnection(connectionId, deps());
    expect(s?.error).toMatch(/Reconnect Google/);
    const c = await conn();
    expect(c.status).toBe("error");
    expect(c.syncStartedAt).toBeNull();
    expect((await owner.db.select().from(schema.actionsLog))[0]!.action).toBe("connection.google.expired");
    expect(await dueGoogleConnections(owner.db)).toEqual([]);
  });

  it("never syncs the same connection twice at once", async () => {
    await owner.db.update(schema.connections).set({ syncStartedAt: new Date() }).where(eq(schema.connections.id, connectionId));
    expect(await syncGoogleConnection(connectionId, deps())).toBeNull();
    expect(await dueGoogleConnections(owner.db)).toEqual([]);
  });

  it("retries through a rate limit", async () => {
    google.failOnce429 = true;
    const s = await syncGoogleConnection(connectionId, deps());
    expect(s?.error).toBeUndefined();
    expect(s?.emailsSaved).toBe(4);
  });

  it("knows which connections are due", async () => {
    expect(await dueGoogleConnections(owner.db)).toEqual([connectionId]); // never synced
    await syncGoogleConnection(connectionId, { ...deps(), now: () => new Date() });
    expect(await dueGoogleConnections(owner.db)).toEqual([]); // just synced (database clock)
    await owner.db.update(schema.connections).set({ syncRequestedAt: new Date() }).where(eq(schema.connections.id, connectionId));
    expect(await dueGoogleConnections(owner.db)).toEqual([connectionId]); // "Sync now"
  });
});
