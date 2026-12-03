import { GMAIL_SEND_SCOPE } from "@aide/sync";
import { requireUser } from "@/lib/auth";
import { getConnections } from "@/lib/queries";
import { getHealth } from "@/lib/health";
import { fmtDateTime } from "@/lib/time";
import { deleteAccount, disconnectGoogle, requestSync, saveSettings } from "./actions";

const NOTICES: Record<string, { text: string; bad?: boolean }> = {
  connected: { text: "Google connected. Aide can now read your Gmail and Calendar." },
  disconnected: { text: "Google disconnected and access revoked." },
  saved: { text: "Settings saved." },
  sync: { text: "Sync requested. New email and events appear within a minute." },
  scopes: { text: "Google didn’t grant everything Aide asked for. Please try again and leave all the boxes ticked.", bad: true },
  denied: { text: "Connection was cancelled.", bad: true },
  google: { text: "Something went wrong connecting Google. Please try again.", bad: true },
  invalid: { text: "Some settings were not valid. Nothing was saved.", bad: true },
  confirm: { text: "Type DELETE in capitals to delete your account. Nothing was deleted.", bad: true },
};

const PRESETS = [
  { id: "cautious", label: "Cautious", text: "Aide drafts everything. Nothing happens without your tap." },
  { id: "balanced", label: "Balanced", text: "Aide declines cold sales emails and files receipts on its own; asks before anything else." },
  { id: "handsoff", label: "Hands-off", text: "Aide also sends routine replies and accepts meetings that fit your rules." },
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
  return (
    <>
      <h1>Settings</h1>
      {notice && (
        <p role="status" className="s" style={{ background: notice.bad ? "#FEF2F2" : "#F0FDF4", color: notice.bad ? "#991B1B" : "#166534", padding: "10px 12px", borderRadius: 8 }}>
          {notice.text}
        </p>
      )}

      <section className="card">
        <h2>Connected accounts</h2>
        <div className="item" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <div className="flex flex-col gap-0.5" style={{ flex: "1 1 260px" }}>
            <span className="t">Google · Gmail and Calendar</span>
            <span className="xs">
              {active
                ? `${active.accountEmail} · ${canSend ? "read and send (with your approval)" : "read-only"} · ${syncState}`
                : broken
                  ? `${broken.accountEmail} · access expired`
                  : "Read your email and calendar. Never sends anything without your approval."}
            </span>
            {(active?.lastError || broken?.lastError) && (
              <span className="xs" style={{ color: "#991B1B" }}>{active?.lastError ?? broken?.lastError}</span>
            )}
          </div>
          {active ? (
            <div className="flex flex-wrap gap-2">
              <form action={requestSync}>
                <input type="hidden" name="id" value={active.id} />
                <button className="btn-s" type="submit" disabled={Boolean(active.syncStartedAt || active.syncRequestedAt)}>Sync now</button>
              </form>
              <a className="btn-s" href="/api/auth/google?intent=connect">Reconnect</a>
              <form action={disconnectGoogle}>
                <input type="hidden" name="id" value={active.id} />
                <button className="btn-s" type="submit">Disconnect</button>
              </form>
            </div>
          ) : (
            <a className="btn-p" href="/api/auth/google?intent=connect">{broken ? "Reconnect" : "Connect"}</a>
          )}
        </div>
        {active && !canSend && (
          <div className="item" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12, borderColor: "#C7D2FE", background: "#F5F5FF" }}>
            <div className="flex flex-col gap-0.5" style={{ flex: "1 1 260px" }}>
              <span className="t">Let Aide send email you approve</span>
              <span className="xs">Aide drafts replies for you. To send one after you press Send, Google needs to give Aide permission to send from {active.accountEmail}. Aide never sends without your approval.</span>
            </div>
            <a className="btn-p" href="/api/auth/google?intent=send">Allow sending</a>
          </div>
        )}
        <span className="xs" style={health.worker.status === "running" ? undefined : { color: "#991B1B" }}>
          {health.worker.status === "running"
            ? "Background updates are running."
            : health.worker.status === "stale"
              ? "Background updates have stopped, so new email, reminders and briefs are paused."
              : "Background updates aren't running yet, so email won't sync. Start the worker (see the README)."}
        </span>
        <span className="xs">Outlook, Zoom and WhatsApp arrive in later phases.</span>
      </section>

      <form action={saveSettings} className="card" style={{ gap: 18 }}>
        <h2>Daily rhythm</h2>
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(170px,1fr))" }}>
          <label className="flex flex-col gap-1"><span className="xs">Time zone</span><input className="field" name="timezone" defaultValue={user.timezone} required /></label>
          <label className="flex flex-col gap-1"><span className="xs">Morning brief</span><input className="field" type="time" name="briefTime" defaultValue={user.briefTime} required /></label>
          <label className="flex flex-col gap-1"><span className="xs">Quiet hours from</span><input className="field" type="time" name="quietFrom" defaultValue={user.quietFrom} required /></label>
          <label className="flex flex-col gap-1"><span className="xs">Quiet hours until</span><input className="field" type="time" name="quietTo" defaultValue={user.quietTo} required /></label>
        </div>
        <label className="flex items-center gap-2.5 text-sm" style={{ cursor: "pointer" }}>
          <input type="checkbox" name="briefByEmail" defaultChecked={user.briefByEmail} style={{ accentColor: "var(--accent)" }} />
          Also email the morning brief to me (needs "Allow sending")
        </label>
        <fieldset className="flex flex-col gap-2">
          <legend className="t" style={{ marginBottom: 8 }}>How much Aide does on its own</legend>
          {PRESETS.map((p) => (
            <label key={p.id} className="item" style={{ flexDirection: "row", gap: 12, cursor: "pointer" }}>
              <input type="radio" name="permissionPreset" value={p.id} defaultChecked={user.permissionPreset === p.id} style={{ marginTop: 3, accentColor: "var(--accent)" }} />
              <span className="flex flex-col gap-0.5"><span className="t">{p.label}</span><span className="s">{p.text}</span></span>
            </label>
          ))}
          <span className="xs">Always asks first, whatever you choose: payments, signing, sharing files outside the company, messages to the board or investors.</span>
        </fieldset>
        <div><button className="btn-p" type="submit">Save settings</button></div>
      </form>
      <section className="card" style={{ gap: 14 }}>
        <h2>Your data</h2>
        <p className="s">
          Download everything Aide has stored about you, or delete your account. Deleting revokes Aide&apos;s access to Google and permanently removes
          your email copies, people, promises, drafts, chats and activity log. It can&apos;t be undone. See the <a href="/privacy" className="underline">privacy policy</a>.
        </p>
        <div><a className="btn-s" href="/api/export">Download my data</a></div>
        <form action={deleteAccount} className="flex flex-wrap items-end gap-2.5" style={{ borderTop: "1px solid #F1F1EC", paddingTop: 14 }}>
          <label className="flex flex-col gap-1">
            <span className="xs">Type DELETE to confirm</span>
            <input className="field" name="confirm" autoComplete="off" style={{ width: 180 }} />
          </label>
          <button className="btn-s" type="submit" style={{ color: "#991B1B", borderColor: "#FECACA" }}>Delete my account</button>
        </form>
      </section>
    </>
  );
}
