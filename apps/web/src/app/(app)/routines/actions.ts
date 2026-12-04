"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { addDays, addRoutine, cleanRoutine, describeDays, localDay, logRoutine } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";

const back = (form: FormData) => {
  const b = String(form.get("back") ?? "/routines");
  return b.startsWith("/") && !b.startsWith("//") ? b : "/routines";
};
const done = (path: string) => {
  revalidatePath("/routines");
  revalidatePath("/");
  redirect(path);
};

/** Add a routine, or save changes to one. */
export async function saveRoutine(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().optional().catch(undefined).parse(form.get("id") || undefined);
  let input;
  try {
    input = cleanRoutine({
      name: String(form.get("name") ?? ""),
      kind: String(form.get("kind") ?? "check"),
      target: form.get("target") ? Number(form.get("target")) : null,
      days: form.getAll("days").map(Number),
      remindAt: String(form.get("remindAt") ?? ""),
    });
  } catch (e) {
    redirect(`/routines?${id ? `edit=${id}&` : "add=1&"}error=${encodeURIComponent(e instanceof Error ? e.message : "Invalid routine")}`);
  }
  try {
    await withUser(appDb(), user.id, async (tx) => {
      if (!id) return void (await addRoutine(tx, user, input));
      await tx.update(schema.routines).set(input).where(and(eq(schema.routines.id, id), eq(schema.routines.userId, user.id)));
      await logAction(tx, { userId: user.id, actor: "user", action: "routine.updated", summary: `Updated routine: ${input.name} (${describeDays(input.days)}${input.remindAt ? ` at ${input.remindAt}` : ""})`, objectType: "routine", objectId: id });
    });
  } catch (e) {
    redirect(`/routines?add=1&error=${encodeURIComponent(e instanceof Error ? e.message : "Couldn't save")}`);
  }
  done(`/routines?saved=1`);
}

const logInput = z.object({
  id: z.string().uuid(),
  day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  op: z.enum(["toggle", "inc", "dec", "set"]),
  amount: z.coerce.number().int().min(0).max(100000).default(1),
});

/** Ticks, counts up or down, or sets a rating, for today or one of the last 7 days. */
export async function logValue(form: FormData) {
  const user = await requireUser();
  const { id, day, op, amount } = logInput.parse(Object.fromEntries(form));
  const today = localDay(new Date(), user.timezone);
  if (day > today || day < addDays(today, -7)) done(back(form));
  await withUser(appDb(), user.id, async (tx) => {
    const [r] = await tx.select().from(schema.routines).where(and(eq(schema.routines.id, id), eq(schema.routines.userId, user.id)));
    if (!r) return;
    const [prev] = await tx.select().from(schema.routineLogs).where(and(eq(schema.routineLogs.routineId, id), eq(schema.routineLogs.day, day)));
    const cur = prev?.value ?? 0;
    const value = op === "toggle" ? (cur > 0 ? 0 : 1) : op === "inc" ? cur + amount : op === "dec" ? cur - amount : amount;
    await logRoutine(tx, user, r, day, value);
  });
  done(back(form));
}

export async function archiveRoutine(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  const archived = form.get("archived") === "1";
  await withUser(appDb(), user.id, async (tx) => {
    const [r] = await tx.update(schema.routines).set({ archived }).where(and(eq(schema.routines.id, id), eq(schema.routines.userId, user.id))).returning();
    if (r) await logAction(tx, { userId: user.id, actor: "user", action: archived ? "routine.archived" : "routine.restored", summary: `${archived ? "Archived" : "Brought back"} routine: ${r.name}`, objectType: "routine", objectId: id });
  });
  done("/routines");
}

export async function deleteRoutine(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, async (tx) => {
    const [r] = await tx.delete(schema.routines).where(and(eq(schema.routines.id, id), eq(schema.routines.userId, user.id))).returning();
    if (r) await logAction(tx, { userId: user.id, actor: "user", action: "routine.deleted", summary: `Deleted routine and its history: ${r.name}`, objectType: "routine", objectId: id });
  });
  done("/routines");
}
