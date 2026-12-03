import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createClaudeChatModel, createVoyageEmbedder, runChatTurn, type ChatEvent } from "@aide/ai";
import { currentUserId } from "@/lib/auth";
import { appDb } from "@/lib/db";
import { env } from "@/lib/env";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const body = z.object({ conversationId: z.string().uuid().nullish(), text: z.string().min(1).max(8000) });

/** One chat turn, streamed back as one JSON event per line. */
export async function POST(req: NextRequest) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  // Same-origin only: the session cookie alone must not let another site drive the chat.
  const origin = req.headers.get("origin");
  if (origin && origin !== new URL(env().APP_URL).origin) return NextResponse.json({ error: "Bad origin" }, { status: 403 });
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const e = env();
  if (!e.ANTHROPIC_API_KEY) return NextResponse.json({ error: "Chat is not set up yet: add ANTHROPIC_API_KEY to the server's environment." }, { status: 503 });

  const model = createClaudeChatModel({ apiKey: e.ANTHROPIC_API_KEY });
  const embed = e.VOYAGE_API_KEY ? createVoyageEmbedder(e.VOYAGE_API_KEY) : undefined;
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (ev: ChatEvent) => controller.enqueue(enc.encode(`${JSON.stringify(ev)}\n`));
      try {
        await runChatTurn({ userId, conversationId: parsed.data.conversationId, text: parsed.data.text }, { appDb: appDb(), model, embed }, send);
      } catch (err) {
        console.error("chat turn failed", err);
        send({ type: "error", message: "Something went wrong on my side. Please try again in a moment." });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
}
