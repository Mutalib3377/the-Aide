import { requireUser } from "@/lib/auth";
import { getPeople } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";

export default async function PeoplePage() {
  const user = await requireUser();
  const list = await getPeople(user.id);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>People</h1>
        <p className="s text-sm">
          Everyone you email or meet with, found from Gmail and Calendar. Newsletters and automated senders are left out. Full profiles arrive in Phase 3.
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
            </div>
          ))
        )}
      </section>
    </>
  );
}
