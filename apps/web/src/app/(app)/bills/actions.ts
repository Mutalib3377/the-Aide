"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { addBill, cleanBill, createClaudeLlm, markBillPaid, scanBills } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";

const done = (path: string) => {
  revalidatePath("/bills");
  revalidatePath("/", "layout");
  redirect(path);
};
const msg = (e: unknown, fallback: string) => encodeURIComponent(e instanceof Error ? e.message : fallback);

/** Add a bill, or save changes to one. */
export async function saveBill(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().optional().catch(undefined).parse(form.get("id") || undefined);
  const f = (k: string) => String(form.get(k) ?? "");
  let input;
  try {
    input = cleanBill({ name: f("name"), kind: f("kind"), amount: f("amount"), currency: f("currency"), dueDay: f("dueDay"), repeat: f("repeat"), remindDays: f("remindDays") || 3, note: f("note") });
  } catch (e) {
    redirect(`/bills?${id ? `edit=${id}&` : "add=1&"}error=${msg(e, "Invalid bill")}`);
  }
  await withUser(appDb(), user.id, async (tx) => {
    if (!id) return void (await addBill(tx, user, input));
    await tx.update(schema.bills).set(input).where(and(eq(schema.bills.id, id), eq(schema.bills.userId, user.id)));
    await logAction(tx, { userId: user.id, actor: "user", action: "bill.updated", summary: `Updated ${input.name}.`, objectType: "bill", objectId: id });
  });
  done("/bills?saved=1");
}

const OP_TEXT = { cancelled: "Cancelled", dismissed: "Removed", upcoming: "Put back" } as const;

/** Paid, cancelled it, not mine (dismiss), or undo (back to upcoming). */
export async function billAction(form: FormData) {
  const user = await requireUser();
  const { id, op } = z.object({ id: z.string().uuid(), op: z.enum(["paid", "cancelled", "dismissed", "upcoming"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, async (tx) => {
    const [b] = await tx.select().from(schema.bills).where(and(eq(schema.bills.id, id), eq(schema.bills.userId, user.id)));
    if (!b) return;
    if (op === "paid") {
      if (b.status === "upcoming") await markBillPaid(tx, user, b);
      return;
    }
    await tx.update(schema.bills).set({ status: op, ...(op === "upcoming" ? { paidAt: null } : {}) }).where(eq(schema.bills.id, id));
    await logAction(tx, { userId: user.id, actor: "user", action: `bill.${op}`, summary: `${OP_TEXT[op]}: ${b.name}.`, objectType: "bill", objectId: id });
  });
  done("/bills");
}

/** Looks through recent email for bills now, instead of waiting for the worker. */
export async function checkEmailForBills() {
  const user = await requireUser();
  const key = env().ANTHROPIC_API_KEY;
  if (!key) redirect(`/bills?error=${encodeURIComponent("Aide needs its Anthropic key to read email. Add ANTHROPIC_API_KEY to .env.")}`);
  let s;
  try {
    s = await scanBills(user.id, { appDb: appDb(), llm: createClaudeLlm({ apiKey: key }), limit: 60 });
  } catch (e) {
    redirect(`/bills?error=${msg(e, "Couldn't check your email")}`);
  }
  const found = s.added + s.updated + s.cancelled;
  const note = !s.checked ? "No new bill emails to look at." : found ? `Looked at ${s.checked} emails: ${s.added} new, ${s.updated} updated${s.cancelled ? `, ${s.cancelled} cancelled` : ""}.` : `Looked at ${s.checked} emails. Nothing new.`;
  done(`/bills?checked=${encodeURIComponent(note)}`);
}
