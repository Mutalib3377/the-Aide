import Link from "next/link";
import { ArrowRight, ArrowUpRight, Bell, CalendarDays, Check, CircleAlert, Clock, Handshake, HeartHandshake, MailQuestion, Plus, Receipt, Repeat, TrendingUp, Cake, Package, Plane, Video, type LucideIcon } from "lucide-react";
import { addDays, isScheduled, localDay, localMinutes, type BriefData, type BriefSummary, type RoutineToday } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getActiveReminders, getBrief, getPromiseStats, getRoutines, getNextTrip, getParcelNews, getToday, getUnseenReview, getWeek } from "@/lib/queries";
import { RoutineControl, Streak } from "./routines/controls";
import { env } from "@/lib/env";
import { fmtTime, greeting } from "@/lib/time";
import { actOnReminder, draftFollowUp } from "./reminders/actions";
import { aiReady } from "@/lib/ai";

const KIND: Record<string, string> = { promise_due: "You promised", promise_owed: "Owed to you", follow_up: "No reply yet", keep_in_touch: "Keep in touch", routine: "Routine", bill: "Bill", date: "Coming up", trip: "Travel", delivery: "Delivery" };
const KIND_ICON: Record<string, LucideIcon> = { promise_due: Handshake, promise_owed: Handshake, follow_up: MailQuestion, keep_in_touch: HeartHandshake, routine: Repeat, bill: Receipt, date: Cake, trip: Plane, delivery: Package };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function TodayPage() {
  const user = await requireUser();
  const [t, brief, reminders] = await Promise.all([getToday(user.id, user.timezone), getBrief(user.id, localDay(new Date(), user.timezone)), getActiveReminders(user.id)]);
  const canDraft = aiReady();
  const first = user.name?.split(" ")[0] ?? "";
  const now = new Date();

  const parts = [
    t.schedule.length ? plural(t.schedule.length, "meeting") : null,
    t.pending.length ? `${plural(t.pending.length, "draft")} to approve` : null,
    t.needsReplyCount ? `${plural(t.needsReplyCount, "person", "people")} waiting on you` : null,
  ].filter(Boolean);
  const summary = parts.length ? `${parts.join(", ").replace(/, ([^,]*)$/, " and $1")}.` : "A clear day. Nothing needs you right now.";

  const today = localDay(now, user.timezone);
  const [week, stats, routines, review] = await Promise.all([getWeek(user.id, user.timezone), getPromiseStats(user.id), getRoutines(user.id, user.timezone, today), getUnseenReview(user.id, addDays(today, -2))]);
  const [trip, parcels] = await Promise.all([getNextTrip(user.id, user.timezone), getParcelNews(user.id, user.timezone)]);
  const evening = localMinutes(now, user.timezone) >= 18 * 60;
  const upcoming = t.schedule.filter((e) => e.allDay || e.endsAt >= now);
  const shownMeetings = (upcoming.length ? upcoming : t.schedule).slice(0, 3);

  return (
    <div className="page">
      <header className="page-head">
        <h1>{greeting(user.timezone)}{first ? `, ${first}` : ""}</h1>
        <p>{summary}</p>
      </header>

      {t.googleNeedsReconnect && (
        <div className="notice notice-bad" role="alert">
          <CircleAlert aria-hidden />
          <span className="notice-text">Lunga lost access to Gmail and Calendar, so nothing new is coming in.</span>
          <a className="btn-p btn-sm" href="/api/auth/google?intent=connect">Reconnect</a>
        </div>
      )}
      {!t.googleConnected && !t.googleNeedsReconnect && (
        <div className="notice">
          <span className="notice-text"><b className="font-medium">Connect Gmail and Calendar to begin.</b> <span className="s">Lunga reads them to plan your day. Nothing is sent without you.</span></span>
          <a className="btn-p btn-sm" href="/api/auth/google?intent=connect">Connect Google</a>
        </div>
      )}

      {review && (
        <Link href={`/review?week=${review.weekEnd}`} className="notice review-banner">
          <TrendingUp aria-hidden />
          <span className="notice-text"><b className="font-medium">Your weekly review is ready.</b> <span className="s">{(review.summary as { headline?: string } | null)?.headline ?? "How last week went and what’s coming up."}</span></span>
          <span className="btn-p btn-sm">Read it</span>
        </Link>
      )}

      {trip && (
        <Link href={`/trips/${trip.id}`} className="notice trip-banner">
          <Plane aria-hidden className="text-good" />
          <span className="notice-text"><b className="font-medium">{trip.title}, {trip.dates}</b> <span className="s">· {trip.when}{trip.next[0] ? `. ${trip.next[0]}.` : ""}</span></span>
          <span className="btn-s btn-sm">See the plan</span>
        </Link>
      )}

      {parcels.length > 0 && (
        <Link href="/deliveries" className="notice trip-banner">
          <Package aria-hidden className={parcels.some((p) => p.status === "Problem" || p.when?.endsWith("late")) ? "text-danger" : "text-good"} />
          <span className="notice-text">
            <b className="font-medium">{parcels.length === 1 ? parcels[0]!.what : `${parcels.length} deliveries need a look`}</b>{" "}
            <span className="s">· {parcels.length === 1 ? [parcels[0]!.status, parcels[0]!.when, parcels[0]!.note].filter(Boolean).join(", ").toLowerCase() : parcels.map((p) => `${p.what.split(" from ")[0]} (${p.status === "Problem" ? "problem" : p.when})`).join(", ")}</span>
          </span>
          <span className="btn-s btn-sm">Deliveries</span>
        </Link>
      )}

      <div className="bento bento-top">
        <TodayCard t={t} />
        <WeekCard week={week} />
        <PromiseCard {...stats} />
      </div>

      <div className="bento bento-mid">
        <Brief brief={brief} briefTime={user.briefTime} />
        <RoutinesCard routines={routines.filter((r) => isScheduled(r, today))} hasAny={routines.length > 0} day={today} evening={evening} />
      </div>

      <section className="flex flex-col gap-3.5" aria-label="Reminders">
          <div className="section-row">
            <h2>Reminders{reminders.length ? ` (${reminders.length})` : ""}</h2>
            {reminders.length > 2 && <Link href="/reminders">See all <ArrowRight aria-hidden /></Link>}
          </div>
          <div className="task-row">
            {reminders.slice(0, 2).map((r) => {
              const Icon = KIND_ICON[r.kind] ?? Bell;
              const canFinish = r.kind === "promise_due" || r.kind === "promise_owed" || r.kind === "routine" || r.kind === "bill" || (r.kind === "delivery" && !r.dedupeKey?.includes(":problem:"));
              return (
                <article key={r.id} className="task">
                  <div className="flex items-center justify-between">
                    <span className="task-icon"><Icon aria-hidden /></span>
                    <span className="kind">{KIND[r.kind]}</span>
                  </div>
                  <p>{r.text}</p>
                  <div className="task-foot">
                    <div className="flex items-center -ml-2.5">
                      {canDraft && (r.kind === "follow_up" || r.kind === "promise_owed" || r.kind === "keep_in_touch" || (r.kind === "date" && r.hasEmail)) ? (
                        <form action={draftFollowUp}>
                          <input type="hidden" name="id" value={r.id} />
                          <button className="btn-g btn-sm" type="submit">{r.kind === "date" ? "Draft a message" : "Draft"}</button>
                        </form>
                      ) : null}
                      <ReminderButton id={r.id} action={canFinish ? "snooze" : "dismiss"} label={canFinish ? "Tomorrow" : "Dismiss"} />
                    </div>
                    <form action={actOnReminder}>
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="action" value={canFinish ? "done" : "snooze"} />
                      <button className="done-btn" type="submit" aria-label={canFinish ? "Mark done" : "Remind me tomorrow"} title={canFinish ? "Done" : "Tomorrow"}>
                        {canFinish ? <Check aria-hidden /> : <Clock aria-hidden />}
                      </button>
                    </form>
                  </div>
                </article>
              );
            })}
            {reminders.length === 0 && (
              <article className="task">
                <span className="task-icon"><Check aria-hidden /></span>
                <p>Nothing to chase. Lunga reminds you about promises, unanswered emails and people to keep in touch with.</p>
              </article>
            )}
            <Link href="/chat" className="task-add"><Plus aria-hidden />Ask Lunga</Link>
          </div>
        </section>

      <section className="flex flex-col gap-3.5" aria-label="Up next">
        <div className="section-row">
          <h2>Up next</h2>
          <Link href="/calendar">Calendar <ArrowRight aria-hidden /></Link>
        </div>
        {shownMeetings.length === 0 ? (
          <section className="card card-white"><p className="empty">{t.googleConnected ? "No meetings today." : "Your schedule appears once Calendar is connected."}</p></section>
        ) : (
          <div className="meet-row">
            {shownMeetings.map((e) => (
              <Link key={e.id} href={`/calendar/${e.id}`} className={`meet ${!e.allDay && e.endsAt < now ? "meet-past" : ""}`}>
                <span className="meta tabular-nums">{e.allDay ? "All day" : `${fmtTime(e.startsAt, user.timezone)} – ${fmtTime(e.endsAt, user.timezone)}`}</span>
                <h3>{e.title}</h3>
                <span className="meta" style={{ marginTop: "auto" }}>
                  {e.joinDecision === "join" && <><i aria-hidden />Notes on<span aria-hidden>·</span></>}
                  {plural(e.attendees.length, "person", "people")}
                  {e.videoLink ? <><span aria-hidden>·</span><Video size={14} aria-hidden />Video</> : null}
                </span>
              </Link>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

type Today = Awaited<ReturnType<typeof getToday>>;

function RoutinesCard({ routines, hasAny, day, evening }: { routines: RoutineToday[]; hasAny: boolean; day: string; evening: boolean }) {
  const done = routines.filter((r) => r.done).length;
  const R = 22, C = 2 * Math.PI * R;
  return (
    <section className="card card-white" aria-label="Today's routine">
      <div className="card-head">
        <div className="flex flex-col">
          <h2>{evening && routines.length > done ? "Evening check-in" : "Today’s routine"}</h2>
          <span className="xs">{routines.length ? (done === routines.length ? "All done. Nice." : `${done} of ${routines.length} done`) : hasAny ? "Nothing scheduled today" : "Track the things you do every day"}</span>
        </div>
        {routines.length > 0 ? (
          <svg width="52" height="52" viewBox="0 0 52 52" aria-hidden style={{ transform: "rotate(-90deg)", flex: "none" }}>
            <circle cx="26" cy="26" r={R} fill="none" stroke="rgba(0,0,0,0.07)" strokeWidth="6" />
            <circle cx="26" cy="26" r={R} fill="none" stroke="#17603f" strokeWidth="6" strokeLinecap="round" strokeDasharray={`${(done / routines.length) * C} ${C}`} />
          </svg>
        ) : (
          <Link href="/routines" className="icon-btn" aria-label="Routines"><ArrowUpRight aria-hidden /></Link>
        )}
      </div>
      {routines.length === 0 ? (
        <Link href={hasAny ? "/routines" : "/routines?add=1"} className="task-add" style={{ minHeight: 120 }}><Plus aria-hidden />{hasAny ? "Open routines" : "Add your first routine"}</Link>
      ) : (
        <div className="flex flex-col">
          {routines.slice(0, 6).map((r) => (
            <div key={r.id} className="mini-routine">
              <div className="flex flex-col min-w-0 flex-1">
                <span className="flex items-center gap-2"><span className="t truncate">{r.name}</span><Streak n={r.streak} /></span>
                {r.remindAt && <span className="xs">{r.remindAt}</span>}
              </div>
              <RoutineControl r={r} day={day} back="/" compact />
            </div>
          ))}
          {routines.length > 6 && <Link href="/routines" className="xs" style={{ paddingTop: 6 }}>{routines.length - 6} more</Link>}
        </div>
      )}
    </section>
  );
}

function TodayCard({ t }: { t: Today }) {
  const total = t.pending.length + t.needsReplyCount;
  return (
    <section className="card card-forest" aria-label="Today">
      <div className="card-head">
        <h2>Needs you</h2>
        <Link href="/approvals" className="icon-btn" aria-label="Approvals"><ArrowUpRight aria-hidden /></Link>
      </div>
      <div className="big-row">
        <Link href="/approvals" className="big"><b>{t.pending.length}</b><span>Drafts to approve</span></Link>
        <span className="vr" aria-hidden />
        <Link href="/inbox?tab=needs_reply" className="big"><b>{t.needsReplyCount}</b><span>People waiting on you</span></Link>
      </div>
      <div className="bar" aria-hidden><i style={{ width: total ? `${Math.max(8, (t.pending.length / total) * 100)}%` : "0%" }} /></div>
      <div className="tiles">
        <Link href="/inbox?tab=urgent" className="tile tile-light"><CircleAlert aria-hidden /><b>{t.urgentCount}</b><span>Urgent</span></Link>
        <Link href="/calendar" className="tile"><CalendarDays aria-hidden /><b>{t.schedule.length}</b><span>Meetings</span></Link>
        <Link href="/promises" className="tile"><Handshake aria-hidden /><b>{t.oweCount}</b><span>You owe</span></Link>
      </div>
    </section>
  );
}

/** Smooth line through points (Catmull-Rom to Bézier). */
function smooth(pts: [number, number][]): string {
  if (!pts.length) return "";
  let d = `M${pts[0]![0]},${pts[0]![1]}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i - 1] ?? pts[i]!, p1 = pts[i]!, p2 = pts[i + 1]!, p3 = pts[i + 2] ?? p2;
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0]!.toFixed(1)},${c1[1]!.toFixed(1)} ${c2[0]!.toFixed(1)},${c2[1]!.toFixed(1)} ${p2[0]},${p2[1]!.toFixed(1)}`;
  }
  return d;
}

function WeekCard({ week }: { week: { day: string; total: number; needs: number }[] }) {
  const W = 300, H = 120, pad = 10;
  const max = Math.max(4, ...week.map((d) => d.total));
  const x = (i: number) => pad + (i * (W - pad * 2)) / 6;
  const y = (v: number) => H - pad - (v / max) * (H - pad * 2);
  const all = week.map((d, i) => [x(i), y(d.total)] as [number, number]);
  const needs = week.map((d, i) => [x(i), y(d.needs)] as [number, number]);
  const sum = week.reduce((a, d) => a + d.total, 0);
  const last = all[6]!;
  return (
    <section className="card card-white" aria-label="This week">
      <div className="card-head">
        <h2>This week</h2>
        <Link href="/inbox" className="icon-btn" aria-label="Inbox"><ArrowUpRight aria-hidden /></Link>
      </div>
      <div className="legend">
        <span><i style={{ background: "var(--forest-flat)" }} />Emails in</span>
        <span><i style={{ background: "#9fd4b4" }} />Needed you</span>
      </div>
      <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${sum} emails in the last 7 days`}>
        <defs>
          <linearGradient id="wk" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#17603f" stopOpacity="0.22" />
            <stop offset="1" stopColor="#17603f" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75].map((f) => <line key={f} x1={pad} x2={W - pad} y1={pad + f * (H - pad * 2)} y2={pad + f * (H - pad * 2)} stroke="rgba(0,0,0,0.06)" strokeDasharray="3 4" />)}
        <path d={`${smooth(all)} L${x(6)},${H - pad} L${x(0)},${H - pad} Z`} fill="url(#wk)" />
        <path d={smooth(needs)} fill="none" stroke="#9fd4b4" strokeWidth="2.5" strokeLinecap="round" />
        <path d={smooth(all)} fill="none" stroke="#17603f" strokeWidth="2.75" strokeLinecap="round" />
        <circle cx={last[0]} cy={last[1]} r="5.5" fill="#fff" stroke="#17603f" strokeWidth="2.75" />
      </svg>
      <div className="chart-days">
        {week.map((d, i) => (
          <span key={d.day} title={`${d.total} in, ${d.needs} needed you`}>
            <span className={i === 6 ? "on" : ""} style={{ display: "grid", placeItems: "center", height: 28 }}>
              {new Intl.DateTimeFormat("en-GB", { weekday: "narrow", timeZone: "UTC" }).format(new Date(`${d.day}T12:00:00Z`))}
            </span>
          </span>
        ))}
      </div>
    </section>
  );
}

function PromiseCard({ done, open, overdue }: { done: number; open: number; overdue: number }) {
  const total = done + open + overdue;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const R = 54, C = 2 * Math.PI * R;
  const seg = (n: number) => (total ? (n / total) * C : 0);
  return (
    <section className="card card-white" aria-label="Your promises">
      <div className="card-head">
        <h2>Promises</h2>
        <Link href="/promises" className="icon-btn" aria-label="Open promises"><ArrowUpRight aria-hidden /></Link>
      </div>
      <div className="flex items-center gap-5 flex-wrap">
        <div className="ring-wrap">
          <svg viewBox="0 0 132 132" width="132" height="132" aria-hidden style={{ transform: "rotate(-90deg)" }}>
            <circle cx="66" cy="66" r={R} fill="none" stroke="rgba(0,0,0,0.06)" strokeWidth="12" />
            {total > 0 && <>
              <circle cx="66" cy="66" r={R} fill="none" stroke="#17603f" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${seg(done)} ${C}`} />
              <circle cx="66" cy="66" r={R} fill="none" stroke="#9fd4b4" strokeWidth="12" strokeDasharray={`${seg(open)} ${C}`} strokeDashoffset={-seg(done)} />
              <circle cx="66" cy="66" r={R} fill="none" stroke="#e7a08f" strokeWidth="12" strokeDasharray={`${seg(overdue)} ${C}`} strokeDashoffset={-seg(done) - seg(open)} />
            </>}
          </svg>
          <div><b>{pct}%</b><span>kept</span></div>
        </div>
        <div className="legend-col">
          <span><i style={{ background: "#17603f" }} />Kept<b>{done}</b></span>
          <span><i style={{ background: "#9fd4b4" }} />Open<b>{open}</b></span>
          <span><i style={{ background: "#e7a08f" }} />Overdue<b>{overdue}</b></span>
        </div>
      </div>
      <p className="xs">Promises you made, last 30 days.</p>
    </section>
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
      <section className="card card-white" style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <span className="dot dot-grey" aria-hidden />
        <p className="s">Your morning brief arrives at {briefTime}. You can change the time in Settings.</p>
      </section>
    );
  }
  const d = brief.data as BriefData;
  const s = brief.summary as BriefSummary | null;
  return (
    <section className="card card-white" style={{ gap: 16 }} aria-label="Morning brief">
      <span className="xs flex items-center gap-2 font-medium" style={{ color: "var(--green-ink)" }}><span className="dot" aria-hidden />Morning brief</span>
      {s ? (
        <>
          <p className="text-[19px] leading-[1.35] font-medium tracking-[-0.015em]">{s.headline}</p>
          {s.top_three.length > 0 && (
            <ol className="flex flex-col">
              {s.top_three.map((x, i) => (
                <li key={i} className="check">
                  <span className={`box ${i === 0 ? "on" : ""}`} aria-hidden>{i + 1}</span>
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
