import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { EmailPayload } from "@aide/ai";
import { GMAIL_SEND_SCOPE } from "@aide/sync";
import { requireUser } from "@/lib/auth";
import { isDemo } from "@/lib/env";
import {
  getConnections,
  getPendingApprovals,
  getRecentDecisions,
} from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";
import { approveEmail, declineApproval } from "./actions";

export default async function ApprovalsPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string; declined?: string; error?: string }>;
}) {
  const user = await requireUser();
  const q = await searchParams;
  const [pending, recent, conns] = await Promise.all([
    getPendingApprovals(user.id),
    getRecentDecisions(user.id),
    getConnections(user.id),
  ]);
  const google = conns.find((c) => c.status === "active");
  const broken =
    !google &&
    conns.some((c) => c.provider === "google" && c.status === "error");
  const canSend = Boolean(google?.scopes.includes(GMAIL_SEND_SCOPE));
  const notice = q.sent
    ? { text: isDemo() ? "Sent (in the demo it’s only marked as sent: no real email left Lunga)." : "Sent.", bad: false }
    : q.declined
      ? { text: "Declined. Lunga won’t draft that one again.", bad: false }
      : q.error
        ? { text: q.error, bad: true }
        : null;

  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Approvals</h1>
        <p>Nothing goes out until you send it. Edit anything first.</p>
      </header>

      {notice && (
        <p
          role="status"
          className={notice.bad ? "notice notice-bad" : "notice notice-good"}
        >
          <span className="notice-text">{notice.text}</span>
        </p>
      )}

      {pending.length > 0 && !canSend && (
        <div className="notice">
          <span className="notice-text">
            {google
              ? "Google hasn’t let Lunga send email yet. You’ll still approve each one here."
              : broken
                ? "Lunga lost access to Google. Reconnect to send these."
                : "Connect Google so Lunga can send these."}
          </span>
          <a className="btn-p btn-sm" href="/api/auth/google?intent=send">
            {google ? "Allow sending" : broken ? "Reconnect" : "Connect"}
          </a>
        </div>
      )}

      {pending.length === 0 ? (
        <section className="card">
          <p className="empty">
            You’re all caught up. Drafts Lunga writes, or ones you ask for in{" "}
            <Link href="/chat">Ask Lunga</Link>, wait here.
          </p>
        </section>
      ) : (
        <div className="flex flex-col gap-2.5">
          {pending.map((a, idx) => {
            const p = a.payload as unknown as Partial<EmailPayload>;
            if (
              a.action !== "send_email" ||
              !Array.isArray(p.to) ||
              typeof p.body !== "string"
            ) {
              return (
                <form
                  key={a.id}
                  id={a.id}
                  action={declineApproval}
                  className="card"
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    padding: "18px 24px",
                  }}
                >
                  <input type="hidden" name="id" value={a.id} />
                  <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                    <span className="t truncate">{a.title}</span>
                    {a.detail && (
                      <span className="xs truncate">{a.detail}</span>
                    )}
                  </div>
                  <button className="btn-g btn-sm" type="submit">
                    Dismiss
                  </button>
                </form>
              );
            }
            const error = (a.result as { error?: string } | null)?.error;
            const flag = a.detail?.startsWith("New recipient")
              ? "text-danger"
              : a.detail?.startsWith("Needs you")
                ? "text-warn"
                : "";
            return (
              <details
                key={a.id}
                id={a.id}
                className="card draft"
                open={idx === 0}
                style={{ scrollMarginTop: 20 }}
              >
                <summary>
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <span className="t truncate">{a.title}</span>
                    <span className={`xs truncate ${flag}`}>
                      {a.detail ??
                        `${a.kind === "email_reply" ? "Reply" : "New email"} · ${fmtDateTime(a.createdAt, user.timezone)}`}
                    </span>
                  </div>
                  <ChevronRight size={18} className="chev" aria-hidden />
                </summary>
                <form action={approveEmail}>
                  <input type="hidden" name="id" value={a.id} />
                  {error && (
                    <p role="alert" className="notice notice-bad">
                      <span className="notice-text">
                        Last try didn’t send: {error}
                      </span>
                    </p>
                  )}
                  <div className="compose">
                    <label htmlFor={`to-${a.id}`}>To</label>
                    <input
                      id={`to-${a.id}`}
                      name="to"
                      defaultValue={p.to.join(", ")}
                      required
                    />
                    <label htmlFor={`cc-${a.id}`}>Cc</label>
                    <input
                      id={`cc-${a.id}`}
                      name="cc"
                      defaultValue={(p.cc ?? []).join(", ")}
                    />
                    <label htmlFor={`subject-${a.id}`}>Subject</label>
                    <input
                      id={`subject-${a.id}`}
                      name="subject"
                      defaultValue={p.subject ?? ""}
                      required
                    />
                    <textarea
                      name="body"
                      defaultValue={p.body}
                      rows={Math.min(
                        14,
                        Math.max(5, p.body.split("\n").length + 1),
                      )}
                      aria-label="Email text"
                      required
                    />
                  </div>
                  <div className="flex gap-2 flex-wrap">
                    <button className="btn-p" type="submit" disabled={!canSend}>
                      Send
                    </button>
                    <button
                      className="btn-g"
                      type="submit"
                      formAction={declineApproval}
                      formNoValidate
                    >
                      Decline
                    </button>
                  </div>
                </form>
              </details>
            );
          })}
        </div>
      )}

      {recent.length > 0 && (
        <details className="card card-tight">
          <summary className="section-title" style={{ padding: "14px 0" }}>
            Recently decided <span className="xs">· {recent.length}</span>
          </summary>
          {recent.map((a) => (
            <div key={a.id} className="row">
              <span
                className={a.status === "executed" ? "chip chip-green" : "chip"}
              >
                {a.status === "executed" ? "Sent" : "Declined"}
              </span>
              <span className="text-sm truncate flex-1">{a.title}</span>
              {a.decidedAt && (
                <span className="xs">
                  {fmtDateTime(a.decidedAt, user.timezone)}
                </span>
              )}
            </div>
          ))}
        </details>
      )}
    </div>
  );
}
