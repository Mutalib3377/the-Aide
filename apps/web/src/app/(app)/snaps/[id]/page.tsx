import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Check, ChevronRight, CircleCheck, Contact, Handshake, Plane, Receipt, ScanText, type LucideIcon } from "lucide-react";
import { formatMoney, localDay, SNAP_KIND_LABEL, snapCard, snapLetter, snapNotes, snapReceipt } from "@aide/ai";
import type { Snap, SnapFiled } from "@aide/db";
import { KIND_ICON } from "../ui";
import { requireUser } from "@/lib/auth";
import { getSnap } from "@/lib/queries";
import { fileSnapCard, keepSnapReceipt, snapBill, snapStatus, snapTodos } from "../actions";

const FILED_ICON: Record<SnapFiled["type"], LucideIcon> = { person: Contact, bill: Receipt, promise: Handshake, trip: Plane };
const FILED_HREF = (f: SnapFiled) => (f.type === "person" ? "/people" : f.type === "bill" ? "/bills" : f.type === "promise" ? "/promises" : `/trips/${f.id}`);
const shortDay = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

type Trips = NonNullable<Awaited<ReturnType<typeof getSnap>>>["trips"];

export default async function SnapPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ done?: string; error?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const today = localDay(new Date(), user.timezone);
  const data = await getSnap(user.id, id, today);
  if (!data) notFound();
  const { snap, trips, suggested } = data;
  const Icon = KIND_ICON[snap.kind];
  const created = snap.createdAt.toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: user.timezone });

  return (
    <div className="page page-narrow">
      <Link href="/snaps" className="xs flex items-center gap-1" style={{ width: "fit-content" }}><ArrowLeft size={14} aria-hidden />All snaps</Link>
      <header className="snap-head">
        <div className={`bill-icon snap-kind snap-kind-${snap.kind}`}><Icon aria-hidden /></div>
        <div className="flex flex-col gap-1 min-w-0">
          <span className="xs">{SNAP_KIND_LABEL[snap.kind]} · {created}{snap.status === "dismissed" ? " · Hidden" : ""}</span>
          <h1 className="text-[26px] font-semibold tracking-tight">{snap.title}</h1>
          {snap.summary && <p className="muted">{snap.summary}</p>}
        </div>
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.done && <p role="status" className="notice notice-good"><CircleCheck aria-hidden /><span className="notice-text">{q.done}</span></p>}

      {snap.filed.length > 0 && (
        <section className="card card-tight" aria-label="Filed">
          {snap.filed.map((f) => {
            const FI = FILED_ICON[f.type];
            return (
              <Link key={`${f.type}${f.id}`} href={FILED_HREF(f)} className="row" style={{ flexWrap: "nowrap" }}>
                <Check size={16} aria-hidden style={{ color: "var(--green)", flex: "none" }} />
                <FI size={16} aria-hidden style={{ color: "var(--faint)", flex: "none" }} />
                <span className="t flex-1 truncate">{f.label}</span>
                <ChevronRight size={16} aria-hidden style={{ color: "var(--faint)" }} />
              </Link>
            );
          })}
        </section>
      )}

      {snap.kind === "card" && <CardForm snap={snap} />}
      {snap.kind === "receipt" && <ReceiptForms snap={snap} trips={trips} suggested={suggested} today={today} />}
      {snap.kind === "letter" && <LetterForms snap={snap} />}
      {snap.kind === "notes" && <NotesForm snap={snap} />}

      {snap.text && (
        <details className="card">
          <summary className="flex items-center justify-between"><span className="t flex items-center gap-2"><ScanText size={18} aria-hidden />What Lunga read</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <p className="snap-text">{snap.text}</p>
        </details>
      )}

      <div className="flex gap-2 flex-wrap items-center">
        {snap.status === "new" && <StatusButton id={snap.id} op="filed" label="Keep it as it is" primary={snap.kind === "other"} />}
        {snap.status !== "dismissed" ? <StatusButton id={snap.id} op="dismissed" label="Not needed" /> : <StatusButton id={snap.id} op="new" label="Bring it back" />}
        <StatusButton id={snap.id} op="delete" label="Delete" danger />
        <span className="xs">The photo itself isn’t kept, only what Lunga read from it.</span>
      </div>
    </div>
  );
}

