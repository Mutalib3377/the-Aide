"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Mic } from "lucide-react";
import { useDictation } from "@/components/voice";
import { splitVoice, takeVoiceNote } from "@/lib/voice";

type Msg = { role: "user" | "assistant"; text: string; tools: string[]; approvals?: { id: string; title: string }[] };

const SUGGESTIONS = ["What needs my attention today?", "What do I owe people this week?", "Draft a reply to my most urgent email"];

export function ChatBox({ conversationId, initial, enabled, firstName, title, voice = false }: { conversationId: string | null; initial: Msg[]; enabled: boolean; firstName: string | null; title: string | null; voice?: boolean }) {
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

  const dictate = useDictation();
  // While dictating, what's heard goes into the box.
  useEffect(() => {
    if (dictate.listening) setText(dictate.heard);
  }, [dictate.heard, dictate.listening]);

  // A note said with the top-bar mic: sent once, as soon as the page opens.
  useEffect(() => {
    if (!voice || !enabled) return;
    const note = takeVoiceNote(sessionStorage);
    if (note) void send(note);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (fn: (last: Msg) => Msg) => setMsgs((m) => [...m.slice(0, -1), fn(m.at(-1)!)]);

  async function send(question: string) {
    const q = question.trim();
    if (!q || busy) return;
    setBusy(true);
    dictate.stop();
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
    <section className="chat">
      <div className="chat-scroll" aria-live="polite">
        {msgs.length === 0 ? (
          <div className="chat-empty">
            <h1>{firstName ? `Hi ${firstName}.` : "Hi."} What can I help with?</h1>
            <p className="s">Ask about your email, calendar, people or promises. Drafts wait for you in Approvals.</p>
            <div className="flex flex-wrap gap-2 justify-center" style={{ marginTop: 6 }}>
              {SUGGESTIONS.map((s) => (
                <button key={s} className="btn-s btn-sm" onClick={() => send(s)} disabled={!enabled || busy}>{s}</button>
              ))}
            </div>
          </div>
        ) : (
          title && <p className="section-title" style={{ textAlign: "center", marginBottom: 8 }}>{splitVoice(title).text}</p>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={m.role === "user" ? "msg msg-me" : "msg"}>
            <div className="bubble">{m.role === "user" ? <Said text={m.text} /> : m.text || (busy && i === msgs.length - 1 ? "…" : "")}</div>
            {m.approvals?.map((a) => (
              <Link key={a.id} href={`/approvals#${a.id}`} className="chip chip-green" style={{ marginTop: 8 }}>
                Draft ready to review: {a.title} →
              </Link>
            ))}
          </div>
        ))}
        {status && <span className="xs" role="status" style={{ paddingLeft: 4 }}>{status}</span>}
        <div ref={end} />
      </div>
      {dictate.error && <p className="notice notice-bad" role="alert"><span className="notice-text">{dictate.error}</span></p>}
      {!enabled && <p className="notice"><span className="notice-text">Ask Lunga isn’t switched on yet. Add an AI key to the server’s settings and restart (see docs/ai-providers.md).</span></p>}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault();
          void send(text);
        }}
      >
        <textarea
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send(text);
            }
          }}
          placeholder="Message Lunga"
          aria-label="Message Lunga"
          disabled={!enabled}
        />
        {dictate.supported && enabled && (
          <button type="button" className={`mic ${dictate.listening ? "on" : ""}`} onClick={() => (dictate.listening ? dictate.stop() : dictate.start(text))} aria-pressed={dictate.listening} aria-label={dictate.listening ? "Stop dictating" : "Dictate"} title={dictate.listening ? "Stop" : "Dictate"}>
            <Mic size={18} />
          </button>
        )}
        <button className="send" type="submit" aria-label="Send" disabled={!enabled || busy || !text.trim()}><ArrowUp size={18} strokeWidth={2.2} /></button>
      </form>
    </section>
  );
}

/** Her message; a spoken one gets a small mic label instead of the "[Voice note]" marker. */
function Said({ text }: { text: string }) {
  const v = splitVoice(text);
  if (!v.spoken) return <>{text}</>;
  return (
    <>
      <span className="said-voice"><Mic aria-hidden />Voice note</span>
      {v.text}
    </>
  );
}
