"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { addTrip, addTripItem, cleanTrip, cleanTripItem, createClaudeLlm, scanTrips, tripDates } from "@aide/ai";
import { logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";

const done = (path: string) => {
  revalidatePath("/trips", "layout");
  revalidatePath("/", "layout");
  redirect(path);
};
const msg = (e: unknown, fallback: string) => encodeURIComponent(e instanceof Error ? e.message : fallback);
const uuid = z.string().uuid();

/** Add a trip, or save changes to one. */
export async function saveTrip(form: FormData) {
  const user = await requireUser();
  const id = uuid.optional().catch(undefined).parse(form.get("id") || undefined);
  const f = (k: string) => String(form.get(k) ?? "");
  const back = id ? `/trips/${id}?edit=1&` : "/trips?add=1&";
  let input;
  try {
    input = cleanTrip({ title: f("title"), destination: f("destination"), timezone: f("timezone") || null, startDay: f("startDay"), endDay: f("endDay"), note: f("note") });
  } catch (e) {
    redirect(`${back}error=${msg(e, "Invalid trip")}`);
  }
  const saved = await withUser(appDb(), user.id, async (tx) => {
    if (!id) return (await addTrip(tx, user, input)).id;
    const [row] = await tx.update(schema.trips).set(input).where(and(eq(schema.trips.id, id), eq(schema.trips.userId, user.id))).returning({ id: schema.trips.id });
    if (row) await logAction(tx, { userId: user.id, actor: "user", action: "trip.updated", summary: `Updated ${input.title} (${tripDates(input)}).`, objectType: "trip", objectId: id });
    return row?.id ?? null;
  });
  done(saved ? `/trips/${saved}?saved=1` : "/trips");
}

const TRIP_OP = { cancelled: "Cancelled", planned: "Brought back", dismissed: "Removed" } as const;

/** Cancel the trip, bring it back, it isn't a trip (dismiss, so email won't bring it back), or delete. */
export async function tripAction(form: FormData) {
  const user = await requireUser();
  const { id, op } = z.object({ id: uuid, op: z.enum(["cancelled", "planned", "dismissed", "delete"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, async (tx) => {
    const where = and(eq(schema.trips.id, id), eq(schema.trips.userId, user.id));
    const [t] = await tx.select().from(schema.trips).where(where);
    if (!t) return;
    if (op === "delete") {
      await tx.delete(schema.trips).where(where);
    } else {
      await tx.update(schema.trips).set({ status: op }).where(where);
    }
    await logAction(tx, { userId: user.id, actor: "user", action: `trip.${op}`, summary: `${op === "delete" ? "Deleted" : TRIP_OP[op]}: ${t.title}.`, objectType: "trip", objectId: id });
  });
  done(op === "planned" ? `/trips/${id}` : "/trips");
}

/** Add a booking to a trip, or save changes to one. */
export async function saveTripItem(form: FormData) {
  const user = await requireUser();
  const tripId = uuid.parse(form.get("tripId"));
  const id = uuid.optional().catch(undefined).parse(form.get("id") || undefined);
  const f = (k: string) => String(form.get(k) ?? "");
  let input;
  try {
    input = cleanTripItem(
      { kind: f("kind"), title: f("title"), provider: f("provider"), reference: f("reference"), fromPlace: f("fromPlace"), toPlace: f("toPlace"), startDay: f("startDay"), startTime: f("startTime"), startTz: f("startTz"), endDay: f("endDay"), endTime: f("endTime"), endTz: f("endTz"), details: f("details") },
      user.timezone,
    );
  } catch (e) {
    redirect(`/trips/${tripId}?${id ? `item=${id}` : "book=1"}&error=${msg(e, "Invalid booking")}#booking`);
  }
  await withUser(appDb(), user.id, async (tx) => {
    const [trip] = await tx.select().from(schema.trips).where(and(eq(schema.trips.id, tripId), eq(schema.trips.userId, user.id)));
    if (!trip) return;
    if (!id) return void (await addTripItem(tx, user, trip, input));
    await tx.update(schema.tripItems).set(input).where(and(eq(schema.tripItems.id, id), eq(schema.tripItems.tripId, tripId)));
    await logAction(tx, { userId: user.id, actor: "user", action: "trip.item_updated", summary: `Updated ${input.title} on ${trip.title}.`, objectType: "trip", objectId: tripId });
  });
  done(`/trips/${tripId}?saved=1`);
}

/** Cancel a booking, bring it back, or delete it. */
export async function tripItemAction(form: FormData) {
  const user = await requireUser();
  const { id, tripId, op } = z.object({ id: uuid, tripId: uuid, op: z.enum(["cancel", "restore", "delete"]) }).parse(Object.fromEntries(form));
  await withUser(appDb(), user.id, async (tx) => {
    const where = and(eq(schema.tripItems.id, id), eq(schema.tripItems.tripId, tripId), eq(schema.tripItems.userId, user.id));
    if (op === "delete") await tx.delete(schema.tripItems).where(where);
    else await tx.update(schema.tripItems).set({ cancelled: op === "cancel" }).where(where);
  });
  done(`/trips/${tripId}`);
}

/** Looks through recent email for bookings now, instead of waiting for the worker. */
export async function checkEmailForTrips() {
  const user = await requireUser();
  const key = env().ANTHROPIC_API_KEY;
  if (!key) redirect(`/trips?error=${encodeURIComponent("Aide needs its Anthropic key to read email. Add ANTHROPIC_API_KEY to .env.")}`);
  let s;
  try {
    s = await scanTrips(user.id, { appDb: appDb(), llm: createClaudeLlm({ apiKey: key }), limit: 60 });
  } catch (e) {
    redirect(`/trips?error=${msg(e, "Couldn't check your email")}`);
  }
  const found = s.added + s.updated + s.cancelled;
  const note = !s.checked ? "No new travel emails to look at." : found ? `Looked at ${s.checked} emails: ${s.added} new bookings, ${s.updated} updated${s.cancelled ? `, ${s.cancelled} cancelled` : ""}.` : `Looked at ${s.checked} emails. No bookings found.`;
  done(`/trips?checked=${encodeURIComponent(note)}`);
}
