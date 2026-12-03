import { requireUser } from "@/lib/auth";
import { getPromises } from "@/lib/queries";
import { fmtDateTime, fmtDay } from "@/lib/time";
import { closePromise } from "./actions";

export default async function PromisesPage() {
  const user = await requireUser();
  const list = await getPromises(user.id);
  const now = Date.now();
  const groups = [
    { title: "You owe", items: list.filter((p) => p.direction === "owe") },
    { title: "Owed to you", items: list.filter((p) => p.direction === "owed") },
  ];
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Promises</h1>
        <p className="s text-sm">Everything you’ve promised and everything you’re owed. Aide finds these in your email and shows the exact words they came from.</p>
      </div>
      <div className="grid-cards">
        {groups.map((g) => (
          <section key={g.title} className="card">
            <h2>{g.title} ({g.items.length})</h2>
            {g.items.length === 0 ? (
              <p className="empty">Nothing yet.</p>
            ) : (
              g.items.map((p) => {
                const overdue = p.dueAt && p.dueAt.getTime() < now;
                return (
                  <div key={p.id} className="item" style={{ gap: 4 }}>
                    <span className="t">{p.text}</span>
                    <span className="xs" style={overdue ? { color: "#B91C1C", fontWeight: 600 } : undefined}>
                      {p.dueAt ? `${overdue ? "Overdue · was due" : "Due"} ${fmtDateTime(p.dueAt, user.timezone)}` : "No due date"}
                      {p.person && ` · ${p.person}`}
                    </span>
                    {p.sourceExcerpt && (
                      <blockquote className="xs" style={{ borderLeft: "2px solid var(--line, #E4E4E7)", paddingLeft: 8, margin: "2px 0", fontStyle: "italic" }}>
                        “{p.sourceExcerpt}”
                      </blockquote>
                    )}
                    <span className="xs">
                      From {p.sourceType === "email" && p.sourceSubject ? `email “${p.sourceSubject}”` : p.sourceType}
                      {p.sourceAt && `, ${fmtDay(p.sourceAt, user.timezone)}`}
                    </span>
                    <form action={closePromise} className="flex gap-2" style={{ marginTop: 4 }}>
                      <input type="hidden" name="id" value={p.id} />
                      <button className="btn-s" name="status" value="done">Mark done</button>
                      <button className="btn-s" name="status" value="dropped" title="Not a real promise">Dismiss</button>
                    </form>
                  </div>
                );
              })
            )}
          </section>
        ))}
      </div>
    </>
  );
}
