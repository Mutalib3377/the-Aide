import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getRecordableEvents } from "@/lib/queries";
import { fmtTime } from "@/lib/time";
import { Recorder } from "./recorder";

export default async function RecordPage({ searchParams }: { searchParams: Promise<{ event?: string; error?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const list = await getRecordableEvents(user.id, user.timezone);
  const now = Date.now();
  // Preselect the meeting she came from, or the one happening right now.
  const current = list.find((e) => e.startsAt.getTime() - 15 * 60_000 <= now && e.endsAt.getTime() >= now);
  const initial = list.find((e) => e.id === q.event)?.id ?? current?.id ?? "";
  return (
    <div className="page page-narrow">
      <Link href="/meetings" className="xs flex items-center gap-1" style={{ marginBottom: -14 }}><ArrowLeft size={14} aria-hidden /> Meetings</Link>
      <header className="page-head">
        <h1>Record in the room</h1>
        <p>For meetings in person. Lunga listens, writes down what’s said, then writes the minutes when you stop.</p>
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      <Recorder events={list.map((e) => ({ id: e.id, title: e.title, time: fmtTime(e.startsAt, user.timezone) }))} initialEventId={initial} />
    </div>
  );
}
