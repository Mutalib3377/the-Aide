"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { addDate, cleanDate, describeDate } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";

const done = (path: string) => {
  revalidatePath("/dates");
  revalidatePath("/", "layout");
  redirect(path);
};

/** Add a date, or save changes to one. */
export async function saveDate(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().optional().catch(undefined).parse(form.get("id") || undefined);
  const f = (k: string) => String(form.get(k) ?? "");
  let input;
  try {
    input = cleanDate({ title: f("title"), kind: f("kind"), personId: z.string().uuid().safeParse(f("personId")).data ?? null, month: f("month"), day: f("day"), year: f("year"), repeats: f("repeats") !== "once", remindDays: f("remindDays"), note: f("note") });
  } catch (e) {
    redirect(`/dates?${id ? `edit=${id}&` : "add=1&"}error=${encodeURIComponent(e instanceof Error ? e.message : "Invalid date")}`);
  }
  await withUser(appDb(), user.id, async (tx) => {
    if (!id) return void (await addDate(tx, user, input));
    await tx.update(schema.importantDates).set(input).where(and(eq(schema.importantDates.id, id), eq(schema.importantDates.userId, user.id)));
    await logAction(tx, { userId: user.id, actor: "user", action: "date.updated", summary: `Updated ${input.title} (${describeDate(input)}).`, objectType: "date", objectId: id });
  });
  done("/dates?saved=1");
}

/** One tap from a birthday spotted in her calendar. */
export async function addSuggestion(form: FormData) {
  const user = await requireUser();
  const f = (k: string) => String(form.get(k) ?? "");
  const input = cleanDate({ title: f("title"), kind: f("kind"), personId: z.string().uuid().safeParse(f("personId")).data ?? null, month: f("month"), day: f("day") });
  await withUser(appDb(), user.id, (tx) => addDate(tx, user, input, "calendar"));
  done("/dates?saved=1");
}

/** Archive (stop reminders), bring back, or delete. */
export async function dateAction(form: FormData) {
  const user = await requireUser();
  const { id, op } = z.object({ id: z.string().uuid(), op: z.enum(["archive", "restore", "delete"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, async (tx) => {
    const where = and(eq(schema.importantDates.id, id), eq(schema.importantDates.userId, user.id));
    if (op === "delete") await tx.delete(schema.importantDates).where(where);
    else await tx.update(schema.importantDates).set({ archived: op === "archive" }).where(where);
  });
  done("/dates");
}
