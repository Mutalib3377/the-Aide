import Link from "next/link";
import { ChevronRight, Plane } from "lucide-react";
import { formatMoney, SNAP_KIND_LABEL } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getSnaps } from "@/lib/queries";
import { SnapButton } from "@/components/snap";
import { KIND_ICON } from "./ui";

export default async function SnapsPage() {
  const user = await requireUser();
  const snaps = await getSnaps(user.id);
  const waiting = snaps.filter((s) => s.status === "new");
  const rest = snaps.filter((s) => s.status !== "new");
  const when = (d: Date) => d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: user.timezone });
  const row = (s: (typeof snaps)[number]) => {
    const Icon = KIND_ICON[s.kind];
    const money = s.amount ? formatMoney(s.amount, s.currency) : null;
    return (
      <Link key={s.id} href={`/snaps/${s.id}`} className="row" style={{ flexWrap: "nowrap" }}>
        <span className={`bill-icon snap-kind snap-kind-${s.kind}`} style={{ width: 36, height: 36 }}><Icon aria-hidden /></span>
        <span className="flex flex-col min-w-0 flex-1">
          <span className="t truncate">{s.title}</span>
          <span className="xs truncate">{[SNAP_KIND_LABEL[s.kind], money, s.filed[0]?.label, s.filed.length > 1 ? `+${s.filed.length - 1} more` : null].filter(Boolean).join(" · ")}</span>
        </span>
        {s.tripId && <Plane size={16} aria-label="Kept with a trip" style={{ color: "var(--faint)" }} />}
        <span className="xs" style={{ flex: "none" }}>{when(s.createdAt)}</span>
        <ChevronRight size={16} aria-hidden style={{ color: "var(--faint)", flex: "none" }} />
      </Link>
    );
  };
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Snaps</h1>
        <p>Take a photo of a business card, receipt, letter or whiteboard. Lunga reads it and suggests where it goes: People, a trip’s receipts, Bills or Promises. Everything it reads can be found later with Memory.</p>
      </header>
      <SnapButton variant="panel" />
      {waiting.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="To file">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>To file ({waiting.length})</h2>
          <div className="card card-tight">{waiting.map(row)}</div>
        </section>
      )}
      {rest.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Filed">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>Filed</h2>
          <div className="card card-tight">{rest.map(row)}</div>
        </section>
      )}
    </div>
  );
}
