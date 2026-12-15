import Link from "next/link";
import { CalendarCheck, CalendarClock, CalendarPlus, ChevronRight, CircleAlert, ExternalLink, Hourglass, Mail, MapPin, Phone, Plus, Send, Video } from "lucide-react";
import { addDays, localDay, MODE_LABEL, slotText } from "@aide/ai";
import type { MeetingRequest, MeetingRequestStatus } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { getArrangements } from "@/lib/queries";
import { arrangeMeeting, meetingRequestAction } from "./actions";

const STATUS: Record<MeetingRequestStatus, { label: string; chip: string }> = {
  draft: { label: "Email ready for you", chip: "chip-amber" },
  waiting: { label: "Waiting for a reply", chip: "" },
  confirming: { label: "Confirm the time", chip: "chip-amber" },
  needs_you: { label: "Needs you", chip: "chip-red" },
  booked: { label: "Booked", chip: "chip-green" },
  cancelled: { label: "Stopped", chip: "" },
};
const STEPS = ["Times found", "Sent", "Time agreed", "Booked"];
const stepOf = (r: MeetingRequest) => ({ draft: r.round > 1 ? 1 : 0, waiting: 1, confirming: 2, needs_you: 1, booked: 3, cancelled: -1 })[r.status];
/** "Tue 15 Dec, 11:00–11:30": short enough for a chip on a phone. */
function chip(t: { start: string; end: string }, tz: string) {
  const f = (d: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...o }).format(new Date(d));
  const hm: Intl.DateTimeFormatOptions = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
  return `${f(t.start, { weekday: "short", day: "numeric", month: "short" })}, ${f(t.start, hm)}–${f(t.end, hm)}`;
}
const MODE_ICON = { video: Video, in_person: MapPin, phone: Phone };

export default async function ArrangePage({ searchParams }: { searchParams: Promise<{ add?: string; error?: string; started?: string; with?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const { list, people, canBook, canSend } = await getArrangements(user.id);
  const open = list.filter((r) => !["booked", "cancelled"].includes(r.status));
  const done = list.filter((r) => ["booked", "cancelled"].includes(r.status));
  const showForm = q.add === "1" || !list.length;
  const gmail = (threadId: string) => `https://mail.google.com/mail/?authuser=${encodeURIComponent(user.email)}#all/${encodeURIComponent(threadId)}`;

  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Arrange a meeting</h1>
          <p>Tell Lunga who and roughly when. It offers three free times from your calendar, reads the reply, confirms, and books it. Every email waits for you first.</p>
        </div>
        {!showForm && <Link href="/arrange?add=1" className="btn-p btn-pill"><Plus aria-hidden />Arrange a meeting</Link>}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.started && (
        <p role="status" className="notice notice-good">
          <Mail aria-hidden /><span className="notice-text">Lunga found times and drafted the email. <Link href="/approvals" className="underline">Check it and send it in Approvals</Link>.</span>
        </p>
      )}
      {!canSend && (
        <p className="notice notice-warn"><span className="notice-text">Lunga can’t send email for you yet, so these emails will wait in Approvals. <Link href="/settings" className="underline">Allow sending in Settings</Link>.</span></p>
      )}
      {canSend && !canBook && (
        <p className="notice"><CalendarPlus aria-hidden /><span className="notice-text">When a time is agreed you’ll get a link to add it to your calendar. <Link href="/settings" className="underline">Let Lunga book it for you</Link> instead.</span></p>
      )}

      {showForm && <ArrangeForm user={user} people={people} preset={q.with} />}

      <Section title="In progress" rows={open} tz={user.timezone} gmail={gmail} />
      {done.length > 0 && (
        <details className="card" open={!open.length && !showForm}>
          <summary className="flex items-center justify-between"><span className="t">Done recently ({done.length})</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>{done.map((r) => <Request key={r.id} r={r} tz={user.timezone} gmail={gmail} compact />)}</div>
        </details>
      )}
    </div>
  );
}

function Section({ title, rows, tz, gmail }: { title: string; rows: MeetingRequest[]; tz: string; gmail: (t: string) => string }) {
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="section-title" style={{ paddingLeft: 4 }}>{title}</h2>
      <div className="card card-tight">{rows.map((r) => <Request key={r.id} r={r} tz={tz} gmail={gmail} />)}</div>
    </section>
  );
}

