"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

const ITEMS = [
  { href: "/", label: "Today" },
  { href: "/chat", label: "Chat with Aide" },
  { href: "/approvals", label: "Approvals" },
  { href: "/inbox", label: "Inbox" },
  { href: "/calendar", label: "Calendar" },
  { href: "/promises", label: "Promises" },
  { href: "/people", label: "People" },
  { href: "/activity", label: "Activity log" },
  { href: "/settings", label: "Settings" },
];

export function Nav({ badges }: { badges: Partial<Record<string, number>> }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-0.5">
      {ITEMS.map((i) => {
        const on = i.href === "/" ? path === "/" : path.startsWith(i.href);
        const n = badges[i.href];
        return (
          <Link key={i.href} href={i.href} className="nav" aria-current={on ? "page" : undefined}>
            <span>{i.label}</span>
            {n ? <span className="badge">{n}</span> : null}
          </Link>
        );
      })}
    </nav>
  );
}
