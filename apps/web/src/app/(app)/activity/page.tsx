import { requireUser } from "@/lib/auth";
import { getActivity } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";

const WHO = { aide: "Lunga", user: "You", system: "System" } as const;

export default async function ActivityPage() {
  const user = await requireUser();
  const list = await getActivity(user.id);
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Activity</h1>
        <p>Everything Lunga did, and why.</p>
      </header>
      <section className="card card-tight">
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "22px 0" }}>Nothing yet.</p>
        ) : (
          list.map((a) => (
            <div key={a.id} className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
              <span className={a.actor === "aide" ? "dot" : "dot dot-grey"} style={{ marginTop: 7 }} aria-hidden />
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="text-[14px]">{a.summary}</span>
                <span className="xs">{WHO[a.actor]} · {fmtDateTime(a.createdAt, user.timezone)}{a.reason ? ` · ${a.reason}` : ""}</span>
              </div>
            </div>
          ))
        )}
      </section>
    </div>
  );
}
