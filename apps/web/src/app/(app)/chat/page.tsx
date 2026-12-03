import Link from "next/link";
import { displayMessages } from "@aide/ai";
import { requireUser } from "@/lib/auth";
import { env } from "@/lib/env";
import { getConversationMessages, getConversations } from "@/lib/queries";
import { fmtDay } from "@/lib/time";
import { ChatBox } from "./chat-box";

export default async function ChatPage({ searchParams }: { searchParams: Promise<{ c?: string }> }) {
  const user = await requireUser();
  const { c } = await searchParams;
  const conversations = await getConversations(user.id);
  const current = conversations.find((x) => x.id === c) ?? null;
  const history = current ? displayMessages(await getConversationMessages(user.id, current.id)) : [];
  const enabled = Boolean(env().ANTHROPIC_API_KEY);
  return (
    <>
      <div className="flex flex-col gap-1">
        <h1>Chat with Aide</h1>
        <p className="s text-sm">Ask about your email, calendar, people and promises, or have Aide draft an email. Drafts wait for you on Approvals; nothing is sent without you.</p>
      </div>
      <div className="grid gap-4" style={{ gridTemplateColumns: "minmax(0,1fr) 240px", alignItems: "start" }}>
        <ChatBox key={current?.id ?? "new"} conversationId={current?.id ?? null} initial={history} enabled={enabled} firstName={user.name?.split(" ")[0] ?? null} />
        <aside className="card" style={{ gap: 6 }}>
          <div className="head">
            <h2>Chats</h2>
            <Link className="btn-s" href="/chat">New</Link>
          </div>
          {conversations.length === 0 ? (
            <p className="empty">No chats yet.</p>
          ) : (
            conversations.map((x) => (
              <Link key={x.id} href={`/chat?c=${x.id}`} className="nav" aria-current={x.id === current?.id ? "page" : undefined} style={{ flexDirection: "column", alignItems: "flex-start", gap: 2 }}>
                <span className="text-sm" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: "100%" }}>{x.title}</span>
                <span className="xs">{fmtDay(x.updatedAt, user.timezone)}</span>
              </Link>
            ))
          )}
        </aside>
      </div>
    </>
  );
}
