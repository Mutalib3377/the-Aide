"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { decideJoin, parseTranscript } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";

/** She picks take notes / skip for one meeting, or hands it back to her rules. */
export async function setJoin(form: FormData) {
  const user = await requireUser();
  const { id, decision } = z.object({ id: z.string().uuid(), decision: z.enum(["join", "skip", "rules"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, async (tx) => {
    const [ev] = await tx.select().from(schema.events).where(eq(schema.events.id, id));
    if (!ev) return;
    const auto = decideJoin(ev, user);
    const set =
      decision === "rules"
        ? { joinDecision: auto.decision, joinReason: auto.reason, joinOverride: false }
        : { joinDecision: decision, joinReason: decision === "join" ? "You chose to take notes." : "You chose to skip it.", joinOverride: true };
    await tx.update(schema.events).set(set).where(eq(schema.events.id, id));
    await logAction(tx, { userId: user.id, actor: "user", action: "meeting.join_set", summary: `${decision === "join" ? "Notes on" : decision === "skip" ? "Notes off" : "Back to your rules"} for ${ev.title}`, objectType: "event", objectId: id });
  });
  revalidatePath(`/calendar/${id}`);
  revalidatePath("/calendar");
}

const transcriptInput = z.object({
  eventId: z.string().uuid().optional().or(z.literal("").transform(() => undefined)),
  title: z.string().trim().max(200).optional(),
  transcript: z.string().trim().min(20, "That transcript looks empty.").max(600_000, "That transcript is too long."),
});

/** A transcript she pasted in. Lunga writes the minutes in the background. */
export async function addTranscript(form: FormData) {
  const user = await requireUser();
  const parsed = transcriptInput.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect(`${form.get("back") ?? "/meetings"}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Invalid")}`);
  const { eventId, title, transcript } = parsed.data;
  const lines = parseTranscript(transcript);
  const id = await withUser(appDb(), user.id, async (tx) => {
    const [ev] = eventId ? await tx.select().from(schema.events).where(eq(schema.events.id, eventId)) : [];
    const values = { title: title || ev?.title || "Meeting", startedAt: ev?.startsAt ?? new Date(), source: "upload" as const, status: "processing" as const, transcript: lines, aiAttempts: 0, lastError: null };
    const [row] = ev
      ? await tx
          .insert(schema.meetings)
          .values({ userId: user.id, eventId: ev.id, ...values })
          .onConflictDoUpdate({ target: [schema.meetings.userId, schema.meetings.eventId], targetWhere: sql`event_id is not null`, set: values })
          .returning({ id: schema.meetings.id })
      : await tx.insert(schema.meetings).values({ userId: user.id, ...values }).returning({ id: schema.meetings.id });
    await logAction(tx, { userId: user.id, actor: "user", action: "meeting.transcript", summary: `Added a transcript for ${values.title} (${lines.length} lines)`, objectType: "meeting", objectId: row!.id });
    return row!.id;
  });
  revalidatePath("/meetings");
  redirect(`/meetings/${id}`);
}

const lines = (v: FormDataEntryValue | null) => String(v ?? "").split("\n").map((l) => l.trim().replace(/^[-•*]\s*/, "")).filter(Boolean).slice(0, 50);

/** Her edits to the minutes. */
export async function editMinutes(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, async (tx) => {
    const [m] = await tx
      .update(schema.meetings)
      .set({ title: String(form.get("title") ?? "").trim().slice(0, 200) || "Meeting", summary: String(form.get("summary") ?? "").trim().slice(0, 4000), decisions: lines(form.get("decisions")), risks: lines(form.get("risks")) })
      .where(and(eq(schema.meetings.id, id), eq(schema.meetings.status, "ready")))
      .returning();
    if (m) await logAction(tx, { userId: user.id, actor: "user", action: "meeting.edited", summary: `Edited the minutes of ${m.title}`, objectType: "meeting", objectId: id });
  });
  revalidatePath(`/meetings/${id}`);
  redirect(`/meetings/${id}?saved=1`);
}

/** Try again after a failure. */
export async function retryMinutes(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, (tx) =>
    tx.update(schema.meetings).set({ status: "processing", aiAttempts: 0, lastError: null }).where(and(eq(schema.meetings.id, id), inArray(schema.meetings.status, ["failed", "ready"]))),
  );
  revalidatePath(`/meetings/${id}`);
  redirect(`/meetings/${id}`);
}

export async function deleteMeeting(form: FormData) {
  const user = await requireUser();
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, async (tx) => {
    const [m] = await tx.delete(schema.meetings).where(eq(schema.meetings.id, id)).returning();
    if (m) await logAction(tx, { userId: user.id, actor: "user", action: "meeting.deleted", summary: `Deleted the notes for ${m.title}` });
  });
  revalidatePath("/meetings");
  redirect("/meetings");
}

const meetingSettings = z.object({
  meetingJoin: z.enum(["off", "ask", "external", "all"]),
  meetingSkipWords: z.string().max(500).transform((s) => [...new Set(s.split(",").map((w) => w.trim()).filter(Boolean))].slice(0, 20)),
});

export async function saveMeetingSettings(form: FormData) {
  const user = await requireUser();
  const parsed = meetingSettings.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect("/settings?error=invalid");
  await withUser(appDb(), user.id, async (tx) => {
    await tx.update(schema.users).set(parsed.data).where(eq(schema.users.id, user.id));
    await logAction(tx, { userId: user.id, actor: "user", action: "settings.meetings", summary: `Meeting notes: ${parsed.data.meetingJoin}` });
  });
  revalidatePath("/", "layout");
  redirect("/settings?saved=1");
}
