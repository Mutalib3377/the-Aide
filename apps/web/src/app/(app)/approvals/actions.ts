"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { parseKey } from "@aide/core";
import { withUser } from "@aide/db";
import { approveAndSend, followMeetingRequests, rejectApproval } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";
import { report } from "@/lib/monitor";

/** A meeting Aide is arranging moves on as soon as she decides (sent: waiting for them; confirmed: booked). */
async function moveMeetings(userId: string, send: { key: Buffer; clientId: string; clientSecret: string }) {
  try {
    await followMeetingRequests(userId, { appDb: appDb(), send: { appDb: appDb(), ...send } });
  } catch (err) {
    report("approvals.meetings", err, { userId });
  }
}

const list = z
  .string()
  .transform((s) => s.split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))
  .pipe(z.array(z.string().email("One of the addresses isn’t a valid email")));

const form = z.object({
  id: z.string().uuid(),
  to: list.pipe(z.array(z.string()).min(1, "Add at least one recipient")),
  cc: list,
  subject: z.string().trim().min(1, "Add a subject").max(300),
  body: z.string().trim().min(1, "The email is empty").max(50_000),
});

/** She pressed Send: apply her edits and send it from her Gmail. */
export async function approveEmail(data: FormData) {
  const user = await requireUser();
  const parsed = form.safeParse(Object.fromEntries(data));
  if (!parsed.success) redirect(`/approvals?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Check the email")}#${data.get("id")}`);
  const { id, ...edits } = parsed.data;
  const e = env();
  const send = { key: parseKey(e.TOKEN_ENCRYPTION_KEY), clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET };
  const r = await approveAndSend(user.id, id, edits, { appDb: appDb(), ...send });
  if (r.ok) await moveMeetings(user.id, send);
  revalidatePath("/", "layout");
  redirect(r.ok ? "/approvals?sent=1" : `/approvals#${id}`);
}

export async function declineApproval(data: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().safeParse(data.get("id"));
  if (!id.success) return;
  await withUser(appDb(), user.id, (tx) => rejectApproval(tx, user.id, id.data));
  const e = env();
  await moveMeetings(user.id, { key: parseKey(e.TOKEN_ENCRYPTION_KEY), clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET });
  revalidatePath("/", "layout");
  redirect("/approvals?declined=1");
}
