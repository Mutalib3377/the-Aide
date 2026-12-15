"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { decryptSecret, parseKey } from "@aide/core";
import { cookies } from "next/headers";
import { deleteAccount as deleteAll, logAction, schema, withUser } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env, isDemo } from "@/lib/env";
import { revokeToken } from "@/lib/google";
import { SESSION_COOKIE } from "@/lib/session";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const profileSchema = z.object({
  timezone: z.string().refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Unknown time zone"),
  briefTime: hhmm,
  quietFrom: hhmm,
  quietTo: hhmm,
  permissionPreset: z.enum(["cautious", "balanced", "handsoff"]),
  briefByEmail: z.literal("on").optional().transform((v) => v === "on"),
  reviewDay: z.enum(["0", "1", "2", "3", "4", "5", "6", "off"]).transform((v) => (v === "off" ? null : Number(v))),
  reviewTime: hhmm,
  workFrom: hhmm,
  workTo: hhmm,
}).refine((v) => v.workFrom < v.workTo, "Your working day ends before it starts");

export async function saveSettings(form: FormData) {
  const user = await requireUser();
  const parsed = profileSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect("/settings?error=invalid");
  await withUser(appDb(), user.id, async (tx) => {
    await tx.update(schema.users).set(parsed.data).where(eq(schema.users.id, user.id));
    await logAction(tx, {
      userId: user.id,
      actor: "user",
      action: "settings.updated",
      summary: `Updated settings (permissions: ${parsed.data.permissionPreset}, brief at ${parsed.data.briefTime})`,
    });
  });
  revalidatePath("/", "layout");
  redirect("/settings?saved=1");
}

export async function requestSync(form: FormData) {
  const user = await requireUser();
  if (isDemo()) redirect("/settings?error=demo");
  const id = z.string().uuid().parse(form.get("id"));
  await withUser(appDb(), user.id, (tx) =>
    tx.update(schema.connections).set({ syncRequestedAt: new Date() }).where(and(eq(schema.connections.id, id), eq(schema.connections.status, "active"))),
  );
  revalidatePath("/settings");
  redirect("/settings?sync=1");
}

export async function disconnectGoogle(form: FormData) {
  const user = await requireUser();
  if (isDemo()) redirect("/settings?error=demo");
  const id = z.string().uuid().parse(form.get("id"));
  const key = parseKey(env().TOKEN_ENCRYPTION_KEY);
  await withUser(appDb(), user.id, async (tx) => {
    const [conn] = await tx.select().from(schema.connections).where(and(eq(schema.connections.id, id), eq(schema.connections.provider, "google")));
    if (!conn) return;
    const token = conn.refreshTokenEnc ?? conn.accessTokenEnc;
    if (token) {
      try {
        await revokeToken(decryptSecret(token, key));
      } catch (err) {
        console.error("Google revoke failed; removing tokens anyway", err);
      }
    }
    await tx
      .update(schema.connections)
      .set({ status: "revoked", accessTokenEnc: null, refreshTokenEnc: null, expiresAt: null })
      .where(eq(schema.connections.id, id));
    await logAction(tx, { userId: user.id, actor: "user", action: "connection.google.revoked", summary: `Disconnected Google (${conn.accountEmail})` });
  });
  revalidatePath("/", "layout");
  redirect("/settings?disconnected=1");
}

/**
 * Deletes her account and everything Lunga stored. Google access is revoked first, so Lunga can't read
 * her mail even if deletion were interrupted. She must type DELETE to confirm.
 */
export async function deleteAccount(form: FormData) {
  const user = await requireUser();
  if (isDemo()) redirect("/settings?error=demo");
  if (form.get("confirm") !== "DELETE") redirect("/settings?error=confirm");
  const key = parseKey(env().TOKEN_ENCRYPTION_KEY);
  const conns = await withUser(appDb(), user.id, (tx) => tx.select().from(schema.connections));
  for (const c of conns) {
    const token = c.refreshTokenEnc ?? c.accessTokenEnc;
    if (!token) continue;
    try {
      await revokeToken(decryptSecret(token, key));
    } catch (err) {
      console.error("Google revoke failed during account deletion; deleting anyway", err);
    }
  }
  await deleteAll(appDb(), user.id);
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login?deleted=1");
}
