"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { createClaudeLlm, fileCard, imageType, keepReceipt, readSnap, setSnapStatus, SNAP_MAX_BYTES, snapToBill, snapToPromises, type SnapTodo } from "@aide/ai";
import { logAction, schema, withUser, type Snap, type Tx, type User } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";
import { report } from "@/lib/monitor";
import { createRateLimiter } from "@/lib/rate-limit";

/** Each photo is one call to the strongest model: cap how fast one account can send them. */
const g = globalThis as unknown as { __aideSnapLimit?: ReturnType<typeof createRateLimiter> };
const limiter = (g.__aideSnapLimit ??= createRateLimiter({ limit: 20, windowMs: 10 * 60_000 }));

const uuid = z.string().uuid();
const msg = (e: unknown, fallback: string) => encodeURIComponent(e instanceof Error ? e.message : fallback);

/** Reads a photo she took. Returns the new snap's id, or a message to show her. */
export async function uploadSnap(form: FormData): Promise<{ id: string } | { error: string }> {
  const user = await requireUser();
  const key = env().ANTHROPIC_API_KEY;
  if (!key) return { error: "Aide needs its Anthropic key to read photos. Add ANTHROPIC_API_KEY to .env." };
  const wait = limiter.take(user.id);
  if (wait) return { error: `That's a lot of photos at once. Try again in ${Math.ceil(wait / 60)} minute${wait > 60 ? "s" : ""}.` };
  const file = form.get("photo");
  if (!(file instanceof Blob) || !file.size) return { error: "No photo came through. Try again." };
  if (file.size > SNAP_MAX_BYTES) return { error: "That photo is too big. Try a smaller one." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mediaType = imageType(bytes);
  if (!mediaType) return { error: "That isn’t a photo Aide can read. Use a JPEG, PNG or WebP picture." };
  try {
    const snap = await readSnap(user, { mediaType, data: Buffer.from(bytes).toString("base64") }, { appDb: appDb(), llm: createClaudeLlm({ apiKey: key }) });
    revalidatePath("/snaps");
    return { id: snap.id };
  } catch (e) {
    const text = e instanceof Error ? e.message : "";
    // Our own messages are plain sentences; anything else (network, API) gets a general one.
    if (/^(Aide couldn't|That photo|.*Try again with more light)/.test(text)) return { error: text };
    report("snap", e, { userId: user.id });
    return { error: "Aide couldn’t read that photo just now. Try again in a minute." };
  }
}

/** Runs `fn` on her snap (or does nothing if it isn't hers), then goes back to it with a message. */
async function onSnap(form: FormData, fn: (tx: Tx, user: User, snap: Snap) => Promise<unknown>, done: string) {
  const user = await requireUser();
  const id = uuid.parse(form.get("id"));
  let error: string | null = null;
  try {
    await withUser(appDb(), user.id, async (tx) => {
      const [snap] = await tx.select().from(schema.snaps).where(and(eq(schema.snaps.id, id), eq(schema.snaps.userId, user.id)));
      if (snap) await fn(tx, user, snap);
    });
  } catch (e) {
    error = msg(e, "Couldn't save that");
  }
  revalidatePath("/snaps", "layout");
  revalidatePath("/", "layout");
  redirect(error ? `/snaps/${id}?error=${error}` : `/snaps/${id}?done=${encodeURIComponent(done)}`);
}

const f = (form: FormData, k: string) => String(form.get(k) ?? "").trim();

export async function fileSnapCard(form: FormData) {
  await onSnap(form, (tx, user, snap) => fileCard(tx, user, snap, { name: f(form, "name"), email: f(form, "email") || null, phone: f(form, "phone") || null, role: f(form, "role") || null, note: f(form, "note") || null }), "Saved to People.");
}

export async function keepSnapReceipt(form: FormData) {
  const tripId = uuid.optional().catch(undefined).parse(f(form, "tripId") || undefined) ?? null;
  await onSnap(form, (tx, user, snap) => keepReceipt(tx, user, snap, { merchant: f(form, "merchant"), amount: f(form, "amount") || null, currency: f(form, "currency") || null, day: f(form, "day") || null, tripId }), tripId ? "Kept with your trip." : "Receipt kept.");
}

export async function snapBill(form: FormData) {
  await onSnap(form, (tx, user, snap) => snapToBill(tx, user, snap, { name: f(form, "name"), amount: f(form, "amount") || null, currency: f(form, "currency") || null, dueDay: f(form, "dueDay") || null }), "Added to Bills.");
}

export async function snapTodos(form: FormData) {
  const todos: SnapTodo[] = [];
  for (let i = 0; i < 30; i++) {
    if (!form.has(`text${i}`)) break;
    if (form.get(`on${i}`) !== "1") continue;
    todos.push({ text: f(form, `text${i}`), dueDay: f(form, `due${i}`) || null, mine: form.get(`mine${i}`) !== "0" });
  }
  await onSnap(form, (tx, user, snap) => snapToPromises(tx, user, snap, todos), todos.length === 1 ? "Added to Promises." : `${todos.length} added to Promises.`);
}

/** Keep as it is, not needed (hidden), bring back, or delete. */
export async function snapStatus(form: FormData) {
  const op = z.enum(["filed", "dismissed", "new", "delete"]).parse(form.get("op"));
  if (op === "delete") {
    const user = await requireUser();
    const id = uuid.parse(form.get("id"));
    await withUser(appDb(), user.id, async (tx) => {
      const [s] = await tx.delete(schema.snaps).where(and(eq(schema.snaps.id, id), eq(schema.snaps.userId, user.id))).returning({ title: schema.snaps.title });
      if (s) await logAction(tx, { userId: user.id, actor: "user", action: "snap.deleted", summary: `Deleted the photo note: ${s.title}.`, objectType: "snap", objectId: id });
    });
    revalidatePath("/snaps", "layout");
    redirect("/snaps");
  }
  await onSnap(form, (tx, _u, snap) => setSnapStatus(tx, snap, op), op === "filed" ? "Kept. Ask Aide can find it any time." : op === "dismissed" ? "Hidden." : "Brought back.");
}
