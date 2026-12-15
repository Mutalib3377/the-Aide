import Link from "next/link";
import { BOT_STATUS_LABEL } from "@aide/ai";
import { notFound } from "next/navigation";
import { ArrowLeft, Mic, Video } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getEventDetail } from "@/lib/queries";
import { fmtDay, fmtTime } from "@/lib/time";
import { initials } from "@/lib/ui";
import { addTranscript, setJoin } from "../../meetings/actions";

export default async function EventPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ error?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getEventDetail(user.id, user, id);
  if (!data) notFound();
  const { event: e, meeting, prep } = data;
  const past = e.endsAt < new Date();
  const tz = user.timezone;
  const notesOn = e.joinDecision === "join";

  return (
    <div className="page page-narrow">
      <Link href="/calendar" className="xs flex items-center gap-1" style={{ marginBottom: -14 }}><ArrowLeft size={14} aria-hidden /> Calendar</Link>
      <header className="page-head">
        <span className="eyebrow">{fmtDay(e.startsAt, tz)}{e.allDay ? "" : ` · ${fmtTime(e.startsAt, tz)} – ${fmtTime(e.endsAt, tz)}`}</span>
        <h1>{e.title}</h1>
        {e.videoLink && <a href={e.videoLink} target="_blank" rel="noreferrer" className="s flex items-center gap-1.5" style={{ color: "var(--green-ink)" }}><Video size={15} aria-hidden /> Join the call</a>}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}

      {!past && e.videoLink && !e.allDay && (
        <section className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
          <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 240px" }}>
            <span className="t">{notesOn ? "Lunga will take notes" : e.joinDecision === "ask" ? "Take notes on this call?" : "No notes for this call"}</span>
            <span className="xs">{e.joinReason ?? "Your meeting rules decide."}{e.joinOverride && " "}</span>
            {notesOn && meeting?.botId && meeting.status === "scheduled" && <span className="xs flex items-center gap-1.5" style={{ color: "var(--green-ink)" }}><span className="dot" aria-hidden />Note-taker booked. It joins a minute before the start.</span>}
            {notesOn && meeting?.status === "failed" && meeting.lastError && <span className="xs" style={{ color: "var(--danger)" }}>{meeting.lastError}</span>}
          </div>
          <div className="flex gap-1.5">
            <form action={setJoin}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="decision" value={notesOn ? "skip" : "join"} /><button className={notesOn ? "btn-s btn-sm" : "btn-p btn-sm"} type="submit">{notesOn ? "Skip this one" : "Take notes"}</button></form>
            {e.joinOverride && <form action={setJoin}><input type="hidden" name="id" value={e.id} /><input type="hidden" name="decision" value="rules" /><button className="btn-g btn-sm" type="submit">Use my rules</button></form>}
          </div>
        </section>
      )}

      {!past && !e.videoLink && !e.allDay && !meeting && fmtDay(e.startsAt, tz) === fmtDay(new Date(), tz) && (
        <section className="card" style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 14 }}>
          <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 240px" }}>
            <span className="t">In person?</span>
            <span className="xs">There’s no video link, so the note-taker can’t join. Record it in the room instead.</span>
          </div>
          <Link href={`/meetings/record?event=${e.id}`} className="btn-p btn-sm"><Mic aria-hidden />Record in the room</Link>
        </section>
      )}

      {meeting && meeting.status !== "scheduled" ? (
        <Link href={`/meetings/${meeting.id}`} className="card" style={{ color: "inherit" }}>
          <span className="flex items-center gap-2 text-[13px] font-medium" style={{ color: "var(--green-ink)" }}><span className={`dot ${meeting.status === "failed" ? "dot-red" : ""}`} aria-hidden /> {meeting.status === "failed" ? "No notes from the note-taker" : "Minutes"}</span>
          <p className="s">{meeting.status === "ready" ? meeting.summary : meeting.status === "processing" ? "Writing the minutes…" : meeting.status === "recording" ? `Note-taker: ${BOT_STATUS_LABEL[meeting.botStatus ?? ""] ?? "In the call"}` : meeting.status === "failed" && meeting.lastError ? meeting.lastError : "Open to see what happened."}</p>
        </Link>
      ) : (
        <section className="flex flex-col gap-2">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>Before the meeting</h2>
          <div className="card card-tight">
            {prep.people.length === 0 && <p className="empty" style={{ padding: "18px 0" }}>Just you on this one.</p>}
            {prep.people.map((p) => (
              <div key={p.email} className="row" style={{ flexWrap: "nowrap" }}>
                <div className="avatar" aria-hidden>{initials(p.name)}</div>
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <span className="t truncate">{p.name}{p.org && <span className="xs" style={{ fontWeight: 400 }}> · {p.org}</span>}</span>
                  <span className="xs truncate">{p.lastEmail ? `${p.lastEmail.fromThem ? "Last emailed you" : "You last emailed"} ${fmtDay(p.lastEmail.date, tz)}: ${p.lastEmail.subject ?? "(no subject)"}` : "No emails yet"}</span>
                </div>
              </div>
            ))}
          </div>
          {(prep.youOwe.length > 0 || prep.theyOwe.length > 0) && (
            <div className="card card-tight" style={{ marginTop: 8 }}>
              {prep.youOwe.map((p, i) => <div key={`o${i}`} className="row"><span className="chip chip-green">You owe</span><span className="text-[14px] flex-1">{p.text}</span></div>)}
              {prep.theyOwe.map((p, i) => <div key={`t${i}`} className="row"><span className="chip">{p.person ?? "They"} owes</span><span className="text-[14px] flex-1">{p.text}</span></div>)}
            </div>
          )}
          {prep.lastMeeting && (
            <Link href={`/meetings/${prep.lastMeeting.id}`} className="card" style={{ marginTop: 8, color: "inherit" }}>
              <span className="xs">Last time · {fmtDay(prep.lastMeeting.when, tz)}</span>
              <span className="s">{prep.lastMeeting.summary}</span>
            </Link>
          )}
        </section>
      )}

      {past && (!meeting || meeting.status === "failed") && (
        <details className="card" open={meeting?.status === "failed"}>
          <summary className="t">Add notes from this meeting</summary>
          <form action={addTranscript} className="flex flex-col gap-3" style={{ marginTop: 14 }}>
            <input type="hidden" name="eventId" value={e.id} />
            <input type="hidden" name="back" value={`/calendar/${e.id}`} />
            <textarea className="field" name="transcript" rows={7} required placeholder="Paste the transcript or your notes" aria-label="Transcript" />
            <div><button className="btn-p" type="submit">Write minutes</button></div>
          </form>
        </details>
      )}
    </div>
  );
}
