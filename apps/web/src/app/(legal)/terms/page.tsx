import type { Metadata } from "next";
import { legal } from "@/lib/legal";

export const metadata: Metadata = { title: "Terms · Lunga" };
export const dynamic = "force-dynamic";

/* A plain starting point for early users. Have it reviewed by a lawyer before a public launch. */
export default function TermsPage() {
  const l = legal();
  return (
    <>
      <h1>Terms of use</h1>
      <p className="xs">Last updated {l.updated}. These terms are between you and {l.name}.</p>
      <h2>The service</h2>
      <p>Lunga helps you manage email, calendar, promises and reminders. It is an early product: features may change, and it may sometimes be unavailable or make mistakes.</p>
      <h2>You stay in control</h2>
      <p>Lunga drafts; you decide. No email is sent until you approve it. Check drafts, summaries and reminders before relying on them. AI can misread an email or miss a promise.</p>
      <h2>Your account</h2>
      <p>Keep your Google account secure. Use Lunga only for your own email and calendar, or ones you are authorised to manage, and not for spam or anything unlawful.</p>
      <h2>Your data</h2>
      <p>Your data stays yours. We use it only to run Lunga for you, as described in the <a href="/privacy">privacy policy</a>. You can export it or delete your account at any time.</p>
      <h2>Liability</h2>
      <p>Lunga is provided as is. To the extent the law allows, we are not liable for indirect losses, or for emails you approve and send.</p>
      <h2>Ending</h2>
      <p>You can stop using Lunga and delete your account whenever you like. We may suspend accounts that misuse the service. Questions: {l.email}.</p>
    </>
  );
}
