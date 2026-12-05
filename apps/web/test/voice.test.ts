import { describe, expect, it } from "vitest";
import { splitVoice as sv, takeVoiceNote, tidyTranscript, VOICE_KEY, voiceMessage } from "../src/lib/voice";

describe("voice notes", () => {
  it("tidies what was heard", () => {
    expect(tidyTranscript(["  remind me to send Femi", "the SOW  by friday "])).toBe("Remind me to send Femi the SOW by friday");
    expect(tidyTranscript(["", " "])).toBe("");
    expect(tidyTranscript(["a".repeat(3000)])).toHaveLength(2000);
    expect(voiceMessage(" tolu's birthday is 12 march")).toBe("[Voice note] Tolu's birthday is 12 march");
  });

  it("hands the note over once", () => {
    const m = new Map<string, string>([[VOICE_KEY, "[Voice note] Call Daniel"]]);
    const store = { getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => void m.delete(k) };
    expect(takeVoiceNote(store)).toBe("[Voice note] Call Daniel");
    expect(takeVoiceNote(store)).toBeNull();
  });
});

describe("showing voice notes", () => {
  it("drops the marker for display", () => {
    expect(sv("[Voice note] Call Tolu")).toEqual({ spoken: true, text: "Call Tolu" });
    expect(sv("Call Tolu")).toEqual({ spoken: false, text: "Call Tolu" });
  });
});
