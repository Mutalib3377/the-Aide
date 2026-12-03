export type Address = { email: string; name?: string };

/**
 * Parses an email header address list: `"Ade, Femi" <femi@x.com>, b@y.com, Kemi <kemi@z.io>`.
 * Commas inside quotes or angle brackets don't split. Emails are lower-cased.
 */
export function parseAddressList(header: string | undefined | null): Address[] {
  if (!header) return [];
  const parts: string[] = [];
  let cur = "";
  let quoted = false;
  let angle = 0;
  for (const ch of header) {
    if (ch === '"') quoted = !quoted;
    else if (!quoted && ch === "<") angle++;
    else if (!quoted && ch === ">") angle = Math.max(0, angle - 1);
    if (ch === "," && !quoted && angle === 0) {
      parts.push(cur);
      cur = "";
    } else cur += ch;
  }
  parts.push(cur);
  const out: Address[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const m = p.match(/^(.*?)<([^<>\s]+@[^<>\s]+)>\s*$/);
    if (m) {
      const name = m[1]!.trim().replace(/^"(.*)"$/, "$1").replace(/\\"/g, '"').trim();
      out.push({ email: m[2]!.toLowerCase(), ...(name && name.toLowerCase() !== m[2]!.toLowerCase() ? { name } : {}) });
    } else if (/^[^\s@]+@[^\s@]+$/.test(p)) {
      out.push({ email: p.toLowerCase() });
    }
  }
  return out;
}

const AUTOMATED = /^(no-?reply|do-?not-?reply|notifications?|mailer-daemon|postmaster|bounces?|newsletters?|news|updates|alerts?|support|billing|receipts?|calendar-notification|invitations?)([+._-].*)?@/i;
export const isAutomatedAddress = (email: string) => AUTOMATED.test(email) || /@(.+\.)?(bounce|mailchimp|sendgrid|amazonses)\./i.test(email);

const FREE_MAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.uk", "ymail.com", "hotmail.com", "outlook.com", "live.com",
  "msn.com", "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "gmx.com", "zoho.com", "mail.com",
]);

/** The organisation domain for an email, or null for personal mail providers. */
export function orgDomain(email: string): string | null {
  const domain = email.split("@")[1]?.toLowerCase();
  if (!domain || FREE_MAIL.has(domain)) return null;
  return domain;
}

/** "northwind-logistics.com" -> "Northwind Logistics" (a starting name; the user can edit it). */
export function orgNameFromDomain(domain: string): string {
  const base = domain.replace(/^(www|mail)\./, "").split(".")[0] ?? domain;
  return base.split(/[-_]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
