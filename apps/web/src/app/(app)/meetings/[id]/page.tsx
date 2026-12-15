import Link from "next/link";
import { BOT_STATUS_LABEL } from "@aide/ai";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getMeeting } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";
import { deleteMeeting, editMinutes, retryMinutes } from "../actions";

export default async function MeetingPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; saved?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const data = await getMeeting(user.id, id);
  if (!data) notFound();
  const { meeting: m, event, recap, promiseCount } = data;
  const when = m.startedAt ?? m.createdAt;
  const items = m.minutes?.actionItems ?? [];
  const mine = items.filter((a) => a.mine);
  const theirs = items.filter((a) => !a.mine);
  const editing = q.edit === "1" && m.status === "ready";

  return (
    <div className="page page-narrow">
      <Link href="/meetings" className="xs flex items-center gap-1" style={{ marginBottom: -14 }}><ArrowLeft size={14} aria-hidden /> Meetings</Link>
      <header className="page-head-row">
        <div className="page-head">
          <h1>{m.title}</h1>
          <p>{fmtDateTime(when, user.timezone)}{event ? ` · ${event.attendees.length} people` : ""}</p>
        </div>
        {m.status === "ready" && !editing && <Link className="btn-s btn-sm" href={`/meetings/${m.id}?edit=1`}>Edit</Link>}
      </header>
      {q.saved && <p role="status" className="notice notice-good"><span className="notice-text">Saved.</span></p>}

      {m.status === "processing" && (
        <section className="card">
          <span className="flex items-center gap-2.5 t"><span className="dot" aria-hidden /> Writing the minutes…</span>
          <p className="s">This usually takes under a minute. Refresh to check.</p>
        </section>
      )}
      {(m.status === "recording" || m.status === "scheduled") && (
        <section className="card">
          <span className="flex items-center gap-2.5 t"><span className="dot" aria-hidden /> Note-taker: {BOT_STATUS_LABEL[m.botStatus ?? "ready"] ?? "In the call"}</span>
          <p className="s">The minutes appear here a few minutes after the call ends.</p>
        </section>
      )}
      {m.status === "failed" && (m.transcript?.length ? (
        <div className="notice notice-bad">
          <span className="notice-text">Lunga couldn’t write these minutes{m.lastError ? `: ${m.lastError}` : "."}</span>
          <form action={retryMinutes}><input type="hidden" name="id" value={m.id} /><button className="btn-s btn-sm" type="submit">Try again</button></form>
        </div>
      ) : (
        <div className="notice notice-bad">
          <span className="notice-text">The note-taker didn’t get notes for this call{m.lastError ? `: ${m.lastError}` : "."} You can paste the transcript instead.</span>
          {m.eventId && <Link className="btn-s btn-sm" href={`/calendar/${m.eventId}`}>Paste transcript</Link>}
        </div>
      ))}

      {editing ? (
        <form action={editMinutes} className="card">
          <input type="hidden" name="id" value={m.id} />
          <label className="flex flex-col gap-1.5"><span className="xs">Title</span><input className="field" name="title" defaultValue={m.title} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Summary</span><textarea className="field" name="summary" rows={4} defaultValue={m.summary ?? ""} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Decisions, one per line</span><textarea className="field" name="decisions" rows={4} defaultValue={(m.decisions ?? []).join("\n")} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Open questions and risks, one per line</span><textarea className="field" name="risks" rows={3} defaultValue={(m.risks ?? []).join("\n")} /></label>
          <div className="flex gap-2"><button className="btn-p" type="submit">Save</button><Link className="btn-g" href={`/meetings/${m.id}`}>Cancel</Link></div>
        </form>
      ) : (
        m.status === "ready" && (
          <>
            <section className="card">
              <span className="flex items-center gap-2 text-[13px] font-medium" style={{ color: "var(--green-ink)" }}><span className="dot" aria-hidden /> Summary</span>
              <p style={{ fontSize: 17, lineHeight: 1.55, letterSpacing: "-0.01em" }}>{m.summary}</p>
            </section>

            {(mine.length > 0 || theirs.length > 0) && (
              <section className="flex flex-col gap-2">
                <div className="flex items-baseline justify-between" style={{ padding: "0 4px" }}>
                  <h2 className="section-title">Who’s doing what</h2>
                  {promiseCount > 0 && <Link className="xs" href="/promises">Tracked in Promises</Link>}
                </div>
                <div className="card card-tight">
                  {[...mine, ...theirs].map((a, i) => (
                    <div key={i} className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                      <span className={a.mine ? "chip chip-green" : "chip"} style={{ flex: "none", marginTop: 1 }}>{a.mine ? "You" : a.owner}</span>
                      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                        <span className="text-[14.5px] font-medium">{a.text}</span>
                        {a.quote && <span className="xs" style={{ fontStyle: "italic" }}>“{a.quote}”</span>}
                      </div>
                      {a.due && <span className="xs tabular-nums" style={{ flex: "none" }}>{new Date(`${a.due}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</span>}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {((m.decisions?.length ?? 0) > 0 || (m.risks?.length ?? 0) > 0) && (
              <div className="grid-cards">
                {(m.decisions?.length ?? 0) > 0 && (
                  <section className="card">
                    <h2 className="section-title">Decided</h2>
                    <ul className="flex flex-col gap-2 text-[14px]">{m.decisions!.map((d, i) => <li key={i} className="flex gap-2.5"><span className="dot" style={{ marginTop: 7 }} aria-hidden />{d}</li>)}</ul>
                  </section>
                )}
                {(m.risks?.length ?? 0) > 0 && (
                  <section className="card">
                    <h2 className="section-title">Open questions</h2>
                    <ul className="flex flex-col gap-2 text-[14px]">{m.risks!.map((d, i) => <li key={i} className="flex gap-2.5"><span className="dot dot-grey" style={{ marginTop: 7 }} aria-hidden />{d}</li>)}</ul>
                  </section>
                )}
              </div>
            )}

            {recap && recap.status === "pending" && (
              <div className="notice notice-good">
                <span className="notice-text">A recap email to everyone is ready for you to review.</span>
                <Link className="btn-p btn-sm" href={`/approvals#${recap.id}`}>Review</Link>
              </div>
            )}
          </>
        )
      )}

      {(m.transcript?.length ?? 0) > 0 && (
        <details className="card card-tight">
          <summary className="section-title" style={{ padding: "14px 0" }}>Transcript <span className="xs">· {m.transcript!.length} lines</span></summary>
          <div className="flex flex-col gap-2" style={{ padding: "4px 0 18px", maxHeight: 420, overflowY: "auto" }}>
            {m.transcript!.map((l, i) => (
              <p key={i} className="text-[13.5px]" style={{ lineHeight: 1.55 }}>
                {l.at && <span className="xs tabular-nums" style={{ marginRight: 8 }}>{l.at}</span>}
                <b style={{ fontWeight: 600 }}>{l.speaker}:</b> <span style={{ color: "var(--ink-2)" }}>{l.text}</span>
              </p>
            ))}
          </div>
        </details>
      )}

      <form action={deleteMeeting} className="flex justify-end">
        <input type="hidden" name="id" value={m.id} />
        <button className="btn-g btn-sm text-danger" type="submit">Delete these notes</button>
      </form>
    </div>
  );
}
