import { and, eq, gte, inArray, isNotNull, lt, lte, or, sql } from "drizzle-orm";
import { logAction, schema, withUser, type Db, type TranscriptLine, type Tx } from "@aide/db";

/*
 * The note-taker. Recall.ai runs the bot that joins her video calls; Lunga only talks to Recall's API:
 * it books a bot for each meeting her rules say to join, cancels it when plans change, and once the
 * call is over fetches the transcript and hands it to the minutes writer (status "processing").
 * Everything is polled from the worker, so no public web address is needed for this to work.
 */

export type RecallBot = {
  id: string;
  /** Newest status code last, e.g. ["joining_call", "in_call_recording", "call_ended", "done"]. */
  statuses: { code: string; subCode: string | null }[];
  transcriptUrl: string | null;
};

export interface RecallClient {
  createBot(p: { meetingUrl: string; joinAt: Date; botName: string; chatMessage: string; metadata: Record<string, string> }): Promise<{ id: string }>;
  /** False when the bot has already joined and can no longer be cancelled. */
  deleteBot(id: string): Promise<boolean>;
  getBot(id: string): Promise<RecallBot>;
  /** The transcript file from `transcriptUrl` (a short-lived signed link). */
  downloadTranscript(url: string): Promise<unknown>;
}

export class RecallError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** Recall.ai's region hosts. Accounts live in one region; the key only works there. */
export const RECALL_REGIONS = ["us-east-1", "us-west-2", "eu-central-1", "ap-northeast-1"] as const;
export type RecallRegion = (typeof RECALL_REGIONS)[number];

