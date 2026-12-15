import { CALENDAR_EVENTS_SCOPE, GMAIL_SEND_SCOPE } from "@aide/sync";
import { requireUser } from "@/lib/auth";
import { getConnections } from "@/lib/queries";
import { getHealth } from "@/lib/health";
import { isDemo } from "@/lib/env";
import { fmtDateTime } from "@/lib/time";
import { deleteAccount, disconnectGoogle, requestSync, saveSettings } from "./actions";
import { saveMeetingSettings } from "../meetings/actions";

const NOTICES: Record<string, { text: string; bad?: boolean }> = {
  connected: { text: "Google connected. Lunga can now read your Gmail and Calendar." },
  disconnected: { text: "Google disconnected and access revoked." },
  saved: { text: "Settings saved." },
  sync: { text: "Sync requested. New email and events appear within a minute." },
  scopes: { text: "Google didn’t grant everything Lunga asked for. Please try again and leave all the boxes ticked.", bad: true },
  denied: { text: "Connection was cancelled.", bad: true },
  google: { text: "Something went wrong connecting Google. Please try again.", bad: true },
  invalid: { text: "Some settings were not valid. Nothing was saved.", bad: true },
  confirm: { text: "Type DELETE in capitals to delete your account. Nothing was deleted.", bad: true },
  demo: { text: "That’s switched off in the demo, so the sample account stays as it is.", bad: true },
};

const JOIN = [
  { id: "external", label: "Calls with people outside my company", text: "Skips internal meetings." },
  { id: "all", label: "Every call with a video link", text: "" },
  { id: "ask", label: "Ask me each time", text: "Choose per meeting on the Calendar." },
  { id: "off", label: "Off", text: "You can still paste a transcript on the Meetings page." },
] as const;

