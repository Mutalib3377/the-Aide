import { requireUser } from "@/lib/auth";
import { getConnections, getToday } from "@/lib/queries";
import { Nav } from "@/components/nav";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [conns, today] = await Promise.all([getConnections(user.id), getToday(user.id, user.timezone)]);
  const active = conns.filter((c) => c.status === "active");
  const broken = conns.filter((c) => c.status === "error");
  return (
    <div className="shell">
      <aside className="side">
        <div className="flex items-center gap-2.5 px-2">
          <div className="logo">A</div>
          <div className="flex flex-col">
            <b className="text-[15px]">Aide</b>
            <span className="xs">Your executive PA</span>
          </div>
        </div>
        <Nav badges={{ "/": today.reminderCount, "/approvals": today.pending.length, "/inbox": today.urgent.length, "/promises": today.oweCount }} />
        <div className="card" style={{ padding: 14, gap: 8 }}>
          <span className="text-xs font-semibold text-zinc-700">Connected</span>
          {active.length ? (
            <div className="flex flex-wrap gap-1.5">
              {active.map((c) => (
                <span key={c.id} className="pill" style={{ background: "#EEF2FF", color: "#3730A3", fontWeight: 500 }}>
                  {c.provider === "google" ? "Gmail · Calendar" : c.provider}
                </span>
              ))}
            </div>
          ) : !broken.length ? (
            <span className="xs">Nothing connected yet</span>
          ) : null}
          {broken.length > 0 && (
            <a href="/settings" className="pill" style={{ background: "#FEF2F2", color: "#991B1B", alignSelf: "flex-start" }}>Google needs reconnecting</a>
          )}
          <span className="xs truncate" title={user.email}>{user.email}</span>
          <form action="/api/auth/logout" method="post">
            <button className="btn-s w-full" type="submit">Sign out</button>
          </form>
        </div>
      </aside>
      <main className="main">{children}</main>
    </div>
  );
}
