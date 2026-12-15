import Link from "next/link";
import { ChevronRight, CircleAlert, ExternalLink, Mail, Package, PackageCheck, Plane, Plus, Search, Truck } from "lucide-react";
import { dueText, isLate, localDay, STATUS_LABEL, STEPS, trackingLink } from "@aide/ai";
import type { Delivery } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { getDeliveries } from "@/lib/queries";
import { checkEmailForDeliveries, deliveryAction, saveDelivery } from "./actions";

type Away = Awaited<ReturnType<typeof getDeliveries>>["away"];
const OPEN = new Set(["ordered", "shipped", "out_for_delivery", "problem"]);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function DeliveriesPage({ searchParams }: { searchParams: Promise<{ add?: string; edit?: string; error?: string; saved?: string; checked?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const today = localDay(new Date(), user.timezone);
  const { list, away } = await getDeliveries(user.id, today);
  const open = list.filter((d) => OPEN.has(d.status));
  const needs = open.filter((d) => d.status === "problem" || isLate(d, today));
  const todays = open.filter((d) => !needs.includes(d) && (d.status === "out_for_delivery" || d.expectedDay === today));
  const onWay = open.filter((d) => !needs.includes(d) && !todays.includes(d));
  const closed = list.filter((d) => !OPEN.has(d.status));
  const editing = q.edit ? list.find((d) => d.id === q.edit) : undefined;
  const showForm = !!editing || q.add === "1";

  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Deliveries</h1>
          <p>{open.length ? `${plural(open.length, "parcel")} on the way${todays.length ? `, ${todays.length} arriving today` : ""}.` : "Things you ordered, tracked from the order email to your door."} Lunga reads order and shipping emails and tells you when something’s late.</p>
        </div>
        {!showForm && (
          <div className="flex gap-2 flex-wrap">
            <form action={checkEmailForDeliveries}><button className="btn-s btn-pill" type="submit"><Search aria-hidden />Check my email</button></form>
            <Link href="/deliveries?add=1" className="btn-p btn-pill"><Plus aria-hidden />Track something</Link>
          </div>
        )}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.saved && <p role="status" className="notice notice-good"><span className="notice-text">Saved.</span></p>}
      {q.checked && <p role="status" className="notice notice-good"><Mail aria-hidden /><span className="notice-text">{q.checked}</span></p>}

      {showForm && <DeliveryForm d={editing} />}

      {!open.length && !showForm && (
        <section className="card card-white flex flex-col items-start gap-3" style={{ padding: 28 }}>
          <div className="mini-icon"><Package aria-hidden /></div>
          <h2 className="text-[19px] font-semibold tracking-tight">Nothing on the way</h2>
          <p className="muted" style={{ maxWidth: 520 }}>When an order confirmation or shipping email arrives, Lunga adds it here and follows it until it’s delivered. You can also track something yourself, or tell Ask Lunga: “I ordered a chair from Jumia, it comes Friday”.</p>
          <div className="flex gap-2 flex-wrap">
            <form action={checkEmailForDeliveries}><button className="btn-p" type="submit"><Search aria-hidden />Check my email now</button></form>
            <Link href="/deliveries?add=1" className="btn-s">Track something myself</Link>
          </div>
        </section>
      )}

      <Section title="Needs you" rows={needs} today={today} away={away} tone="bad" />
      <Section title="Arriving today" rows={todays} today={today} away={away} />
      <Section title="On the way" rows={onWay} today={today} away={away} />

      {closed.length > 0 && (
        <details className="card">
          <summary className="flex items-center justify-between"><span className="t">Delivered recently ({closed.length})</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>
            {closed.map((d) => (
              <div key={d.id} className="row" style={{ flexWrap: "nowrap" }}>
                <PackageCheck size={18} aria-hidden style={{ color: d.status === "delivered" ? "var(--green)" : "var(--faint)", flex: "none" }} />
                <span className="t flex-1 truncate">{d.title}{d.merchant ? <span className="xs"> · {d.merchant}</span> : null}</span>
                <span className="xs">{d.status === "delivered" ? `Delivered${d.deliveredAt ? ` ${d.deliveredAt.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: user.timezone })}` : ""}` : "Cancelled"}</span>
                <form action={deliveryAction}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value="shipped" /><button className="btn-g btn-sm" type="submit">Undo</button></form>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function Section({ title, rows, today, away, tone }: { title: string; rows: Delivery[]; today: string; away: Away; tone?: "bad" }) {
  if (!rows.length) return null;
  return (
    <section className="flex flex-col gap-2" aria-label={title}>
      <h2 className="section-title" style={{ paddingLeft: 4, color: tone === "bad" ? "var(--red)" : undefined }}>{title}</h2>
      <div className="card card-tight">{rows.map((d) => <Row key={d.id} d={d} today={today} away={away} />)}</div>
    </section>
  );
}

function Row({ d, today, away }: { d: Delivery; today: string; away: Away }) {
  const late = isLate(d, today);
  const when = dueText(d, today);
  const trip = d.expectedDay ? away.find((t) => t.startDay <= d.expectedDay! && t.endDay >= d.expectedDay!) : undefined;
  const link = trackingLink(d);
  const step = d.status === "problem" ? -1 : STEPS.indexOf(d.status as (typeof STEPS)[number]);
  const Icon = d.status === "out_for_delivery" ? Truck : d.status === "problem" ? CircleAlert : Package;
  return (
    <div className={`parcel ${d.status === "problem" || late ? "parcel-bad" : ""}`}>
      <div className={`bill-icon parcel-icon parcel-${d.status}`}><Icon aria-hidden /></div>
      <div className="flex flex-col gap-1.5 min-w-0 flex-1">
        <span className="flex items-center gap-2 flex-wrap">
          <span className="t">{d.title}</span>
          {d.merchant && <span className="xs">from {d.merchant}</span>}
          {late && <span className="chip chip-red">Late</span>}
          {d.status === "problem" && <span className="chip chip-red">Problem</span>}
          {trip && d.status !== "delivered" && <span className="chip chip-amber"><Plane aria-hidden />You’re in {trip.destination ?? trip.title}</span>}
        </span>
        {step >= 0 ? (
          <ol className="steps" aria-label={`Status: ${STATUS_LABEL[d.status]}`}>
            {STEPS.map((s, i) => <li key={s} className={i <= step ? "on" : ""} aria-current={i === step ? "step" : undefined}><span>{STATUS_LABEL[s]}</span></li>)}
          </ol>
        ) : (
          <span className="s text-danger">{d.statusNote ?? "Something went wrong with this delivery."}</span>
        )}
        <span className="xs">{[when && (late ? `Was due ${when.replace(" late", "")} ago` : `Expected ${when}`), d.carrier, d.trackingNumber && `Tracking ${d.trackingNumber}`, d.orderRef && `Order ${d.orderRef}`].filter(Boolean).join(" · ") || "No date yet"}</span>
      </div>
      <div className="parcel-side">
        {link && <a href={link} target="_blank" rel="noopener noreferrer nofollow" className="btn-s btn-sm">Track<ExternalLink aria-hidden /></a>}
        <form action={deliveryAction}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value="delivered" /><button className="btn-p btn-sm" type="submit" aria-label={`${d.title} arrived`}>It arrived</button></form>
        <span className="flex gap-0.5">
          <Link href={`/deliveries?edit=${d.id}`} className="btn-g btn-sm" aria-label={`Edit ${d.title}`}>Edit</Link>
          {d.source === "email" && <form action={deliveryAction}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value="dismissed" /><button className="btn-g btn-sm" type="submit">Not mine</button></form>}
          {d.source !== "email" && <form action={deliveryAction}><input type="hidden" name="id" value={d.id} /><input type="hidden" name="op" value="cancelled" /><button className="btn-g btn-sm" type="submit">Cancelled</button></form>}
        </span>
      </div>
    </div>
  );
}

function DeliveryForm({ d }: { d?: Delivery }) {
  return (
    <section className="card">
      <div className="card-head"><h2>{d ? `Edit ${d.title}` : "Track something"}</h2></div>
      <form action={saveDelivery} className="flex flex-col gap-4" key={d?.id ?? "new"}>
        {d && <input type="hidden" name="id" value={d.id} />}
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">What is it</span><input className="field" name="title" required maxLength={100} defaultValue={d?.title ?? ""} placeholder="e.g. Office chair" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">From (shop)</span><input className="field" name="merchant" maxLength={60} defaultValue={d?.merchant ?? ""} placeholder="e.g. Jumia" /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Expected (optional)</span><input className="field" type="date" name="expectedDay" defaultValue={d?.expectedDay ?? ""} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Delivered by (optional)</span><input className="field" name="carrier" maxLength={60} defaultValue={d?.carrier ?? ""} placeholder="e.g. DHL, GIG Logistics" /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Tracking number (optional)</span><input className="field" name="trackingNumber" maxLength={40} defaultValue={d?.trackingNumber ?? ""} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Order number (optional)</span><input className="field" name="orderRef" maxLength={60} defaultValue={d?.orderRef ?? ""} /></label>
        </div>
        <label className="flex flex-col gap-1.5"><span className="xs">Note (optional)</span><input className="field" name="note" maxLength={300} defaultValue={d?.note ?? ""} placeholder="e.g. Leave with security at the gate" /></label>
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit">{d ? "Save" : "Start tracking"}</button>
          <Link href="/deliveries" className="btn-g">Cancel</Link>
        </div>
      </form>
    </section>
  );
}
