import { and, desc, eq, ilike, isNotNull, or, sql } from "drizzle-orm";
import { EMBEDDING_DIMENSIONS, schema, type Tx } from "@aide/db";

/** Turns texts into vectors. `kind` lets the provider tune for stored documents vs search queries. */
export type Embedder = (texts: string[], kind: "document" | "query") => Promise<number[][]>;

export const VOYAGE_URL = "https://api.voyageai.com/v1/embeddings";

/**
 * Voyage AI embeddings (voyage-3, 1024 dimensions, matching the memory_chunks column).
 * Optional: without a key Lunga stores memory as text and searches by keyword.
 */
export function createVoyageEmbedder(apiKey: string, fetchImpl: typeof fetch = fetch): Embedder {
  return async (texts, kind) => {
    if (!texts.length) return [];
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += 64) {
      const res = await fetchImpl(VOYAGE_URL, {
        method: "POST",
        headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
        body: JSON.stringify({ model: "voyage-3", input: texts.slice(i, i + 64), input_type: kind }),
      });
      if (!res.ok) throw new Error(`Voyage embeddings failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
      const json = (await res.json()) as { data: { embedding: number[]; index: number }[] };
      for (const d of json.data.sort((a, b) => a.index - b.index)) {
        if (d.embedding.length !== EMBEDDING_DIMENSIONS) throw new Error(`Expected ${EMBEDDING_DIMENSIONS} dimensions, got ${d.embedding.length}`);
        out.push(d.embedding);
      }
    }
    return out;
  };
}

const MEMORY_BODY_CHARS = 1500;

const STOPWORDS = new Set("the and for are was were what when where which who whom why how did does do say said about with from that this have has had you your her his she him they them our out not but any all can could would should will just into over than then there their been being also very agree agreed agreement decide decided decision discuss discussed tell told last latest know".split(" "));

/** The text Lunga remembers for one email: who, when, what about, and what it said. */
export function emailMemoryText(m: { fromName: string | null; fromAddress: string | null; toAddresses: string[]; subject: string | null; receivedAt: Date; body: string; isFromUser: boolean }): string {
  const from = m.isFromUser ? "She" : m.fromName || m.fromAddress || "Someone";
  const to = m.toAddresses.slice(0, 5).join(", ") || "(no recipients)";
  const body = m.body.length > MEMORY_BODY_CHARS ? `${m.body.slice(0, MEMORY_BODY_CHARS)} ...` : m.body;
  return `${m.receivedAt.toISOString().slice(0, 10)}: ${from} emailed ${to}. Subject: ${m.subject || "(no subject)"}\n${body}`.trim();
}

/** The words worth searching for in a question (no short or common words), at most 8. */
export function queryWords(query: string): string[] {
  return [
    ...new Set(
      query
        .toLowerCase()
        .split(/[^\p{L}\p{N}@.]+/u)
        .map((w) => w.replace(/^\.+|\.+$/g, ""))
        .filter((w) => w.length > 2 && !STOPWORDS.has(w)),
    ),
  ].slice(0, 8);
}

export type MemoryHit = { id: string; text: string; sourceType: string; sourceId: string; score: number | null };

/**
 * Finds what Lunga remembers about a topic. Uses vector similarity when an embedder
 * is configured and chunks have vectors; otherwise falls back to keyword search.
 * Runs inside withUser, so row-level security keeps results to her own data.
 */
export async function searchMemory(tx: Tx, userId: string, query: string, opts: { embed?: Embedder; limit?: number } = {}): Promise<MemoryHit[]> {
  const limit = opts.limit ?? 8;
  const m = schema.memoryChunks;
  if (opts.embed) {
    const [vec] = await opts.embed([query], "query");
    if (vec) {
      const literal = `[${vec.join(",")}]`;
      const distance = sql<number>`${m.embedding} <=> ${literal}::vector`;
      const rows = await tx
        .select({ id: m.id, text: m.text, sourceType: m.sourceType, sourceId: m.sourceId, distance })
        .from(m)
        .where(and(eq(m.userId, userId), isNotNull(m.embedding)))
        .orderBy(distance)
        .limit(limit);
      if (rows.length) return rows.map((r) => ({ id: r.id, text: r.text, sourceType: r.sourceType, sourceId: r.sourceId, score: 1 - Number(r.distance) }));
    }
  }
  const words = queryWords(query);
  if (!words.length) return [];
  const likes = words.map((w) => ilike(m.text, `%${w.replace(/[%_\\]/g, "\\$&")}%`));
  // Rank by how many of the words appear, newest first among equals.
  const matched = sql<number>`(${sql.join(
    likes.map((l) => sql`(case when ${l} then 1 else 0 end)`),
    sql` + `,
  )})`;
  const rows = await tx
    .select({ id: m.id, text: m.text, sourceType: m.sourceType, sourceId: m.sourceId })
    .from(m)
    .where(and(eq(m.userId, userId), or(...likes)))
    .orderBy(desc(matched), desc(m.createdAt))
    .limit(limit);
  return rows.map((r) => ({ ...r, score: null }));
}
