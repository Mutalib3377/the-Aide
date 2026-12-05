import Link from "next/link";
import { BedDouble, CalendarCheck, Car, MapPin, Plane, TrainFront } from "lucide-react";
import type { Trip, TripItem } from "@aide/db";
import { saveTrip, saveTripItem } from "./actions";

export const ITEM_ICON = { flight: Plane, hotel: BedDouble, train: TrainFront, car: Car, event: CalendarCheck, other: MapPin } as const;

/** Every time zone the server knows, for the pickers' suggestions. */
const ZONES: string[] = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];

export function ZoneList() {
  return (
    <datalist id="zones">
      {ZONES.map((z) => <option key={z} value={z} />)}
    </datalist>
  );
}

/** "2026-12-08" and "09:40" for a form, in a time zone. */
export function localParts(at: Date | null | undefined, tz: string): { day: string; time: string } {
  if (!at) return { day: "", time: "" };
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
  return { day, time };
}

export function TripForm({ t, cancelHref }: { t?: Trip; cancelHref: string }) {
  return (
    <section className="card">
      <div className="card-head"><h2>{t ? `Edit ${t.title}` : "New trip"}</h2></div>
      <form action={saveTrip} className="flex flex-col gap-4" key={t?.id ?? "new"}>
        {t && <input type="hidden" name="id" value={t.id} />}
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Where to</span><input className="field" name="destination" required maxLength={80} defaultValue={t?.destination ?? ""} placeholder="e.g. London" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Name (optional)</span><input className="field" name="title" maxLength={100} defaultValue={t?.title ?? ""} placeholder="e.g. Investor roadshow" /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Leaving</span><input className="field" type="date" name="startDay" required defaultValue={t?.startDay ?? ""} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Back</span><input className="field" type="date" name="endDay" required defaultValue={t?.endDay ?? ""} /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Time zone there (optional)</span><input className="field" name="timezone" list="zones" defaultValue={t?.timezone ?? ""} placeholder="e.g. Europe/London" autoComplete="off" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Note (optional)</span><input className="field" name="note" maxLength={500} defaultValue={t?.note ?? ""} placeholder="e.g. Bring the board deck" /></label>
        </div>
        <ZoneList />
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit">{t ? "Save" : "Add trip"}</button>
          <Link href={cancelHref} className="btn-g">Cancel</Link>
        </div>
      </form>
    </section>
  );
}

export function ItemForm({ tripId, item, homeTz, awayTz, startDay }: { tripId: string; item?: TripItem; homeTz: string; awayTz: string; startDay: string }) {
  const sTz = item?.startTz ?? homeTz;
  const eTz = item?.endTz ?? awayTz;
  const s = localParts(item?.startsAt, sTz);
  const e = localParts(item?.endsAt, eTz);
  return (
    <section className="card" id="booking">
      <div className="card-head"><div className="flex flex-col"><h2>{item ? `Edit ${item.title}` : "Add a booking"}</h2><span className="xs">Times are local to where each end happens: leave Lagos at Lagos time, land in London at London time.</span></div></div>
      <form action={saveTripItem} className="flex flex-col gap-4" key={item?.id ?? "new"}>
        <input type="hidden" name="tripId" value={tripId} />
        {item && <input type="hidden" name="id" value={item.id} />}
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Kind</span>
            <select className="field" name="kind" defaultValue={item?.kind ?? "flight"}>
              <option value="flight">Flight</option>
              <option value="hotel">Hotel or stay</option>
              <option value="train">Train</option>
              <option value="car">Car hire</option>
              <option value="event">Event</option>
              <option value="other">Something else</option>
            </select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="xs">What is it</span><input className="field" name="title" required maxLength={120} defaultValue={item?.title ?? ""} placeholder="e.g. BA 75, The Savoy" /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">From (flights and trains)</span><input className="field" name="fromPlace" maxLength={80} defaultValue={item?.fromPlace ?? ""} placeholder="e.g. Lagos (LOS)" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">To, or where</span><input className="field" name="toPlace" maxLength={80} defaultValue={item?.toPlace ?? ""} placeholder="e.g. London Heathrow (LHR)" /></label>
        </div>
        <div className="form-row form-row-3t">
          <label className="flex flex-col gap-1.5"><span className="xs">Starts (day)</span><input className="field" type="date" name="startDay" required defaultValue={s.day || startDay} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Time</span><input className="field" type="time" name="startTime" defaultValue={s.time} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Time zone</span><input className="field" name="startTz" list="zones" defaultValue={sTz} autoComplete="off" /></label>
        </div>
        <div className="form-row form-row-3t">
          <label className="flex flex-col gap-1.5"><span className="xs">Ends: lands or check-out (optional)</span><input className="field" type="date" name="endDay" defaultValue={e.day} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Time</span><input className="field" type="time" name="endTime" defaultValue={e.time} /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Time zone</span><input className="field" name="endTz" list="zones" defaultValue={eTz} autoComplete="off" /></label>
        </div>
        <div className="form-row">
          <label className="flex flex-col gap-1.5"><span className="xs">Booking reference (optional)</span><input className="field" name="reference" maxLength={40} defaultValue={item?.reference ?? ""} placeholder="e.g. XK7Q2P" /></label>
          <label className="flex flex-col gap-1.5"><span className="xs">Details (optional)</span><input className="field" name="details" maxLength={300} defaultValue={item?.details ?? ""} placeholder="e.g. Seat 4A, Terminal 5" /></label>
        </div>
        <input type="hidden" name="provider" value={item?.provider ?? ""} />
        <ZoneList />
        <div className="flex flex-wrap gap-2 items-center">
          <button className="btn-p" type="submit">{item ? "Save" : "Add booking"}</button>
          <Link href={`/trips/${tripId}`} className="btn-g">Cancel</Link>
        </div>
      </form>
    </section>
  );
}
