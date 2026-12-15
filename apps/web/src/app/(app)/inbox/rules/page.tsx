import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { ACTION_LABEL } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { getRules } from "@/lib/queries";
import { addRule, deleteRule, toggleRule } from "./actions";

const FIELD = { from: "From", subject: "Subject contains", any: "Mentions" } as const;
const EXAMPLES = [
  { field: "from", contains: "@board", action: "urgent", label: "Anything from the board is urgent" },
  { field: "subject", contains: "receipt", action: "handled", label: "File receipts" },
  { field: "from", contains: "linkedin.com", action: "fyi", label: "LinkedIn is FYI" },
] as const;

export default async function RulesPage({ searchParams }: { searchParams: Promise<{ error?: string; added?: string; field?: string; contains?: string; action?: string }> }) {
  const user = await requireUser();
  const q = await searchParams;
  const rules = await getRules(user.id);
  const added = q.added !== undefined ? Number(q.added) : null;
  return (
    <div className="page page-narrow">
      <Link href="/inbox" className="xs flex items-center gap-1" style={{ marginBottom: -14 }}><ArrowLeft size={14} aria-hidden /> Inbox</Link>
      <header className="page-head">
        <h1>Email rules</h1>
        <p>Tell Lunga how to sort certain email. Your rules always win over Lunga’s own judgement.</p>
      </header>
      {q.error && <p role="alert" className="notice notice-bad"><span className="notice-text">{q.error}</span></p>}
      {added !== null && <p role="status" className="notice notice-good"><span className="notice-text">Rule added{added > 0 ? `, and applied to ${added} recent email${added === 1 ? "" : "s"}` : ""}.</span></p>}

      <form action={addRule} className="card">
        <span className="t">New rule</span>
        <div className="rule-line">
          <span className="rule-word">When email</span>
          <select className="field" name="field" defaultValue={q.field ?? "from"} aria-label="What to look at" style={{ flex: "0 1 230px" }}>
            <option value="from">is from</option>
            <option value="subject">has a subject containing</option>
            <option value="any">mentions</option>
          </select>
          <input className="field" name="contains" defaultValue={q.contains ?? ""} placeholder="e.g. @northwind.com" aria-label="Text to match" required minLength={2} maxLength={120} style={{ flex: "1 1 200px" }} />
        </div>
        <div className="rule-line">
          <span className="rule-word">then</span>
          <select className="field" name="action" defaultValue={q.action ?? "urgent"} aria-label="What to do" style={{ flex: "0 1 230px" }}>
            {Object.entries(ACTION_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
          <button className="btn-p" type="submit" style={{ marginLeft: "auto" }}>Add rule</button>
        </div>
        {rules.length === 0 && (
          <div className="flex flex-wrap gap-2 items-center">
            <span className="xs">Try:</span>
            {EXAMPLES.map((e) => <Link key={e.label} className="btn-s btn-sm" href={`/inbox/rules?field=${e.field}&contains=${encodeURIComponent(e.contains)}&action=${e.action}`}>{e.label}</Link>)}
          </div>
        )}
      </form>

      {rules.length > 0 && (
        <section className="card card-tight">
          {rules.map((r) => (
            <div key={r.id} className="row" style={{ flexWrap: "nowrap", opacity: r.enabled ? 1 : 0.75 }}>
              <div className="flex flex-col gap-0.5 min-w-0 flex-1">
                <span className="text-[14.5px] font-medium truncate">
                  <span style={{ color: "var(--muted)", fontWeight: 400 }}>{FIELD[r.condition.field]} </span>“{r.condition.contains}”
                </span>
                <span className="xs">{ACTION_LABEL[r.action.type]}{r.matched ? ` · matched ${r.matched} email${r.matched === 1 ? "" : "s"}` : ""}{r.enabled ? "" : " · paused"}</span>
              </div>
              <form action={toggleRule}><input type="hidden" name="id" value={r.id} /><button className={r.enabled ? "btn-g btn-sm" : "btn-p btn-sm"} type="submit">{r.enabled ? "Pause" : "Turn on"}</button></form>
              <form action={deleteRule}><input type="hidden" name="id" value={r.id} /><button className="btn-g btn-sm text-danger" type="submit" aria-label={`Delete rule ${r.name}`}>Delete</button></form>
            </div>
          ))}
        </section>
      )}
      <p className="xs" style={{ paddingLeft: 4 }}>Rules check new email as it arrives, oldest rule first. “Never draft a reply” still sorts the email; Lunga just won’t write a reply for it.</p>
    </div>
  );
}
