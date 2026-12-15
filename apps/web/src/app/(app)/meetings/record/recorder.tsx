"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Pause, Play, Square, Trash2 } from "lucide-react";
import { addTranscript } from "../actions";

/*
 * Records a meeting in the room using the browser's own speech-to-text (free, no account).
 * Only text is kept: the audio never reaches Lunga. Lines are saved on this device as they come in,
 * so a refresh or a dead battery doesn't lose the meeting.
 */

type Line = { at: number; text: string };
type Ev = { id: string; title: string; time: string };
type Saved = { title: string; eventId: string; lines: Line[]; elapsed: number };

// The Web Speech API isn't in TypeScript's DOM types yet.
type Rec = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
const speechApi = (): (new () => Rec) | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Rec; webkitSpeechRecognition?: new () => Rec };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
};

const KEY = "aide-recording";
const clock = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)].map((n) => String(n).padStart(2, "0")).join(":");
const toText = (lines: Line[]) => lines.map((l) => `[${clock(l.at)}] Room: ${l.text}`).join("\n");

export function Recorder({ events, initialEventId }: { events: Ev[]; initialEventId: string }) {
  const [supported, setSupported] = useState<boolean | null>(null);
  const [state, setState] = useState<"idle" | "recording" | "paused" | "review">("idle");
  const [lines, setLines] = useState<Line[]>([]);
  const [interim, setInterim] = useState("");
  const [elapsed, setElapsed] = useState(0);
  const [eventId, setEventId] = useState(initialEventId);
  const [title, setTitle] = useState(events.find((e) => e.id === initialEventId)?.title ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [restore, setRestore] = useState<Saved | null>(null);
  const [text, setText] = useState("");

  const rec = useRef<Rec | null>(null);
  const live = useRef(false); // should the recogniser be running?
  const base = useRef(0); // seconds recorded before the current stretch
  const since = useRef(0); // when the current stretch started
  const wake = useRef<{ release(): Promise<void> } | null>(null);
  const linesRef = useRef<Line[]>([]);
  const interimRef = useRef("");

  useEffect(() => {
    setSupported(!!speechApi());
    try {
      const s = JSON.parse(localStorage.getItem(KEY) ?? "null") as Saved | null;
      if (s?.lines?.length) setRestore(s);
    } catch {}
  }, []);

  const now = useCallback(() => base.current + (live.current ? (Date.now() - since.current) / 1000 : 0), []);

  // Timer, and saving to this device every few seconds.
  useEffect(() => {
    if (state !== "recording" && state !== "paused") return;
    const t = setInterval(() => {
      setElapsed(now());
      localStorage.setItem(KEY, JSON.stringify({ title, eventId, lines: linesRef.current, elapsed: now() } satisfies Saved));
    }, 1000);
    return () => clearInterval(t);
  }, [state, title, eventId, now]);

  // Don't let her close the tab mid-meeting by accident.
  useEffect(() => {
    if (state !== "recording" && state !== "paused") return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [state]);

  const keepAwake = useCallback(async () => {
    try {
      const nav = navigator as unknown as { wakeLock?: { request(t: "screen"): Promise<{ release(): Promise<void> }> } };
      wake.current = (await nav.wakeLock?.request("screen")) ?? null;
    } catch {}
  }, []);
  useEffect(() => {
    const again = () => document.visibilityState === "visible" && live.current && keepAwake();
    document.addEventListener("visibilitychange", again);
    return () => document.removeEventListener("visibilitychange", again);
  }, [keepAwake]);

  const startRecogniser = useCallback(() => {
    const Api = speechApi();
    if (!Api) return;
    const r = new Api();
    r.continuous = true;
    r.interimResults = true;
    r.lang = navigator.language || "en-GB";
    r.onresult = (e) => {
      let partial = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        const said = res[0].transcript.trim();
        if (!said) continue;
        if (res.isFinal) {
          const line = { at: Math.max(0, now() - 3), text: said.charAt(0).toUpperCase() + said.slice(1) };
          linesRef.current = [...linesRef.current, line];
          setLines(linesRef.current);
        } else partial += ` ${said}`;
      }
      setInterim(partial.trim());
      interimRef.current = partial.trim();
      setProblem(null);
    };
    r.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        live.current = false;
        setProblem("Lunga isn’t allowed to use the microphone. Allow it in your browser’s address bar, then press Resume.");
        setState("paused");
      } else if (e.error === "network") setProblem("Speech-to-text needs an internet connection. Still trying…");
      else if (e.error === "audio-capture") setProblem("No microphone found.");
      // "no-speech" and "aborted" are normal: it restarts below.
    };
    // Browsers stop listening after a silence or a minute or so: start again while she's still recording.
    r.onend = () => {
      if (!live.current) return; // paused or stopped on purpose: unfinished words were kept
      setInterim("");
      if (live.current) setTimeout(() => live.current && startRecogniser(), 250);
    };
    rec.current = r;
    try {
      r.start();
    } catch {}
  }, [now]);

  const begin = (from?: Saved) => {
    if (from) {
      linesRef.current = from.lines;
      setLines(from.lines);
      setTitle(from.title);
      setEventId(from.eventId);
      base.current = from.elapsed;
      setElapsed(from.elapsed);
    }
    setRestore(null);
    live.current = true;
    since.current = Date.now();
    setState("recording");
    void keepAwake();
    startRecogniser();
  };

  const pause = () => {
    keepUnfinished();
    base.current = now();
    live.current = false;
    rec.current?.stop();
    setState("paused");
  };
  const resume = () => {
    setProblem(null);
    live.current = true;
    since.current = Date.now();
    setState("recording");
    void keepAwake();
    startRecogniser();
  };
  /** Keeps words that were still being heard when she pressed Pause or Stop. */
  const keepUnfinished = () => {
    const tail = interimRef.current.trim();
    if (tail) linesRef.current = [...linesRef.current, { at: Math.max(0, now() - 3), text: tail.charAt(0).toUpperCase() + tail.slice(1) }];
    interimRef.current = "";
    setInterim("");
    setLines(linesRef.current);
  };
  const stop = () => {
    keepUnfinished();
    if (live.current) base.current = now();
    live.current = false;
    rec.current?.stop();
    void wake.current?.release().catch(() => {});
    setElapsed(base.current);
    setInterim("");
    setText(toText(linesRef.current));
    setState("review");
  };
  const discard = () => {
    if (!confirm("Delete this recording’s text? This can’t be undone.")) return;
    localStorage.removeItem(KEY);
    linesRef.current = [];
    setLines([]);
    setText("");
    base.current = 0;
    setElapsed(0);
    setState("idle");
  };

  if (supported === false) {
    return (
      <section className="card">
        <span className="t">This browser can’t turn speech into text</span>
        <p className="s">Open Lunga in Chrome, Edge or Safari to record in the room. Or record with your phone’s voice recorder and paste the transcript on the Meetings page.</p>
      </section>
    );
  }

  const pick = (
    <div className="flex flex-col gap-3">
      {events.length > 0 && (
        <label className="flex flex-col gap-1.5">
          <span className="xs">Which meeting is this?</span>
          <select
            className="field"
            value={eventId}
            onChange={(e) => {
              setEventId(e.target.value);
              const ev = events.find((x) => x.id === e.target.value);
              if (ev) setTitle(ev.title);
            }}
          >
            <option value="">Not on my calendar</option>
            {events.map((e) => <option key={e.id} value={e.id}>{e.time} · {e.title}</option>)}
          </select>
        </label>
      )}
      <label className="flex flex-col gap-1.5">
        <span className="xs">Meeting name</span>
        <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Site visit with Northwind" maxLength={200} />
      </label>
    </div>
  );

  if (state === "review") {
    return (
      <form action={addTranscript} className="flex flex-col gap-4" onSubmit={() => localStorage.removeItem(KEY)}>
        <section className="card">
          <div className="card-head"><h2>Check the text</h2><span className="xs tabular-nums">{clock(elapsed)} recorded</span></div>
          {pick}
          <input type="hidden" name="title" value={title} />
          <input type="hidden" name="eventId" value={eventId} />
          <input type="hidden" name="back" value="/meetings/record" />
          <label className="flex flex-col gap-1.5">
            <span className="xs">Fix any misheard names before Lunga writes the minutes. You can replace “Room” with who was speaking.</span>
            <textarea className="field" name="transcript" rows={12} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="btn-p" type="submit" disabled={text.trim().length < 20}>Write minutes</button>
            <button className="btn-s" type="button" onClick={resume}><Mic aria-hidden />Keep recording</button>
            <button className="btn-g" type="button" onClick={discard}><Trash2 aria-hidden />Discard</button>
          </div>
          {text.trim().length < 20 && <p className="xs">Nothing was picked up yet. Check the microphone and keep recording.</p>}
        </section>
      </form>
    );
  }

  const busy = state === "recording" || state === "paused";
  return (
    <div className="flex flex-col gap-4">
      {restore && state === "idle" && (
        <div className="notice">
          <span className="notice-text"><b className="font-medium">You have an unfinished recording</b>{restore.title ? ` (${restore.title})` : ""}: {clock(restore.elapsed)}, {restore.lines.length} lines.</span>
          <button className="btn-p btn-sm" type="button" onClick={() => begin(restore)}>Continue it</button>
          <button className="btn-g btn-sm" type="button" onClick={() => { localStorage.removeItem(KEY); setRestore(null); }}>Delete</button>
        </div>
      )}

      <section className="card rec-card">
        {!busy && pick}
        <div className="rec-main">
          <span className={`rec-time tabular-nums ${state === "recording" ? "on" : ""}`}>{clock(elapsed)}</span>
          <span className="xs">{state === "recording" ? (lines.length || interim ? "Listening" : "Listening… start talking") : state === "paused" ? "Paused" : "Ready when you are"}</span>
          <div className="flex items-center gap-3">
            {state === "idle" && <button className="rec-btn" type="button" onClick={() => begin()} aria-label="Start recording" disabled={supported === null}><Mic aria-hidden /></button>}
            {state === "recording" && <button className="rec-btn rec-btn-light" type="button" onClick={pause} aria-label="Pause"><Pause aria-hidden /></button>}
            {state === "paused" && <button className="rec-btn rec-btn-light" type="button" onClick={resume} aria-label="Resume"><Play aria-hidden /></button>}
            {busy && <button className="rec-btn" type="button" onClick={stop} aria-label="Stop and review"><Square aria-hidden /></button>}
          </div>
          {busy && <span className="xs">{state === "paused" ? "Resume" : "Pause"} · Stop when the meeting ends</span>}
        </div>
        {problem && <p role="alert" className="notice notice-bad"><span className="notice-text">{problem}</span></p>}
        {state === "idle" && (
          <ul className="xs flex flex-col gap-1.5" style={{ paddingLeft: 2 }}>
            <li>Tell everyone in the room that you’re recording.</li>
            <li>Put the phone or laptop in the middle of the table and keep this page open. The screen stays on while recording.</li>
            <li>Your browser turns speech into text (Chrome and Edge use Google or Microsoft for this; Safari uses Apple). Lunga only keeps the text, never the audio.</li>
          </ul>
        )}
      </section>

      {(lines.length > 0 || interim) && (
        <section className="card card-tight" aria-live="polite">
          <div className="rec-lines">
            {lines.slice(-40).map((l, i) => (
              <p key={i}><span className="xs tabular-nums">{clock(l.at)}</span>{l.text}</p>
            ))}
            {interim && <p className="rec-interim"><span className="xs">…</span>{interim}</p>}
          </div>
        </section>
      )}
    </div>
  );
}
