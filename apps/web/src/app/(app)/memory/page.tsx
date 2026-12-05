import { Suspense } from "react";
import Link from "next/link";
import { Brain, Camera, ExternalLink, Handshake, Mail, NotebookPen, Search, type LucideIcon } from "lucide-react";
import { askMemory, createClaudeLlm, createVoyageEmbedder, localDay, type FoundRecord, type RecordKind } from "@aide/ai";
import type { User } from "@aide/db";
import { requireUser } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";
import { report } from "@/lib/monitor";
import { createRateLimiter } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Each answer is a call to the strongest model. */
const g = globalThis as unknown as { __aideMemoryLimit?: ReturnType<typeof createRateLimiter> };
const limiter = (g.__aideMemoryLimit ??= createRateLimiter({ limit: 30, windowMs: 10 * 60_000 }));

const EXAMPLES = ["What did we agree with Northwind on pricing?", "When is the board pack due?", "What did Femi say about the SOW?"];
const KIND: Record<RecordKind, { icon: LucideIcon; label: string }> = {
  email: { icon: Mail, label: "Email" },
  meeting: { icon: NotebookPen, label: "Meeting" },
  promise: { icon: Handshake, label: "Promise" },
  snap: { icon: Camera, label: "Snap" },
};

export default async function MemoryPage({ searchParams }: { searchParams: Promise<{ q?: string | string[] }> }) {
  const user = await requireUser();
  const raw = (await searchParams).q;
  const q = (Array.isArray(raw) ? raw[0] : raw)?.trim().slice(0, 300) ?? "";
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Memory</h1>
        <p>Ask what was said, agreed or decided. Aide looks through your email, meeting notes, promises and snaps, answers, and shows you exactly where it came from.</p>
      </header>
      <form action="/memory" className="memory-ask" role="search">
        <Search aria-hidden />
        <input name="q" defaultValue={q} placeholder="What did we agree with…" aria-label="Ask your memory" maxLength={300} autoFocus={!q} autoComplete="off" />
        <button className="btn-p btn-pill" type="submit">Ask</button>
      </form>
      {!q && (
        <div className="flex gap-2 flex-wrap">
          {EXAMPLES.map((e) => (
            <form key={e} action="/memory"><button className="btn-s btn-sm" name="q" value={e} type="submit">{e}</button></form>
          ))}
        </div>
      )}
      {q && (
        <Suspense key={q} fallback={<Thinking />}>
          <Answer user={user} q={q} />
        </Suspense>
      )}
    </div>
  );
}

function Thinking() {
  return (
    <section className="card memory-answer memory-thinking" aria-busy="true">
      <span className="memory-label"><Brain aria-hidden />Looking through your email, meetings, promises and snaps…</span>
      <span className="shimmer" style={{ width: "92%" }} />
      <span className="shimmer" style={{ width: "76%" }} />
      <span className="shimmer" style={{ width: "54%" }} />
    </section>
  );
}

