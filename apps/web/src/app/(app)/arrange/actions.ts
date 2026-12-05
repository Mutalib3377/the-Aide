"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { cancelMeetingRequest, closeMeetingRequest, startArrangement } from "@aide/ai";
import { withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { createRateLimiter } from "@/lib/rate-limit";

const limiter = createRateLimiter({ limit: 20, windowMs: 60 * 60_000 });
const msg = (e: unknown, fallback: string) => encodeURIComponent(e instanceof Error ? e.message : fallback);

/** "With" can be typed as "Femi Ade <femi@…>" (from the list), or just an email. */
function splitWho(raw: string): { name: string | null; email: string } {
  const m = raw.trim().match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+)>$/);
  return m ? { name: m[1]!.replace(/^"|"$/g, "").trim() || null, email: m[2]! } : { name: null, email: raw.trim() };
}

/** Find times and draft the email offering them (it waits in Approvals). */
export async function arrangeMeeting(form: FormData) {
  const user = await requireUser();
  if (limiter.take(user.id)) redirect(`/arrange?add=1&error=${encodeURIComponent("That's a lot of meetings in an hour. Try again a little later.")}`);
  const f = (k: string) => String(form.get(k) ?? "");
  const who = splitWho(f("with"));
  try {
    await withUser(appDb(), user.id, (tx) =>
      startArrangement(tx, user, { withEmail: who.email, withName: who.name, title: f("title"), durationMin: Number(f("duration")), fromDay: f("fromDay"), toDay: f("toDay"), mode: f("mode"), location: f("location"), note: f("note") }),
    );
  } catch (e) {
    redirect(`/arrange?add=1&error=${msg(e, "Couldn't arrange that")}`);
  }
  revalidatePath("/", "layout");
  redirect("/arrange?started=1");
}

/** Stop (withdraws its drafts), or "I sorted it out myself". */
export async function meetingRequestAction(form: FormData) {
  const user = await requireUser();
  const { id, op } = z.object({ id: z.string().uuid(), op: z.enum(["cancel", "close"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, (tx) => (op === "cancel" ? cancelMeetingRequest(tx, user.id, id) : closeMeetingRequest(tx, user.id, id)));
  revalidatePath("/", "layout");
  redirect("/arrange");
}
