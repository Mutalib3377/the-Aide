import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { localDay, type BriefData, type BriefSummary } from "@aide/ai";
import { getActiveReminders, getBrief, getToday } from "@/lib/queries";
import { env } from "@/lib/env";
import { actOnReminder, draftFollowUp } from "./reminders/actions";
import { fmtDay, fmtTime, greeting } from "@/lib/time";

export default async function TodayPage() {
  const user = await requireUser();
  const [t, brief, reminders] = await Promise.all([getToday(user.id, user.timezone), getBrief(user.id, localDay(new Date(), user.timezone)), getActiveReminders(user.id)]);
  const canDraft = !!env().ANTHROPIC_API_KEY;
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

      <BriefCard brief={brief} briefTime={user.briefTime} />

      <div className="grid-cards">
        <section className="card">
          <div className="head">
            <h2>Reminders</h2>
            {reminders.length > 0 && <span className="pill">{reminders.length}</span>}
          </div>
          {reminders.length === 0 ? (
            <p className="empty">Nothing to chase right now. Aide reminds you about promises, unanswered emails and people you want to keep in touch with.</p>
          ) : (
            reminders.map((r) => (
              <div key={r.id} className="item" style={{ gap: 8 }}>
                <span className="kind">{KIND[r.kind]}</span>
                <span className="text-sm">{r.text}</span>
                <div className="flex flex-wrap gap-1.5">
                  {canDraft && r.kind !== "promise_due" && (
                    <form action={draftFollowUp}>
                      <input type="hidden" name="id" value={r.id} />
                      <button className="btn-p" type="submit">{r.kind === "keep_in_touch" ? "Draft a note" : "Draft a follow-up"}</button>
                    </form>
                  )}
                  {(r.kind === "promise_due" || r.kind === "promise_owed") && <ReminderButton id={r.id} action="done" label="Done" />}
                  <ReminderButton id={r.id} action="snooze" label="Tomorrow" />
                  <ReminderButton id={r.id} action="dismiss" label="Dismiss" />
                </div>
              </div>
            ))
          )}
        </section>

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

const KIND: Record<string, string> = { promise_due: "You promised", promise_owed: "Owed to you", follow_up: "No reply yet", keep_in_touch: "Keep in touch" };

function ReminderButton({ id, action, label }: { id: string; action: "done" | "snooze" | "dismiss"; label: string }) {
  return (
    <form action={actOnReminder}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <button className="btn-s" type="submit">{label}</button>
    </form>
  );
}

function BriefCard({ brief, briefTime }: { brief: { data: unknown; summary: unknown } | null; briefTime: string }) {
  if (!brief) {
    return (
      <section className="card" style={{ gap: 6 }}>
        <h2>Morning brief</h2>
        <p className="empty">Your brief arrives at {briefTime}. Change the time in Settings.</p>
      </section>
    );
  }
  const d = brief.data as BriefData;
  const s = brief.summary as BriefSummary | null;
  const facts = [
    d.meetings.length ? `${d.meetings.length} meeting${d.meetings.length === 1 ? "" : "s"}` : "No meetings",
    d.urgent.length ? `${d.urgent.length} urgent` : null,
    d.needsReplyCount ? `${d.needsReplyCount} waiting for a reply` : null,
    d.oweToday.length ? `${d.oweToday.length} promise${d.oweToday.length === 1 ? "" : "s"} due` : null,
    d.owedOverdue.length ? `${d.owedOverdue.length} owed to you and late` : null,
  ].filter(Boolean);
  return (
    <section className="card" style={{ borderColor: "#C7D2FE", background: "linear-gradient(180deg,#F5F5FF,#fff)", gap: 12 }}>
      <div className="head">
        <h2>Morning brief</h2>
        <span className="xs">{facts.join(" · ")}</span>
      </div>
      {s ? (
        <>
          <p className="text-[15px] font-medium">{s.headline}</p>
          {s.top_three.length > 0 && (
            <ol className="flex flex-col gap-2" style={{ paddingLeft: 18, listStyle: "decimal" }}>
              {s.top_three.map((x, i) => (
                <li key={i} className="text-sm"><b className="font-medium">{x.text}</b> <span className="s">· {x.why}</span></li>
              ))}
            </ol>
          )}
          {s.meeting_prep.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="xs">Before your meetings</span>
              {s.meeting_prep.map((m, i) => (
                <span key={i} className="text-sm"><b className="font-medium">{m.meeting}:</b> {m.note}</span>
              ))}
            </div>
          )}
        </>
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm">
          {d.meetings.map((m, i) => <li key={`m${i}`}><b className="font-medium">{m.allDay ? "All day" : m.start}</b> {m.title}{m.lastEmail ? <span className="s"> · last email: {m.lastEmail.subject}</span> : null}</li>)}
          {d.oweToday.map((p, i) => <li key={`o${i}`}>{p.overdue ? "Overdue" : "Due today"}: {p.text}</li>)}
          {d.owedOverdue.map((p, i) => <li key={`w${i}`}>Still waiting on {p.person ?? "someone"}: {p.text}</li>)}
          {facts.length === 1 && !d.meetings.length && <li className="s">A quiet day.</li>}
        </ul>
      )}
    </section>
  );
}
