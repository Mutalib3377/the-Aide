import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { eq } from "drizzle-orm";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import { dueThinkUsers, MAX_ATTEMPTS, thinkForUser } from "../src/think";
import { applyRuleToRecent, describeRule, ruleMatches } from "../src/rules";
import { dueDraftUsers } from "../src/drafts";
import { LlmRefused, type Llm } from "../src/llm";
import { searchMemory, type Embedder } from "../src/memory";
import type { TriageResult } from "../src/triage";

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

/** Answers like the model would, keyed on each email's subject. */
class FakeLlm implements Llm {
  calls: { system: string; user: string; model: string }[] = [];
  fail: Error | null = null;
  skip = new Set<string>();
  async structured(req: { system: string; user: string; model: string }): Promise<any> {
    this.calls.push(req);
    if (this.fail) throw this.fail;
    const blocks = [...req.user.matchAll(/<email ref="(e\d+)">[\s\S]*?Subject: (.*)\n[\s\S]*?<\/email>/g)];
    const results: TriageResult[] = blocks
      .filter(([, , subject]) => !this.skip.has(subject!))
      .map(([, ref, subject]) => {
        if (subject === "SOW sign-off needed by Friday")
          return { ref: ref!, category: "urgent", reason: "Femi needs your sign-off before Friday.", promises: [{ direction: "owed", text: "Femi sends the final SOW", due_date: "2026-12-04", counterparty_email: "femi@northwind.com", excerpt: "I'll send the final SOW by Friday" }] };
        if (subject === "Q3 forecast")
          return { ref: ref!, category: "fyi", reason: "ignored for sent mail", promises: [{ direction: "owe", text: "Send Daniel the Q3 forecast", due_date: null, counterparty_email: null, excerpt: "I'll get you the forecast" }] };
        if (subject === "Coffee next week?") return { ref: ref!, category: "needs_reply", reason: "Chidi asked to meet next week.", promises: [] };
        return { ref: ref!, category: "fyi", reason: "Just an update.", promises: [] };
      });
    return { results };
  }
}