const PRESETS = [
  { id: "cautious", label: "Cautious", text: "Lunga drafts everything. Nothing happens without your tap." },
  { id: "balanced", label: "Balanced", text: "Lunga declines cold sales emails and files receipts on its own; asks before anything else." },
  { id: "handsoff", label: "Hands-off", text: "Lunga also sends routine replies and accepts meetings that fit your rules." },
] as const;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const key = sp.error ?? (sp.connected ? "connected" : sp.disconnected ? "disconnected" : sp.saved ? "saved" : sp.sync ? "sync" : undefined);
  const notice = key ? NOTICES[key] : undefined;
  const [allConns, health] = await Promise.all([getConnections(user.id), getHealth()]);
  const conns = allConns.filter((c) => c.provider === "google");
  const active = conns.find((c) => c.status === "active");
  const canSend = Boolean(active?.scopes.includes(GMAIL_SEND_SCOPE));
  const canBook = Boolean(active?.scopes.includes(CALENDAR_EVENTS_SCOPE));
  const broken = !active ? conns.find((c) => c.status === "error") : undefined;
  const syncState = !active
    ? null
    : active.syncStartedAt
      ? "syncing now"
      : active.syncRequestedAt
        ? "sync requested"
        : active.lastSyncAt
          ? `last synced ${fmtDateTime(active.lastSyncAt, user.timezone)}`
          : "first sync pending (the first one can take a few minutes)";
  const workerOk = isDemo() || health.worker.status === "running";
  const err = active?.lastError ?? broken?.lastError;
  return (
    <div className="page page-narrow">
      <header className="page-head">
        <h1>Settings</h1>
      </header>
      {notice && <p role="status" className={notice.bad ? "notice notice-bad" : "notice notice-good"}><span className="notice-text">{notice.text}</span></p>}

      <section className="flex flex-col gap-2">
        <h2 className="section-title" style={{ paddingLeft: 4 }}>Google account</h2>
        <div className="card card-tight">
          <div className="row">
            <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 260px" }}>
              <span className="t">{active?.accountEmail ?? broken?.accountEmail ?? "Gmail and Calendar"}</span>
              <span className="xs">
                {active ? `${canSend ? (canBook ? "Can send email and add meetings you approve" : "Can send email you approve") : "Read-only"} · ${syncState}` : broken ? "Access expired" : "Lunga reads your email and calendar. It never sends without you."}
              </span>
              {err && <span className="xs text-danger">{err}</span>}
            </div>
            {active ? (
              <div className="flex flex-wrap gap-1.5">
                <form action={requestSync}>
                  <input type="hidden" name="id" value={active.id} />
                  <button className="btn-s btn-sm" type="submit" disabled={Boolean(active.syncStartedAt || active.syncRequestedAt)}>Sync now</button>
                </form>
                <form action={disconnectGoogle}>
                  <input type="hidden" name="id" value={active.id} />
                  <button className="btn-g btn-sm" type="submit">Disconnect</button>
                </form>
              </div>
            ) : (
              <a className="btn-p btn-sm" href="/api/auth/google?intent=connect">{broken ? "Reconnect" : "Connect Google"}</a>
            )}
          </div>
          {active && !canSend && (
            <div className="row">
              <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 260px" }}>
                <span className="t">Let Lunga send emails you approve</span>
                <span className="xs">Google needs to give permission first. Lunga can then also add meetings it arranges to your calendar. You’ll still approve every email.</span>
              </div>
              <a className="btn-s btn-sm" href="/api/auth/google?intent=send">Allow sending</a>
            </div>
          )}
          {active && canSend && !canBook && (
            <div className="row">
              <div className="flex flex-col gap-0.5 min-w-0" style={{ flex: "1 1 260px" }}>
                <span className="t">Let Lunga add meetings to your calendar</span>
                <span className="xs">When someone agrees a time Lunga offered, it can book it and send the invite. Until then, you get a link to add it yourself.</span>
              </div>
              <a className="btn-s btn-sm" href="/api/auth/google?intent=send">Allow</a>
            </div>
          )}
          <div className="row">
            <span className={workerOk ? "dot" : "dot dot-red"} aria-hidden />
            <span className={workerOk ? "xs" : "xs text-danger"} style={{ flex: 1 }}>
              {isDemo()
                ? "Demo mode: sample data, and nothing is sent to Google."
                : workerOk
                ? "Background updates are running."
                : health.worker.status === "stale"
                  ? "Background updates have stopped. New email, reminders and briefs are paused."
                  : "Background updates aren’t running, so email won’t sync. Start the worker."}
            </span>
          </div>
        </div>
      </section>

      <form action={saveSettings} className="flex flex-col gap-2">
        <h2 className="section-title" style={{ paddingLeft: 4 }}>Daily rhythm</h2>
        <div className="card">
          <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
            <label className="flex flex-col gap-1.5"><span className="xs">Time zone</span><input className="field" name="timezone" defaultValue={user.timezone} required /></label>
            <label className="flex flex-col gap-1.5"><span className="xs">Morning brief</span><input className="field" type="time" name="briefTime" defaultValue={user.briefTime} required /></label>
            <label className="flex flex-col gap-1.5"><span className="xs">Quiet from</span><input className="field" type="time" name="quietFrom" defaultValue={user.quietFrom} required /></label>
            <label className="flex flex-col gap-1.5"><span className="xs">Quiet until</span><input className="field" type="time" name="quietTo" defaultValue={user.quietTo} required /></label>
            <label className="flex flex-col gap-1.5"><span className="xs">Weekly review</span>
              <select className="field" name="reviewDay" defaultValue={user.reviewDay === null ? "off" : String(user.reviewDay)}>
                {["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((d, i) => <option key={d} value={i}>{d}</option>)}
                <option value="off">Off</option>
              </select>
            </label>
            <label className="flex flex-col gap-1.5"><span className="xs">Review at</span><input className="field" type="time" name="reviewTime" defaultValue={user.reviewTime} required /></label>
            <label className="flex flex-col gap-1.5"><span className="xs">Work starts</span><input className="field" type="time" name="workFrom" defaultValue={user.workFrom} required /></label>
            <label className="flex flex-col gap-1.5"><span className="xs">Work ends</span><input className="field" type="time" name="workTo" defaultValue={user.workTo} required /></label>
          </div>
          <p className="xs">When Lunga arranges a meeting for you, it only offers times on weekdays inside your working hours.</p>
          <label className="flex items-center gap-2.5 text-sm" style={{ cursor: "pointer" }}>
            <input type="checkbox" name="briefByEmail" defaultChecked={user.briefByEmail} />
            Email me the morning brief and weekly review too
          </label>
        </div>

        <h2 className="section-title" style={{ paddingLeft: 4, marginTop: 18 }}>How much Lunga does on its own</h2>
        <fieldset className="card card-tight">
          <legend className="sr-only">How much Lunga does on its own</legend>
          {PRESETS.map((p) => (
            <label key={p.id} className="row" style={{ flexWrap: "nowrap", cursor: "pointer", alignItems: "flex-start" }}>
              <input type="radio" name="permissionPreset" value={p.id} defaultChecked={user.permissionPreset === p.id} style={{ marginTop: 4 }} />
              <span className="flex flex-col gap-0.5"><span className="t">{p.label}</span><span className="s">{p.text}</span></span>
            </label>
          ))}
        </fieldset>
        <p className="xs" style={{ paddingLeft: 4 }}>Payments, signing, sharing files outside the company and messages to the board always need you.</p>
        <div style={{ marginTop: 8 }}><button className="btn-p" type="submit">Save changes</button></div>
      </form>

      <form action={saveMeetingSettings} className="flex flex-col gap-2">
        <h2 className="section-title" style={{ paddingLeft: 4 }}>Meeting notes</h2>
        <fieldset className="card card-tight">
          <legend className="sr-only">Which meetings Lunga takes notes on</legend>
          {JOIN.map((j) => (
            <label key={j.id} className="row" style={{ flexWrap: "nowrap", cursor: "pointer", alignItems: "flex-start" }}>
              <input type="radio" name="meetingJoin" value={j.id} defaultChecked={user.meetingJoin === j.id} style={{ marginTop: 4 }} />
              <span className="flex flex-col gap-0.5"><span className="t">{j.label}</span>{j.text && <span className="s">{j.text}</span>}</span>
            </label>
          ))}
          <label className="row" style={{ flexDirection: "column", alignItems: "stretch", gap: 6 }}>
            <span className="xs">Never take notes when the title contains (comma separated)</span>
            <input className="field" name="meetingSkipWords" defaultValue={user.meetingSkipWords.join(", ")} placeholder="1:1, personal, interview" />
          </label>
        </fieldset>
        <p className="xs" style={{ paddingLeft: 4 }}>The note-taker joins as “your note-taker (Lunga)” and says hello in the chat, so everyone knows notes are being taken. If it isn’t switched on for your Lunga yet, paste transcripts on the Meetings page.</p>
        <div style={{ marginTop: 8 }}><button className="btn-s" type="submit">Save meeting settings</button></div>
      </form>

      <section className="flex flex-col gap-2">
        <h2 className="section-title" style={{ paddingLeft: 4 }}>Your data</h2>
        <div className="card card-tight">
          <div className="row">
            <span className="s" style={{ flex: "1 1 260px" }}>Download a copy of everything Lunga has stored. <a href="/privacy" className="underline">Privacy policy</a></span>
            <a className="btn-s btn-sm" href="/api/export">Download</a>
          </div>
          <details className="row" style={{ display: "block" }}>
            <summary className="s text-danger" style={{ cursor: "pointer" }}>Delete account</summary>
            <p className="xs" style={{ margin: "10px 0 12px" }}>
              Revokes Google access and permanently removes your email copies, people, promises, drafts, chats and activity. This can’t be undone.
            </p>
            <form action={deleteAccount} className="flex flex-wrap items-end gap-2">
              <label className="flex flex-col gap-1.5">
                <span className="xs">Type DELETE to confirm</span>
                <input className="field" name="confirm" autoComplete="off" style={{ width: 180 }} />
              </label>
              <button className="btn-danger" type="submit">Delete my account</button>
            </form>
          </details>
        </div>
      </section>

      <a href="/activity" className="btn-s mobile-only" style={{ justifyContent: "center" }}>Activity log</a>
      <form action="/api/auth/logout" method="post" className="mobile-only">
        <button className="btn-s" type="submit" style={{ width: "100%" }}>Sign out</button>
      </form>
    </div>
  );
}
