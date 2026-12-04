import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getInbox, type InboxTab } from "@/lib/queries";
import { fmtDateTime } from "@/lib/time";
import { initials } from "@/lib/ui";

const TABS: { id: InboxTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "urgent", label: "Urgent" },
  { id: "needs_reply", label: "Needs reply" },
  { id: "handled", label: "Handled" },
  { id: "fyi", label: "FYI" },
];

/** Only the two categories that ask something of her get a colour. */
const TAG: Record<string, { label: string; cls: string }> = {
  urgent: { label: "Urgent", cls: "chip chip-red" },
  needs_reply: { label: "Needs reply", cls: "chip chip-amber" },
};

const EMPTY: Record<InboxTab, string> = {
  all: "No email yet. It appears here after the first sync.",
  urgent: "Nothing urgent.",
  needs_reply: "No one is waiting on you.",
  handled: "Nothing here yet.",
  fyi: "Nothing here yet.",
};

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const user = await requireUser();
  const { tab: raw } = await searchParams;
  const tab = TABS.find((t) => t.id === raw)?.id ?? "all";
  const { list, counts } = await getInbox(user.id, tab);
  const unsorted = counts.unsorted ?? 0;
  return (
    <div className="page">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Inbox</h1>
          <p>Sorted by what needs you.{unsorted > 0 && ` Still sorting ${unsorted}.`}</p>
        </div>
        <Link className="btn-s btn-sm" href="/inbox/rules"><SlidersHorizontal aria-hidden /> Rules</Link>
      </header>

      <nav className="segmented" aria-label="Inbox filters">
        {TABS.map((t) => (
          <Link key={t.id} href={t.id === "all" ? "/inbox" : `/inbox?tab=${t.id}`} aria-current={t.id === tab ? "page" : undefined}>
            {t.label}
            {counts[t.id] ? <span>{counts[t.id]}</span> : null}
          </Link>
        ))}
      </nav>

      <section className="card card-tight">
        {list.length === 0 ? (
          <p className="empty" style={{ padding: "22px 0" }}>{EMPTY[tab]}</p>
        ) : (
          list.map((m) => {
            const tag = tab === "all" && m.triage ? TAG[m.triage] : undefined;
            const from = m.fromName ?? m.fromAddress ?? "Unknown sender";
            return (
              <article key={m.id} className="row" style={{ flexWrap: "nowrap", alignItems: "flex-start", gap: 14 }}>
                <div className="avatar" aria-hidden style={{ marginTop: 2 }}>{initials(from)}</div>
                <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <div className="flex items-baseline gap-2.5">
                    <span className="t truncate">{from}</span>
                    {tag && <span className={tag.cls}>{tag.label}</span>}
                    {!m.triage && <span className="chip">Sorting</span>}
                    <span className="xs ml-auto whitespace-nowrap tabular-nums">{fmtDateTime(m.receivedAt, user.timezone)}</span>
                  </div>
                  <span className="text-[14px] font-medium truncate" style={{ color: "var(--ink-2)" }}>{m.subject || "(no subject)"}</span>
                  <span className="s truncate">{m.triageReason ?? m.snippet}</span>
                </div>
              </article>
            );
          })
        )}
      </section>
    </div>
  );
}
