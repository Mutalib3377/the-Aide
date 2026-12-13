import Link from "next/link";
import { displayMessages } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { getConversationMessages, getConversations } from "@/lib/queries";
import { fmtDay } from "@/lib/time";
import { splitVoice } from "@/lib/voice";
import { ChatBox } from "./chat-box";
import { aiReady } from "@/lib/ai";

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string; voice?: string }> }) {
  const user = await requireUser();
  const { c, voice } = await searchParams;
  const conversations = await getConversations(user.id);
  const current = conversations.find((x) => x.id === c) ?? null;
  const history = current ? displayMessages(await getConversationMessages(user.id, current.id)) : [];
  const enabled = aiReady();
  return (
    <div className="page chat-layout">
      <ChatBox key={current?.id ?? `new${voice ?? ""}`} voice={!current && !!voice} conversationId={current?.id ?? null} initial={history} enabled={enabled} firstName={user.name?.split(" ")[0] ?? null} title={current?.title ?? null} />
      <aside className="chat-list">
        <div className="flex items-center justify-between" style={{ padding: "0 10px 8px" }}>
          <span className="section-title">Recent</span>
          <Link className="btn-g btn-sm" href="/chat">New chat</Link>
        </div>
        {conversations.length === 0 ? (
          <p className="xs" style={{ padding: "0 10px" }}>Your chats will appear here.</p>
        ) : (
          conversations.slice(0, 12).map((x) => (
            <Link key={x.id} href={`/chat?c=${x.id}`} className="chat-link" aria-current={x.id === current?.id ? "page" : undefined}>
              <span className="truncate">{splitVoice(x.title).text}</span>
              <span className="xs">{fmtDay(x.updatedAt, user.timezone)}</span>
            </Link>
          ))
        )}
      </aside>
    </div>
  );
}
