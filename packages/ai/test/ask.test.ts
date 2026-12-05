import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import postgres from "postgres";
import { createDb, schema, withUser, type Db } from "@aide/db";
import { runMigrations } from "@aide/db/src/migrate";
import type { Llm } from "../src/llm";
import { askMemory, checkSources, excerptAround, findRecords, type FoundRecord } from "../src/ask";
import { queryWords } from "../src/memory";

describe("memory rules", () => {
  it("searches for the words that matter", () => {
    expect(queryWords("What did we agree with Northwind on pricing?")).toEqual(["northwind", "pricing"]);
  });
  it("cuts long text around the words", () => {
    const t = `${"intro ".repeat(200)}the discount is 8 percent ${"tail ".repeat(200)}`;
    const ex = excerptAround(t, ["discount"], 120);
    expect(ex).toContain("the discount is 8 percent");
    expect(ex.startsWith("… ")).toBe(true);
    expect(ex.length).toBeLessThan(140);
  });
  it("drops sources it didn't find, and quotes that aren't really there", () => {
    const rec: FoundRecord = { ref: "r1", kind: "email", id: "e1", title: "Pricing", who: "Femi", date: null, text: "We can do 8% off if you sign by January." };
    expect(checkSources([rec], [{ ref: "r1", quote: "We can do 8% off  if you sign by January" }, { ref: "r9", quote: "x" }, { ref: "r1", quote: "dup" }])).toEqual([{ ...rec, quote: "We can do 8% off  if you sign by January" }]);
    expect(checkSources([rec], [{ ref: "r1", quote: "15% off forever" }])[0]!.quote).toBeNull();
  });
});

const ownerUrl = process.env.TEST_DATABASE_URL;
const appUrl = process.env.TEST_DATABASE_APP_URL;
const run = ownerUrl && appUrl ? describe : describe.skip;

run("Memory in the database", () => {
  let owner: { db: Db; close: () => Promise<void> };
  let app: { db: Db; close: () => Promise<void> };
  let userId: string;
  const user = () => ({ id: userId, timezone: "Africa/Lagos" });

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
    await owner.db.insert(schema.messages).values({ userId: other!.id, externalId: "o1", subject: "Northwind pricing", bodyText: "Their secret: 50% off", receivedAt: new Date("2026-12-01T10:00:00Z") });
    const [femi] = await owner.db.insert(schema.people).values({ userId, name: "Femi Ade", emails: ["femi@northwind-logistics.com"] }).returning();
    await owner.db.insert(schema.messages).values([
      { userId, externalId: "g1", subject: "Re: Northwind renewal", fromName: "Femi Ade", fromAddress: "femi@northwind-logistics.com", bodyText: "Following our call, we can offer 8% off the renewal pricing if you sign by 15 January.", receivedAt: new Date("2026-11-12T10:00:00Z") },
      { userId, externalId: "g2", subject: "Lunch?", fromName: "Tolu", bodyText: "Free on Friday?", receivedAt: new Date("2026-11-20T10:00:00Z") },
      { userId, externalId: "g3", subject: "Northwind newsletter", bodyText: "pricing tips", isBulk: true, receivedAt: new Date("2026-11-21T10:00:00Z") },
    ]);
    await owner.db.insert(schema.meetings).values({
      userId,
      title: "Northwind quarterly review",
      status: "ready",
      startedAt: new Date("2026-11-26T14:00:00Z"),
      summary: "Reviewed delivery times and the renewal.",
      decisions: ["Keep the 8% renewal discount; payment terms move to 45 days"],
      transcript: [
        { at: "00:01", speaker: "Femi", text: "On pricing, the 8% stands." },
        { at: "00:02", speaker: "Amaka", text: "And we need 45 day terms." },
      ],
    });
    await owner.db.insert(schema.promises).values({ userId, direction: "owe", personId: femi!.id, text: "Send Northwind the signed renewal", sourceType: "email" });
    await owner.db.insert(schema.snaps).values({ userId, kind: "notes", title: "Whiteboard: Northwind plan", text: "Pricing: hold at 8%. Ask for 45 day terms.", status: "filed" });
  });

  it("finds it across email, meetings, promises and snaps, and only hers", async () => {
    const found = await withUser(app.db, userId, (tx) => findRecords(tx, user(), "What did we agree with Northwind on pricing?"));
    expect(new Set(found.map((r) => r.kind))).toEqual(new Set(["email", "meeting", "promise", "snap"]));
    expect(found.map((r) => r.title)).not.toContain("Lunch?");
    expect(found.map((r) => r.title)).not.toContain("Northwind newsletter");
    expect(JSON.stringify(found)).not.toContain("secret: 50%");
    const meeting = found.find((r) => r.kind === "meeting")!;
    expect(meeting.text).toContain("Femi: On pricing, the 8% stands.");
    expect(meeting.text).toContain("Keep the 8% renewal discount");
    expect(found.find((r) => r.kind === "promise")!.text).toContain("She promised Femi Ade: Send Northwind the signed renewal");
    expect(found.map((r) => r.ref)).toEqual(found.map((_r, i) => `r${i + 1}`));
  });

  it("answers with real sources and quotes", async () => {
    let prompt = "";
    const llm: Llm = {
      structured: async (req: any) => {
        prompt = req.user;
        const refs = new Map([...(req.user as string).matchAll(/<record ref="(r\d+)"[^>]*>\nTitle: ([^\n]+)/g)].map((m) => [m[2]!, m[1]!]));
        const ref = (title: string) => refs.get(title)!;
        return {
          answer: "Femi offered 8% off the renewal on 12 Nov if you sign by 15 January, and confirmed it at the quarterly review on 26 Nov.",
          confidence: "clear",
          sources: [
            { ref: ref("Re: Northwind renewal"), quote: "we can offer 8% off the renewal pricing if you sign by 15 January" },
            { ref: ref("Northwind quarterly review"), quote: "Femi said 10% is fine" },
            { ref: "r99", quote: "made up" },
          ],
        } as any;
      },
    };
    const r = await askMemory(user(), "What did we agree with Northwind on pricing?", { appDb: app.db, llm, today: "2026-12-05" });
    expect(prompt).toContain("Her question: What did we agree with Northwind on pricing?");
    expect(prompt).toContain('who="Femi Ade"');
    expect(r.confidence).toBe("clear");
    expect(r.sources.map((s) => [s.title, s.quote])).toEqual([
      ["Re: Northwind renewal", "we can offer 8% off the renewal pricing if you sign by 15 January"],
      ["Northwind quarterly review", null],
    ]);
    expect(r.sources[0]!.externalId).toBe("g1");
    expect(r.more.length).toBeGreaterThan(0);

    // Nothing found: no model call at all.
    const none = await askMemory(user(), "zebra migration", { appDb: app.db, llm: { structured: async () => { throw new Error("should not be called"); } }, today: "2026-12-05" });
    expect(none).toEqual({ answer: null, confidence: "not_found", sources: [], more: [] });
  });
});
