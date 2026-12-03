import { requireUser } from "@/lib/auth";
import { getActivity } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";

const WHO = { aide: "Aide", user: "You", system: "System" } as const;

export default async function ActivityPage() {
  const user = await requireUser();
  const list = await getActivity(user.id);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Activity log</h1>
        <p className="s text-sm">Everything Aide and you did, and why.</p>
      </div>
      <section className="card" style={{ padding: "4px 18px", gap: 0 }}>
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "28px 0" }}>Nothing yet.</p>
        ) : (
          list.map((a) => (
            <div key={a.id} className="row" style={{ alignItems: "flex-start" }}>
              <span className="xs" style={{ flex: "0 0 120px" }}>{fmtDateTime(a.createdAt, user.timezone)}</span>
              <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 260px" }}>
                <span className="text-sm">{a.summary}</span>
                <span className="xs">{WHO[a.actor]}{a.reason ? ` · ${a.reason}` : ""}</span>
              </div>
            </div>
          ))
        )}
      </section>
    </>
  );
}
