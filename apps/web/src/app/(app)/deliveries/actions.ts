"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { addDelivery, cleanDelivery, createClaudeLlm, markDelivered, scanDeliveries } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";

const done = (path: string) => {
  revalidatePath("/deliveries");
  revalidatePath("/", "layout");
  redirect(path);
};
const msg = (e: unknown, fallback: string) => encodeURIComponent(e instanceof Error ? e.message : fallback);

/** Track something by hand, or save changes to one. */
export async function saveDelivery(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().optional().catch(undefined).parse(form.get("id") || undefined);
  const f = (k: string) => String(form.get(k) ?? "");
  let input;
  try {
    input = cleanDelivery({ title: f("title"), merchant: f("merchant"), carrier: f("carrier"), trackingNumber: f("trackingNumber"), orderRef: f("orderRef"), expectedDay: f("expectedDay"), note: f("note") });
  } catch (e) {
    redirect(`/deliveries?${id ? `edit=${id}&` : "add=1&"}error=${msg(e, "Invalid delivery")}`);
  }
  await withUser(appDb(), user.id, async (tx) => {
    if (!id) return void (await addDelivery(tx, user, input));
    await tx.update(schema.deliveries).set(input).where(and(eq(schema.deliveries.id, id), eq(schema.deliveries.userId, user.id)));
    await logAction(tx, { userId: user.id, actor: "user", action: "delivery.updated", summary: `Updated ${input.title}.`, objectType: "delivery", objectId: id });
  });
  done("/deliveries?saved=1");
}

const OP = { cancelled: "Cancelled", dismissed: "Not mine", shipped: "Put back" } as const;

/** It arrived, it was cancelled, not mine (Aide won't bring it back), or undo. */
export async function deliveryAction(form: FormData) {
  const user = await requireUser();
  const { id, op } = z.object({ id: z.string().uuid(), op: z.enum(["delivered", "cancelled", "dismissed", "shipped"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, async (tx) => {
    const [d] = await tx.select().from(schema.deliveries).where(and(eq(schema.deliveries.id, id), eq(schema.deliveries.userId, user.id)));
    if (!d) return;
    if (op === "delivered") return void (await markDelivered(tx, user, d));
    await tx.update(schema.deliveries).set({ status: op, ...(op === "shipped" ? { deliveredAt: null, statusNote: null } : {}) }).where(eq(schema.deliveries.id, id));
    await logAction(tx, { userId: user.id, actor: "user", action: `delivery.${op}`, summary: `${OP[op]}: ${d.title}.`, objectType: "delivery", objectId: id });
  });
  done("/deliveries");
}

/** Looks through recent email for orders now, instead of waiting for the worker. */
export async function checkEmailForDeliveries() {
  const user = await requireUser();
  const key = env().ANTHROPIC_API_KEY;
  if (!key) redirect(`/deliveries?error=${encodeURIComponent("Aide needs its Anthropic key to read email. Add ANTHROPIC_API_KEY to .env.")}`);
  let s;
  try {
    s = await scanDeliveries(user.id, { appDb: appDb(), llm: createClaudeLlm({ apiKey: key }), limit: 60 });
  } catch (e) {
    redirect(`/deliveries?error=${msg(e, "Couldn't check your email")}`);
  }
  const note = !s.checked ? "No new order emails to look at." : s.added + s.updated ? `Looked at ${s.checked} emails: ${s.added} new, ${s.updated} updated.` : `Looked at ${s.checked} emails. Nothing new.`;
  done(`/deliveries?checked=${encodeURIComponent(note)}`);
}