run("Thinking about email", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  let llm: FakeLlm;
  const now = new Date("2026-12-03T08:00:00Z");
  const deps = (extra: Partial<Parameters<typeof thinkForUser>[1]> = {}) => ({ appDb: app.db, systemDb: owner.db, llm, now: () => now, ...extra });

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
    llm = new FakeLlm();
    [{ id: userId }] = (await owner.db.insert(schema.users).values({ email: "amaka@aster.ng", name: "Amaka Obi" }).returning({ id: schema.users.id })) as [{ id: string }];
    const [femi] = await owner.db.insert(schema.people).values({ userId, name: "Femi Ade", emails: ["femi@northwind.com"] }).returning();
    await owner.db.insert(schema.people).values({ userId, name: "Daniel Okafor", emails: ["daniel@okafor.com"] });
    const base = { userId, toAddresses: ["amaka@aster.ng"] };
    await owner.db.insert(schema.messages).values([
      { ...base, externalId: "m1", threadId: "t1", fromAddress: "femi@northwind.com", fromName: "Femi Ade", fromPersonId: femi!.id, subject: "SOW sign-off needed by Friday", bodyText: "Hi Amaka, I'll send the final SOW by Friday. Need your sign-off.", receivedAt: new Date("2026-12-02T09:00:00Z") },
      { ...base, externalId: "m2", threadId: "t2", fromAddress: "amaka@aster.ng", toAddresses: ["daniel@okafor.com"], subject: "Q3 forecast", bodyText: "I'll get you the forecast.", isFromUser: true, receivedAt: new Date("2026-12-02T11:00:00Z") },
      { ...base, externalId: "m3", threadId: "t3", fromAddress: "chidi@aster.ng", fromName: "Chidi", subject: "Coffee next week?", bodyText: "Free for coffee?", receivedAt: new Date("2026-12-01T09:00:00Z") },
      { ...base, externalId: "m4", fromAddress: "news@digest.example", subject: "Weekly digest", isBulk: true, receivedAt: new Date("2026-12-01T07:00:00Z") },
      { ...base, externalId: "m5", fromAddress: "no-reply@uber.com", subject: "Your receipt", receivedAt: new Date("2026-12-01T06:00:00Z") },
    ]);
  });

  const byExt = async () => new Map((await owner.db.select().from(schema.messages)).map((m) => [m.externalId, m]));

  it("sorts email, files robots without the model, extracts promises and remembers", async () => {
    expect(await dueThinkUsers(owner.db, now)).toEqual([userId]);
    const s = await thinkForUser(userId, deps());
    expect(s).toMatchObject({ sorted: 3, urgent: 1, needsReply: 1, autoFiled: 2, promises: 2, remembered: 3, failed: 0 });

    // Only the three personal emails went to the model, in one call, with the fixed system prompt.
    expect(llm.calls).toHaveLength(1);
    expect(llm.calls[0]!.model).toBe("claude-haiku-5-5");
    expect(llm.calls[0]!.user).not.toContain("Weekly digest");

    const m = await byExt();
    expect(m.get("m1")).toMatchObject({ triage: "urgent", triageReason: "Femi needs your sign-off before Friday." });
    expect(m.get("m2")).toMatchObject({ triage: "handled", triageReason: "You sent this." });
    expect(m.get("m3")?.triage).toBe("needs_reply");
    expect(m.get("m4")?.triage).toBe("fyi");
    expect(m.get("m5")?.triage).toBe("fyi");

    const promises = await owner.db.select().from(schema.promises);
    const [femi] = await owner.db.select().from(schema.people).where(eq(schema.people.name, "Femi Ade"));
    const [daniel] = await owner.db.select().from(schema.people).where(eq(schema.people.name, "Daniel Okafor"));
    const owed = promises.find((p) => p.direction === "owed")!;
    expect(owed).toMatchObject({ text: "Femi sends the final SOW", personId: femi!.id, sourceType: "email", sourceId: m.get("m1")!.id, sourceExcerpt: "I'll send the final SOW by Friday" });
    expect(owed.dueAt?.toISOString()).toBe("2026-12-04T16:00:00.000Z"); // 5pm in Lagos
    const owe = promises.find((p) => p.direction === "owe")!;
    expect(owe).toMatchObject({ text: "Send Daniel the Q3 forecast", personId: daniel!.id, dueAt: null }); // person from the To line

    const chunks = await owner.db.select().from(schema.memoryChunks);
    expect(chunks).toHaveLength(3);
    expect(chunks.find((c) => c.sourceId === m.get("m1")!.id)?.personIds).toEqual([femi!.id]);

    const [log] = await owner.db.select().from(schema.actionsLog);
    expect(log).toMatchObject({ actor: "aide", action: "triage", summary: "Sorted 5 emails: 1 urgent, 1 need a reply, 2 newsletters and notifications filed. Found 2 promises." });

    // Nothing left; the claim was released.
    expect(await dueThinkUsers(owner.db, now)).toEqual([]);
    const [u] = await owner.db.select().from(schema.users);
    expect(u!.thinkStartedAt).toBeNull();
  });

  it("keyword memory search finds her email, and only hers", async () => {
    await thinkForUser(userId, deps());
    const hits = await withUser(app.db, userId, (tx) => searchMemory(tx, userId, "what did Femi say about the SOW"));
    expect(hits[0]?.text).toContain("SOW sign-off");
    const [other] = await owner.db.insert(schema.users).values({ email: "x@y.com" }).returning();
    expect(await withUser(app.db, other!.id, (tx) => searchMemory(tx, userId, "SOW"))).toEqual([]);
  });

  it("stores vectors when embeddings are on and searches by similarity", async () => {
    const embed: Embedder = async (texts) => texts.map((t) => Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1 : t.includes("SOW") && i === 1 ? 1 : 0)));
    await thinkForUser(userId, deps({ embed }));
    const chunks = await owner.db.select().from(schema.memoryChunks);
    expect(chunks.every((c) => c.embedding?.length === 1024)).toBe(true);
    const hits = await withUser(app.db, userId, (tx) => searchMemory(tx, userId, "SOW", { embed, limit: 1 }));
    expect(hits[0]?.text).toContain("SOW");
    expect(hits[0]?.score).toBeCloseTo(1);
  });

  it("retries failed batches a few times, then gives up on them", async () => {
    llm.fail = new Error("overloaded");
    for (let i = 0; i < MAX_ATTEMPTS; i++) {
      const s = await thinkForUser(userId, deps());
      expect(s).toMatchObject({ failed: 3, errors: ["overloaded"] });
    }
    // Robots were still filed; the three personal emails are parked.
    expect(await dueThinkUsers(owner.db, now)).toEqual([]);
    const m = await byExt();
    expect(m.get("m1")).toMatchObject({ triage: null, aiAttempts: MAX_ATTEMPTS });
    expect(m.get("m4")?.triage).toBe("fyi");
  });

  it("gives up on a refusal straight away, and retries an email the model skipped", async () => {
    llm.fail = new LlmRefused("cyber");
    await thinkForUser(userId, deps());
    expect((await byExt()).get("m1")?.aiAttempts).toBe(MAX_ATTEMPTS);

    await owner.db.update(schema.messages).set({ aiAttempts: 0 });
    llm.fail = null;
    llm.skip.add("Coffee next week?");
    const s = await thinkForUser(userId, deps());
    expect(s).toMatchObject({ sorted: 2, failed: 1 });
    expect((await byExt()).get("m3")).toMatchObject({ triage: null, aiAttempts: 1 });
  });

  it("does not run twice at once for the same user", async () => {
    await owner.db.update(schema.users).set({ thinkStartedAt: new Date(now.getTime() - 60_000) });
    expect(await thinkForUser(userId, deps())).toBeNull();
    expect(await dueThinkUsers(owner.db, now)).toEqual([]);
    // A claim older than ten minutes is treated as abandoned.
    await owner.db.update(schema.users).set({ thinkStartedAt: new Date(now.getTime() - 11 * 60_000) });
    expect(await thinkForUser(userId, deps())).not.toBeNull();
  });

  it("puts her rules first: FYI without the model, urgent kept as urgent, robots she cares about rescued", async () => {
    await owner.db.insert(schema.rules).values([
      { userId, name: "Chidi is FYI", trigger: "email", condition: { field: "from", contains: "chidi@" }, action: { type: "fyi" } },
      { userId, name: "Uber matters", trigger: "email", condition: { field: "from", contains: "uber.com" }, action: { type: "urgent" } },
      { userId, name: "Off", trigger: "email", enabled: false, condition: { field: "any", contains: "SOW" }, action: { type: "handled" } },
    ]);
    const s = await thinkForUser(userId, deps());
    const m = await byExt();
    expect(m.get("m3")).toMatchObject({ triage: "fyi", triageReason: "Your rule: Chidi is FYI." });
    expect(llm.calls.map((c) => c.user).join()).not.toContain("Coffee next week?");
    expect(m.get("m5")!.triage).toBe("urgent");
    expect(m.get("m5")!.triageReason).toMatch(/^Your rule: Uber matters\./);
    expect(m.get("m1")!.triage).toBe("urgent");
    expect(m.get("m1")!.ruleId).toBeNull();
    expect(s).toMatchObject({ ruled: 2, autoFiled: 1 });
  });

  it("never drafts for email her rule says not to", async () => {
    await owner.db.insert(schema.rules).values({ userId, name: "No drafts for Femi", trigger: "email", condition: { field: "from", contains: "northwind.com" }, action: { type: "no_draft" } });
    await thinkForUser(userId, deps());
    expect((await byExt()).get("m1")!.triage).toBe("urgent");
    expect(await dueDraftUsers(owner.db, now)).toEqual([userId]); // Chidi's coffee still needs a reply
    await owner.db.update(schema.messages).set({ triage: "fyi" }).where(eq(schema.messages.externalId, "m3"));
    expect(await dueDraftUsers(owner.db, now)).toEqual([]);
  });

  it("applies a new rule to recent email straight away", async () => {
    await thinkForUser(userId, deps());
    const [rule] = await owner.db.insert(schema.rules).values({ userId, name: "Digest", trigger: "email", condition: { field: "subject", contains: "coffee" }, action: { type: "handled" } }).returning();
    expect(await withUser(app.db, userId, (tx) => applyRuleToRecent(tx, rule!, now))).toBe(1);
    expect((await byExt()).get("m3")).toMatchObject({ triage: "handled", ruleId: rule!.id });
  });
});

describe("rule matching", () => {
  const mail = { fromAddress: "femi@northwind.com", fromName: "Femi Ade", subject: "Invoice 42", bodyText: "Please pay by Friday", isFromUser: false };
  it("matches sender, subject or anywhere, ignoring case", () => {
    expect(ruleMatches({ field: "from", contains: "NORTHWIND.com" }, mail)).toBe(true);
    expect(ruleMatches({ field: "from", contains: "Femi" }, mail)).toBe(true);
    expect(ruleMatches({ field: "subject", contains: "invoice" }, mail)).toBe(true);
    expect(ruleMatches({ field: "subject", contains: "friday" }, mail)).toBe(false);
    expect(ruleMatches({ field: "any", contains: "friday" }, mail)).toBe(true);
  });
  it("never matches blanks or her own sent mail", () => {
    expect(ruleMatches({ field: "any", contains: "  " }, mail)).toBe(false);
    expect(ruleMatches({ field: "any", contains: "invoice" }, { ...mail, isFromUser: true })).toBe(false);
  });
  it("reads as a sentence", () => {
    expect(describeRule({ field: "from", contains: "board@aster.ng" }, { type: "urgent" })).toBe("When email is from “board@aster.ng”: mark urgent");
  });
});
