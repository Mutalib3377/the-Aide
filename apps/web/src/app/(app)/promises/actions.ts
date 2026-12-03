"use server";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";

const input = z.object({ id: z.string().uuid(), status: z.enum(["done", "dropped"]) });

/** Marks a promise done, or drops it if it was never a real promise. */
export async function closePromise(form: FormData) {
  const user = await requireUser();
  const parsed = input.safeParse(Object.fromEntries(form));
  if (!parsed.success) return;
  const { id, status } = parsed.data;
  await withUser(appDb(), user.id, async (tx) => {
    const [p] = await tx
      .update(schema.promises)
      .set({ status, completedAt: status === "done" ? new Date() : null })
      .where(and(eq(schema.promises.id, id), eq(schema.promises.status, "open")))
      .returning();
    if (!p) return;
    await logAction(tx, {
      userId: user.id,
      actor: "user",
      action: status === "done" ? "promise.done" : "promise.dropped",
      summary: `${status === "done" ? "Marked done" : "Dropped"}: ${p.text}`,
      objectType: "promise",
      objectId: p.id,
    });
  });
  revalidatePath("/promises");
  revalidatePath("/");
}
