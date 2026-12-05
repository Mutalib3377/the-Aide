import Link from "next/link";
import { CalendarClock, Plane, Video } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getRecentEvents, getUpcomingEvents } from "@/lib/queries";
import { fmtDay, fmtTime } from "@/lib/time";

export default async function CalendarPage() {
  const user = await requireUser();
  const [list, recent] = await Promise.all([getUpcomingEvents(user.id), getRecentEvents(user.id)]);
  const byDay = new Map<string, typeof list>();
  for (const e of list) {
    const k = fmtDay(e.startsAt, user.timezone);
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Calendar</h1>
          <p>{list.length === 0 ? "Nothing coming up." : `${list.length} meeting${list.length === 1 ? "" : "s"} coming up.`}</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <Link href="/trips" className="btn-s btn-pill"><Plane aria-hidden />Trips</Link>
          <Link href="/arrange" className="btn-p btn-pill"><CalendarClock aria-hidden />Arrange a meeting</Link>
        </div>
      </header>
      {list.length === 0 ? (
        <section className="card"><p className="empty">No upcoming meetings. They appear here after Google Calendar syncs.</p></section>
      ) : (
        [...byDay.entries()].map(([day, items]) => (
          <section key={day} className="flex flex-col gap-2">
            <h2 className="section-title" style={{ paddingLeft: 4 }}>{day}</h2>
            <div className="card card-tight">
              {items.map((e) => {
                const people = e.attendees.filter((a) => a.email.toLowerCase() !== user.email.toLowerCase()).map((a) => a.name ?? a.email);
                return (
                  <Link key={e.id} href={`/calendar/${e.id}`} className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start", color: "inherit" }}>
                    <span className="text-[13px] font-medium tabular-nums" style={{ flex: "0 0 112px", color: "var(--ink-2)" }}>
                      {e.allDay ? "All day" : `${fmtTime(e.startsAt, user.timezone)} – ${fmtTime(e.endsAt, user.timezone)}`}
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      <span className="t flex items-center gap-1.5">{e.title}{e.videoLink && <Video size={14} aria-label="Video call" style={{ color: "var(--muted)" }} />}</span>
                      {people.length > 0 && <span className="xs truncate">{people.slice(0, 3).join(", ")}{people.length > 3 ? ` and ${people.length - 3} more` : ""}</span>}
                    </div>
                    {e.joinDecision === "join" && <span className="chip chip-green" style={{ flex: "none" }}>Notes</span>}
                    {e.joinDecision === "ask" && <span className="chip" style={{ flex: "none" }}>Notes?</span>}
                  </Link>
                );
              })}
            </div>
          </section>
        ))
      )}
      {recent.length > 0 && (
        <details className="card card-tight">
          <summary className="section-title" style={{ padding: "14px 0" }}>Earlier this week <span className="xs">· add notes</span></summary>
          {recent.map((e) => (
            <Link key={e.id} href={`/calendar/${e.id}`} className="row" style={{ color: "inherit", flexWrap: "nowrap" }}>
              <span className="xs tabular-nums" style={{ flex: "0 0 112px" }}>{fmtDay(e.startsAt, user.timezone)}</span>
              <span className="text-[14px] truncate flex-1">{e.title}</span>
              {e.hasNotes && <span className="chip chip-green">Minutes</span>}
            </Link>
          ))}
        </details>
      )}
    </div>
  );
}
