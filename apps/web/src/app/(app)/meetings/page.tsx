import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getMeetings } from "@/lib/queries";
import { fmtDay } from "@/lib/time";
import { addTranscript } from "./actions";

const STATUS: Record<string, { label: string; cls: string } | undefined> = {
  processing: { label: "Writing minutes", cls: "chip chip-amber" },
  failed: { label: "Couldn’t write minutes", cls: "chip chip-red" },
  recording: { label: "Note-taker in the call", cls: "chip chip-green" },
};

export default async function MeetingsPage({ searchParams }: { searchParams: Promise<{ error?: string; add?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const list = (await getMeetings(user.id)).filter((m) => m.status !== "scheduled");
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Meetings</h1>
        <p>Minutes, decisions and who’s doing what, from your calls.</p>
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}

      <details className="card" open={list.length === 0 || q.add === "1"}>
        <summary className="flex items-center justify-between">
          <span className="t">Add notes from a meeting</span>
          <ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} />
        </summary>
        <form action={addTranscript} className="flex flex-col gap-3" style={{ marginTop: 14 }}>
          <input type="hidden" name="back" value="/meetings" />
          <input className="field" name="title" placeholder="Meeting name" aria-label="Meeting name" maxLength={200} />
          <textarea className="field" name="transcript" rows={8} required placeholder={"Paste the transcript here, for example:\nFemi: I’ll send the revised terms by Monday.\nAmaka: Great, I’ll sign by Friday."} aria-label="Transcript" />
          <p className="xs">Works with Zoom, Meet and Teams transcripts, or your own notes. Aide writes the minutes and turns commitments into promises.</p>
          <div><button className="btn-p" type="submit">Write minutes</button></div>
        </form>
      </details>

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
