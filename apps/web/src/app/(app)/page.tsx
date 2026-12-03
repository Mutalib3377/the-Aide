import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getToday } from "@/lib/queries";
import { fmtDay, fmtTime, greeting } from "@/lib/time";

export default async function TodayPage() {
  const user = await requireUser();
  const t = await getToday(user.id, user.timezone);
  const first = user.name?.split(" ")[0] ?? "";
  return (
    <>
      <header className="head" style={{ alignItems: "flex-end" }}>
        <div className="flex flex-col gap-1">
          <span className="xs">{fmtDay(new Date(), user.timezone)}</span>
          <h1>{greeting(user.timezone)}{first ? `, ${first}` : ""}</h1>
        </div>
        <span className="s">
          {t.schedule.length} meetings · {t.urgent.length} urgent · {t.needsReply.length} to reply · {t.oweCount} promises you owe
        </span>
      </header>

      {t.googleNeedsReconnect && (
        <section className="card" style={{ borderColor: "#FECACA", background: "#FEF2F2" }} role="alert">
          <h2>Google needs reconnecting</h2>
          <p className="s">Aide lost access to your Gmail and Calendar, so nothing new is coming in. This happens when access is revoked or your password changes.</p>
          <div><a className="btn-p" href="/api/auth/google?intent=connect">Reconnect Google</a></div>
        </section>
      )}

      {!t.googleConnected && !t.googleNeedsReconnect && (
        <section className="card" style={{ borderColor: "#C7D2FE", background: "#F5F5FF" }}>
          <h2>Connect Gmail and Calendar to get started</h2>
          <p className="s">Aide reads your email and schedule to sort your inbox, track promises and plan your day. Read-only for now; nothing is sent without you.</p>
          <div>
            <a className="btn-p" href="/api/auth/google?intent=connect">Connect Google</a>
          </div>
        </section>
      )}

      <div className="grid-cards">
        <section className="card">
          <div className="head">
            <h2>Needs you</h2>
            <Link className="btn-s" href="/approvals">{t.pending.length ? `Review ${t.pending.length}` : "Approvals"}</Link>
          </div>
          {t.pending.length === 0 ? (
            <p className="empty">All clear. Nothing needs your approval.</p>
          ) : (
            t.pending.map((a) => (
              <Link key={a.id} href={`/approvals#${a.id}`} className="item" style={{ textDecoration: "none", color: "inherit" }}>
                <span className="kind">{a.kind === "email_reply" ? "Reply draft" : a.kind === "email_new" ? "Email draft" : a.kind}</span>
                <span className="t">{a.title}</span>
                {a.detail && <span className="s">{a.detail}</span>}
              </Link>
            ))
          )}
        </section>

        <section className="card" style={{ gap: 4 }}>
          <div className="head" style={{ marginBottom: 6 }}>
            <h2>Today</h2>
            <Link className="btn-s" href="/calendar">Open calendar</Link>
          </div>
          {t.schedule.length === 0 ? (
            <p className="empty">{t.googleConnected ? "No meetings today." : "Your schedule appears here once Calendar is connected."}</p>
          ) : (
            t.schedule.map((e) => (
              <div key={e.id} className="flex gap-3.5 items-start py-2 border-b border-[#F1F1EC] last:border-0">
                <b className="text-[13px] text-zinc-700" style={{ flex: "0 0 48px" }}>{e.allDay ? "All day" : fmtTime(e.startsAt, user.timezone)}</b>
                <div className="flex flex-col gap-0.5 min-w-0">
                  <span className="text-sm font-medium">{e.title}</span>
                  <span className="xs">{e.attendees.length} {e.attendees.length === 1 ? "attendee" : "attendees"}{e.videoLink ? " · video call" : ""}</span>
                </div>
              </div>
            ))
          )}
        </section>

        <section className="card">
          <div className="head">
            <h2>Promises</h2>
            <Link className="btn-s" href="/promises">See all</Link>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="stat"><b>{t.oweCount}</b><span className="xs">You owe</span></div>
            <div className="stat"><b>{t.owedCount}</b><span className="xs">Owed to you</span></div>
          </div>
        </section>

        <section className="card">
          <div className="head">
            <h2>Urgent email</h2>
            <Link className="btn-s" href="/inbox">Open inbox</Link>
          </div>
          {t.urgent.length === 0 ? (
            <p className="empty">Nothing urgent.</p>
          ) : (
            t.urgent.map((m) => (
              <div key={m.id} className="item" style={{ gap: 4 }}>
                <span className="t">{m.fromName ?? m.fromAddress}</span>
                <span className="text-sm font-medium">{m.subject}</span>
                {m.triageReason && <span className="xs">Why: {m.triageReason}</span>}
              </div>
            ))
          )}
          {t.unsortedCount > 0 && <span className="xs">Aide is still sorting {t.unsortedCount} email{t.unsortedCount === 1 ? "" : "s"}.</span>}
        </section>

        <section className="card">
          <div className="head">
            <h2>Waiting for your reply</h2>
            <Link className="btn-s" href="/inbox?tab=needs_reply">See all</Link>
          </div>
          {t.needsReply.length === 0 ? (
            <p className="empty">No one is waiting on you.</p>
          ) : (
            t.needsReply.map((m) => (
              <div key={m.id} className="item" style={{ gap: 4 }}>
                <span className="t">{m.fromName ?? m.fromAddress}</span>
                <span className="text-sm font-medium">{m.subject}</span>
                {m.triageReason && <span className="xs">{m.triageReason}</span>}
              </div>
            ))
          )}
        </section>
      </div>
    </>
  );
}
