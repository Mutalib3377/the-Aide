"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Brain, Camera, Cake, CalendarClock, CalendarDays, Package, Plane, Handshake, History, House, Inbox, ListChecks, MessageCircle, NotebookPen, Receipt, Repeat, Settings, TrendingUp, Users, type LucideIcon } from "lucide-react";

type Item = { href: string; label: string; icon: LucideIcon };
const GROUPS: { label: string; items: Item[] }[] = [
  {
    label: "Today",
    items: [
      { href: "/", label: "Overview", icon: House },
      { href: "/inbox", label: "Inbox", icon: Inbox },
      { href: "/approvals", label: "Approvals", icon: ListChecks },
      { href: "/routines", label: "Routines", icon: Repeat },
      { href: "/chat", label: "Ask Lunga", icon: MessageCircle },
      { href: "/memory", label: "Memory", icon: Brain },
      { href: "/snaps", label: "Snaps", icon: Camera },
    ],
  },
  {
    label: "Plan",
    items: [
      { href: "/calendar", label: "Calendar", icon: CalendarDays },
      { href: "/arrange", label: "Arrange", icon: CalendarClock },
      { href: "/trips", label: "Trips", icon: Plane },
      { href: "/meetings", label: "Meetings", icon: NotebookPen },
      { href: "/promises", label: "Promises", icon: Handshake },
      { href: "/bills", label: "Bills", icon: Receipt },
      { href: "/deliveries", label: "Deliveries", icon: Package },
      { href: "/dates", label: "Dates", icon: Cake },
      { href: "/review", label: "Weekly review", icon: TrendingUp },
      { href: "/people", label: "People", icon: Users },
    ],
  },
];
const FOOTER: Item[] = [
  { href: "/activity", label: "Activity", icon: History },
  { href: "/settings", label: "Settings", icon: Settings },
];

/** Hidden in the phone tab bar: Activity is in Settings, Ask Lunga is in the top bar, Settings is the avatar, the weekly review has a banner on Overview, Dates is linked from People, Trips from Calendar and the Overview banner, Deliveries from its Overview reminders and banner, Snaps from the camera in the top bar, Memory from Ask Lunga, and Arrange from Calendar. */
const OPTIONAL = new Set(["/activity", "/chat", "/settings", "/review", "/dates", "/trips", "/deliveries", "/snaps", "/memory", "/arrange"]);

/** Counts only where they mean "something is waiting for you" (shown in green). */
export function Nav({ counts }: { counts: Partial<Record<string, number>> }) {
  const path = usePathname();
  const link = (i: Item) => {
    const on = i.href === "/" ? path === "/" : path.startsWith(i.href);
    const n = counts[i.href];
    const Icon = i.icon;
    return (
      <Link key={i.href} href={i.href} className={OPTIONAL.has(i.href) ? "nav nav-optional" : "nav"} aria-current={on ? "page" : undefined}>
        <Icon aria-hidden />
        <span className="nav-text">{i.label}</span>
        {n ? <span className="count count-on" aria-label={`${n} waiting`}>{n}</span> : null}
      </Link>
    );
  };
  return (
    <>
      <nav aria-label="Main" className="flex flex-col gap-5">
        {GROUPS.map((g) => (
          <div key={g.label} className="nav-group">
            <span className="nav-label">{g.label}</span>
            {g.items.map(link)}
          </div>
        ))}
      </nav>
      <nav aria-label="Account" className="nav-group" style={{ marginTop: "auto" }}>
        {FOOTER.map(link)}
      </nav>
    </>
  );
}
