import Link from "next/link";
import { Logo } from "@/components/logo";
import { isDemo } from "@/lib/env";
import { Bell, LogOut, Search, Sparkles } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { getConnections, getToday } from "@/lib/queries";
import { Nav } from "@/components/nav";
import { fmtDay } from "@/lib/time";
import { VoiceCapture } from "@/components/voice";
import { SnapButton } from "@/components/snap";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const [conns, today] = await Promise.all([getConnections(user.id), getToday(user.id, user.timezone)]);
  const connected = conns.some((c) => c.provider === "google" && c.status === "active");
  const broken = conns.some((c) => c.provider === "google" && c.status === "error");
  const name = user.name ?? user.email;
  const initials = name.split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join("");
  return (
    <div className="shell">
      <aside className="side">
        <div className="flex items-center gap-2.5 px-2 side-brand">
          <Logo />
          <b className="text-[16px] tracking-tight side-extra">Lunga</b>
        </div>
        <Nav counts={{ "/": today.reminderCount, "/approvals": today.pending.length }} />
        <div className="flex flex-col gap-1 px-2 side-extra">
          {broken ? (
            <a href="/api/auth/google?intent=connect" className="xs flex items-center gap-2 text-danger"><span className="dot dot-red" />Reconnect Google</a>
          ) : (
            <span className="xs flex items-center gap-2"><span className={`dot ${connected ? "" : "dot-grey"}`} />{connected ? "Gmail & Calendar connected" : "Not connected yet"}</span>
          )}
          <form action="/api/auth/logout" method="post">
            <button className="btn-g btn-sm" type="submit" style={{ paddingLeft: 0 }}><LogOut aria-hidden />Sign out</button>
          </form>
        </div>
      </aside>
      <main className="main">
        <header className="topbar">
          <div className="flex items-center gap-2.5 min-w-0">
            <Logo className="topbar-logo" />
            <span className="text-[14px] font-medium truncate hide-sm" style={{ color: "var(--ink-2)" }}>{fmtDay(new Date(), user.timezone)}</span>
          </div>
          <div className="topbar-actions">
            <Link href="/chat" className="btn-p btn-pill"><Sparkles aria-hidden />Ask Lunga</Link>
            <VoiceCapture />
            <SnapButton />
            <Link href="/memory" className="round hide-sm" aria-label="Memory: ask what was said or agreed" title="Memory"><Search aria-hidden /></Link>
            <Link href="/approvals" className="round hide-phone" aria-label={today.pending.length ? `${today.pending.length} waiting for approval` : "Approvals"}>
              <Bell aria-hidden />
              {today.pending.length > 0 && <span className="ping" aria-hidden />}
            </Link>
            <Link href="/settings" className="round avatar-lg" aria-label="Settings" title={user.email}>{initials}</Link>
          </div>
        </header>
        {isDemo() && (
          <form action="/api/auth/demo?reset=1" method="post" className="demo-strip">
            <span><b>Demo</b> · Sample data for a made-up executive. Nothing you approve is really sent.</span>
            <button type="submit" className="btn-g btn-sm">Start over</button>
          </form>
        )}
        {children}
      </main>
    </div>
  );
}
