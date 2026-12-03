import Link from "next/link";
import type { EmailPayload } from "@aide/ai";
import { GMAIL_SEND_SCOPE } from "@aide/sync";
import { requireUser } from "@/lib/auth";
import { getConnections, getPendingApprovals, getRecentDecisions } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";
import { approveEmail, declineApproval } from "./actions";

export default async function ApprovalsPage({ searchParams }: { searchParams: Promise<{ sent?: string; declined?: string; error?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const [pending, recent, conns] = await Promise.all([getPendingApprovals(user.id), getRecentDecisions(user.id), getConnections(user.id)]);
  const google = conns.find((c) => c.status === "active");
  const broken = !google && conns.some((c) => c.provider === "google" && c.status === "error");
  const canSend = Boolean(google?.scopes.includes(GMAIL_SEND_SCOPE));
  const notice = q.sent ? { text: "Sent.", bad: false } : q.declined ? { text: "Declined. Aide won’t draft that one again.", bad: false } : q.error ? { text: q.error, bad: true } : null;

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Approvals</h1>
        <p className="s text-sm">Everything Aide wants to send waits here. Edit anything, then send or decline. Nothing goes out without you.</p>
      </div>
      {notice && (
        <p role="status" className="s" style={{ background: notice.bad ? "#FEF2F2" : "#F0FDF4", color: notice.bad ? "#991B1B" : "#166534", padding: "10px 12px", borderRadius: 8 }}>
          {notice.text}
        </p>
      )}
      {pending.length > 0 && !canSend && (
        <section className="card" style={{ borderColor: "#C7D2FE", background: "#F5F5FF" }}>
          <h2>One step before Aide can send</h2>
          <p className="s">
            {google
              ? "Google hasn’t given Aide permission to send email yet. You’ll still approve each email here first."
              : broken
                ? "Aide lost access to your Google account. Reconnect it, with permission to send, and your drafts will be ready to go."
                : "Connect your Google account, with permission to send, first."}
          </p>
          <div><a className="btn-p" href="/api/auth/google?intent=send">{google ? "Allow sending" : broken ? "Reconnect Google" : "Connect Google"}</a></div>
        </section>
      )}

      {pending.length === 0 ? (
        <section className="card"><p className="empty">Nothing waiting. Aide drafts replies to urgent and waiting email here, and anything you ask for in <Link href="/chat">chat</Link>.</p></section>
      ) : (
        pending.map((a) => {
          const p = a.payload as unknown as Partial<EmailPayload>;
          if (a.action !== "send_email" || !Array.isArray(p.to) || typeof p.body !== "string") {
            // Not an email draft (or an old one without its text): it can only be declined.
            return (
              <form key={a.id} id={a.id} action={declineApproval} className="card" style={{ gap: 8 }}>
                <input type="hidden" name="id" value={a.id} />
                <h2>{a.title}</h2>
                {a.detail && <p className="s">{a.detail}</p>}
                <div><button className="btn-s" type="submit">Dismiss</button></div>
              </form>
            );
          }
          const error = (a.result as { error?: string } | null)?.error;
          return (
            <form key={a.id} id={a.id} action={approveEmail} className="card" style={{ gap: 10, scrollMarginTop: 20 }}>
              <input type="hidden" name="id" value={a.id} />
              <div className="head">
                <div className="flex flex-col gap-0.5">
                  <span className="kind">{a.kind === "email_reply" ? "Reply draft" : "Email draft"} · {fmtDateTime(a.createdAt, user.timezone)}</span>
                  <h2>{a.title}</h2>
                </div>
              </div>
              {a.detail && <p className="s" style={a.detail.startsWith("New recipient") ? { color: "#991B1B", fontWeight: 600 } : a.detail.startsWith("Needs you") ? { color: "#92400E", fontWeight: 600 } : undefined}>{a.detail}</p>}
              {error && <p role="alert" className="s" style={{ background: "#FEF2F2", color: "#991B1B", padding: "8px 10px", borderRadius: 8 }}>Last try didn’t send: {error}</p>}
              <div className="grid gap-2" style={{ gridTemplateColumns: "60px 1fr", alignItems: "center" }}>
                <label className="xs" htmlFor={`to-${a.id}`}>To</label>
                <input id={`to-${a.id}`} className="field" name="to" defaultValue={p.to.join(", ")} required />
                <label className="xs" htmlFor={`cc-${a.id}`}>Cc</label>
                <input id={`cc-${a.id}`} className="field" name="cc" defaultValue={(p.cc ?? []).join(", ")} />
                <label className="xs" htmlFor={`subject-${a.id}`}>Subject</label>
                <input id={`subject-${a.id}`} className="field" name="subject" defaultValue={p.subject ?? ""} required />
              </div>
              <textarea className="field" name="body" defaultValue={p.body} rows={Math.min(16, Math.max(6, p.body.split("\n").length + 2))} aria-label="Email text" required style={{ resize: "vertical" }} />
              <div className="flex gap-2 flex-wrap">
                <button className="btn-p" type="submit" disabled={!canSend}>Send</button>
                <button className="btn-s" type="submit" formAction={declineApproval} formNoValidate>Decline</button>
              </div>
            </form>
          );
        })
      )}

      {recent.length > 0 && (
        <section className="card" style={{ gap: 4 }}>
          <h2>Recently decided</h2>
          {recent.map((a) => (
            <div key={a.id} className="flex gap-2 items-baseline py-1">
              <span className="pill" style={{ background: a.status === "executed" ? "#DCFCE7" : "#F4F4F5", color: a.status === "executed" ? "#166534" : "#52525B", padding: "2px 8px", fontWeight: 500 }}>{a.status === "executed" ? "Sent" : "Declined"}</span>
              <span className="text-sm">{a.title}</span>
              {a.decidedAt && <span className="xs">{fmtDateTime(a.decidedAt, user.timezone)}</span>}
            </div>
          ))}
        </section>
      )}
    </>
  );
}
