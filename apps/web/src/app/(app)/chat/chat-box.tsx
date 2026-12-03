"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";

type Msg = { role: "user" | "assistant"; text: string; tools: string[]; approvals?: { id: string; title: string }[] };

const SUGGESTIONS = ["What needs my attention today?", "What did Femi say about the SOW?", "What do I owe people this week?", "Draft a reply to my most urgent email"];

export function ChatBox({ conversationId, initial, enabled, firstName }: { conversationId: string | null; initial: Msg[]; enabled: boolean; firstName: string | null }) {
  const router = useRouter();
  const [msgs, setMsgs] = useState<Msg[]>(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const convo = useRef(conversationId);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs, status]);

  const update = (fn: (last: Msg) => Msg) => setMsgs((m) => [...m.slice(0, -1), fn(m.at(-1)!)]);

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    setText("");
    setMsgs((m) => [...m, { role: "user", text: q, tools: [] }, { role: "assistant", text: "", tools: [], approvals: [] }]);
    setStatus("Thinking…");
    let created: string | null = null;
    try {
      const res = await fetch("/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ conversationId: convo.current, text: q }) });
      if (!res.ok || !res.body) {
        const err = (await res.json().catch(() => null)) as { error?: string } | null;
        update((l) => ({ ...l, text: err?.error ?? "Something went wrong. Please try again." }));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.trim()) continue;
          const ev = JSON.parse(line);
          if (ev.type === "conversation") created = convo.current = ev.id;
          else if (ev.type === "text") {
            setStatus(null);
            update((l) => ({ ...l, text: l.text + ev.text }));
          } else if (ev.type === "tool") setStatus(`${ev.label}…`);
          else if (ev.type === "approval") update((l) => ({ ...l, approvals: [...(l.approvals ?? []), { id: ev.id, title: ev.title }] }));
          else if (ev.type === "error") update((l) => ({ ...l, text: (l.text ? `${l.text}\n\n` : "") + ev.message }));
        }
      }
    } catch {
      update((l) => ({ ...l, text: (l.text ? `${l.text}\n\n` : "") + "Lost the connection. Please try again." }));
    } finally {
      setBusy(false);
      setStatus(null);
      if (created) router.replace(`/chat?c=${created}`, { scroll: false });
      router.refresh();
    }
  }

  return (
    <section className="card" style={{ minHeight: 480, gap: 12 }}>
      <div className="flex flex-col gap-3" style={{ flex: 1, overflowY: "auto", maxHeight: "62vh" }} aria-live="polite">
        {msgs.length === 0 && (
          <div className="flex flex-col gap-3" style={{ padding: "20px 0" }}>
            <p className="t">{firstName ? `Hi ${firstName}, ` : ""}what can I help with?</p>
            <div className="flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} className="btn-s" onClick={() => send(s)} disabled={!enabled || busy}>{s}</button>
              ))}
            </div>
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} style={{ alignSelf: m.role === "user" ? "flex-end" : "flex-start", maxWidth: "85%" }}>
            <div
              style={{
                whiteSpace: "pre-wrap",
                padding: "10px 14px",
                borderRadius: 14,
                fontSize: 14,
                lineHeight: 1.5,
                background: m.role === "user" ? "var(--ink)" : "#F4F4F5",
                color: m.role === "user" ? "#fff" : "inherit",
              }}
            >
              {m.text || (m.role === "assistant" && busy && i === msgs.length - 1 ? "…" : "")}
            </div>
            {m.approvals?.map((a) => (
              <Link key={a.id} href={`/approvals#${a.id}`} className="pill" style={{ display: "inline-block", marginTop: 6, background: "#EEF2FF", color: "#3730A3", padding: "4px 10px" }}>
                Draft waiting for approval: {a.title} →
              </Link>
            ))}
          </div>
        ))}
        {status && <span className="xs" role="status">{status}</span>}
        <div ref={end} />
      </div>
      {!enabled && <p className="s" role="alert">Chat isn’t switched on yet. Add <code>ANTHROPIC_API_KEY</code> to the server’s environment and restart.</p>}
      <form
        className="flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <textarea
          className="field"
          rows={2}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
          placeholder="Ask Aide anything, or say what to draft…"
          aria-label="Message Aide"
          disabled={!enabled}
          style={{ flex: 1, resize: "vertical" }}
        />
        <button className="btn-p" type="submit" disabled={!enabled || busy || !text.trim()}>{busy ? "…" : "Send"}</button>
      </form>
    </section>
  );
}
