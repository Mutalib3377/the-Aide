import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getInbox } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";

const TABS = [
  { id: "all", label: "All mail" },
  { id: "urgent", label: "Urgent" },
  { id: "handled", label: "Handled by Aide" },
  { id: "fyi", label: "FYI" },
] as const;

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab: raw } = await searchParams;
  const tab = TABS.find((t) => t.id === raw)?.id ?? "all";
  const list = await getInbox(user.id, tab);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Inbox</h1>
        <p className="s text-sm">Your email, synced from Gmail. Aide starts sorting it into Urgent, Handled and FYI in Sprint 3.</p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <Link key={t.id} role="tab" aria-selected={t.id === tab} href={`/inbox?tab=${t.id}`} className="btn-s" style={t.id === tab ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" } : undefined}>
            {t.label}
          </Link>
        ))}
      </div>
      <section className="card" style={{ padding: "4px 18px", gap: 0 }}>
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "28px 0" }}>No email here yet.</p>
        ) : (
          list.map((m) => (
            <div key={m.id} className="row">
              <div className="flex flex-col gap-1 min-w-0" style={{ flex: "1 1 300px" }}>
                <div className="flex gap-2 items-baseline">
                  <span className="t">{m.fromName ?? m.fromAddress}</span>
                  <span className="xs">{fmtDateTime(m.receivedAt, user.timezone)}</span>
                  {m.isBulk && <span className="pill" style={{ background: "#F4F4F5", color: "#52525B", fontWeight: 500, padding: "2px 8px" }}>Newsletter</span>}
                </div>
                <span className="text-sm font-medium">{m.subject}</span>
                <span className="s">{m.triageReason ?? m.snippet}</span>
              </div>
            </div>
          ))
        )}
      </section>
    </>
  );
}
