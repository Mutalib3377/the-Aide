"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { schema, withUser } from "@aide/db";
import { completeReminder, createClaudeLlm, draftNudge, snoozeReminder } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";

const input = z.object({ id: z.string().uuid(), action: z.enum(["done", "dismiss", "snooze"]) });

/** Done (also closes the promise), Dismiss, or Snooze until 9am tomorrow. */
export async function actOnReminder(form: FormData) {
  const user = await requireUser();
  const parsed = input.safeParse(Object.fromEntries(form));
  if (!parsed.success) return;
  const { id, action } = parsed.data;
  await withUser(appDb(), user.id, (tx) => (action === "snooze" ? snoozeReminder(tx, user, id, new Date()) : completeReminder(tx, user, id, action)));
  revalidatePath("/", "layout");
}

/** Has Aide draft the follow-up email; it waits on Approvals like every other email. */
export async function draftFollowUp(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().safeParse(form.get("id"));
  const key = env().ANTHROPIC_API_KEY;
  if (!id.success || !key) return;
  const { approvalId } = await draftNudge(user.id, id.data, { appDb: appDb(), llm: createClaudeLlm({ apiKey: key }) });
  revalidatePath("/", "layout");
  redirect(`/approvals#${approvalId}`);
}

const cadence = z.object({ id: z.string().uuid(), cadence: z.enum(["", "14", "30", "90"]) });

/** How often she wants to be in touch with someone (empty = no reminder). */
export async function setCadence(form: FormData) {
  const user = await requireUser();
  const parsed = cadence.safeParse(Object.fromEntries(form));
  if (!parsed.success) return;
  const days = parsed.data.cadence ? Number(parsed.data.cadence) : null;
  await withUser(appDb(), user.id, (tx) => tx.update(schema.people).set({ cadenceDays: days }).where(eq(schema.people.id, parsed.data.id)));
  revalidatePath("/people");
}
