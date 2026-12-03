import Link from "next/link";
import { ArrowRight, CircleAlert, Video } from "lucide-react";
import { localDay, type BriefData, type BriefSummary } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getActiveReminders, getBrief, getToday } from "@/lib/queries";
import { env } from "@/lib/env";
import { fmtDay, fmtTime, greeting } from "@/lib/time";
import { actOnReminder, draftFollowUp } from "./reminders/actions";

const KIND: Record<string, string> = { promise_due: "You promised", promise_owed: "Owed to you", follow_up: "No reply yet", keep_in_touch: "Keep in touch" };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function TodayPage() {
  const user = await requireUser();
  const [t, brief, reminders] = await Promise.all([getToday(user.id, user.timezone), getBrief(user.id, localDay(new Date(), user.timezone)), getActiveReminders(user.id)]);
  const canDraft = !!env().ANTHROPIC_API_KEY;
  const first = user.name?.split(" ")[0] ?? "";
  const now = new Date();

  const parts = [
    t.schedule.length ? plural(t.schedule.length, "meeting") : null,
    t.pending.length ? `${plural(t.pending.length, "draft")} to approve` : null,
    t.needsReplyCount ? `${plural(t.needsReplyCount, "person", "people")} waiting on you` : null,
  ].filter(Boolean);
  const summary = parts.length ? `${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "A clear day. Nothing needs you right now.";

  return (
    <div className="page">
      <header className="page-head">
        <span className="eyebrow">{fmtDay(now, user.timezone)}</span>
        <h1>{greeting(user.timezone)}{first ? `, ${first}` : ""}</h1>
        <p>{summary}</p>
      </header>

      {t.googleNeedsReconnect && (
        <div className="notice notice-bad" role="alert">
          <CircleAlert aria-hidden />
          <span className="notice-text">Aide lost access to Gmail and Calendar, so nothing new is coming in.</span>
          <a className="btn-p btn-sm" href="/api/auth/google?intent=connect">Reconnect</a>
        </div>
      )}
      {!t.googleConnected && !t.googleNeedsReconnect && (
        <div className="notice">
          <span className="notice-text"><b className="font-medium">Connect Gmail and Calendar to begin.</b> <span className="s">Aide reads them to plan your day. Nothing is sent without you.</span></span>
          <a className="btn-p btn-sm" href="/api/auth/google?intent=connect">Connect Google</a>
        </div>
      )}

      <Brief brief={brief} briefTime={user.briefTime} />

      <section className="stats" aria-label="At a glance">
        <Link href="/approvals" className="stat"><b>{t.pending.length}</b><span>To approve</span></Link>
        <Link href="/inbox?tab=urgent" className="stat"><b>{t.urgentCount}</b><span>Urgent emails</span></Link>
        <Link href="/inbox?tab=needs_reply" className="stat"><b>{t.needsReplyCount}</b><span>Waiting on you</span></Link>
        <Link href="/promises" className="stat"><b>{t.oweCount}</b><span>Promises you owe</span></Link>
      </section>

      <div className="grid-cards">
        <section className="card">
          <div className="head">
            <h2>Up next</h2>
            <Link className="btn-g btn-sm" href="/calendar">Calendar <ArrowRight aria-hidden /></Link>
          </div>
          {t.schedule.length === 0 ? (
            <p className="empty">{t.googleConnected ? "No meetings today." : "Your schedule appears once Calendar is connected."}</p>
          ) : (
            <div>
              {t.schedule.map((e) => {
                const past = !e.allDay && e.endsAt < now;
                return (
                  <div key={e.id} className="row" style={{ alignItems: "flex-start", gap: 16, flexWrap: "nowrap", opacity: past ? 0.45 : 1 }}>
                    <span className="text-[13.5px] font-medium tabular-nums" style={{ flex: "0 0 52px", color: "var(--ink-2)" }}>{e.allDay ? "All day" : fmtTime(e.startsAt, user.timezone)}</span>
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="t">{e.title}</span>
                      <span className="xs flex items-center gap-1.5">
                        {plural(e.attendees.length, "person", "people")}
                        {e.videoLink ? <><span aria-hidden>·</span><Video size={13} aria-hidden /> Video call</> : null}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card">
          <div className="head">
            <h2>Reminders</h2>
            {reminders.length > 0 && <span className="count count-on">{reminders.length}</span>}
          </div>
          {reminders.length === 0 ? (
            <p className="empty">Nothing to chase. Aide will remind you about promises, unanswered emails and people to keep in touch with.</p>
          ) : (
            <div>
              {reminders.slice(0, 4).map((r) => (
                <div key={r.id} className="item">
                  <span className="kind">{KIND[r.kind]}</span>
                  <span className="text-[14.5px] leading-snug">{r.text}</span>
                  <div className="flex flex-wrap items-center gap-1 -ml-2.5" style={{ marginTop: 2 }}>
                    {canDraft && r.kind !== "promise_due" && (
                      <form action={draftFollowUp} className="ml-2.5 mr-1">
                        <input type="hidden" name="id" value={r.id} />
                        <button className="btn-s btn-sm" type="submit">{r.kind === "keep_in_touch" ? "Draft a note" : "Draft follow-up"}</button>
                      </form>
                    )}
                    {(r.kind === "promise_due" || r.kind === "promise_owed") && <ReminderButton id={r.id} action="done" label="Done" />}
                    <ReminderButton id={r.id} action="snooze" label="Tomorrow" />
                    <ReminderButton id={r.id} action="dismiss" label="Dismiss" />
                  </div>
                </div>
              ))}
              {reminders.length > 4 && <p className="xs" style={{ paddingTop: 10 }}>{reminders.length - 4} more after these.</p>}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

function ReminderButton({ id, action, label }: { id: string; action: "done" | "snooze" | "dismiss"; label: string }) {
  return (
    <form action={actOnReminder}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <button className="btn-g btn-sm" type="submit">{label}</button>
    </form>
  );
}

function Brief({ brief, briefTime }: { brief: { data: unknown; summary: unknown } | null; briefTime: string }) {
  if (!brief) {
    return (
      <section className="card" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <span className="dot dot-grey" aria-hidden />
        <p className="s">Your morning brief arrives at {briefTime}. You can change the time in Settings.</p>
      </section>
    );
  }
  const d = brief.data as BriefData;
  const s = brief.summary as BriefSummary | null;
  return (
    <section className="card" style={{ padding: "26px 28px", gap: 18, background: "rgba(255,255,255,0.62)" }} aria-label="Morning brief">
      <span className="xs flex items-center gap-2 font-medium" style={{ color: "var(--green-ink)" }}><span className="dot" aria-hidden />Morning brief</span>
      {s ? (
        <>
          <p className="text-[22px] leading-[1.3] font-medium tracking-[-0.018em]" style={{ maxWidth: 760 }}>{s.headline}</p>
          {s.top_three.length > 0 && (
            <ol className="flex flex-col">
              {s.top_three.map((x, i) => (
                <li key={i} className="row" style={{ flexWrap: "nowrap", alignItems: "baseline", gap: 14 }}>
                  <span className="text-[13px] font-semibold tabular-nums" style={{ color: "var(--faint)", flex: "0 0 14px" }}>{i + 1}</span>
                  <span className="flex flex-col gap-0.5"><span className="t">{x.text}</span><span className="s">{x.why}</span></span>
                </li>
              ))}
            </ol>
          )}
          {s.meeting_prep.length > 0 && (
            <details>
              <summary className="s font-medium" style={{ color: "var(--ink-2)" }}>Before your meetings ({s.meeting_prep.length})</summary>
              <div className="flex flex-col gap-2" style={{ paddingTop: 10 }}>
                {s.meeting_prep.map((m, i) => <p key={i} className="s"><b className="font-medium" style={{ color: "var(--ink)" }}>{m.meeting}.</b> {m.note}</p>)}
              </div>
            </details>
          )}
        </>
      ) : (
        <ul className="flex flex-col">
          {d.meetings.map((m, i) => <li key={`m${i}`} className="row"><b className="font-medium tabular-nums" style={{ flex: "0 0 52px" }}>{m.allDay ? "All day" : m.start}</b>{m.title}</li>)}
          {d.oweToday.map((p, i) => <li key={`o${i}`} className="row">{p.overdue ? "Overdue" : "Due today"}: {p.text}</li>)}
          {d.owedOverdue.map((p, i) => <li key={`w${i}`} className="row">Still waiting on {p.person ?? "someone"}: {p.text}</li>)}
          {!d.meetings.length && !d.oweToday.length && !d.owedOverdue.length && <li className="s">A quiet day.</li>}
        </ul>
      )}
    </section>
  );
}
