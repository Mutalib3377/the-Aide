"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { applyRuleToRecent, describeRule } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";

const input = z.object({
  field: z.enum(["from", "subject", "any"]),
  contains: z.string().trim().min(2, "Type at least two characters to match.").max(120),
  action: z.enum(["urgent", "fyi", "handled", "no_draft"]),
});

export async function addRule(form: FormData) {
  const user = await requireUser();
  const parsed = input.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect(`/inbox/rules?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid rule")}`);
  const { field, contains, action } = parsed.data;
  const n = await withUser(appDb(), user.id, async (tx) => {
    const count = await tx.$count(schema.rules, eq(schema.rules.trigger, "email"));
    if (count >= 50) return -1;
    const condition = { field, contains };
    const name = describeRule(condition, { type: action }).replace(/^When email /, "");
    const [rule] = await tx.insert(schema.rules).values({ userId: user.id, name, trigger: "email", condition, action: { type: action } }).returning();
    const applied = await applyRuleToRecent(tx, rule!);
    await logAction(tx, { userId: user.id, actor: "user", action: "rule.created", summary: `New email rule: ${describeRule(condition, { type: action })}`, ...(applied ? { reason: `Applied to ${applied} recent email${applied === 1 ? "" : "s"}.` } : {}), objectType: "rule", objectId: rule!.id });
    return applied;
  });
  if (n < 0) redirect(`/inbox/rules?error=${encodeURIComponent("You have 50 rules already. Delete one first.")}`);
  revalidatePath("/inbox");
  revalidatePath("/", "layout");
  redirect(`/inbox/rules?added=${n}`);
}

export async function toggleRule(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, async (tx) => {
    const [r] = await tx.select().from(schema.rules).where(eq(schema.rules.id, id));
    if (!r) return;
    const [updated] = await tx.update(schema.rules).set({ enabled: !r.enabled }).where(and(eq(schema.rules.id, id))).returning();
    const applied = updated!.enabled ? await applyRuleToRecent(tx, updated!) : 0;
    await logAction(tx, { userId: user.id, actor: "user", action: r.enabled ? "rule.paused" : "rule.resumed", summary: `${r.enabled ? "Paused" : "Turned on"}: ${r.name}`, ...(applied ? { reason: `Applied to ${applied} recent email${applied === 1 ? "" : "s"}.` } : {}), objectType: "rule", objectId: id });
  });
  revalidatePath("/inbox/rules");
}

export async function deleteRule(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, async (tx) => {
    const [r] = await tx.delete(schema.rules).where(eq(schema.rules.id, id)).returning();
    if (r) await logAction(tx, { userId: user.id, actor: "user", action: "rule.deleted", summary: `Deleted rule: ${r.name}` });
  });
  revalidatePath("/inbox/rules");
}
