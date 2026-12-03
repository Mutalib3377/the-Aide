import { requireUser } from "@/lib/auth";
import { getPromises } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";

export default async function PromisesPage() {
  const user = await requireUser();
  const list = await getPromises(user.id);
  const groups = [
    { title: "You owe", items: list.filter((p) => p.direction === "owe") },
    { title: "Owed to you", items: list.filter((p) => p.direction === "owed") },
  ];
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Promises</h1>
        <p className="s text-sm">Everything you’ve promised and everything you’re owed, with where it came from. Found automatically from Sprint 3.</p>
      </div>
      <div className="grid-cards">
        {groups.map((g) => (
          <section key={g.title} className="card">
            <h2>{g.title} ({g.items.length})</h2>
            {g.items.length === 0 ? (
              <p className="empty">Nothing yet.</p>
            ) : (
              g.items.map((p) => (
                <div key={p.id} className="item" style={{ gap: 4 }}>
                  <span className="t">{p.text}</span>
                  <span className="xs">
                    {p.dueAt ? `Due ${fmtDateTime(p.dueAt, user.timezone)}` : "No due date"} · from {p.sourceType}
                  </span>
                </div>
              ))
            )}
          </section>
        ))}
      </div>
    </>
  );
}
