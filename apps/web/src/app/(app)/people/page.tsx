import { requireUser } from "@/lib/auth";
import { getPeople } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";
import { setCadence } from "../reminders/actions";

export default async function PeoplePage() {
  const user = await requireUser();
  const list = await getPeople(user.id);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>People</h1>
        <p className="s text-sm">
          Everyone you email or meet with, found from Gmail and Calendar. Newsletters and automated senders are left out. Choose how often you want to be in touch with someone and Aide will nudge you when it's been too long.
        </p>
      </div>
      <section className="card" style={{ padding: "4px 18px", gap: 0 }}>
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "28px 0" }}>No people yet. They appear after the first sync.</p>
        ) : (
          list.map((p) => (
            <div key={p.id} className="row">
              <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 240px" }}>
                <span className="t">{p.name}</span>
                <span className="xs">{[p.emails[0], p.org].filter(Boolean).join(" · ")}</span>
              </div>
              <span className="xs">{p.lastContactAt ? `Last contact ${fmtDateTime(p.lastContactAt, user.timezone)}` : "No contact yet"}</span>
              <form action={setCadence} className="flex gap-1.5 items-center">
                <input type="hidden" name="id" value={p.id} />
                <select className="field" name="cadence" defaultValue={p.cadenceDays ? String(p.cadenceDays) : ""} aria-label={`Keep in touch with ${p.name}`} style={{ width: 150 }}>
                  <option value="">No reminder</option>
                  <option value="14">Every 2 weeks</option>
                  <option value="30">Monthly</option>
                  <option value="90">Quarterly</option>
                </select>
                <button className="btn-s" type="submit">Save</button>
              </form>
            </div>
          ))
        )}
      </section>
    </>
  );
}
