/*
 * Voice capture: the browser's own speech recognition turns what she says into text, and the text goes to
 * Ask Lunga like a typed message, marked as a voice note so Lunga allows for mis-heard words.
 *
 * The note is handed to the chat page through sessionStorage, never the address bar: a link that made
 * Lunga act on its own words could be sent to her by anyone. Only Lunga's own pages can write there.
 */

export const VOICE_KEY = "aide:voice-note";
export const VOICE_PREFIX = "[Voice note]";
/** Longest note kept (the chat accepts 8,000 characters). */
export const VOICE_MAX = 2000;

/** Joins the finished phrases and the one still being heard into tidy text: one space, a capital first letter. */
export function tidyTranscript(parts: string[]): string {
  const t = parts.join(" ").replace(/\s+/g, " ").trim().slice(0, VOICE_MAX);
  return t ? t[0]!.toUpperCase() + t.slice(1) : "";
}

/** What's sent to Lunga. */
export const voiceMessage = (text: string) => `${VOICE_PREFIX} ${tidyTranscript([text])}`;

/** The note waiting for the chat page, taken once (so a refresh never sends it twice). */
export function takeVoiceNote(store: Pick<Storage, "getItem" | "removeItem">): string | null {
  const v = store.getItem(VOICE_KEY);
  store.removeItem(VOICE_KEY);
  const t = v?.trim();
  return t ? t.slice(0, VOICE_MAX + VOICE_PREFIX.length + 1) : null;
}

/** For showing a message or title: the words without the marker, and whether it was spoken. */
export function splitVoice(text: string): { spoken: boolean; text: string } {
  return text.startsWith(VOICE_PREFIX) ? { spoken: true, text: text.slice(VOICE_PREFIX.length).trimStart() } : { spoken: false, text };
}
