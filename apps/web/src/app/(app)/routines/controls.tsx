import { Check, Flame, Minus, Plus } from "lucide-react";
import { DAY_NAMES, describeGoal, type RoutineToday } from "@aide/ai";
import { logValue } from "./actions";

function Op({ r, day, back, op, amount, label, className, children }: { r: RoutineToday; day: string; back: string; op: "toggle" | "inc" | "dec" | "set"; amount?: number; label: string; className: string; children: React.ReactNode }) {
  return (
    <form action={logValue}>
      <input type="hidden" name="id" value={r.id} />
      <input type="hidden" name="day" value={day} />
      <input type="hidden" name="op" value={op} />
      {amount !== undefined && <input type="hidden" name="amount" value={amount} />}
      <input type="hidden" name="back" value={back} />
      <button type="submit" className={className} aria-label={label} title={label}>{children}</button>
    </form>
  );
}

/** The one control that fits the routine: a tick, a counter, minutes, or a 1 to 5 rating. */
export function RoutineControl({ r, day, back, compact = false }: { r: RoutineToday; day: string; back: string; compact?: boolean }) {
  const v = r.value ?? 0;
  if (r.kind === "check")
    return (
      <Op r={r} day={day} back={back} op="toggle" label={r.done ? `Undo ${r.name}` : `Mark ${r.name} done`} className={`tick ${r.done ? "on" : ""}`}>
        <Check aria-hidden />
      </Op>
    );
  if (r.kind === "rating")
    return (
      <div className="rating" role="group" aria-label={`Rate ${r.name}`}>
        {[1, 2, 3, 4, 5].map((n) => (
          <Op key={n} r={r} day={day} back={back} op="set" amount={v === n ? 0 : n} label={`${n} out of 5`} className={`rate ${v === n ? "on" : ""} ${v >= n ? "fill" : ""}`}>
            {n}
          </Op>
        ))}
      </div>
    );
  const step = r.kind === "minutes" ? 5 : 1;
  return (
    <div className="counter">
      <Op r={r} day={day} back={back} op="dec" amount={step} label={`Less ${r.name}`} className="step"><Minus aria-hidden /></Op>
      <span className={`count-val tabular-nums ${r.done ? "on" : ""}`}>
        <b>{v}</b>/{r.target}
        {!compact && r.kind === "minutes" && <small> min</small>}
      </span>
      <Op r={r} day={day} back={back} op="inc" amount={step} label={`More ${r.name}`} className="step step-on"><Plus aria-hidden /></Op>
      {!compact && r.kind === "minutes" && <Op r={r} day={day} back={back} op="inc" amount={15} label="Add 15 minutes" className="step step-text">+15</Op>}
    </div>
  );
}

export function Streak({ n }: { n: number }) {
  if (n < 2) return null;
  return <span className="streak" title={`${n} in a row`}><Flame aria-hidden />{n}</span>;
}

export function Week({ r }: { r: RoutineToday }) {
  return (
    <div className="week" aria-label="Last 7 days">
      {r.week.map((d) => (
        <span key={d.day} className={`wk ${!d.scheduled ? "off" : d.done ? "on" : d.value ? "part" : ""}`} title={`${d.day}${!d.scheduled ? ": not scheduled" : d.done ? ": done" : d.value ? `: ${d.value}` : ""}`}>
          {DAY_NAMES[new Date(`${d.day}T12:00:00Z`).getUTCDay()]![0]}
        </span>
      ))}
    </div>
  );
}

export const goal = describeGoal;
