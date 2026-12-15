import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Camera, ChevronRight, CircleAlert, Clock, Mail, MapPin, Pencil, Plus, Receipt, Video } from "lucide-react";
import { formatMoney, cityOf, clock, dayLabel, ITEM_LABEL, localDay, nights, timeDifference, tripDates, tripWhen } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getTrip, getTripReceipts } from "@/lib/queries";
import { tripAction, tripItemAction } from "../actions";
import { ITEM_ICON, ItemForm, TripForm } from "../ui";

type Data = NonNullable<Awaited<ReturnType<typeof getTrip>>>;
type Item = Data["items"][number];
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default async function TripPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ edit?: string; book?: string; item?: string; error?: string; saved?: string }> }) {
  const user = await requireUser();
  const { id } = await params;
  const q = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const now = new Date();
  const today = localDay(now, user.timezone);
  const [data, receipts] = await Promise.all([getTrip(user.id, user.timezone, id, today), getTripReceipts(user.id, id)]);
  if (!data || data.trip.status === "dismissed") notFound();
  const { trip, items, away, passport } = data;
  const home = user.timezone;
  const awayTz = trip.timezone ?? items.find((i) => i.endTz && i.endTz !== home)?.endTz ?? home;
  const diff = awayTz !== home ? timeDifference(home, awayTz, now, trip.destination) : null;
  const editingItem = q.item ? items.find((i) => i.id === q.item) : undefined;
  const form = q.edit === "1" ? "trip" : editingItem || q.book === "1" ? "item" : null;
  const clashes = away.filter((m) => m.clash);
  const closed = trip.status !== "planned";

  // The plan, one day at a time, each booking under the day it starts where it starts.
  const days = new Map<string, Item[]>();
  for (const i of items) {
    const day = localDay(i.startsAt, i.startTz ?? home);
    days.set(day, [...(days.get(day) ?? []), i]);
  }

  return (
    <div className="page page-narrow">
      <Link href="/trips" className="xs flex items-center gap-1" style={{ marginBottom: -14 }}><ArrowLeft size={14} aria-hidden /> All trips</Link>
      <header className="page-head-row">
        <div className="page-head">
          <h1>{trip.title}</h1>
          <p>{tripDates(trip)}{nights(trip) ? ` · ${plural(nights(trip), "night")}` : ""} · {closed ? "cancelled" : tripWhen(trip, today)}</p>
        </div>
        {!form && !closed && (
          <div className="flex gap-2 flex-wrap">
            <Link href={`/trips/${trip.id}?edit=1`} className="btn-s btn-pill"><Pencil aria-hidden />Edit</Link>
            <Link href={`/trips/${trip.id}?book=1#booking`} className="btn-p btn-pill"><Plus aria-hidden />Add a booking</Link>
          </div>
        )}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.saved && <p role="status" className="notice notice-good"><span className="notice-text">Saved.</span></p>}
      {closed && (
        <div className="notice">
          <span className="notice-text">This trip is cancelled. Lunga won’t remind you about it.</span>
          <form action={tripAction}><input type="hidden" name="id" value={trip.id} /><input type="hidden" name="op" value="planned" /><button className="btn-s btn-sm" type="submit">Bring it back</button></form>
        </div>
      )}

      {form === "trip" && <TripForm t={trip} cancelHref={`/trips/${trip.id}`} />}
      {form === "item" && <ItemForm tripId={trip.id} item={editingItem} homeTz={home} awayTz={awayTz} startDay={trip.startDay} />}

      {!closed && (passport || diff || clashes.length > 0) && (
        <div className="trip-facts">
          {passport && <p className="notice notice-bad" role="alert"><CircleAlert aria-hidden /><span className="notice-text">{passport}</span><Link href="/dates" className="btn-s btn-sm">Dates</Link></p>}
          {clashes.length > 0 && (
            <p className="notice"><CircleAlert aria-hidden className="text-warn" /><span className="notice-text"><b className="font-medium">{plural(clashes.length, "meeting")} you can’t make as planned.</b> <span className="s">See below. Move them, or join by video.</span></span></p>
          )}
          {diff && <span className="chip trip-chip"><Clock aria-hidden />{diff}</span>}
        </div>
      )}

      <section className="flex flex-col gap-2" aria-label="The plan">
        <h2 className="section-title" style={{ paddingLeft: 4 }}>The plan</h2>
        {items.length === 0 ? (
          <div className="card card-white">
            <p className="empty">No bookings yet. Add your flights and hotel, or forward the confirmation emails to yourself and Lunga will pick them up.</p>
            {!closed && <Link href={`/trips/${trip.id}?book=1#booking`} className="btn-s btn-sm self-start"><Plus aria-hidden />Add a booking</Link>}
          </div>
        ) : (
          <div className="card card-tight">
            {[...days.entries()].map(([day, list]) => (
              <div key={day} className="trip-day">
                <span className="trip-day-label">{new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" })}</span>
                {list.map((i) => <ItemRow key={i.id} i={i} home={home} tripId={trip.id} closed={closed} />)}
              </div>
            ))}
          </div>
        )}
      </section>

      {away.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="While you're away">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>On your calendar while you’re away</h2>
          <div className="card card-tight">
            {away.map((m) => (
              <Link key={m.id} href={`/calendar/${m.id}`} className="date-row">
                <span className="trip-meet-time">{m.allDay ? "All day" : clock(m.startsAt, home)}<span className="xs">{dayLabel(m.startsAt, home)}</span></span>
                <span className="flex flex-col gap-0.5 min-w-0 flex-1">
                  <span className="t truncate">{m.title}</span>
                  <span className="xs truncate">{m.video ? "Video call" : m.location ?? (m.allDay ? "" : "No place or link")}</span>
                </span>
                {m.clash === "travelling" && <span className="chip chip-red">You’re travelling</span>}
                {m.clash === "in_person" && <span className="chip chip-amber"><MapPin aria-hidden />In person</span>}
                {!m.clash && m.video && <span className="chip"><Video aria-hidden />Video</span>}
              </Link>
            ))}
          </div>
          <p className="xs" style={{ paddingLeft: 4 }}>Times in {cityOf(home)} time.</p>
        </section>
      )}

      {(receipts.receipts.length > 0 || trip.endDay <= today) && (
        <section className="flex flex-col gap-2" aria-label="Receipts">
          <div className="flex items-baseline justify-between gap-2" style={{ paddingLeft: 4 }}>
            <h2 className="section-title">Receipts{receipts.receipts.length ? ` (${receipts.receipts.length})` : ""}</h2>
            {receipts.totals.length > 0 && <span className="s font-medium">Total {receipts.totals.join(" + ")}</span>}
          </div>
          <div className="card card-tight">
            {receipts.receipts.map((r) => (
              <Link key={r.id} href={`/snaps/${r.id}`} className="row" style={{ flexWrap: "nowrap" }}>
                <Receipt size={18} aria-hidden style={{ color: "var(--faint)", flex: "none" }} />
                <span className="t flex-1 truncate">{r.title.replace(/^Receipt: /, "")}</span>
                {r.day && <span className="xs">{new Date(`${r.day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" })}</span>}
                <span className="s font-medium" style={{ minWidth: 80, textAlign: "right" }}>{formatMoney(r.amount, r.currency) ?? "No amount"}</span>
                <ChevronRight size={16} aria-hidden style={{ color: "var(--faint)" }} />
              </Link>
            ))}
            <p className="xs flex items-center gap-1.5" style={{ padding: "10px 12px" }}><Camera size={14} aria-hidden />Snap a receipt with the camera at the top; Lunga matches it to this trip by its date.</p>
          </div>
        </section>
      )}

      {trip.note && <p className="s" style={{ paddingLeft: 4 }}>{trip.note}</p>}

      {!closed && (
        <div className="flex gap-2 flex-wrap" style={{ paddingLeft: 4 }}>
          <form action={tripAction}><input type="hidden" name="id" value={trip.id} /><input type="hidden" name="op" value="cancelled" /><button className="btn-g btn-sm" type="submit">Trip cancelled</button></form>
          {trip.source === "email" && <form action={tripAction}><input type="hidden" name="id" value={trip.id} /><input type="hidden" name="op" value="dismissed" /><button className="btn-g btn-sm" type="submit">Not my trip</button></form>}
          <form action={tripAction}><input type="hidden" name="id" value={trip.id} /><input type="hidden" name="op" value="delete" /><button className="btn-g btn-sm" type="submit" style={{ color: "var(--red)" }}>Delete</button></form>
        </div>
      )}
    </div>
  );
}

function ItemRow({ i, home, tripId, closed }: { i: Item; home: string; tripId: string; closed: boolean }) {
  const Icon = ITEM_ICON[i.kind];
  const sTz = i.startTz ?? home;
  const eTz = i.endTz ?? sTz;
  const where = (tz: string) => (tz !== home ? ` ${cityOf(tz)} time` : "");
  const end = i.endsAt
    ? i.kind === "hotel"
      ? `Check out ${dayLabel(i.endsAt, eTz)}, ${clock(i.endsAt, eTz)}`
      : `${i.kind === "flight" ? "Lands" : i.kind === "train" ? "Arrives" : i.kind === "car" ? "Return" : "Until"} ${localDay(i.endsAt, eTz) !== localDay(i.startsAt, sTz) ? `${dayLabel(i.endsAt, eTz)} ` : ""}${clock(i.endsAt, eTz)}${where(eTz)}`
    : null;
  const route = i.fromPlace && i.toPlace ? `${i.fromPlace} → ${i.toPlace}` : (i.toPlace ?? i.fromPlace);
  return (
    <div className={`trip-item ${i.cancelled ? "trip-item-off" : ""}`}>
      <span className="trip-time">{clock(i.startsAt, sTz)}<span className="xs">{i.kind === "hotel" ? "check in" : cityOf(sTz)}</span></span>
      <div className={`bill-icon trip-${i.kind}`}><Icon aria-hidden /></div>
      <div className="flex flex-col gap-0.5 min-w-0 flex-1">
        <span className="t">{i.title}{i.cancelled && <span className="chip chip-red" style={{ marginLeft: 8 }}>Cancelled</span>}</span>
        <span className="xs">{[route, end].filter(Boolean).join(" · ")}</span>
        <span className="xs">{[ITEM_LABEL[i.kind], i.reference && `Ref ${i.reference}`, i.details].filter(Boolean).join(" · ")}</span>
        {i.emailSubject && <span className="xs trip-src"><Mail aria-hidden />From “{i.emailSubject}”</span>}
      </div>
      {!closed && (
        <div className="trip-item-actions">
          <Link href={`/trips/${tripId}?item=${i.id}#booking`} className="btn-g btn-sm" aria-label={`Edit ${i.title}`}>Edit</Link>
          <form action={tripItemAction}>
            <input type="hidden" name="id" value={i.id} /><input type="hidden" name="tripId" value={tripId} />
            <input type="hidden" name="op" value={i.cancelled ? "restore" : "cancel"} />
            <button className="btn-g btn-sm" type="submit" aria-label={`${i.cancelled ? "Bring back" : "Cancel"} ${i.title}`}>{i.cancelled ? "Bring back" : "Cancel"}</button>
          </form>
        </div>
      )}
    </div>
  );
}
