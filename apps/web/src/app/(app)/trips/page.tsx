import Link from "next/link";
import { ArrowRight, ChevronRight, Clock, Mail, Plane, Plus, Search } from "lucide-react";
import { legText, localDay, nights, timeDifference, tripDates, type TripWithItems } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getTrips } from "@/lib/queries";
import { checkEmailForTrips } from "./actions";
import { ITEM_ICON, TripForm } from "./ui";

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** "2 flights · 1 stay" */
function bookings(t: TripWithItems): string {
  const live = t.items.filter((i) => !i.cancelled);
  const n = (k: string) => live.filter((i) => i.kind === k).length;
  const parts = [n("flight") && plural(n("flight"), "flight"), n("train") && plural(n("train"), "train"), n("hotel") && plural(n("hotel"), "stay"), n("car") && "car hire", n("event") && plural(n("event"), "event")].filter(Boolean);
  return parts.length ? parts.join(" · ") : "No bookings yet";
}

export default async function TripsPage({ searchParams }: { searchParams: Promise<{ add?: string; error?: string; checked?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const now = new Date();
  const today = localDay(now, user.timezone);
  const all = await getTrips(user.id, today);
  const live = all.filter((t) => t.status === "planned" && t.phase !== "past");
  const past = all.filter((t) => t.status === "planned" && t.phase === "past");
  const cancelled = all.filter((t) => t.status === "cancelled");
  const [next, ...later] = live;
  const showForm = q.add === "1";

  return (
    <div className="page page-narrow">
      <header className="page-head-row">
        <div className="page-head">
          <h1>Trips</h1>
          <p>Flights, hotels and trains in one place. Lunga finds bookings in your email, reminds you to check in and when to leave, and shows the meetings you’ll miss.</p>
        </div>
        {!showForm && (
          <div className="flex gap-2 flex-wrap">
            <form action={checkEmailForTrips}><button className="btn-s btn-pill" type="submit"><Search aria-hidden />Check my email</button></form>
            <Link href="/trips?add=1" className="btn-p btn-pill"><Plus aria-hidden />Add a trip</Link>
          </div>
        )}
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {q.checked && <p role="status" className="notice notice-good"><Mail aria-hidden /><span className="notice-text">{q.checked}</span></p>}

      {showForm && <TripForm cancelHref="/trips" />}

      {next && <NextTrip t={next} homeTz={user.timezone} now={now} />}

      {later.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Coming up">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>Coming up</h2>
          <div className="trip-grid">
            {later.map((t) => (
              <Link key={t.id} href={`/trips/${t.id}`} className="trip-card">
                <span className="trip-when">{t.when[0]!.toUpperCase() + t.when.slice(1)}</span>
                <span className="t">{t.title}</span>
                <span className="xs">{tripDates(t)}{nights(t) ? ` · ${plural(nights(t), "night")}` : ""}</span>
                <span className="xs">{bookings(t)}</span>
              </Link>
            ))}
          </div>
        </section>
      )}

      {!live.length && !showForm && (
        <section className="card card-white flex flex-col items-start gap-3" style={{ padding: 28 }}>
          <div className="mini-icon"><Plane aria-hidden /></div>
          <h2 className="text-[19px] font-semibold tracking-tight">No trips coming up</h2>
          <p className="muted" style={{ maxWidth: 540 }}>When a flight or hotel confirmation lands in your inbox, Lunga adds it here and groups it into a trip. You can also add one yourself, or tell Ask Lunga: “I’m in London from 8 to 12 December”.</p>
          <Link href="/trips?add=1" className="btn-p"><Plus aria-hidden />Add a trip</Link>
        </section>
      )}

      {past.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Past trips">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>Past trips</h2>
          <div className="card card-tight routine-quiet">
            {past.map((t) => (
              <Link key={t.id} href={`/trips/${t.id}`} className="date-row">
                <div className="bill-icon trip-icon"><Plane aria-hidden /></div>
                <span className="flex flex-col gap-0.5 min-w-0 flex-1"><span className="t truncate">{t.title}</span><span className="xs truncate">{tripDates(t)} · {bookings(t)}</span></span>
                <ChevronRight size={18} aria-hidden style={{ color: "var(--faint)" }} />
              </Link>
            ))}
          </div>
        </section>
      )}

      {cancelled.length > 0 && (
        <details className="card">
          <summary className="flex items-center justify-between"><span className="t">Cancelled ({cancelled.length})</span><ChevronRight size={18} className="chev" aria-hidden style={{ color: "var(--faint)" }} /></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>
            {cancelled.map((t) => (
              <Link key={t.id} href={`/trips/${t.id}`} className="row" style={{ flexWrap: "nowrap" }}>
                <span className="t flex-1 truncate">{t.title}</span>
                <span className="xs">{tripDates(t)}</span>
              </Link>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

function NextTrip({ t, homeTz, now }: { t: TripWithItems; homeTz: string; now: Date }) {
  const legs = t.items.filter((i) => !i.cancelled && i.startsAt > now).slice(0, 3);
  const diff = t.timezone ? timeDifference(homeTz, t.timezone, now, t.destination) : null;
  return (
    <Link href={`/trips/${t.id}`} className="card card-forest trip-hero" aria-label={`${t.title}, ${tripDates(t)}`}>
      <span className="review-kicker"><Plane aria-hidden />{t.phase === "now" ? "You’re away" : "Next trip"}</span>
      <div className="flex items-end justify-between gap-3 flex-wrap">
        <div className="flex flex-col gap-1">
          <span className="trip-hero-title">{t.title}</span>
          <span className="trip-hero-sub">{tripDates(t)}{nights(t) ? ` · ${plural(nights(t), "night")}` : ""} · {t.when}</span>
        </div>
        {diff && <span className="trip-hero-chip"><Clock aria-hidden />{diff}</span>}
      </div>
      {legs.length > 0 && (
        <ul className="trip-hero-legs">
          {legs.map((i) => {
            const Icon = ITEM_ICON[i.kind];
            return <li key={i.id}><Icon aria-hidden /><span>{legText(i, homeTz)}</span></li>;
          })}
        </ul>
      )}
      <span className="trip-hero-open">See the plan <ArrowRight aria-hidden /></span>
    </Link>
  );
}
