import Link from "next/link";
import { Logo } from "@/components/logo";

/** Public pages (no sign-in): privacy policy and terms. */
export default function LegalLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="min-h-screen p-4 flex justify-center">
      <article className="card legal w-full" style={{ maxWidth: 760, padding: "28px 32px", gap: 14, margin: "24px 0" }}>
        <Link href="/" className="flex items-center gap-2.5" style={{ textDecoration: "none", color: "inherit" }}>
          <Logo />
          <b>Lunga</b>
        </Link>
        {children}
        <p className="xs" style={{ borderTop: "1px solid var(--hairline)", paddingTop: 12 }}>
          <Link href="/privacy">Privacy policy</Link> · <Link href="/terms">Terms</Link>
        </p>
      </article>
    </main>
  );
}