export function createRecallClient(opts: { apiKey: string; region?: RecallRegion; fetch?: typeof fetch }): RecallClient {
  const f = opts.fetch ?? fetch;
  const base = `https://${opts.region ?? "us-east-1"}.recall.ai/api/v1`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await f(`${base}${path}`, {
      method,
      headers: { Authorization: `Token ${opts.apiKey}`, "Content-Type": "application/json", Accept: "application/json" },
      ...(body ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await res.text();
    if (!res.ok) throw new RecallError(`Recall.ai ${method} ${path.split("/")[1]} failed (${res.status}): ${text.slice(0, 200)}`, res.status);
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  };
  return {
    async createBot(p) {
      const r = await call("POST", "/bot/", {
        meeting_url: p.meetingUrl,
        bot_name: p.botName,
        join_at: p.joinAt.toISOString(),
        recording_config: { transcript: { provider: { recallai_streaming: { mode: "prioritize_accuracy", language_code: "auto" } } } },
        chat: { on_bot_join: { send_to: "everyone", message: p.chatMessage } },
        metadata: p.metadata,
      });
      return { id: String(r.id) };
    },
    async deleteBot(id) {
      try {
        await call("DELETE", `/bot/${encodeURIComponent(id)}/`);
        return true;
      } catch (e) {
        if (e instanceof RecallError && e.status === 404) return true; // already gone
        if (e instanceof RecallError && e.status === 405) return false; // already in the call
        throw e;
      }
    },
    async getBot(id) {
      return parseBot(await call("GET", `/bot/${encodeURIComponent(id)}/`));
    },
    async downloadTranscript(url) {
      const res = await f(url, { signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new RecallError(`Transcript download failed (${res.status})`, res.status);
      return res.json();
    },
  };
}

/** Picks the parts of Recall's bot object Lunga needs, tolerating missing fields. */
export function parseBot(raw: Record<string, unknown>): RecallBot {
  const changes = Array.isArray(raw.status_changes) ? (raw.status_changes as Record<string, unknown>[]) : [];
  const recordings = Array.isArray(raw.recordings) ? (raw.recordings as Record<string, unknown>[]) : [];
  let transcriptUrl: string | null = null;
  for (const r of recordings) {
    const t = (r.media_shortcuts as Record<string, Record<string, unknown> | null> | undefined)?.transcript;
    const url = (t?.data as Record<string, unknown> | undefined)?.download_url;
    if (typeof url === "string" && url) transcriptUrl = url;
  }
  return {
    id: String(raw.id),
    statuses: changes.map((c) => ({ code: String(c.code ?? ""), subCode: c.sub_code ? String(c.sub_code) : null })),
    transcriptUrl,
  };
}

/** Recall's transcript file: one entry per stretch of speech, with the speaker and their words. */
export function recallTranscript(raw: unknown): TranscriptLine[] {
  if (!Array.isArray(raw)) return [];
  const lines: TranscriptLine[] = [];
  for (const part of raw as Record<string, unknown>[]) {
    const p = (part.participant ?? {}) as Record<string, unknown>;
    const words = Array.isArray(part.words) ? (part.words as Record<string, unknown>[]) : [];
    const text = words.map((w) => String(w.text ?? "").trim()).filter(Boolean).join(" ").replace(/\s+([,.!?;:])/g, "$1");
    if (!text) continue;
    const start = (words[0]?.start_timestamp as Record<string, unknown> | undefined)?.relative;
    const speaker = typeof p.name === "string" && p.name.trim() ? p.name.trim() : "Unknown";
    const prev = lines[lines.length - 1];
    if (prev && prev.speaker === speaker) prev.text += ` ${text}`;
    else lines.push({ at: typeof start === "number" ? clock(start) : "", speaker, text });
  }
  return lines;
}

const clock = (s: number) => [Math.floor(s / 3600), Math.floor((s % 3600) / 60), Math.floor(s % 60)].map((n) => String(n).padStart(2, "0")).join(":");

/* --------------------------------------------------------------- statuses */

const IN_CALL = new Set(["joining_call", "in_waiting_room", "in_call_not_recording", "in_call_recording", "recording_permission_allowed", "call_ended", "recording_done"]);

/** What she sees for each Recall status. */
export const BOT_STATUS_LABEL: Record<string, string> = {
  ready: "Booked",
  joining_call: "Joining",
  in_waiting_room: "Waiting to be let in",
  in_call_not_recording: "In the call",
  recording_permission_allowed: "In the call",
  recording_permission_denied: "Not allowed to record",
  in_call_recording: "Recording",
  call_ended: "Call ended",
  recording_done: "Call ended",
  done: "Transcript ready",
  fatal: "Couldn’t join",
};

/** Plain reasons for the common ways a bot fails. */
const FAIL_REASON: Record<string, string> = {
  bot_kicked_from_waiting_room: "Nobody let the note-taker in.",
  waiting_room_timeout: "Nobody let the note-taker in.",
  bot_kicked_from_call: "Someone removed the note-taker from the call.",
  meeting_not_found: "The call link didn’t work.",
  meeting_not_started: "The call never started.",
  meeting_link_expired: "The call link has expired.",
  meeting_password_incorrect: "The call needs a password the note-taker didn’t have.",
  meeting_requires_sign_in: "The call only lets signed-in people join.",
  recording_permission_denied: "The host didn’t allow recording.",
  timeout_exceeded_noone_joined: "Nobody joined the call.",
};

export function failReason(subCode: string | null, code = "fatal"): string {
  return (subCode && FAIL_REASON[subCode]) ?? FAIL_REASON[code] ?? "The note-taker couldn’t join this call.";
}

/* --------------------------------------------------------------- booking */

/** How far ahead bots are booked. Recall joins most reliably when booked 10+ minutes ahead. */
const BOOK_AHEAD_MS = 24 * 3600_000;
/** Ask the bot to arrive a minute early. */
const EARLY_MS = 60_000;

export type BotSummary = { booked: number; cancelled: number; errors: string[] };

/**
 * Books bots for her upcoming meetings marked "join" and cancels bots for meetings that are no longer
 * on, moved, or changed link. Safe to run every minute: a meeting has at most one bot.
 */
export async function bookBots(userId: string, deps: { appDb: Db; recall: RecallClient; now?: () => Date }): Promise<BotSummary> {
  const now = deps.now?.() ?? new Date();
  const out: BotSummary = { booked: 0, cancelled: 0, errors: [] };
  const ev = schema.events;
  const mt = schema.meetings;
  const { user, wanted, booked } = await withUser(deps.appDb, userId, async (tx) => ({
    user: (await tx.select().from(schema.users).where(eq(schema.users.id, userId)))[0],
    wanted: await tx
      .select()
      .from(ev)
      .where(and(eq(ev.joinDecision, "join"), eq(ev.allDay, false), isNotNull(ev.videoLink), gte(ev.endsAt, now), lt(ev.startsAt, new Date(now.getTime() + BOOK_AHEAD_MS))))
      .limit(50),
    booked: await tx
      .select({ m: mt, joinDecision: ev.joinDecision, startsAt: ev.startsAt, videoLink: ev.videoLink })
      .from(mt)
      .leftJoin(ev, eq(mt.eventId, ev.id))
      .where(and(eq(mt.source, "recall"), eq(mt.status, "scheduled"), isNotNull(mt.botId))),
  }));
  if (!user) return out;

  // Cancel bots whose meeting is gone, switched off, moved or has a new link. Bots already in the call are left alone.
  for (const b of booked) {
    const stillOn = b.joinDecision === "join" && b.videoLink === b.m.botMeetingUrl && b.startsAt && b.m.botJoinAt && b.startsAt.getTime() - EARLY_MS === b.m.botJoinAt.getTime();
    if (stillOn) continue;
    if (b.m.botJoinAt && b.m.botJoinAt.getTime() < now.getTime() - 5 * 60_000) continue; // already joining; checkBots follows it
    try {
      if (!(await deps.recall.deleteBot(b.m.botId!))) continue; // already joining; checkBots follows it
      await withUser(deps.appDb, userId, async (tx) => {
        await tx.delete(mt).where(and(eq(mt.id, b.m.id), eq(mt.status, "scheduled")));
        await logAction(tx, { userId, actor: "aide", action: "meeting.bot_cancelled", summary: `Cancelled the note-taker for ${b.m.title}`, objectType: "meeting", objectId: b.m.id });
      });
      out.cancelled++;
    } catch (e) {
      out.errors.push(e instanceof Error ? e.message : String(e));
    }
  }

  const first = user.name?.split(" ")[0];
  for (const e of wanted) {
    const joinAt = new Date(Math.max(e.startsAt.getTime() - EARLY_MS, now.getTime()));
    // botJoinAt is the planned time (a minute before the start), even when the bot is sent late, so a move is easy to spot.
    // Reserve the meeting first, so two workers never book two bots for it.
    const reserved = await withUser(deps.appDb, userId, (tx) =>
      tx
        .insert(mt)
        .values({ userId, eventId: e.id, title: e.title, startedAt: e.startsAt, source: "recall", status: "scheduled", botJoinAt: new Date(e.startsAt.getTime() - EARLY_MS), botMeetingUrl: e.videoLink })
        .onConflictDoNothing()
        .returning({ id: mt.id }),
    );
    const id = reserved[0]?.id;
    if (!id) continue; // already booked, or she pasted notes for it
    try {
      const bot = await deps.recall.createBot({
        meetingUrl: e.videoLink!,
        joinAt,
        botName: first ? `${first}'s note-taker (Lunga)` : "Lunga note-taker",
        chatMessage: `Hi, I'm Lunga, taking notes for ${user.name ?? "my principal"}. Notes are shared with them only.`,
        metadata: { meeting_id: id },
      });
      await withUser(deps.appDb, userId, async (tx) => {
        await tx.update(mt).set({ botId: bot.id, botStatus: "ready" }).where(eq(mt.id, id));
        await logAction(tx, { userId, actor: "aide", action: "meeting.bot_booked", summary: `Booked the note-taker for ${e.title}`, objectType: "meeting", objectId: id });
      });
      out.booked++;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      out.errors.push(msg);
      const retry = err instanceof RecallError ? err.status === 429 || err.status >= 500 : true;
      await withUser(deps.appDb, userId, (tx) =>
        retry
          ? // Busy or unreachable (507 means no bot free right now): free the slot so the next pass tries again.
            tx.delete(mt).where(eq(mt.id, id))
          : // Recall refused it (bad link, bad key): show her, rather than retrying every minute.
            tx.update(mt).set({ status: "failed", lastError: "The note-taker couldn’t be booked for this call." }).where(eq(mt.id, id)),
      );
    }
  }
  return out;
}

/* --------------------------------------------------------------- following a bot */

/** A bot that hasn't finished this long after it was due to join is given up on. */
const GIVE_UP_MS = 8 * 3600_000;

/** Users with a bot that's due to join or in a call. */
export async function dueBotUsers(systemDb: Db, now = new Date()): Promise<string[]> {
  const mt = schema.meetings;
  const rows = await systemDb
    .selectDistinct({ id: mt.userId })
    .from(mt)
    .where(and(eq(mt.source, "recall"), isNotNull(mt.botId), inArray(mt.status, ["scheduled", "recording"]), lte(mt.botJoinAt, now)));
  return rows.map((r) => r.id);
}

export type CheckSummary = { transcripts: number; failed: number; errors: string[] };

/**
 * Follows her bots that are due or in a call. When Recall says a bot is done, downloads the transcript
 * and marks the meeting "processing" so the minutes writer picks it up.
 */
export async function checkBots(userId: string, deps: { appDb: Db; recall: RecallClient; now?: () => Date }): Promise<CheckSummary> {
  const now = deps.now?.() ?? new Date();
  const out: CheckSummary = { transcripts: 0, failed: 0, errors: [] };
  const mt = schema.meetings;
  const due = await withUser(deps.appDb, userId, (tx) =>
    tx
      .select()
      .from(mt)
      .where(and(eq(mt.source, "recall"), isNotNull(mt.botId), inArray(mt.status, ["scheduled", "recording"]), lte(mt.botJoinAt, now), or(sql`${mt.botCheckedAt} is null`, lt(mt.botCheckedAt, new Date(now.getTime() - 110_000)))))
      .limit(10),
  );
  for (const m of due) {
    try {
      const bot = await deps.recall.getBot(m.botId!);
      const last = bot.statuses[bot.statuses.length - 1];
      const code = last?.code ?? "ready";
      const set = (tx: Tx, v: Partial<typeof mt.$inferInsert>) => tx.update(mt).set({ botStatus: code, botCheckedAt: now, ...v }).where(eq(mt.id, m.id));

      if (code === "fatal" || code === "recording_permission_denied") {
        const reason = failReason(last?.subCode ?? null, code);
        await withUser(deps.appDb, userId, (tx) => set(tx, { status: "failed", lastError: reason }));
        out.failed++;
      } else if (code === "done") {
        const lines = bot.transcriptUrl ? recallTranscript(await deps.recall.downloadTranscript(bot.transcriptUrl)) : [];
        if (!lines.length) {
          // Recall can mark a bot done a little before the transcript is ready; give it a few minutes.
          const doneFor = now.getTime() - (m.botJoinAt?.getTime() ?? now.getTime());
          if (bot.transcriptUrl || doneFor > GIVE_UP_MS) {
            await withUser(deps.appDb, userId, (tx) => set(tx, { status: "failed", lastError: "The call was recorded but nobody could be heard." }));
            out.failed++;
          } else await withUser(deps.appDb, userId, (tx) => set(tx, { status: "recording" }));
          continue;
        }
        await withUser(deps.appDb, userId, async (tx) => {
          await set(tx, { status: "processing", transcript: lines, aiAttempts: 0, lastError: null });
          await logAction(tx, { userId, actor: "aide", action: "meeting.transcript", summary: `Got the transcript for ${m.title} (${lines.length} lines)`, objectType: "meeting", objectId: m.id });
        });
        out.transcripts++;
      } else if (now.getTime() - (m.botJoinAt?.getTime() ?? now.getTime()) > GIVE_UP_MS) {
        await withUser(deps.appDb, userId, (tx) => set(tx, { status: "failed", lastError: "The note-taker never finished. Paste the transcript instead." }));
        out.failed++;
      } else {
        await withUser(deps.appDb, userId, (tx) => set(tx, { status: IN_CALL.has(code) ? "recording" : m.status }));
      }
    } catch (e) {
      out.errors.push(e instanceof Error ? e.message : String(e));
      await withUser(deps.appDb, userId, (tx) => tx.update(mt).set({ botCheckedAt: now }).where(eq(mt.id, m.id)));
    }
  }
  return out;
}
