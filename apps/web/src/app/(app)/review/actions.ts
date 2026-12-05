"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { createClaudeLlm, generateReview } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";

/** Makes (or rebuilds) the review for the 7 days up to today, now. */
export async function makeReviewNow() {
  const user = await requireUser();
  const key = env().ANTHROPIC_API_KEY;
  const r = await generateReview(user.id, { appDb: appDb(), force: true, ...(key ? { llm: createClaudeLlm({ apiKey: key }) } : {}) });
  revalidatePath("/", "layout");
  redirect(`/review${r ? `?week=${r.weekEnd}` : ""}`);
}
