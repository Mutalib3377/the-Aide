import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getPromises } from "@/lib/queries";
import { fmtDateTime, fmtDay } from "@/lib/time";
import { closePromise } from "./actions";

export default async function PromisesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab: raw } = await searchParams;
  const tab = raw === "owed" ? "owed" : "owe";
  const list = await getPromises(user.id);
  const owe = list.filter((p) => p.direction === "owe");
  const owed = list.filter((p) => p.direction === "owed");
  const items = tab === "owe" ? owe : owed;
  const now = Date.now();
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Promises</h1>
        <p>What you’ve said you’ll do, and what others owe you, found in your email.</p>
      </header>

      <nav className="segmented" aria-label="Promise filters">
        <Link href="/promises" aria-current={tab === "owe" ? "page" : undefined}>You owe{owe.length > 0 && <span>{owe.length}</span>}</Link>
        <Link href="/promises?tab=owed" aria-current={tab === "owed" ? "page" : undefined}>Owed to you{owed.length > 0 && <span>{owed.length}</span>}</Link>
      </nav>

      <section className="card card-tight">
        {items.length === 0 ? (
          <p className="empty" style={{ padding: "22px 0" }}>{tab === "owe" ? "You don’t owe anyone anything right now." : "No one owes you anything right now."}</p>
        ) : (
          items.map((p) => {
            const overdue = p.dueAt && p.dueAt.getTime() < now;
            return (
              <article key={p.id} className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start" }}>
                <div className="flex flex-col gap-1 min-w-0 flex-1">
                  <span className="t">{p.text}</span>
                  <span className="xs">
                    {p.dueAt ? <span className={overdue ? "text-danger" : undefined}>{overdue ? "Overdue, was due" : "Due"} {fmtDateTime(p.dueAt, user.timezone)}</span> : "No due date"}
                    {p.person && ` · ${p.person}`}
                  </span>
                  {p.sourceExcerpt && (
                    <details className="xs">
                      <summary>Where this came from</summary>
                      <blockquote className="quote">“{p.sourceExcerpt}”</blockquote>
                      <span>
                        {p.sourceType === "meeting" && p.meetingId ? <Link href={`/meetings/${p.meetingId}`} className="underline">Meeting “{p.sourceSubject}”</Link> : p.sourceType === "email" && p.sourceSubject ? `Email “${p.sourceSubject}”` : p.sourceType}
                        {p.sourceAt && `, ${fmtDay(p.sourceAt, user.timezone)}`}
                      </span>
                    </details>
                  )}
                </div>
                <form action={closePromise} className="flex gap-1 flex-none">
                  <input type="hidden" name="id" value={p.id} />
                  <button className="btn-s btn-sm" name="status" value="done">Done</button>
                  <button className="btn-g btn-sm" name="status" value="dropped" title="Not a real promise">Dismiss</button>
                </form>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
