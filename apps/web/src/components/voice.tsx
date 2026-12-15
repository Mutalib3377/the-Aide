"use client";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Send, X } from "lucide-react";
import { tidyTranscript, VOICE_KEY, voiceMessage } from "@/lib/voice";

/* The browser's speech recognition (Chrome, Edge, Safari). Not in TypeScript's DOM types yet. */
type Alt = { transcript: string };
type Result = { isFinal: boolean; 0: Alt; length: number };
type RecEvent = { resultIndex: number; results: { length: number; [i: number]: Result } };
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: RecEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const ERRORS: Record<string, string> = {
  "not-allowed": "Lunga can’t use your microphone. Allow it in your browser’s settings for this site, then try again.",
  "service-not-allowed": "Your browser won’t let this site use speech recognition. You can type instead.",
  "no-speech": "I didn’t hear anything. Tap the mic and try again.",
  "audio-capture": "No microphone found.",
  network: "Speech recognition needs an internet connection.",
};

/**
 * Dictation with the browser's speech recognition. `text` is everything heard so far (finished phrases plus
 * the one still being heard), tidied. `base` is text already there, which new words are added after.
 */
export function useDictation() {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const base = useRef("");

  useEffect(() => setSupported(!!recognitionCtor()), []);
  useEffect(() => () => rec.current?.abort(), []);

  const start = useCallback((before = "") => {
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    rec.current?.abort();
    const r = new Ctor();
    r.lang = navigator.language || "en-GB";
    r.continuous = true;
    r.interimResults = true;
    base.current = before;
    const finals: string[] = [];
    r.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        if (res.isFinal) finals.push(res[0].transcript);
        else interim += res[0].transcript;
      }
      setHeard(tidyTranscript([base.current, ...finals, interim]));
    };
    r.onerror = (e) => {
      if (e.error !== "aborted") setError(ERRORS[e.error] ?? "Speech recognition stopped. Try again, or type instead.");
    };
    r.onend = () => setListening(false);
    setError(null);
    setHeard(tidyTranscript([before]));
    try {
      r.start();
      rec.current = r;
      setListening(true);
    } catch {
      setError("Couldn’t start the microphone. Try again.");
    }
  }, []);

  const stop = useCallback(() => rec.current?.stop(), []);
  return { supported, listening, heard, setHeard, error, start, stop };
}

/** The mic in the top bar: say a note, check it, and send it to Ask Lunga. */
export function VoiceCapture() {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const d = useDictation();

  function open() {
    dialog.current?.showModal();
    d.setHeard("");
    if (d.supported) d.start();
    else setTimeout(() => area.current?.focus(), 50);
  }
  function close() {
    d.stop();
    dialog.current?.close();
  }
  function send() {
    const text = d.heard.trim();
    if (!text) return;
    d.stop();
    sessionStorage.setItem(VOICE_KEY, voiceMessage(text));
    dialog.current?.close();
    router.push(`/chat?voice=${Date.now()}`);
  }

  return (
    <>
      <button type="button" className="round" onClick={open} aria-label="Tell Lunga by voice" title="Tell Lunga (voice)">
        <Mic aria-hidden />
      </button>
      <dialog ref={dialog} className="voice-sheet" aria-labelledby="voice-title" onClose={() => d.stop()} onClick={(e) => e.target === dialog.current && close()}>
        <div className="voice-inner">
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <h2 id="voice-title">Tell Lunga</h2>
              <p className="xs">“Remind me to send Femi the SOW by Friday.” “Tolu’s birthday is 12 March.” “What’s on tomorrow?”</p>
            </div>
            <button type="button" className="icon-btn" onClick={close} aria-label="Close"><X aria-hidden /></button>
          </div>

          {d.supported && (
            <button type="button" className={`voice-orb ${d.listening ? "on" : ""}`} onClick={() => (d.listening ? d.stop() : d.start(d.heard))} aria-pressed={d.listening} aria-label={d.listening ? "Stop listening" : "Start listening"}>
              {d.listening ? <Mic aria-hidden /> : <MicOff aria-hidden />}
            </button>
          )}
          <p className="voice-state" role="status" aria-live="polite">
            {!d.supported ? "Voice isn’t available in this browser. Type your note instead." : d.listening ? "Listening… tap the mic when you’re done." : d.heard ? "Check it, fix any words, then send." : "Tap the mic and speak."}
          </p>
          {d.error && <p className="notice notice-bad voice-error" role="alert"><span className="notice-text">{d.error}</span></p>}

          <textarea
            ref={area}
            className="field voice-text"
            rows={3}
            value={d.heard}
            onChange={(e) => d.setHeard(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            readOnly={d.listening}
            placeholder={d.supported ? "What you say appears here." : "e.g. Remind me to call Daniel on Monday"}
            aria-label="Your note"
            maxLength={2000}
          />
          <div className="flex gap-2 justify-end flex-wrap">
            <button type="button" className="btn-g" onClick={close}>Cancel</button>
            <button type="button" className="btn-p" onClick={send} disabled={!d.heard.trim()}><Send aria-hidden />Send to Lunga</button>
          </div>
        </div>
      </dialog>
    </>
  );
}
