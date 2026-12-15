import { and, eq } from "drizzle-orm";
import { decide, type Preset } from "@aide/core";
import { logAction, schema, withUser, type Db, type Tx } from "@aide/db";
import { assertAddresses, sendGmail, type OutgoingEmail, type SendDeps } from "@aide/sync";

/** What a pending email approval carries. Shown to her, editable, then sent as is. */
export type EmailPayload = OutgoingEmail & {
  /** Our id of the email being answered, if any. */
  messageId?: string | null;
};

export type ProposeEmail = {
  kind: "email_reply" | "email_new";
  title: string;
  detail?: string | null;
  email: EmailPayload;
  sourceId?: string | null;
  /** Why Lunga is proposing it, for the activity log. */
  reason: string;
  actor?: "aide" | "user";
};

/**
 * Puts an email in her approval queue. Sending email is never automatic in
 * Phase 1: every preset answers "ask" for send_email, and this checks that.
 * Returns null if an approval for the same source already exists.
 */
export async function proposeEmail(tx: Tx, userId: string, preset: Preset, p: ProposeEmail): Promise<{ id: string } | null> {
  if (decide(preset, "send_email") === "never") throw new Error("Sending email is turned off.");
  assertAddresses([...p.email.to, ...(p.email.cc ?? [])]);
  const [row] = await tx
    .insert(schema.approvals)
    .values({
      userId,
      kind: p.kind,
      title: p.title.slice(0, 200),
      detail: p.detail ?? null,
      action: "send_email",
      payload: p.email as unknown as Record<string, unknown>,
      sourceId: p.sourceId ?? null,
    })
    .onConflictDoNothing()
    .returning({ id: schema.approvals.id });
  if (!row) return null;
  await logAction(tx, {
    userId,
    actor: p.actor ?? "aide",
    action: "approval.created",
    summary: `Drafted for your approval: ${p.title}`,
    reason: p.reason,
    objectType: "approval",
    objectId: row.id,
  });
  return row;
}

export type ApprovalOutcome = { ok: true; sentId: string } | { ok: false; error: string };

/**
 * She approved: claim the approval (so a double click can't send twice), apply her edits,
 * send, and record the result. The original email is then marked handled.
 */
export async function approveAndSend(
  userId: string,
  approvalId: string,
  edits: Partial<Pick<EmailPayload, "to" | "cc" | "subject" | "body">>,
  deps: SendDeps & { appDb: Db },
): Promise<ApprovalOutcome> {
  const claimed = await withUser(deps.appDb, userId, async (tx) => {
    const [a] = await tx
      .update(schema.approvals)
      .set({ status: "approved", decidedAt: new Date() })
      .where(and(eq(schema.approvals.id, approvalId), eq(schema.approvals.status, "pending"), eq(schema.approvals.action, "send_email")))
      .returning();
    if (!a) return null;
    const email = { ...(a.payload as unknown as EmailPayload), ...Object.fromEntries(Object.entries(edits).filter(([, v]) => v !== undefined)) } as EmailPayload;
    await tx.update(schema.approvals).set({ payload: email as unknown as Record<string, unknown> }).where(eq(schema.approvals.id, a.id));
    return { approval: a, email };
  });
  if (!claimed) return { ok: false, error: "This was already handled." };
  const { approval, email } = claimed;

  try {
    const sent = await sendGmail(userId, email, deps);
    await withUser(deps.appDb, userId, async (tx) => {
      await tx.update(schema.approvals).set({ status: "executed", executedAt: new Date(), result: { gmailId: sent.id, threadId: sent.threadId } }).where(eq(schema.approvals.id, approval.id));
      if (email.messageId) {
        await tx.update(schema.messages).set({ triage: "handled", triageReason: "You replied through Lunga." }).where(eq(schema.messages.id, email.messageId));
      }
      await logAction(tx, {
        userId,
        actor: "aide",
        action: "email.sent",
        summary: `Sent "${email.subject}" to ${email.to.join(", ")}`,
        reason: "You approved it.",
        objectType: "approval",
        objectId: approval.id,
      });
    });
    return { ok: true, sentId: sent.id };
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    await withUser(deps.appDb, userId, async (tx) => {
      // Back to pending so she can fix the problem (for example grant send permission) and try again.
      await tx.update(schema.approvals).set({ status: "pending", decidedAt: null, result: { error } }).where(eq(schema.approvals.id, approval.id));
      await logAction(tx, { userId, actor: "system", action: "email.send_failed", summary: `Could not send "${email.subject}": ${error}`, objectType: "approval", objectId: approval.id });
    });
    return { ok: false, error };
  }
}

export async function rejectApproval(tx: Tx, userId: string, approvalId: string): Promise<boolean> {
  const [a] = await tx
    .update(schema.approvals)
    .set({ status: "rejected", decidedAt: new Date() })
    .where(and(eq(schema.approvals.id, approvalId), eq(schema.approvals.status, "pending")))
    .returning();
  if (!a) return false;
  await logAction(tx, { userId, actor: "user", action: "approval.rejected", summary: `Declined: ${a.title}`, objectType: "approval", objectId: a.id });
  return true;
}
