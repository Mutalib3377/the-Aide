import { and, desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import { logAction, schema, withUser, type Db, type Tx } from "@aide/db";
import { isAutomatedAddress, zonedMidnight } from "@aide/sync";
import { LlmBusy, LlmRefused, type Llm } from "./llm";
import { emailMemoryText, type Embedder } from "./memory";
import { firstMatch, isCategoryAction, loadRules, ruleReason } from "./rules";
import { parseDueDate, trimBody, triageRequest, type TriageItem, type TriageResult } from "./triage";

export type ThinkDeps = {
  appDb: Db;
  systemDb: Db;
  llm: Llm;
  embed?: Embedder;
  now?: () => Date;
  /** Emails per model call. */
  batchSize?: number;
  /** Most emails sorted in one pass; the rest wait for the next tick. */
  maxPerRun?: number;
};

export type ThinkSummary = {
  userId: string;
  sorted: number;
  urgent: number;
  needsReply: number;
  autoFiled: number;
  /** Sorted by one of her rules. */
  ruled: number;
  promises: number;
  remembered: number;
  failed: number;
  errors: string[];
};

/** A message is given up on after this many failed attempts, so one bad email can't block the rest. */
export const MAX_ATTEMPTS = 3;
const CLAIM_TIMEOUT_MS = 10 * 60_000;

/** Users with email waiting to be sorted, and no other worker already on it. */
export async function dueThinkUsers(systemDb: Db, now = new Date()): Promise<string[]> {
  const stale = new Date(now.getTime() - CLAIM_TIMEOUT_MS);
  const rows = await systemDb
    .selectDistinct({ id: schema.users.id })
    .from(schema.users)
    .innerJoin(schema.messages, eq(schema.messages.userId, schema.users.id))
    .where(
      and(
        isNull(schema.messages.triage),
        lt(schema.messages.aiAttempts, MAX_ATTEMPTS),
        or(isNull(schema.users.thinkStartedAt), lt(schema.users.thinkStartedAt, stale)),
      ),
    );
  return rows.map((r) => r.id);
}

type Pending = typeof schema.messages.$inferSelect;

/**
 * Sorts a user's new email into urgent / needs reply / handled / FYI with a reason,
 * pulls out promises (made by her or to her), and stores each email as a memory chunk.
 * Returns null if another worker holds this user.
 */
export async function thinkForUser(userId: string, deps: ThinkDeps): Promise<ThinkSummary | null> {
  const now = deps.now?.() ?? new Date();
  const batchSize = deps.batchSize ?? 15;
  const maxPerRun = deps.maxPerRun ?? 150;

  const claimed = await deps.systemDb
    .update(schema.users)
    .set({ thinkStartedAt: now })
    .where(and(eq(schema.users.id, userId), or(isNull(schema.users.thinkStartedAt), lt(schema.users.thinkStartedAt, new Date(now.getTime() - CLAIM_TIMEOUT_MS)))))
    .returning({ id: schema.users.id });
  if (!claimed.length) return null;

  const summary: ThinkSummary = { userId, sorted: 0, urgent: 0, needsReply: 0, autoFiled: 0, ruled: 0, promises: 0, remembered: 0, failed: 0, errors: [] };
  try {
    const user = await withUser(deps.appDb, userId, async (tx) => (await tx.select().from(schema.users).where(eq(schema.users.id, userId)))[0]);
    if (!user) return summary;

    const pending = await withUser(deps.appDb, userId, (tx) =>
      tx
        .select()
        .from(schema.messages)
        .where(and(eq(schema.messages.userId, userId), isNull(schema.messages.triage), lt(schema.messages.aiAttempts, MAX_ATTEMPTS)))
        .orderBy(desc(schema.messages.receivedAt))
        .limit(maxPerRun),
    );
    if (!pending.length) return summary;

    // Her rules come first. Rules that set the category (FYI, handled) decide on their own; "urgent" and
    // "never draft" still go to the model, so promises are found, and the rule is applied after.
    const rules = await withUser(deps.appDb, userId, (tx) => loadRules(tx, userId));
    const ruleFor = new Map(pending.flatMap((m) => {
      const r = firstMatch(rules, m);
      return r ? [[m.id, r] as const] : [];
    }));
    const decided = pending.filter((m) => {
      const r = ruleFor.get(m.id);
      return r && isCategoryAction(r.action) && r.action.type !== "urgent";
    });
    if (decided.length) {
      await withUser(deps.appDb, userId, async (tx) => {
        for (const m of decided) {
          const r = ruleFor.get(m.id)!;
          await tx.update(schema.messages).set({ triage: r.action.type as "fyi" | "handled", triageReason: ruleReason(r), ruleId: r.id }).where(eq(schema.messages.id, m.id));
        }
      });
      summary.ruled += decided.length;
      summary.sorted += decided.length;
    }
    const rest = pending.filter((m) => !decided.includes(m));

    // Newsletters and robots are filed without asking the model (unless one of her rules picked them out).
    const automated = rest.filter((m) => !ruleFor.has(m.id) && !m.isFromUser && (m.isBulk || (m.fromAddress && isAutomatedAddress(m.fromAddress))));
    const toRead = rest.filter((m) => !automated.includes(m));
    if (automated.length) {
      await withUser(deps.appDb, userId, (tx) =>
        tx
          .update(schema.messages)
          .set({ triage: "fyi", triageReason: "Newsletter or automated notification." })
          .where(inArray(schema.messages.id, automated.map((m) => m.id))),
      );
      summary.autoFiled = automated.length;
    }

    const replied = await threadsSheRepliedIn(deps.appDb, userId, toRead);
    for (let i = 0; i < toRead.length; i += batchSize) {
      const batch = toRead.slice(i, i + batchSize);
      const items: TriageItem[] = batch.map((m, n) => ({
        ref: `e${n + 1}`,
        from: m.fromName ? `${m.fromName} <${m.fromAddress ?? ""}>` : (m.fromAddress ?? "(unknown)"),
        to: m.toAddresses.join(", "),
        subject: m.subject ?? "",
        receivedAt: m.receivedAt,
        body: trimBody(m.bodyText ?? m.snippet ?? ""),
        sentByUser: m.isFromUser,
        repliedLater: !!m.threadId && (replied.get(m.threadId) ?? 0) > m.receivedAt.getTime(),
      }));
      let results: TriageResult[];
      try {
        const out = await deps.llm.structured(triageRequest(items, { now, timeZone: user.timezone, userName: user.name, userEmail: user.email }));
        results = out.results;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        summary.errors.push(msg);
        summary.failed += batch.length;
        // Rate-limited: these emails did nothing wrong, so don't count it against them. Stop and try next pass.
        if (e instanceof LlmBusy) break;
        // A refusal won't change on retry, so give those emails up straight away.
        await deps.systemDb
          .update(schema.messages)
          .set({ aiAttempts: e instanceof LlmRefused ? MAX_ATTEMPTS : sql`${schema.messages.aiAttempts} + 1` })
          .where(inArray(schema.messages.id, batch.map((m) => m.id)));
        continue;
      }

      const byRef = new Map(results.map((r) => [r.ref, r]));
      await withUser(deps.appDb, userId, async (tx) => {
        for (const [n, m] of batch.entries()) {
          const r = byRef.get(items[n]!.ref);
          if (!r) {
            // The model skipped it; try again next pass.
            await tx.update(schema.messages).set({ aiAttempts: sql`${schema.messages.aiAttempts} + 1` }).where(eq(schema.messages.id, m.id));
            summary.failed++;
            continue;
          }
          const rule = ruleFor.get(m.id);
          const forcedUrgent = rule?.action.type === "urgent";
          const category = m.isFromUser ? "handled" : forcedUrgent ? "urgent" : r.category;
          const reason = m.isFromUser ? "You sent this." : forcedUrgent ? `${ruleReason(rule!)} ${r.reason.trim()}`.slice(0, 300) : r.reason.trim().slice(0, 300);
          await tx.update(schema.messages).set({ triage: category, triageReason: reason, ruleId: rule?.id ?? null }).where(eq(schema.messages.id, m.id));
          if (rule) summary.ruled++;
          summary.sorted++;
          if (category === "urgent") summary.urgent++;
          if (category === "needs_reply") summary.needsReply++;
          summary.promises += await savePromises(tx, userId, m, r, user.timezone);
        }
      });
    }

    summary.remembered = await rememberEmails(deps, userId, toRead);

    if (summary.sorted || summary.autoFiled) {
      await withUser(deps.appDb, userId, (tx) =>
        logAction(tx, {
          userId,
          actor: "aide",
          action: "triage",
          summary: describe(summary),
          reason: "New email arrived. Sorted it so only what needs you shows up first.",
        }),
      );
    }
    return summary;
  } finally {
    await deps.systemDb.update(schema.users).set({ thinkStartedAt: null }).where(eq(schema.users.id, userId));
  }
}

function describe(s: ThinkSummary): string {
  const total = s.sorted + s.autoFiled;
  const parts = [`Sorted ${total} email${total === 1 ? "" : "s"}`];
  const detail = [s.urgent && `${s.urgent} urgent`, s.needsReply && `${s.needsReply} need a reply`, s.autoFiled && `${s.autoFiled} newsletters and notifications filed`, s.ruled && `${s.ruled} by your rules`].filter(Boolean);
  if (detail.length) parts[0] += `: ${detail.join(", ")}`;
  if (s.promises) parts.push(`Found ${s.promises} promise${s.promises === 1 ? "" : "s"}`);
  return `${parts.join(". ")}.`;
}

/** For each thread, the time of her latest sent message in it. */
async function threadsSheRepliedIn(appDb: Db, userId: string, msgs: Pending[]): Promise<Map<string, number>> {
  const threads = [...new Set(msgs.map((m) => m.threadId).filter((t): t is string => !!t))];
  if (!threads.length) return new Map();
  const rows = await withUser(appDb, userId, (tx) =>
    tx
      .select({ threadId: schema.messages.threadId, last: sql<Date>`max(${schema.messages.receivedAt})` })
      .from(schema.messages)
      .where(and(eq(schema.messages.userId, userId), eq(schema.messages.isFromUser, true), inArray(schema.messages.threadId, threads)))
      .groupBy(schema.messages.threadId),
  );
  return new Map(rows.map((r) => [r.threadId!, new Date(r.last).getTime()]));
}

async function personByEmail(tx: Tx, userId: string, email: string | null | undefined): Promise<string | null> {
  if (!email) return null;
  const [p] = await tx
    .select({ id: schema.people.id })
    .from(schema.people)
    .where(and(eq(schema.people.userId, userId), sql`${schema.people.emails} @> array[${email.toLowerCase()}]::text[]`))
    .limit(1);
  return p?.id ?? null;
}

async function savePromises(tx: Tx, userId: string, m: Pending, r: TriageResult, timeZone: string): Promise<number> {
  if (!r.promises.length) return 0;
  // Re-sorting the same email replaces what was found before rather than duplicating it.
  await tx
    .delete(schema.promises)
    .where(and(eq(schema.promises.userId, userId), eq(schema.promises.sourceType, "email"), eq(schema.promises.sourceId, m.id), eq(schema.promises.status, "open")));
  const fallbackPerson = m.isFromUser ? await personByEmail(tx, userId, m.toAddresses[0]) : m.fromPersonId;
  let n = 0;
  for (const p of r.promises) {
    const text = p.text.trim();
    if (!text) continue;
    await tx.insert(schema.promises).values({
      userId,
      direction: p.direction,
      personId: (await personByEmail(tx, userId, p.counterparty_email)) ?? fallbackPerson,
      text: text.slice(0, 300),
      dueAt: parseDueDate(p.due_date, (day) => zonedMidnight(day, timeZone)),
      sourceType: "email",
      sourceId: m.id,
      sourceExcerpt: p.excerpt.trim().slice(0, 500) || null,
    });
    n++;
  }
  return n;
}

/** Stores each personal email as a memory chunk (with a vector when embeddings are on). */
async function rememberEmails(deps: ThinkDeps, userId: string, msgs: Pending[]): Promise<number> {
  if (!msgs.length) return 0;
  const chunks = msgs.map((m) => ({
    sourceId: m.id,
    text: emailMemoryText({ ...m, body: trimBody(m.bodyText ?? m.snippet ?? "") }),
    emails: [m.fromAddress, ...m.toAddresses, ...m.ccAddresses].filter((e): e is string => !!e),
  }));
  let vectors: (number[] | null)[] = chunks.map(() => null);
  if (deps.embed) {
    try {
      vectors = await deps.embed(chunks.map((c) => c.text), "document");
    } catch {
      // Keyword search still works without vectors; they can be filled in later.
    }
  }
  return withUser(deps.appDb, userId, async (tx) => {
    const allEmails = [...new Set(chunks.flatMap((c) => c.emails.map((e) => e.toLowerCase())))];
    const people = allEmails.length
      ? await tx
          .select({ id: schema.people.id, emails: schema.people.emails })
          .from(schema.people)
          .where(and(eq(schema.people.userId, userId), sql`${schema.people.emails} && array[${sql.join(allEmails.map((e) => sql`${e}`), sql`, `)}]::text[]`))
      : [];
    const idByEmail = new Map(people.flatMap((p) => p.emails.map((e) => [e, p.id] as const)));
    const rows = chunks.map((c, i) => ({
      userId,
      sourceType: "email" as const,
      sourceId: c.sourceId,
      text: c.text,
      embedding: vectors[i] ?? null,
      personIds: [...new Set(c.emails.map((e) => idByEmail.get(e.toLowerCase())).filter((x): x is string => !!x))],
    }));
    const saved = await tx.insert(schema.memoryChunks).values(rows).onConflictDoNothing().returning({ id: schema.memoryChunks.id });
    return saved.length;
  });
}

