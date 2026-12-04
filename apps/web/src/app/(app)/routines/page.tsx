import Link from "next/link";
import { ChevronLeft, ChevronRight, Moon, Plus } from "lucide-react";
import { addDays, DAY_NAMES, describeDays, describeGoal, isScheduled, localDay, localMinutes, MAX_ROUTINES, type RoutineToday } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getRoutines } from "@/lib/queries";
import { archiveRoutine, deleteRoutine, saveRoutine } from "./actions";
import { RoutineControl, Streak, Week } from "./controls";

const EXAMPLES = [
  { name: "Gym", kind: "check", days: [1, 2, 3, 4, 5], remindAt: "07:00" },
  { name: "Water", kind: "count", target: 8, unit: "glasses" },
  { name: "Read", kind: "minutes", target: 20, remindAt: "21:00" },
  { name: "Vitamins", kind: "check", remindAt: "08:00" },
  { name: "Sleep", kind: "rating", remindAt: "08:30" },
  { name: "Walk", kind: "minutes", target: 30 },
] as const;

const niceDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });

export default async function RoutinesPage({ searchParams }: { searchParams: Promise<{ day?: string; add?: string; edit?: string; error?: string; saved?: string; example?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const today = localDay(new Date(), user.timezone);
  const day = q.day && /^\d{4}-\d{2}-\d{2}$/.test(q.day) && q.day <= today && q.day >= addDays(today, -7) ? q.day : today;
  const isToday = day === today;
  const all = await getRoutines(user.id, user.timezone, day, true);
  const active = all.filter((r) => !r.archived);
  const archived = all.filter((r) => r.archived);
  const due = active.filter((r) => isScheduled(r, day));
  const notToday = active.filter((r) => !isScheduled(r, day));
  const doneCount = due.filter((r) => r.done).length;
  const evening = isToday && localMinutes(new Date(), user.timezone) >= 18 * 60;
  const editing = q.edit ? all.find((r) => r.id === q.edit) : undefined;
  const example = q.example !== undefined ? EXAMPLES[Number(q.example)] : undefined;
  const showForm = !!editing || q.add === "1" || !!example || active.length === 0;
  const back = `/routines${isToday ? "" : `?day=${day}`}`;

  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Routines</h1>
          <p>The things you want to do every day, and how you’re keeping up.</p>
        </div>
        {!showForm && active.length < MAX_ROUTINES && <Link href="/routines?add=1" className="btn-p btn-pill"><Plus aria-hidden />Add a routine</Link>}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.saved && <p role="status" className="notice notice-good"><span className="notice-text">Saved.</span></p>}

      {showForm && <RoutineForm r={editing} example={example} canCancel={active.length > 0} />}

      {active.length > 0 && (
        <>
          <div className="day-nav">
            <Link href={`/routines?day=${addDays(day, -1)}`} className={`round ${day <= addDays(today, -7) ? "disabled" : ""}`} aria-label="Previous day" aria-disabled={day <= addDays(today, -7)}><ChevronLeft aria-hidden /></Link>
            <div className="flex flex-col items-center">
              <b className="text-[17px] font-semibold tracking-tight">{isToday ? "Today" : day === addDays(today, -1) ? "Yesterday" : niceDay(day)}</b>
              <span className="xs">{due.length ? `${doneCount} of ${due.length} done` : "Nothing scheduled"}</span>
            </div>
            <Link href={isToday ? "/routines" : `/routines?day=${addDays(day, 1)}`} className={`round ${isToday ? "disabled" : ""}`} aria-label="Next day" aria-disabled={isToday}><ChevronRight aria-hidden /></Link>
          </div>

          {evening && due.length > doneCount && (
            <div className="notice">
              <Moon aria-hidden />
              <span className="notice-text"><b className="font-medium">Evening check-in.</b> {due.length - doneCount} left today. Log what you did, even partly: it still counts towards your week.</span>
            </div>
          )}
          {evening && due.length > 0 && due.length === doneCount && (
            <p role="status" className="notice notice-good"><span className="notice-text">Everything done today. Well done.</span></p>
          )}

          <section className="card card-tight" aria-label="Routines for the day">
            {due.length === 0 && <p className="empty" style={{ padding: "18px 0" }}>No routines on {isToday ? "today" : "this day"}.</p>}
            {due.map((r) => <Row key={r.id} r={r} day={day} back={back} />)}
          </section>

          {notToday.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="section-title" style={{ paddingLeft: 4 }}>Not on {isToday ? "today" : "this day"}</h2>
              <div className="card card-tight">{notToday.map((r) => <Row key={r.id} r={r} day={day} back={back} quiet />)}</div>
            </section>
          )}
        </>
      )}

      {archived.length > 0 && (
        <details className="card">
          <summary className="flex items-center justify-between"><span className="t">Archived ({archived.length})</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>
            {archived.map((r) => (
              <div key={r.id} className="row" style={{ flexWrap: "nowrap" }}>
                <span className="t flex-1 truncate">{r.name}</span>
                <form action={archiveRoutine}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="archived" value="0" /><button className="btn-s btn-sm" type="submit">Bring back</button></form>
                <form action={deleteRoutine}><input type="hidden" name="id" value={r.id} /><button className="btn-g btn-sm" type="submit" style={{ color: "var(--danger)" }}>Delete</button></form>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Row({ r, day, back, quiet = false }: { r: RoutineToday; day: string; back: string; quiet?: boolean }) {
  return (
    <div className={`routine ${quiet ? "routine-quiet" : ""} ${r.done ? "routine-done" : ""}`}>
      <div className="flex flex-col gap-1 min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="t truncate">{r.name}</span>
          <Streak n={r.streak} />
        </span>
        <span className="xs">{[describeGoal(r), describeDays(r.days), r.remindAt ? `at ${r.remindAt}` : null].filter(Boolean).join(" · ")}</span>
        <div className="flex items-center gap-3 flex-wrap" style={{ marginTop: 4 }}>
          <Week r={r} />
          <Link href={`/routines?edit=${r.id}`} className="xs">Edit</Link>
        </div>
      </div>
      {!quiet && <RoutineControl r={r} day={day} back={back} />}
    </div>
  );
}

function RoutineForm({ r, example, canCancel }: { r?: RoutineToday; example?: (typeof EXAMPLES)[number]; canCancel: boolean }) {
  const src = r ?? example;
  const days: readonly number[] = r?.days ?? (example && "days" in example ? example.days : [0, 1, 2, 3, 4, 5, 6]);
  const kind = src?.kind ?? "check";
  const target = r?.target ?? (example && "target" in example ? example.target : undefined);
  const remindAt = r?.remindAt ?? (example && "remindAt" in example ? example.remindAt : "");
  return (
    <section className="card">
      <div className="card-head"><h2>{r ? `Edit ${r.name}` : "New routine"}</h2></div>
      {!r && (
        <div className="flex flex-wrap gap-1.5" aria-label="Examples">
          <span className="xs" style={{ alignSelf: "center", marginRight: 4 }}>Try:</span>
          {EXAMPLES.map((e, i) => <Link key={e.name} href={`/routines?example=${i}`} className="chip">{e.name}{"target" in e ? ` · ${e.target}${e.kind === "minutes" ? " min" : ""}` : ""}</Link>)}
        </div>
      )}
      <form action={saveRoutine} className="flex flex-col gap-4" key={r?.id ?? example?.name ?? "new"}>
        {r && <input type="hidden" name="id" value={r.id} />}
        <label className="flex flex-col gap-1.5"><span className="xs">Name</span><input className="field" name="name" required maxLength={80} defaultValue={src?.name ?? ""} placeholder="e.g. Gym, Water, Read, Sleep" /></label>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">How you track it</span>
            <select className="field" name="kind" defaultValue={kind}>
              <option value="check">Tick when done</option>
              <option value="count">Count (e.g. glasses of water)</option>
              <option value="minutes">Minutes (e.g. reading)</option>
              <option value="rating">Rate 1 to 5 (e.g. sleep, mood)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">Daily goal (count or minutes)</span><input className="field" name="target" type="number" min={1} max={1440} defaultValue={target ?? ""} placeholder="e.g. 8" /></label>
        </div>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="xs" style={{ marginBottom: 6 }}>Days</legend>
          <div className="day-pick">
            {[1, 2, 3, 4, 5, 6, 0].map((d) => (
              <label key={d}><input type="checkbox" name="days" value={d} defaultChecked={days.includes(d)} /><span>{DAY_NAMES[d]}</span></label>
            ))}
          </div>
        </fieldset>
        <label className="flex flex-col gap-1.5" style={{ maxWidth: 220 }}><span className="xs">Remind me at (optional)</span><input className="field" name="remindAt" type="time" defaultValue={remindAt ?? ""} /></label>
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit">{r ? "Save" : "Add routine"}</button>
          {canCancel && <Link href="/routines" className="btn-g">Cancel</Link>}
          {r && (
            <span style={{ marginLeft: "auto" }} className="flex gap-1">
              <button className="btn-g btn-sm" type="submit" formAction={archiveRoutine} name="archived" value="1">Archive</button>
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