function StatusButton({ id, op, label, primary, danger }: { id: string; op: string; label: string; primary?: boolean; danger?: boolean }) {
  return (
    <form action={snapStatus}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="op" value={op} />
      <button type="submit" className={primary ? "btn-p" : "btn-g"} style={danger ? { color: "var(--red)" } : undefined}>{label}</button>
    </form>
  );
}

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="flex flex-col gap-1.5"><span className="xs">{label}</span>{children}</label>
);

function CardForm({ snap }: { snap: Snap }) {
  const c = snapCard(snap);
  const done = snap.filed.some((f) => f.type === "person");
  return (
    <section className="card">
      <div className="card-head"><h2>{done ? "In People" : "Add to People"}</h2></div>
      <form action={fileSnapCard} className="flex flex-col gap-4">
        <input type="hidden" name="id" value={snap.id} />
        <div className="form-row">
          <Field label="Name"><input className="field" name="name" required maxLength={100} defaultValue={c?.name ?? ""} /></Field>
          <Field label="Job and company"><input className="field" name="role" maxLength={120} defaultValue={[c?.job_title, c?.company].filter(Boolean).join(", ")} /></Field>
        </div>
        <div className="form-row">
          <Field label="Email"><input className="field" name="email" type="email" maxLength={200} defaultValue={c?.emails[0] ?? ""} /></Field>
          <Field label="Phone"><input className="field" name="phone" maxLength={30} defaultValue={c?.phones[0] ?? ""} /></Field>
        </div>
        <Field label="Where you met (optional)"><input className="field" name="note" maxLength={300} placeholder="e.g. AfCFTA summit, wants a call about logistics" /></Field>
        {(c?.website || c?.address || (c && (c.emails.length > 1 || c.phones.length > 1))) && (
          <p className="xs">Also on the card: {[...(c.emails.slice(1)), ...(c.phones.slice(1)), c.website, c.address].filter(Boolean).join(" · ")}</p>
        )}
        <div><button className="btn-p" type="submit"><Contact aria-hidden />{done ? "Save again" : "Save to People"}</button></div>
      </form>
    </section>
  );
}

function ReceiptForms({ snap, trips, suggested, today }: { snap: Snap; trips: Trips; suggested: { id: string; title: string } | null; today: string }) {
  const r = snapReceipt(snap);
  const tripId = snap.tripId ?? suggested?.id ?? "";
  const trip = trips.find((t) => t.id === tripId) ?? (suggested ? { ...suggested, startDay: "", endDay: "" } : null);
  const money = snap.amount ? formatMoney(snap.amount, snap.currency) : null;
  return (
    <>
      {r?.to_pay && !snap.filed.some((f) => f.type === "bill") && (
        <section className="card">
          <div className="card-head"><h2>This looks like a bill to pay</h2></div>
          <form action={snapBill} className="flex flex-col gap-4">
            <input type="hidden" name="id" value={snap.id} />
            <div className="form-row form-row-money">
              <Field label="To"><input className="field" name="name" required maxLength={80} defaultValue={r.merchant} /></Field>
              <Field label="Amount"><input className="field" name="amount" inputMode="decimal" defaultValue={snap.amount ?? ""} /></Field>
              <Field label="Currency"><input className="field" name="currency" maxLength={3} defaultValue={snap.currency ?? ""} /></Field>
            </div>
            <Field label="Due"><input className="field" type="date" name="dueDay" required defaultValue={r.due_date ?? today} /></Field>
            <div><button className="btn-p" type="submit"><Receipt aria-hidden />Add to Bills</button></div>
          </form>
        </section>
      )}
      <section className="card">
        <div className="card-head">
          <h2>{snap.status === "filed" && !r?.to_pay ? "Receipt kept" : "Keep the receipt"}{money ? <span className="muted"> · {money}</span> : null}</h2>
        </div>
        {suggested && !snap.tripId && <p className="notice"><Plane aria-hidden /><span className="notice-text">This is from your trip <b>{suggested.title}</b>. Keep it with the trip’s receipts?</span></p>}
        <form action={keepSnapReceipt} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={snap.id} />
          <div className="form-row form-row-money">
            <Field label="Where"><input className="field" name="merchant" maxLength={80} defaultValue={r?.merchant ?? ""} /></Field>
            <Field label="Amount"><input className="field" name="amount" inputMode="decimal" defaultValue={snap.amount ?? ""} /></Field>
            <Field label="Currency"><input className="field" name="currency" maxLength={3} defaultValue={snap.currency ?? ""} /></Field>
          </div>
          <div className="form-row">
            <Field label="Date"><input className="field" type="date" name="day" defaultValue={snap.day ?? r?.date ?? ""} /></Field>
            <Field label="Trip (optional)">
              <select className="field" name="tripId" defaultValue={tripId}>
                <option value="">Not for a trip</option>
                {trips.map((t) => <option key={t.id} value={t.id}>{t.title} ({shortDay(t.startDay)} to {shortDay(t.endDay)})</option>)}
              </select>
            </Field>
          </div>
          <div><button className="btn-p" type="submit">{trip ? <><Plane aria-hidden />Keep with {trip.title}</> : "Keep receipt"}</button></div>
        </form>
      </section>
    </>
  );
}

