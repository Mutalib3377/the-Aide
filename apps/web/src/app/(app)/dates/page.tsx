import Link from "next/link";
import { CalendarPlus, Cake, ChevronRight, Heart, Plus, Star, TimerReset } from "lucide-react";
import { DATE_KIND_LABEL, describeDate, localDay, untilText, type DateWithNext } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getDates } from "@/lib/queries";
import { addSuggestion, dateAction, saveDate } from "./actions";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const KIND_ICON = { birthday: Cake, anniversary: Heart, expiry: TimerReset, other: Star } as const;
const weekday = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", timeZone: "UTC" });

export default async function DatesPage({ searchParams }: { searchParams: Promise<{ add?: string; edit?: string; error?: string; saved?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const today = localDay(new Date(), user.timezone);
  const { list, suggestions, people } = await getDates(user.id, user.timezone, today);
  const active = list.filter((d) => !d.archived);
  const archived = list.filter((d) => d.archived);
  const soon = active.filter((d) => d.inDays !== null && d.inDays <= 30);
  const later = active.filter((d) => d.inDays !== null && d.inDays > 30);
  const passed = active.filter((d) => d.inDays === null);
  const editing = q.edit ? list.find((d) => d.id === q.edit) : undefined;
  const showForm = !!editing || q.add === "1";

  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Important dates</h1>
          <p>Birthdays, anniversaries and things that expire. Lunga reminds you ahead and on the day, and can draft the message.</p>
        </div>
        {!showForm && <Link href="/dates?add=1" className="btn-p btn-pill"><Plus aria-hidden />Add a date</Link>}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.saved && <p role="status" className="notice notice-good"><span className="notice-text">Saved.</span></p>}

      {showForm && <DateForm d={editing} people={people} />}

      {soon.length > 0 && (
        <div className="date-hero">
          {soon.slice(0, 3).map((d) => (
            <article key={d.id} className={`date-card ${d.inDays === 0 ? "date-today" : ""}`}>
              <div className="date-block" aria-hidden><span>{MONTHS[Number(d.next!.slice(5, 7)) - 1]}</span><b>{Number(d.next!.slice(8, 10))}</b></div>
              <div className="flex flex-col gap-0.5 min-w-0">
                <span className="date-when">{d.inDays === 0 ? "Today" : `${untilText(d.inDays!)[0]!.toUpperCase()}${untilText(d.inDays!).slice(1)}`} · {weekday(d.next!)}</span>
                <span className="t truncate">{d.title}</span>
                <span className="xs truncate">{[d.milestone, d.person].filter(Boolean).join(" · ") || DATE_KIND_LABEL[d.kind]}</span>
              </div>
            </article>
          ))}
        </div>
      )}

      {suggestions.length > 0 && (
        <section className="card card-white" aria-label="Found in your calendar">
          <div className="card-head"><div className="flex flex-col"><h2>Found in your calendar</h2><span className="xs">Add them to get reminders a week ahead.</span></div></div>
          <div className="flex flex-col">
            {suggestions.map((s) => (
              <form key={`${s.title}${s.month}${s.day}`} action={addSuggestion} className="suggest-row">
                {(["title", "kind", "month", "day"] as const).map((k) => <input key={k} type="hidden" name={k} value={String(s[k])} />)}
                <input type="hidden" name="personId" value={s.personId ?? ""} />
                <CalendarPlus aria-hidden className="suggest-icon" />
                <span className="flex-1 min-w-0"><span className="t truncate block">{s.title}</span><span className="xs">{s.day} {MONTHS_LONG[s.month - 1]}{s.person ? ` · ${s.person}` : ""}</span></span>
                <button className="btn-s btn-sm" type="submit" aria-label={`Add ${s.title}`}>Add</button>
              </form>
            ))}
          </div>
        </section>
      )}

      {active.length === 0 && !showForm && suggestions.length === 0 && (
        <section className="card card-white flex flex-col items-start gap-3" style={{ padding: 28 }}>
          <div className="mini-icon"><Cake aria-hidden /></div>
          <h2 className="text-[19px] font-semibold tracking-tight">No dates yet</h2>
          <p className="muted" style={{ maxWidth: 520 }}>Add the birthdays and anniversaries you don’t want to miss, and when your passport, licence or visa runs out. You can also tell Ask Lunga: “Tolu’s birthday is 12 March”.</p>
          <Link href="/dates?add=1" className="btn-p"><Plus aria-hidden />Add a date</Link>
        </section>
      )}

      <Group title="Next 30 days" rows={soon} />
      <Group title="Later" rows={later} />
      <Group title="Passed" rows={passed} quiet />

      {archived.length > 0 && (
        <details className="card">
          <summary className="flex items-center justify-between"><span className="t">Archived ({archived.length})</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>
            {archived.map((d) => (
              <div key={d.id} className="row" style={{ flexWrap: "nowrap" }}>
                <span className="t flex-1 truncate">{d.title}</span>
                <form action={dateAction}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value="restore" /><button className="btn-s btn-sm" type="submit">Bring back</button></form>
                <form action={dateAction}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value="delete" /><button className="btn-g btn-sm" type="submit" style={{ color: "var(--danger)" }}>Delete</button></form>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Group({ title, rows, quiet }: { title: string; rows: DateWithNext[]; quiet?: boolean }) {
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="section-title" style={{ paddingLeft: 4 }}>{title}</h2>
      <div className={`card card-tight ${quiet ? "routine-quiet" : ""}`}>
        {rows.map((d) => {
          const Icon = KIND_ICON[d.kind];
          return (
            <div key={d.id} className="date-row">
              <div className={`bill-icon date-${d.kind}`}><Icon aria-hidden /></div>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="t truncate">{d.title}</span>
                <span className="xs truncate">
                  {[describeDate(d), d.milestone, d.person, d.inDays !== null ? (d.remindDays ? `reminder ${d.remindDays} days before` : "reminder on the day") : null].filter(Boolean).join(" · ")}
                </span>
                {d.note && <span className="xs truncate">{d.note}</span>}
              </div>
              <span className={`date-in ${d.inDays !== null && d.inDays <= 7 ? "date-in-soon" : ""}`}>{d.inDays === null ? "Passed" : untilText(d.inDays)}</span>
              <Link href={`/dates?edit=${d.id}`} className="btn-g btn-sm" aria-label={`Edit ${d.title}`}>Edit</Link>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function DateForm({ d, people }: { d?: DateWithNext; people: { id: string; name: string }[] }) {
  return (
    <section className="card">
      <div className="card-head"><h2>{d ? `Edit ${d.title}` : "New date"}</h2></div>
      <form action={saveDate} className="flex flex-col gap-4" key={d?.id ?? "new"}>
        {d && <input type="hidden" name="id" value={d.id} />}
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">What is it</span><input className="field" name="title" required maxLength={100} defaultValue={d?.title ?? ""} placeholder="e.g. Tolu’s birthday, Passport expires" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Kind</span>
            <select className="field" name="kind" defaultValue={d?.kind ?? "birthday"}>
              <option value="birthday">Birthday</option>
              <option value="anniversary">Anniversary</option>
              <option value="expiry">Something that expires (passport, licence, visa)</option>
              <option value="other">Something else</option>
            </select>
          </label>
        </div>
        <div className="form-row form-row-3">
          <label className="flex flex-col gap-1.5"><span className="xs">Day</span><input className="field" name="day" type="number" min={1} max={31} required defaultValue={d?.day ?? ""} placeholder="12" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Month</span>
            <select className="field" name="month" defaultValue={d?.month ?? ""} required>
              <option value="" disabled>Month</option>
              {MONTHS_LONG.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">Year (optional)</span><input className="field" name="year" type="number" min={1900} max={2200} defaultValue={d?.year ?? ""} placeholder="1986" /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Happens</span>
            <select className="field" name="repeats" defaultValue={d && !d.repeats ? "once" : "yearly"}>
              <option value="yearly">Every year</option>
              <option value="once">Once (needs the year)</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">Remind me (days before, plus on the day)</span><input className="field" name="remindDays" type="number" min={0} max={120} defaultValue={d?.remindDays ?? 7} /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Person (optional, lets Lunga draft the message)</span>
            <select className="field" name="personId" defaultValue={d?.personId ?? ""}>
              <option value="">No one</option>
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">Note (optional)</span><input className="field" name="note" maxLength={300} defaultValue={d?.note ?? ""} placeholder="e.g. Loves books, send flowers" /></label>
        </div>
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit">{d ? "Save" : "Add date"}</button>
          <Link href="/dates" className="btn-g">Cancel</Link>
          {d && (
            <span style={{ marginLeft: "auto" }}>
              <button className="btn-g btn-sm" type="submit" formAction={dateAction} name="op" value="archive">Archive</button>
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
