import Link from "next/link";
import { ChevronRight, Mic } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getMeetings, getUpcomingMeetings } from "@/lib/queries";
import { fmtDay, fmtTime } from "@/lib/time";
import { addTranscript } from "./actions";

const STATUS: Record<string, { label: string; cls: string } | undefined> = {
  processing: { label: "Writing minutes", cls: "chip chip-amber" },
  failed: { label: "Couldn’t write minutes", cls: "chip chip-red" },
  recording: { label: "Note-taker in the call", cls: "chip chip-green" },
};

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ error?: string; add?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const [all, upcoming] = await Promise.all([getMeetings(user.id), getUpcomingMeetings(user.id)]);
  const list = all.filter((m) => m.status !== "scheduled");
  const tz = user.timezone;
  const today = fmtDay(new Date(), tz);
  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Meetings</h1>
          <p>Minutes, decisions and who’s doing what, from your calls.</p>
        </div>
        <Link href="/meetings/record" className="btn-p btn-pill"><Mic aria-hidden />Record in the room</Link>
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}

      <section className="flex flex-col gap-2" aria-label="Upcoming">
        <h2 className="section-title" style={{ paddingLeft: 4 }}>Coming up</h2>
        {upcoming.length === 0 ? (
          <p className="card empty" style={{ padding: "18px 24px" }}>No meetings in the next 7 days. Once your calendar is connected, they show here with whether the note-taker will join.</p>
        ) : (
          <div className="card card-tight">
            {upcoming.map((e) => {
              const st = upcomingStatus(e);
              const isToday = fmtDay(e.startsAt, tz) === today;
              return (
                <div key={e.id} className="row" style={{ flexWrap: "nowrap" }}>
                  <Link href={`/calendar/${e.id}`} className="flex flex-col gap-0.5 min-w-0 flex-1" style={{ color: "inherit" }}>
                    <span className="t truncate">{e.title}</span>
                    <span className="xs">{isToday ? "Today" : fmtDay(e.startsAt, tz)} · {fmtTime(e.startsAt, tz)}</span>
                  </Link>
                  {st.record && isToday ? (
                    <Link href={`/meetings/record?event=${e.id}`} className="btn-s btn-sm" style={{ flex: "none" }}><Mic aria-hidden />Record</Link>
                  ) : (
                    <Link href={`/calendar/${e.id}`} className={st.cls} style={{ flex: "none" }}>{st.label}</Link>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      <details className="card" open={q.add === "1"}>
        <summary className="flex items-center justify-between">
          <span className="t">Paste a transcript</span>
          <ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} />
        </summary>
        <form action={addTranscript} className="flex flex-col gap-3" style={{ marginTop: 14 }}>
          <input type="hidden" name="back" value="/meetings" />
          <input className="field" name="title" placeholder="Meeting name" aria-label="Meeting name" maxLength={200} />
          <textarea className="field" name="transcript" rows={8} required placeholder={"Paste the transcript here, for example:\nFemi: I’ll send the revised terms by Monday.\nAmaka: Great, I’ll sign by Friday."} aria-label="Transcript" />
          <p className="xs">Works with Zoom, Meet and Teams transcripts, or your own notes. Lunga writes the minutes and turns commitments into promises.</p>
          <div><button className="btn-p" type="submit">Write minutes</button></div>
        </form>
      </details>

      {list.length > 0 && <h2 className="section-title" style={{ paddingLeft: 4, marginBottom: -8 }}>Notes</h2>}
      {list.length > 0 && (
        <section className="card card-tight">
          {list.map((m) => {
            const st = STATUS[m.status];
            return (
              <Link key={m.id} href={`/meetings/${m.id}`} className="row" style={{ flexWrap: "nowrap", color: "inherit" }}>
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <span className="flex items-center gap-2.5">
                    <span className="t truncate">{m.title}</span>
                    {st && <span className={st.cls}>{st.label}</span>}
                  </span>
                  <span className="s truncate">{m.summary ?? " "}</span>
                  <span className="xs">{fmtDay(m.startedAt ?? m.createdAt, user.timezone)}{m.actions ? ` · ${m.actions} action item${m.actions === 1 ? "" : "s"}` : ""}</span>
                </div>
                <ChevronRight size={18} aria-hidden style={{ color: "var(--faint)", flex: "none" }} />
              </Link>
            );
          })}
        </section>
      )}
    </div>
  );
}

type Upcoming = Awaited<ReturnType<typeof getUpcomingMeetings>>[number];

/** What happens with notes for an upcoming meeting, in a few words. */
function upcomingStatus(e: Upcoming): { label: string; cls: string; record?: boolean } {
  if (e.meetingStatus === "recording") return { label: "Note-taker in the call", cls: "chip chip-green" };
  if (e.meetingStatus === "processing" || e.meetingStatus === "ready") return { label: "Notes ready", cls: "chip chip-green" };
  if (!e.videoLink) return { label: "In person", cls: "chip", record: true };
  if (e.botId && e.meetingStatus === "scheduled") return { label: "Note-taker booked", cls: "chip chip-green" };
  if (e.meetingStatus === "failed") return { label: "Note-taker couldn’t join", cls: "chip chip-red" };
  if (e.joinDecision === "join") return { label: "Note-taker will join", cls: "chip chip-green" };
  if (e.joinDecision === "ask") return { label: "Take notes?", cls: "chip chip-amber" };
  return { label: "No notes", cls: "chip" };
}
