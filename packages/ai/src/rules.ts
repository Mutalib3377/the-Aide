import { and, asc, eq, gte, sql } from "drizzle-orm";
import { schema, type Rule, type RuleAction, type RuleCondition, type Tx } from "@aide/db";

type Mail = { fromAddress: string | null; fromName: string | null; subject: string | null; bodyText?: string | null; snippet?: string | null; isFromUser: boolean };

/** Does this rule match this email? Case-insensitive "contains". Never matches her own sent mail. */
export function ruleMatches(c: RuleCondition, m: Mail): boolean {
  const needle = c.contains.trim().toLowerCase();
  if (!needle || m.isFromUser) return false;
  const from = `${m.fromName ?? ""} <${m.fromAddress ?? ""}>`.toLowerCase();
  const subject = (m.subject ?? "").toLowerCase();
  if (c.field === "from") return from.includes(needle);
  if (c.field === "subject") return subject.includes(needle);
  return from.includes(needle) || subject.includes(needle) || (m.bodyText ?? m.snippet ?? "").toLowerCase().includes(needle);
}

/** The first of her enabled rules that matches, oldest first. */
export function firstMatch(rules: Rule[], m: Mail): Rule | undefined {
  return rules.find((r) => r.enabled && ruleMatches(r.condition, m));
}

export const ACTION_LABEL: Record<RuleAction["type"], string> = {
  urgent: "Mark urgent",
  fyi: "Mark as FYI",
  handled: "File it as handled",
  no_draft: "Never draft a reply",
};
const FIELD_LABEL: Record<RuleCondition["field"], string> = { from: "is from", subject: "has a subject containing", any: "mentions" };

/** "Email from femi@northwind.com → Mark urgent", as a short plain sentence. */
export function describeRule(c: RuleCondition, a: RuleAction): string {
  return `When email ${FIELD_LABEL[c.field]} “${c.contains.trim()}”: ${ACTION_LABEL[a.type].toLowerCase()}`;
}

/** Actions that decide the category outright, so the model isn't needed to sort the email. */
export const isCategoryAction = (a: RuleAction): a is { type: "urgent" | "fyi" | "handled" } => a.type !== "no_draft";

export function ruleReason(r: Rule): string {
  return `Your rule: ${r.name}.`;
}

export async function loadRules(tx: Tx, userId: string): Promise<Rule[]> {
  return tx.select().from(schema.rules).where(and(eq(schema.rules.userId, userId), eq(schema.rules.trigger, "email"), eq(schema.rules.enabled, true))).orderBy(asc(schema.rules.createdAt));
}

/**
 * Applies a new rule to email from the last `days` days that no rule has claimed yet, so she sees
 * it work straight away. Returns how many emails it changed.
 */
export async function applyRuleToRecent(tx: Tx, rule: Rule, now = new Date(), days = 14): Promise<number> {
  const m = schema.messages;
  const recent = await tx
    .select()
    .from(m)
    .where(and(eq(m.userId, rule.userId), eq(m.isFromUser, false), sql`${m.ruleId} is null`, gte(m.receivedAt, new Date(now.getTime() - days * 86400_000))))
    .limit(2000);
  const hits = recent.filter((x) => ruleMatches(rule.condition, x));
  for (const x of hits) {
    await tx
      .update(m)
      .set(isCategoryAction(rule.action) ? { ruleId: rule.id, triage: rule.action.type, triageReason: ruleReason(rule) } : { ruleId: rule.id })
      .where(eq(m.id, x.id));
  }
  return hits.length;
}