function Request({ r, tz, gmail, compact }: { r: MeetingRequest; tz: string; gmail: (t: string) => string; compact?: boolean }) {
  const s = STATUS[r.status];
  const step = stepOf(r);
  const Mode = MODE_ICON[r.mode];
  const Icon = r.status === "booked" ? CalendarCheck : r.status === "needs_you" ? CircleAlert : r.status === "waiting" ? Hourglass : CalendarClock;
  const who = r.withName ?? r.withEmail;
  const open = !["booked", "cancelled"].includes(r.status);
  return (
    <article className={`arrange ${r.status === "needs_you" ? "arrange-bad" : ""}`} aria-label={`${r.title} with ${who}`}>
      <div className={`bill-icon arrange-icon arrange-${r.status}`}><Icon aria-hidden /></div>
      <div className="flex flex-col gap-1.5 min-w-0 flex-1">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="t">{r.title}</span>
          <span className="xs">with {who}</span>
          <span className={`chip ${s.chip}`}>{s.label}</span>
        </span>
        {!compact && step >= 0 && (
          <ol className="steps" aria-label={`Progress: ${s.label}`}>
            {STEPS.map((label, i) => <li key={label} className={i <= step ? "on" : ""} aria-current={i === step ? "step" : undefined}><span>{label}</span></li>)}
          </ol>
        )}
        {r.statusNote && <span className={r.status === "needs_you" ? "s text-danger" : "s"}>{r.statusNote}</span>}
        {r.status === "booked" || r.status === "confirming" ? (
          r.chosen && <span className="arrange-time"><CalendarCheck aria-hidden />{slotText(r.chosen, tz)}</span>
        ) : (
          !compact && r.slots.length > 0 && (
            <ul className="arrange-slots" aria-label="Times offered">
              {r.slots.map((t) => <li key={t.start} className={Date.parse(t.start) < Date.now() ? "past" : ""} title={slotText(t, tz)}>{chip(t, tz)}</li>)}
            </ul>
          )
        )}
        <span className="xs flex items-center gap-1.5 flex-wrap"><Mode size={13} aria-hidden />{MODE_LABEL[r.mode]}{r.location ? ` at ${r.location}` : ""} · {r.durationMin} min{r.round > 1 ? ` · Round ${r.round}` : ""}</span>
        {!compact && r.history.length > 1 && (
          <details className="arrange-history">
            <summary className="xs">What Lunga has done ({r.history.length})</summary>
            <ol>{r.history.map((h, i) => <li key={i} className="xs"><time dateTime={h.at}>{new Date(h.at).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: tz })}</time> {h.text}</li>)}</ol>
          </details>
        )}
      </div>
      <div className="parcel-side">
        {(r.status === "draft" || r.status === "confirming") && <Link href="/approvals" className="btn-p btn-sm"><Send aria-hidden />{r.status === "draft" ? "Review email" : "Confirm"}</Link>}
        {r.status === "booked" && r.eventLink && (
          <a href={r.eventLink} target="_blank" rel="noopener noreferrer" className={r.eventId ? "btn-s btn-sm" : "btn-p btn-sm"}>{r.eventId ? "Open in Calendar" : "Add to calendar"}<ExternalLink aria-hidden /></a>
        )}
        {r.threadId && <a href={gmail(r.threadId)} target="_blank" rel="noopener noreferrer" className="btn-g btn-sm">Email thread<ExternalLink aria-hidden /></a>}
        {open && (
          <span className="flex gap-0.5">
            {r.status === "needs_you" && <form action={meetingRequestAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="close" /><button className="btn-g btn-sm" type="submit">I sorted it</button></form>}
            <form action={meetingRequestAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="op" value="cancel" /><button className="btn-g btn-sm" type="submit" aria-label={`Stop arranging ${r.title}`}>Stop</button></form>
          </span>
        )}
      </div>
    </article>
  );
}

function ArrangeForm({ user, people, preset }: { user: { timezone: string }; people: { name: string; emails: string[] }[]; preset?: string }) {
  const today = localDay(new Date(), user.timezone);
  let from = addDays(today, 1);
  while ([0, 6].includes(new Date(`${from}T12:00:00Z`).getUTCDay())) from = addDays(from, 1);
  return (
    <section className="card">
      <div className="card-head"><h2>Who and when</h2></div>
      <form action={arrangeMeeting} className="flex flex-col gap-4 arrange-form">
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">With</span>
            <input className="field" name="with" required list="arrange-people" defaultValue={preset ?? ""} placeholder="Name or email" autoComplete="off" />
            <datalist id="arrange-people">{people.flatMap((p) => p.emails.map((e) => <option key={e} value={`${p.name} <${e}>`} />))}</datalist>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">About</span><input className="field" name="title" required maxLength={100} placeholder="e.g. Partnership catch-up" /></label>
        </div>
        <div className="form-row form-row-3">
          <label className="flex flex-col gap-1.5"><span className="xs">How long</span>
            <select className="field" name="duration" defaultValue="30">
              {[15, 30, 45, 60, 90, 120].map((m) => <option key={m} value={m}>{m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? "s" : ""}`}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">From</span><input className="field" type="date" name="fromDay" required defaultValue={from} min={today} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Until</span><input className="field" type="date" name="toDay" required defaultValue={addDays(from, 6)} min={today} /></label>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="xs" style={{ marginBottom: 6 }}>How</legend>
          <div className="seg" role="radiogroup">
            {(["video", "in_person", "phone"] as const).map((m) => {
              const I = MODE_ICON[m];
              return <label key={m}><input type="radio" name="mode" value={m} defaultChecked={m === "video"} /><span><I aria-hidden />{MODE_LABEL[m]}</span></label>;
            })}
          </div>
        </fieldset>
        <label className="flex flex-col gap-1.5 arrange-where"><span className="xs">Where</span><input className="field" name="location" maxLength={200} placeholder="e.g. Aster office, Victoria Island" /></label>
        <label className="flex flex-col gap-1.5"><span className="xs">Add a line to the email (optional)</span><input className="field" name="note" maxLength={500} placeholder="e.g. I’d like to walk you through the Q1 numbers." /></label>
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit"><CalendarClock aria-hidden />Find times and draft the email</button>
          <Link href="/arrange" className="btn-g">Cancel</Link>
          <span className="xs">Nothing is sent until you approve it.</span>
        </div>
      </form>
    </section>
  );
}
