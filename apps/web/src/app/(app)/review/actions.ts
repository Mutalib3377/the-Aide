"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { generateReview } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";
import { llm } from "@/lib/ai";

/** Makes (or rebuilds) the review for the 7 days up to today, now. */
export async function makeReviewNow() {
  const user = await requireUser();
  const ai = llm();
  const r = await generateReview(user.id, { appDb: appDb(), force: true, ...(ai ? { llm: ai } : {}) });
  revalidatePath("/", "layout");
  redirect(`/review${r ? `?week=${r.weekEnd}` : ""}`);
}
