import { requireUser } from "@/lib/auth";
import { getActiveReminders } from "@/lib/queries";
import { env } from "@/lib/env";
import { fmtDateTime } from "@/lib/time";
import { actOnReminder, draftFollowUp } from "./actions";
import { aiReady } from "@/lib/ai";

const KIND: Record<string, string> = { promise_due: "You promised", promise_owed: "Owed to you", follow_up: "No reply yet", keep_in_touch: "Keep in touch", routine: "Routine", bill: "Bill", date: "Coming up", trip: "Travel", delivery: "Delivery" };

export default async function RemindersPage() {
  const user = await requireUser();
  const list = await getActiveReminders(user.id);
  const canDraft = aiReady();
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Reminders</h1>
        <p>Promises coming due, emails nobody answered, people to keep in touch with, your routines, bills, dates coming up, travel and deliveries.</p>
      </header>
      {list.length === 0 ? (
        <p className="card empty" style={{ padding: "18px 24px" }}>Nothing to chase right now.</p>
      ) : (
        <section className="card card-tight">
          {list.map((r) => {
            const finish = r.kind === "promise_due" || r.kind === "promise_owed" || r.kind === "routine" || r.kind === "bill" || (r.kind === "delivery" && !r.dedupeKey?.includes(":problem:"));
            return (
              <div key={r.id} className="item">
                <span className="kind">{KIND[r.kind] ?? "Reminder"} · {fmtDateTime(r.fireAt, user.timezone)}</span>
                <span className="text-[14.5px] leading-snug">{r.text}</span>
                <div className="flex flex-wrap items-center gap-1 -ml-2.5" style={{ marginTop: 2 }}>
                  {canDraft && (r.kind === "follow_up" || r.kind === "promise_owed" || r.kind === "keep_in_touch" || (r.kind === "date" && r.hasEmail)) && (
                    <form action={draftFollowUp} className="ml-2.5 mr-1"><input type="hidden" name="id" value={r.id} /><button className="btn-s btn-sm" type="submit">{r.kind === "date" ? "Draft a message" : r.kind === "keep_in_touch" ? "Draft a note" : "Draft follow-up"}</button></form>
                  )}
                  {finish && <Act id={r.id} action="done" label={r.kind === "delivery" ? "It arrived" : "Done"} />}
                  <Act id={r.id} action="snooze" label="Tomorrow" />
                  <Act id={r.id} action="dismiss" label="Dismiss" />
                </div>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}

function Act({ id, action, label }: { id: string; action: "done" | "snooze" | "dismiss"; label: string }) {
  return (
    <form action={actOnReminder}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="action" value={action} />
      <button className="btn-g btn-sm" type="submit">{label}</button>
    </form>
  );
}
