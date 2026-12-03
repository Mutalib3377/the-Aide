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
    <>
      <div className="flex flex-col gap-1">
        <h1>Calendar</h1>
        <p className="s text-sm">Your upcoming meetings, synced from Google Calendar.</p>
      </div>
      {list.length === 0 ? (
        <section className="card"><p className="empty">No upcoming meetings yet.</p></section>
      ) : (
        [...byDay.entries()].map(([day, items]) => (
          <section key={day} className="card" style={{ gap: 4 }}>
            <h2 style={{ marginBottom: 6 }}>{day}</h2>
            {items.map((e) => (
              <div key={e.id} className="flex gap-3.5 py-2 border-b border-[#F1F1EC] last:border-0">
                <b className="text-[13px] text-zinc-700" style={{ flex: "0 0 96px" }}>
                  {e.allDay ? "All day" : `${fmtTime(e.startsAt, user.timezone)}–${fmtTime(e.endsAt, user.timezone)}`}
                </b>
                <div className="flex flex-col gap-0.5">
                  <span className="text-sm font-medium">{e.title}</span>
                  <span className="xs">{e.attendees.map((a) => a.name ?? a.email).slice(0, 4).join(", ")}</span>
                </div>
              </div>
            ))}
          </section>
        ))
      )}
    </>
  );
}