async function Answer({ user, q }: { user: User; q: string }) {
  const e = env();
  const wait = limiter.take(user.id);
  if (wait) return <p role="alert" className="notice notice-bad"><span className="notice-text">That’s a lot of questions at once. Try again in {Math.ceil(wait / 60)} minute{wait > 60 ? "s" : ""}.</span></p>;
  let r;
  try {
    r = await askMemory(user, q, {
      appDb: appDb(),
      today: localDay(new Date(), user.timezone),
      ...(e.ANTHROPIC_API_KEY ? { llm: createClaudeLlm({ apiKey: e.ANTHROPIC_API_KEY }) } : {}),
      ...(e.VOYAGE_API_KEY ? { embed: createVoyageEmbedder(e.VOYAGE_API_KEY) } : {}),
    });
  } catch (err) {
    report("memory", err, { userId: user.id });
    return <p role="alert" className="notice notice-bad"><span className="notice-text">Aide couldn’t answer just now. Try again in a minute.</span></p>;
  }
  const nothing = !r.answer && !r.more.length;
  return (
    <>
      {!e.ANTHROPIC_API_KEY && r.more.length > 0 && <p className="notice"><span className="notice-text">Add ANTHROPIC_API_KEY to .env and Aide will answer as well as find. Here’s what mentions it:</span></p>}
      {(r.answer || nothing) && (
        <section className={`card memory-answer ${r.confidence === "not_found" || nothing ? "memory-none" : ""}`} aria-live="polite">
          <span className="memory-label"><Brain aria-hidden />{nothing ? "Nothing found" : r.confidence === "clear" ? "From your records" : r.confidence === "partial" ? "Part of the answer" : "Not in your records"}</span>
          <p className="memory-text">{nothing ? "Aide found nothing about that in your email, meetings, promises or snaps. Try other words, like a name or a company." : r.answer}</p>
        </section>
      )}
      {r.sources.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Where this comes from">
          <h2 className="section-title" style={{ paddingLeft: 4 }}>Where this comes from</h2>
          {r.sources.map((s, i) => <Source key={s.ref} r={s} n={i + 1} quote={s.quote} user={user} />)}
        </section>
      )}
      {r.more.length > 0 && (
        <details className="card" open={!r.answer}>
          <summary className="flex items-center justify-between"><span className="t">{r.answer ? `Also mentions it (${r.more.length})` : `Mentions it (${r.more.length})`}</span></summary>
          <div className="flex flex-col" style={{ marginTop: 8 }}>
            {r.more.map((m) => <SourceRow key={m.ref} r={m} user={user} />)}
          </div>
        </details>
      )}
    </>
  );
}

function href(r: FoundRecord, user: User): { url: string; external: boolean } {
  if (r.kind === "email") return { url: r.externalId ? `https://mail.google.com/mail/?authuser=${encodeURIComponent(user.email)}#all/${encodeURIComponent(r.externalId)}` : "/inbox", external: !!r.externalId };
  if (r.kind === "meeting") return { url: `/meetings/${r.id}`, external: false };
  if (r.kind === "snap") return { url: `/snaps/${r.id}`, external: false };
  return { url: "/promises", external: false };
}

const when = (d: Date | null, user: User) => (d ? d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: user.timezone }) : null);

function Source({ r, n, quote, user }: { r: FoundRecord; n: number; quote: string | null; user: User }) {
  const K = KIND[r.kind];
  const h = href(r, user);
  return (
    <article className="card memory-source">
      <div className="flex items-center gap-2 min-w-0">
        <span className="memory-n" aria-hidden>{n}</span>
        <K.icon size={16} aria-hidden style={{ color: "var(--faint)", flex: "none" }} />
        <span className="t truncate flex-1">{r.title}</span>
        <span className="xs" style={{ flex: "none" }}>{[K.label, when(r.date, user)].filter(Boolean).join(" · ")}</span>
      </div>
      {quote && <blockquote className="memory-quote">“{quote}”</blockquote>}
      <div className="flex items-center justify-between gap-2">
        <span className="xs truncate">{r.who}</span>
        {h.external ? (
          <a href={h.url} target="_blank" rel="noopener noreferrer" className="btn-g btn-sm">Open in Gmail<ExternalLink aria-hidden /></a>
        ) : (
          <Link href={h.url} className="btn-g btn-sm">Open</Link>
        )}
      </div>
    </article>
  );
}

function SourceRow({ r, user }: { r: FoundRecord; user: User }) {
  const K = KIND[r.kind];
  const h = href(r, user);
  const inner = (
    <>
      <K.icon size={16} aria-hidden style={{ color: "var(--faint)", flex: "none" }} />
      <span className="t truncate flex-1">{r.title}</span>
      <span className="xs" style={{ flex: "none" }}>{[r.who && r.kind === "email" ? r.who : null, when(r.date, user)].filter(Boolean).join(" · ")}</span>
    </>
  );
  return h.external ? (
    <a href={h.url} target="_blank" rel="noopener noreferrer" className="row" style={{ flexWrap: "nowrap" }}>{inner}</a>
  ) : (
    <Link href={h.url} className="row" style={{ flexWrap: "nowrap" }}>{inner}</Link>
  );
}
