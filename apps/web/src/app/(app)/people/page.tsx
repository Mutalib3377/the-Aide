import Link from "next/link";
import { Cake } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getPeople } from "@/lib/queries";
import { fmtDay } from "@/lib/time";
import { initials } from "@/lib/ui";
import { setCadence } from "../reminders/actions";

export default async function PeoplePage() {
  const user = await requireUser();
  const list = await getPeople(user.id);
  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>People</h1>
          <p>Choose who you want to stay in touch with, and Lunga will nudge you when it’s been too long.</p>
        </div>
        <Link href="/dates" className="btn-s btn-pill"><Cake aria-hidden />Birthdays &amp; dates</Link>
      </header>
      <section className="card card-tight">
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "22px 0" }}>No one yet. People appear after the first sync.</p>
        ) : (
          list.map((p) => (
            <div key={p.id} className="row" style={{ flexWrap: "nowrap" }}>
              <div className="avatar" aria-hidden>{initials(p.name)}</div>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="t truncate">{p.name}</span>
                <span className="xs truncate">
                  {[p.org, p.lastContactAt ? `Last in touch ${fmtDay(p.lastContactAt, user.timezone)}` : "Not in touch yet"].filter(Boolean).join(" · ")}
                </span>
              </div>
              <form action={setCadence} className="flex gap-1.5 items-center flex-none">
                <input type="hidden" name="id" value={p.id} />
                <select className="field field-sm" name="cadence" defaultValue={p.cadenceDays ? String(p.cadenceDays) : ""} aria-label={`Keep in touch with ${p.name}`}>
                  <option value="">No reminder</option>
                  <option value="14">Every 2 weeks</option>
                  <option value="30">Monthly</option>
                  <option value="90">Quarterly</option>
                </select>
                <button className="btn-g btn-sm" type="submit">Save</button>
              </form>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
