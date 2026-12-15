import Link from "next/link";
import { CalendarDays, Check, CircleAlert, Handshake, Mail, Receipt, RefreshCw, Repeat, Sparkles, TrendingUp } from "lucide-react";
import { busiestDay, localDay, routineRate, type ReviewData, type ReviewSummary } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getReviews } from "@/lib/queries";
import { makeReviewNow } from "./actions";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const nice = (day: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", day: "numeric", month: "short" }) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { ...opts, timeZone: "UTC" });
const short = (day: string) => nice(day, { day: "numeric", month: "short" });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const { list, review } = await getReviews(user.id, q.week);
  const today = localDay(new Date(), user.timezone);
  const when = user.reviewDay === null ? null : `${DAYS[user.reviewDay]}s at ${user.reviewTime}`;

  if (!review || !review.data || !("from" in review.data)) {
    return (
      <div className="page page-narrow">
        <header className="page-head"><h1>Weekly review</h1><p>A look back at your week and ahead at the next one.</p></header>
        <section className="card card-white flex flex-col items-start gap-3" style={{ padding: 28 }}>
          <div className="mini-icon"><TrendingUp aria-hidden /></div>
          <h2 className="text-[19px] font-semibold tracking-tight">Your first review is on its way</h2>
          <p className="muted" style={{ maxWidth: 540 }}>
            {when ? `Lunga puts it together on ${when}` : "Weekly reviews are off (turn them on in Settings)"}: meetings and email, promises kept and slipping, how your routines went, bills paid and due, and what next week looks like.
          </p>
          <div className="flex gap-2 flex-wrap">
            <form action={makeReviewNow}><button className="btn-p" type="submit"><Sparkles aria-hidden />Make one now</button></form>
            <Link href="/settings" className="btn-s">Change the day</Link>
          </div>
        </section>
      </div>
    );
  }

  const d = review.data as unknown as ReviewData;
  const s = review.summary as unknown as ReviewSummary | null;
  const rate = routineRate(d);
  const busy = busiestDay(d);
  const maxHours = Math.max(1, ...d.ahead.days.map((x) => x.hours));
  const aheadMeetings = d.ahead.days.reduce((a, x) => a + x.meetings, 0);
  const isCurrent = review.weekEnd === list[0]?.weekEnd;

  return (
    <div className="page">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Your week</h1>
          <p>{nice(d.from)} to {nice(d.to)}{when ? ` · next review ${when.replace(/s at/, " at")}` : ""}</p>
        </div>
        {isCurrent && (
          <form action={makeReviewNow}><button className="btn-s btn-pill" type="submit"><RefreshCw aria-hidden />{review.weekEnd === today ? "Refresh" : "Make this week’s now"}</button></form>
        )}
      </header>

      {list.length > 1 && (
        <nav className="flex flex-wrap gap-1.5" aria-label="Past weeks">
          {list.map((w) => (
            <Link key={w.id} href={`/review?week=${w.weekEnd}`} className={`chip ${w.weekEnd === review.weekEnd ? "chip-on" : ""}`} aria-current={w.weekEnd === review.weekEnd ? "page" : undefined}>Week to {short(w.weekEnd)}</Link>
          ))}
        </nav>
      )}

      <section className="card card-forest review-hero" aria-label="Summary">
        <span className="review-kicker"><Sparkles aria-hidden />Weekly review</span>
        <p className="review-headline">{s?.headline ?? `${plural(d.meetings.count, "meeting")}, ${plural(d.promises.kept, "promise")} kept${rate !== null ? `, routines at ${rate}%` : ""}.`}</p>
        {s && (
          <div className="review-cols">
            <ReviewList title="Went well" icon={Check} items={s.wins} empty="A quiet week." />
            <ReviewList title="Needs attention" icon={CircleAlert} items={s.slipping} empty="Nothing slipped. Nice." />
            <ReviewList title="For next week" icon={TrendingUp} items={s.next_week} empty="Nothing planned yet." />
          </div>
        )}
      </section>

      <div className="stats">
        <Stat icon={CalendarDays} label="Meetings" value={d.meetings.count} sub={`${d.meetings.hours} h${d.meetings.withNotes ? ` · ${d.meetings.withNotes} with notes` : ""}`} />
        <Stat icon={Mail} label="Emails in" value={d.email.received} sub={`${d.email.neededYou} needed you · ${d.email.sent} sent`} />
        <Stat icon={Handshake} label="Promises kept" value={d.promises.kept} sub={d.promises.overdue.length ? `${d.promises.overdue.length} overdue` : "none overdue"} bad={d.promises.overdue.length > 0} />
        <Stat icon={Repeat} label="Routines" value={rate === null ? "–" : `${rate}%`} sub={rate === null ? "none set up" : "of the days you planned"} />
      </div>

      <div className="review-grid">
        <section className="card card-white">
          <div className="card-head"><h2>Routines</h2><Link href="/routines" className="xs">Open</Link></div>
          {d.routines.length === 0 ? (
            <p className="empty">No routines yet. <Link href="/routines?add=1">Add one</Link> to see how your week goes.</p>
          ) : (
            <div className="flex flex-col">
              {d.routines.map((r) => (
                <div key={r.name} className="review-row">
                  <span className="t flex-1 truncate">{r.name}</span>
                  <div className="week" aria-label={`${r.name}: ${r.done} of ${r.scheduled} days`}>
                    {r.days.map((x) => <span key={x.day} className={`wk ${!x.scheduled ? "off" : x.done ? "on" : ""}`}>{nice(x.day, { weekday: "narrow" })}</span>)}
                  </div>
                  <span className="xs review-num">{r.done}/{r.scheduled}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="card card-white">
          <div className="card-head"><h2>Promises</h2><Link href="/promises" className="xs">Open</Link></div>
          {d.promises.overdue.length > 0 && (
            <ul className="review-ul">
              {d.promises.overdue.map((p) => <li key={p.text} className="bad"><CircleAlert aria-hidden /><span>{p.text}{p.person ? ` (${p.person})` : ""} <span className="xs">· was due {short(p.due)}</span></span></li>)}
            </ul>
          )}
          {d.promises.keptList.length > 0 && (
            <ul className="review-ul">
              {d.promises.keptList.map((t) => <li key={t}><Check aria-hidden /><span>{t}</span></li>)}
            </ul>
          )}
          {d.promises.owedOverdue.length > 0 && (
            <>
              <span className="kind" style={{ marginTop: 6 }}>Late to you</span>
              <ul className="review-ul">{d.promises.owedOverdue.map((p) => <li key={p.text}><span className="dot" /><span>{p.person ? `${p.person}: ` : ""}{p.text}</span></li>)}</ul>
            </>
          )}
          {!d.promises.overdue.length && !d.promises.keptList.length && !d.promises.owedOverdue.length && <p className="empty">No promises came due this week.</p>}
          {d.waiting.needsReply > 0 && <p className="xs" style={{ marginTop: 6 }}>{plural(d.waiting.needsReply, "person is", "people are")} waiting for a reply.</p>}
        </section>
      </div>

      <section className="card card-white" aria-label="Next 7 days">
        <div className="card-head">
          <div className="flex flex-col">
            <h2>Next 7 days</h2>
            <span className="xs">{plural(aheadMeetings, "meeting")}{busy ? ` · busiest ${nice(busy.day, { weekday: "long" })} (${busy.hours} h)` : ""}</span>
          </div>
          <Link href="/calendar" className="xs">Calendar</Link>
        </div>
        <div className="ahead">
          <div className="ahead-bars" role="img" aria-label="Meeting hours per day">
            {d.ahead.days.map((x) => (
              <div key={x.day} className={`ahead-day ${busy?.day === x.day ? "busy" : ""}`}>
                <span className="ahead-n">{x.meetings ? `${x.hours}h` : ""}</span>
                <span className="ahead-bar" style={{ height: `${Math.max(4, (x.hours / maxHours) * 100)}%` }} />
                <span className="ahead-label">{nice(x.day, { weekday: "short" })}</span>
              </div>
            ))}
          </div>
          <div className="ahead-list">
            {d.bills.ahead.length > 0 && (
              <div>
                <span className="kind"><Receipt aria-hidden className="inline-icon" />Bills{d.bills.aheadTotal.length ? ` · ${d.bills.aheadTotal.join(" + ")}` : ""}</span>
                <ul className="review-ul">{d.bills.ahead.map((b) => <li key={b.name + b.day}><span className={`review-day ${b.overdue ? "text-danger" : ""}`}>{b.overdue ? "Late" : nice(b.day, { weekday: "short" })}</span><span>{b.name}{b.amount ? ` · ${b.amount}` : ""}{b.kind === "trial" ? " (trial ends)" : ""}</span></li>)}</ul>
              </div>
            )}
            {d.ahead.promisesDue.length > 0 && (
              <div>
                <span className="kind"><Handshake aria-hidden className="inline-icon" />You promised</span>
                <ul className="review-ul">{d.ahead.promisesDue.map((p) => <li key={p.text}><span className="review-day">{nice(p.day, { weekday: "short" })}</span><span>{p.text}{p.person ? ` (${p.person})` : ""}</span></li>)}</ul>
              </div>
            )}
            {d.ahead.meetings.length > 0 && (
              <div>
                <span className="kind"><CalendarDays aria-hidden className="inline-icon" />Meetings</span>
                <ul className="review-ul">{d.ahead.meetings.slice(0, 6).map((m) => <li key={m.day + m.time + m.title}><span className="review-day">{nice(m.day, { weekday: "short" })} {m.time}</span><span className="truncate">{m.title}</span></li>)}</ul>
              </div>
            )}
            {!d.bills.ahead.length && !d.ahead.promisesDue.length && !d.ahead.meetings.length && <p className="empty">A clear week ahead.</p>}
          </div>
        </div>
      </section>

      {d.bills.paid.length > 0 && <p className="xs" style={{ paddingLeft: 4 }}>This week: {d.bills.paid.join(" · ")}.</p>}
    </div>
  );
}

function ReviewList({ title, icon: Icon, items, empty }: { title: string; icon: typeof Check; items: string[]; empty: string }) {
  return (
    <div className="review-col">
      <span className="review-col-title"><Icon aria-hidden />{title}</span>
      {items.length ? <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul> : <p>{empty}</p>}
    </div>
  );
}

function Stat({ icon: Icon, label, value, sub, bad }: { icon: typeof Check; label: string; value: string | number; sub: string; bad?: boolean }) {
  return (
    <div className={`stat stat-bill ${bad ? "stat-warn" : ""}`}>
      <span className="flex items-center gap-1.5"><Icon aria-hidden className="inline-icon" style={{ margin: 0 }} />{label}</span>
      <b>{value}</b>
      <span>{sub}</span>
    </div>
  );
}
