import { Video } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getUpcomingEvents } from "@/lib/queries";
import { fmtDay, fmtTime } from "@/lib/time";

export default async function CalendarPage() {
  const user = await requireUser();
  const list = await getUpcomingEvents(user.id);
  const byDay = new Map<string, typeof list>();
  for (const e of list) {
    const k = fmtDay(e.startsAt, user.timezone);
    byDay.set(k, [...(byDay.get(k) ?? []), e]);
  }
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Calendar</h1>
        <p>{list.length === 0 ? "Nothing coming up." : `${list.length} meeting${list.length === 1 ? "" : "s"} coming up.`}</p>
      </header>
      {list.length === 0 ? (
        <section className="card"><p className="empty">No upcoming meetings. They appear here after Google Calendar syncs.</p></section>
      ) : (
        [...byDay.entries()].map(([day, items]) => (
          <section key={day} className="flex flex-col gap-2">
            <h2 className="section-title" style={{ paddingLeft: 4 }}>{day}</h2>
            <div className="card card-tight">
              {items.map((e) => {
                const people = e.attendees.map((a) => a.name ?? a.email);
                return (
                  <div key={e.id} className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                    <span className="text-[13px] font-medium tabular-nums" style={{ flex: "0 0 112px", color: "var(--ink-2)" }}>
                      {e.allDay ? "All day" : `${fmtTime(e.startsAt, user.timezone)} – ${fmtTime(e.endsAt, user.timezone)}`}
                    </span>
                    <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                      <span className="t flex items-center gap-1.5">{e.title}{e.videoLink && <Video size={14} aria-label="Video call" style={{ color: "var(--muted)" }} />}</span>
                      {people.length > 0 && <span className="xs truncate">{people.slice(0, 3).join(", ")}{people.length > 3 ? ` and ${people.length - 3} more` : ""}</span>}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ))
      )}
    </div>
  );
}
