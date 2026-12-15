import Link from "next/link";
import { AlarmClock, ChevronRight, CreditCard, Mail, Plus, Receipt, RefreshCw, Search, Sparkles } from "lucide-react";
import { addDays, billTotals, formatMoney, KIND_LABEL, localDay, REPEAT_LABEL, whenText } from "@aide/ai";
import type { Bill } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { getBills } from "@/lib/queries";
import { billAction, checkEmailForBills, saveBill } from "./actions";

type Row = Awaited<ReturnType<typeof getBills>>[number];

const KIND_ICON = { bill: Receipt, renewal: RefreshCw, trial: Sparkles } as const;
const niceDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

/** A sensible default currency from where she is. */
function homeCurrency(tz: string): string {
  const map: Record<string, string> = { "Africa/Lagos": "NGN", "Africa/Accra": "GHS", "Africa/Nairobi": "KES", "Africa/Johannesburg": "ZAR", "Europe/London": "GBP", "Asia/Dubai": "AED", "Asia/Kolkata": "INR" };
  return map[tz] ?? (tz.startsWith("America/") ? "USD" : tz.startsWith("Europe/") ? "EUR" : "USD");
}

export default async function BillsPage({ searchParams }: { searchParams: Promise<{ add?: string; edit?: string; error?: string; saved?: string; checked?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const today = localDay(new Date(), user.timezone);
  const all = await getBills(user.id, today);
  const upcoming = all.filter((b) => b.status === "upcoming");
  const closed = all.filter((b) => b.status !== "upcoming" && (b.paidAt ?? b.updatedAt) > new Date(Date.now() - 60 * 86400_000));
  // A repeating bill she just paid stays upcoming (moved to its next date) but shows in "Recently paid" too.
  const recentlyPaid = upcoming.filter((b) => b.paidAt && b.paidAt > new Date(Date.now() - 14 * 86400_000));
  const overdue = upcoming.filter((b) => b.dueDay < today);
  const week = upcoming.filter((b) => b.dueDay >= today && b.dueDay <= addDays(today, 7));
  const later = upcoming.filter((b) => b.dueDay > addDays(today, 7));
  const totals = billTotals(upcoming, today);
  const trials = upcoming.filter((b) => b.kind === "trial" && b.dueDay <= addDays(today, 14));
  const editing = q.edit ? all.find((b) => b.id === q.edit) : undefined;
  const showForm = !!editing || q.add === "1";
  const counts = new Map<string, number>();
  for (const b of all) if (b.currency) counts.set(b.currency, (counts.get(b.currency) ?? 0) + 1);
  const currency = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? homeCurrency(user.timezone);

  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Bills &amp; renewals</h1>
          <p>What’s due, what renews by itself, and free trials about to turn paid. Lunga finds them in your email.</p>
        </div>
        {!showForm && (
          <div className="flex gap-2 flex-wrap">
            <form action={checkEmailForBills}><button className="btn-s btn-pill" type="submit"><Search aria-hidden />Check my email</button></form>
            <Link href="/bills?add=1" className="btn-p btn-pill"><Plus aria-hidden />Add a bill</Link>
          </div>
        )}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.saved && <p role="status" className="notice notice-good"><span className="notice-text">Saved.</span></p>}
      {q.checked && <p role="status" className="notice notice-good"><Mail aria-hidden /><span className="notice-text">{q.checked}</span></p>}

      {showForm && <BillForm b={editing} currency={currency} />}

      {upcoming.length > 0 && (
        <div className="stats">
          <div className="stat stat-bill">
            <span>Due in the next 30 days</span>
            <b>{totals.soon[0] ?? totals.dueSoon}</b>
            <span>{totals.soon.length > 1 ? `plus ${totals.soon.slice(1).join(", ")}` : `${totals.dueSoon} ${totals.dueSoon === 1 ? "payment" : "payments"}`}</span>
          </div>
          <div className="stat stat-bill">
            <span>Repeating costs</span>
            <b>{totals.monthly[0] ?? "None"}</b>
            <span>{totals.monthly.length ? `a month${totals.monthly.length > 1 ? `, plus ${totals.monthly.slice(1).join(", ")}` : ""}` : "No subscriptions with an amount yet"}</span>
          </div>
          <div className={`stat stat-bill ${overdue.length ? "stat-bad" : ""}`}>
            <span>{overdue.length ? "Overdue" : "Free trials ending"}</span>
            <b>{overdue.length || trials.length}</b>
            <span>{overdue.length ? overdue.map((b) => b.name).slice(0, 3).join(", ") : trials.length ? trials.map((b) => b.name).slice(0, 3).join(", ") : "in the next 2 weeks"}</span>
          </div>
        </div>
      )}

      {upcoming.length === 0 && !showForm && (
        <section className="card card-white flex flex-col items-start gap-3" style={{ padding: 28 }}>
          <div className="mini-icon"><CreditCard aria-hidden /></div>
          <h2 className="text-[19px] font-semibold tracking-tight">Nothing to pay yet</h2>
          <p className="muted" style={{ maxWidth: 520 }}>Lunga reads invoices, renewal notices, receipts and trial emails as they arrive and lists them here, a few days’ warning before each. You can also add rent, school fees or anything else yourself.</p>
          <div className="flex gap-2 flex-wrap">
            <form action={checkEmailForBills}><button className="btn-p" type="submit"><Search aria-hidden />Check my email now</button></form>
            <Link href="/bills?add=1" className="btn-s">Add one myself</Link>
          </div>
        </section>
      )}

      <Section title="Overdue" rows={overdue} today={today} tone="bad" />
      <Section title="This week" rows={week} today={today} />
      <Section title="Later" rows={later} today={today} />

      {(closed.length > 0 || recentlyPaid.length > 0) && (
        <details className="card">
          <summary className="flex items-center justify-between"><span className="t">Recently paid or stopped ({closed.length + recentlyPaid.length})</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>
            {recentlyPaid.map((b) => (
              <div key={`p${b.id}`} className="row" style={{ flexWrap: "nowrap" }}>
                <span className="t flex-1 truncate">{b.name}</span>
                <span className="xs">Paid {b.paidAt!.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: user.timezone })} · next {niceDay(b.dueDay)}</span>
              </div>
            ))}
            {closed.map((b) => (
              <div key={b.id} className="row" style={{ flexWrap: "nowrap" }}>
                <span className="t flex-1 truncate">{b.name}</span>
                <span className="xs">{b.status === "paid" ? (b.kind === "trial" ? "Dealt with" : "Paid") : "Cancelled"}</span>
                <form action={billAction}><input type="hidden" name="id" value={b.id} /><input type="hidden" name="op" value="upcoming" /><button className="btn-g btn-sm" type="submit">Undo</button></form>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Section({ title, rows, today, tone }: { title: string; rows: Row[]; today: string; tone?: "bad" }) {
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="section-title" style={{ paddingLeft: 4, color: tone === "bad" ? "var(--red)" : undefined }}>{title}</h2>
      <div className="card card-tight">{rows.map((b) => <BillRow key={b.id} b={b} today={today} />)}</div>
    </section>
  );
}

function BillRow({ b, today }: { b: Row; today: string }) {
  const Icon = KIND_ICON[b.kind];
  const money = formatMoney(b.amount, b.currency);
  const late = b.dueDay < today;
  const soon = !late && b.dueDay <= addDays(today, 2);
  const verb = b.kind === "trial" ? "Ends" : b.kind === "renewal" ? "Renews" : "Due";
  return (
    <div className={`bill ${late ? "bill-late" : ""}`}>
      <div className={`bill-icon bill-${b.kind}`}><Icon aria-hidden /></div>
      <div className="flex flex-col gap-1 min-w-0 flex-1">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="t truncate">{b.name}</span>
          {b.kind !== "bill" && <span className={`chip ${b.kind === "trial" ? "chip-amber" : ""}`}>{b.kind === "trial" ? "Free trial" : "Auto-renews"}</span>}
        </span>
        <span className={`xs ${late ? "text-danger" : soon ? "bill-soon" : ""}`}>
          <AlarmClock aria-hidden className="inline-icon" />
          {verb} {niceDay(b.dueDay)} · {whenText(b.dueDay, today)}{b.repeat !== "none" ? ` · ${REPEAT_LABEL[b.repeat].toLowerCase()}` : ""}
        </span>
        {b.email && (
          <span className="xs truncate" title={b.excerpt ?? undefined}><Mail aria-hidden className="inline-icon" />From an email: {b.email.subject ?? b.email.from ?? b.email.fromAddress}</span>
        )}
        {b.note && <span className="xs truncate">{b.note}</span>}
        {b.kind === "trial" && <span className="xs">Cancel before then if you don’t want to keep it.</span>}
      </div>
      <div className="bill-side">
        <b className="bill-amount">{money ?? <span className="xs">No amount</span>}</b>
        <div className="flex gap-1.5 items-center flex-wrap justify-end">
          <Link href={`/bills?edit=${b.id}`} className="btn-g btn-sm">Edit</Link>
          {b.kind !== "bill" && (
            <form action={billAction}><input type="hidden" name="id" value={b.id} /><input type="hidden" name="op" value="cancelled" /><button className="btn-s btn-sm" type="submit">I cancelled it</button></form>
          )}
          <form action={billAction}>
            <input type="hidden" name="id" value={b.id} />
            <input type="hidden" name="op" value="paid" />
            <button className="btn-p btn-sm" type="submit" aria-label={`${b.kind === "trial" ? "Keep" : "Mark paid"}: ${b.name}`}>{b.kind === "trial" ? "Keep it" : b.kind === "renewal" ? "Renewed" : "Paid"}</button>
          </form>
        </div>
      </div>
    </div>
  );
}

function BillForm({ b, currency }: { b?: Bill & { email?: unknown }; currency: string }) {
  return (
    <section className="card">
      <div className="card-head"><h2>{b ? `Edit ${b.name}` : "New bill"}</h2></div>
      <form action={saveBill} className="flex flex-col gap-4" key={b?.id ?? "new"}>
        {b && <input type="hidden" name="id" value={b.id} />}
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Name</span><input className="field" name="name" required maxLength={80} defaultValue={b?.name ?? ""} placeholder="e.g. Rent, DStv, Netflix, School fees" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">What kind</span>
            <select className="field" name="kind" defaultValue={b?.kind ?? "bill"}>
              <option value="bill">{KIND_LABEL.bill}</option>
              <option value="renewal">{KIND_LABEL.renewal} (subscription)</option>
              <option value="trial">{KIND_LABEL.trial}</option>
            </select>
          </label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Amount (optional)</span>
            <span className="flex gap-2">
              <input className="field" name="currency" defaultValue={b?.currency ?? currency} maxLength={3} style={{ width: 84, textTransform: "uppercase" }} aria-label="Currency" />
              <input className="field flex-1" name="amount" inputMode="decimal" defaultValue={b?.amount ? String(Number(b.amount)) : ""} placeholder="e.g. 29500" />
            </span>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">Due, renews or trial ends on</span><input className="field" name="dueDay" type="date" required defaultValue={b?.dueDay ?? ""} /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Repeats</span>
            <select className="field" name="repeat" defaultValue={b?.repeat ?? "none"}>
              {(["none", "monthly", "yearly", "quarterly", "weekly"] as const).map((r) => <option key={r} value={r}>{REPEAT_LABEL[r]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">Remind me (days before)</span><input className="field" name="remindDays" type="number" min={0} max={60} defaultValue={b?.remindDays ?? 3} /></label>
        </div>
        <label className="flex flex-col gap-1.5"><span className="xs">Note (optional)</span><input className="field" name="note" maxLength={300} defaultValue={b?.note ?? ""} placeholder="e.g. Pay from the business account" /></label>
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit">{b ? "Save" : "Add bill"}</button>
          <Link href="/bills" className="btn-g">Cancel</Link>
          {b && (
            <span style={{ marginLeft: "auto" }}>
              <button className="btn-g btn-sm" type="submit" formAction={billAction} name="op" value="dismissed" style={{ color: "var(--danger)" }}>Not mine, remove</button>
            </span>
          )}
        </div>
      </form>
    </section>
  );
}
