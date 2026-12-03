import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { getInbox, type InboxTab } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";

const TABS: { id: InboxTab; label: string }[] = [
  { id: "all", label: "All mail" },
  { id: "urgent", label: "Urgent" },
  { id: "needs_reply", label: "Needs reply" },
  { id: "handled", label: "Handled" },
  { id: "fyi", label: "FYI" },
];

const BADGE: Record<string, { label: string; bg: string; fg: string }> = {
  urgent: { label: "Urgent", bg: "#FEE2E2", fg: "#B91C1C" },
  needs_reply: { label: "Needs reply", bg: "#FEF3C7", fg: "#92400E" },
  handled: { label: "Handled", bg: "#DCFCE7", fg: "#166534" },
  fyi: { label: "FYI", bg: "#F4F4F5", fg: "#52525B" },
};

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab: raw } = await searchParams;
  const tab = TABS.find((t) => t.id === raw)?.id ?? "all";
  const { list, counts } = await getInbox(user.id, tab);
  const unsorted = counts.unsorted ?? 0;
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Inbox</h1>
        <p className="s text-sm">
          Your email from Gmail, sorted by Aide. Each email says why it landed where it did.
          {unsorted > 0 && ` Aide is still sorting ${unsorted} email${unsorted === 1 ? "" : "s"}.`}
        </p>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist">
        {TABS.map((t) => (
          <Link key={t.id} role="tab" aria-selected={t.id === tab} href={`/inbox?tab=${t.id}`} className="btn-s" style={t.id === tab ? { background: "var(--ink)", color: "#fff", borderColor: "var(--ink)" } : undefined}>
            {t.label}
            {counts[t.id] ? <span style={{ opacity: 0.7, marginLeft: 6 }}>{counts[t.id]}</span> : null}
          </Link>
        ))}
      </div>
      <section className="card" style={{ padding: "4px 18px", gap: 0 }}>
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "28px 0" }}>{tab === "urgent" ? "Nothing urgent. Nice." : "No email here yet."}</p>
        ) : (
          list.map((m) => {
            const badge = m.triage ? BADGE[m.triage] : undefined;
            return (
              <div key={m.id} className="row">
                <div className="flex flex-col gap-1 min-w-0" style={{ flex: "1 1 300px" }}>
                  <div className="flex gap-2 items-baseline flex-wrap">
                    <span className="t">{m.fromName ?? m.fromAddress}</span>
                    <span className="xs">{fmtDateTime(m.receivedAt, user.timezone)}</span>
                    {badge ? (
                      <span className="pill" style={{ background: badge.bg, color: badge.fg, fontWeight: 500, padding: "2px 8px" }}>{badge.label}</span>
                    ) : (
                      <span className="pill" style={{ background: "#F4F4F5", color: "#71717A", fontWeight: 500, padding: "2px 8px" }}>Sorting…</span>
                    )}
                  </div>
                  <span className="text-sm font-medium">{m.subject || "(no subject)"}</span>
                  {m.snippet && <span className="s">{m.snippet}</span>}
                  {m.triageReason && <span className="xs">Why: {m.triageReason}</span>}
                </div>
              </div>
            );
          })
        )}
      </section>
    </>
  );
}
