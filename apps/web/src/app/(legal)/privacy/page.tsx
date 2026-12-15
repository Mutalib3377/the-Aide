import type { Metadata } from "next";
import { legal } from "@/lib/legal";

export const metadata: Metadata = { title: "Privacy policy · Lunga" };
export const dynamic = "force-dynamic";

/*
 * Written to match what the code actually does (see README "Security notes"). Have it reviewed by a
 * lawyer before launch, and keep it in step with the app: Google checks this page during verification.
 */
export default function PrivacyPage() {
  const l = legal();
  return (
    <>
      <h1>Privacy policy</h1>
      <p className="xs">Last updated {l.updated}. Lunga is operated by {l.name}. Questions: {l.email}.</p>

      <h2>What Lunga does</h2>
      <p>Lunga is an assistant for busy people. It reads your email and calendar so it can sort your inbox, keep track of promises, remind you about follow-ups, write a morning brief and draft replies for you to approve. It never sends an email without your approval.</p>

      <h2>What we collect</h2>
      <ul>
        <li><b>Your Google account basics</b>: name, email address and profile picture, to sign you in.</li>
        <li><b>Gmail (read)</b>: messages from the last 90 days and new ones as they arrive: senders, recipients, subjects, text and labels. Attachments are not downloaded.</li>
        <li><b>Gmail (send)</b>, only if you choose &quot;Allow sending&quot;: used solely to send emails you approve on the Approvals page.</li>
        <li><b>Google Calendar (read)</b>: your events, times, attendees and video-call links.</li>
        <li><b>What Lunga works out</b>: categories and reasons for each email, promises, people and organisations you deal with, reminders, briefs, drafts and your chats with Lunga.</li>
        <li><b>Your settings</b> and an activity log of what Lunga did and what you approved.</li>
      </ul>

      <h2>How we use it</h2>
      <p>Only to provide Lunga&apos;s features to you. We do not sell your data, use it for advertising, or let people read it, except: with your explicit permission for a specific message; when needed for security (for example investigating abuse); to comply with the law; or when it has been aggregated and anonymised for internal operations.</p>

      <h2>AI processing</h2>
      <p>To sort email, find promises, write briefs and drafts and answer your questions, the relevant text is sent to Anthropic&apos;s Claude API. If vector search is switched on, email text is also sent to Voyage AI to create search vectors. These providers process it on our behalf to return a result. We do not use your data to train AI models.</p>

      <h2>Google user data: Limited Use</h2>
      <p>
        Lunga&apos;s use and transfer to any other app of information received from Google APIs will adhere to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" target="_blank" rel="noreferrer">Google API Services User Data Policy</a>, including the Limited Use requirements.
        We use Google data only to provide and improve the features you see in Lunga, and we do not transfer it to others except as described above.
      </p>

      <h2>Security</h2>
      <ul>
        <li>Google access tokens are encrypted (AES-256-GCM) and never sent to your browser.</li>
        <li>Every database query for your data is limited to your account by row-level security in the database itself.</li>
        <li>Data is encrypted in transit (HTTPS). Access to production systems is limited to the people who run the service.</li>
      </ul>

      <h2>Keeping and deleting your data</h2>
      <p>We keep your data while your account is open. You can download all of it, or delete your account, at any time in Settings. Deleting your account revokes Lunga&apos;s Google access and permanently removes your data from our database straight away; backups are overwritten within 30 days. Disconnecting Google in Settings stops all reading immediately. You can also remove Lunga&apos;s access from your Google Account&apos;s security settings.</p>

      <h2>Your rights</h2>
      <p>Depending on where you live (for example under the NDPA in Nigeria, or the GDPR in the UK and EU) you can ask to access, correct, export or delete your data, or object to how it is used. Write to {l.email}.</p>

      <h2>Changes</h2>
      <p>If we change this policy in a way that matters, we will tell you in the app before it takes effect.</p>
    </>
  );
}
