/**
 * Error reporting without a third-party SDK. Every error is logged as one JSON line (hosting platforms
 * collect these). If ALERT_WEBHOOK_URL is set, it also posts a short alert there: Slack, Discord and most
 * chat tools accept `{ "text": ... }` incoming webhooks. Alerts for the same place are sent at most once
 * every 10 minutes so a failing loop can't flood the channel.
 *
 * Alerts never include email content or tokens: only where it happened, the error message (cut to 300
 * characters, with email addresses masked) and ids passed in `extra`.
 */
export type Reporter = (where: string, err: unknown, extra?: Record<string, string | number | null | undefined>) => void;

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
export const maskEmails = (s: string) => s.replace(EMAIL, (m) => `${m[0]}***@${m.split("@")[1]}`);

export function createReporter(opts: { webhookUrl?: string; service: string; fetchImpl?: typeof fetch; now?: () => number; quietMs?: number } ): Reporter {
  const last = new Map<string, number>();
  const quiet = opts.quietMs ?? 10 * 60_000;
  const now = opts.now ?? Date.now;
  return (where, err, extra = {}) => {
    const message = maskEmails((err instanceof Error ? err.message : String(err)).slice(0, 300));
    console.error(JSON.stringify({ at: new Date(now()).toISOString(), level: "error", service: opts.service, where, message, ...extra, stack: err instanceof Error ? err.stack?.split("\n").slice(0, 6).join("\n") : undefined }));
    if (!opts.webhookUrl) return;
    const t = now();
    if ((last.get(where) ?? -Infinity) > t - quiet) return;
    last.set(where, t);
    const ids = Object.entries(extra).filter(([, v]) => v != null).map(([k, v]) => `${k}=${v}`).join(" ");
    const text = `Lunga ${opts.service} error in ${where}: ${message}${ids ? ` (${ids})` : ""}`;
    (opts.fetchImpl ?? fetch)(opts.webhookUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => {});
  };
}