function LetterForms({ snap }: { snap: Snap }) {
  const l = snapLetter(snap);
  const hasTodo = snap.filed.some((f) => f.type === "promise");
  return (
    <>
      {!hasTodo && <section className="card">
        <div className="card-head"><h2>What you need to do</h2></div>
        <form action={snapTodos} className="flex flex-col gap-4">
          <input type="hidden" name="id" value={snap.id} />
          <input type="hidden" name="on0" value="1" />
          <div className="form-row">
            <Field label="To do"><input className="field" name="text0" required maxLength={300} defaultValue={l?.action ?? `Deal with the letter from ${l?.from ?? "them"}`} /></Field>
            <Field label="By (optional)"><input className="field" type="date" name="due0" defaultValue={l?.deadline ?? ""} /></Field>
          </div>
          <div><button className="btn-p" type="submit"><Handshake aria-hidden />Add to Promises</button></div>
        </form>
      </section>}
      {l?.amount && !snap.filed.some((f) => f.type === "bill") && (
        <section className="card">
          <div className="card-head"><h2>It asks for money{snap.amount ? ` (${formatMoney(snap.amount, snap.currency)})` : ""}</h2></div>
          <form action={snapBill} className="flex flex-col gap-4">
            <input type="hidden" name="id" value={snap.id} />
            <div className="form-row form-row-money">
              <Field label="To"><input className="field" name="name" required maxLength={80} defaultValue={l.from} /></Field>
              <Field label="Amount"><input className="field" name="amount" inputMode="decimal" defaultValue={snap.amount ?? ""} /></Field>
              <Field label="Currency"><input className="field" name="currency" maxLength={3} defaultValue={snap.currency ?? ""} /></Field>
            </div>
            <Field label="Due"><input className="field" type="date" name="dueDay" required defaultValue={l.deadline ?? ""} /></Field>
            <div><button className="btn-s" type="submit"><Receipt aria-hidden />Add to Bills too</button></div>
          </form>
        </section>
      )}
    </>
  );
}

function NotesForm({ snap }: { snap: Snap }) {
  const actions = snapNotes(snap)?.actions ?? [];
  if (!actions.length || snap.filed.some((f) => f.type === "promise")) return null;
  return (
    <section className="card">
      <div className="card-head"><h2>To-dos on it ({actions.length})</h2></div>
      <form action={snapTodos} className="flex flex-col gap-1">
        <input type="hidden" name="id" value={snap.id} />
        {actions.map((a, i) => (
          <div key={i} className="snap-todo">
            <input type="checkbox" name={`on${i}`} value="1" defaultChecked aria-label={`Add "${a.text}"`} />
            <input type="hidden" name={`mine${i}`} value={a.mine ? "1" : "0"} />
            <input className="field flex-1" name={`text${i}`} maxLength={300} defaultValue={a.text} aria-label="To do" />
            <span className="xs snap-owner">{a.mine ? "You" : (a.owner ?? "Someone")}</span>
            <input className="field snap-due" type="date" name={`due${i}`} defaultValue={a.due_date ?? ""} aria-label="By" />
          </div>
        ))}
        <p className="xs" style={{ margin: "6px 0 10px" }}>Yours go under “I owe”; other people’s under “Owed to me”.</p>
        <div><button className="btn-p" type="submit"><Handshake aria-hidden />Add ticked to Promises</button></div>
      </form>
    </section>
  );
}
