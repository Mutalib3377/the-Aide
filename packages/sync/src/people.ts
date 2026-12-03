import { and, eq, inArray, sql } from "drizzle-orm";
import { schema, type Tx } from "@aide/db";
import { isAutomatedAddress, orgDomain, orgNameFromDomain } from "./address";
import type { ParsedEvent } from "./calendar";
import type { ParsedMessage } from "./gmail";

export type Contact = { email: string; name?: string; lastAt: Date | null };

/** Big meetings (all-hands, webinars) don't make someone a contact. */
const MAX_MEETING_SIZE = 25;

/**
 * People she actually deals with: anyone she emailed, anyone who emailed her
 * personally (not newsletters or automated mail), and anyone in her smaller meetings.
 */
export function collectContacts(messages: ParsedMessage[], events: ParsedEvent[], accountEmail: string, now = new Date()): Map<string, Contact> {
  const me = accountEmail.toLowerCase();
  const out = new Map<string, Contact>();
  const add = (email: string, name: string | undefined, at: Date | null) => {
    if (email === me || isAutomatedAddress(email)) return;
    const cur = out.get(email);
    const lastAt = at && at <= now ? at : null;
    if (!cur) out.set(email, { email, ...(name ? { name } : {}), lastAt });
    else {
      if (!cur.name && name) cur.name = name;
      if (lastAt && (!cur.lastAt || lastAt > cur.lastAt)) cur.lastAt = lastAt;
    }
  };
  for (const m of messages) {
    if (m.isFromUser) for (const a of [...m.to, ...m.cc]) add(a.email, a.name, m.receivedAt);
    else if (m.from && !m.isBulk) add(m.from.email, m.from.name, m.receivedAt);
  }
  for (const e of events) {
    if (e.attendees.length > MAX_MEETING_SIZE) continue;
    for (const a of e.attendees) add(a.email, a.name, e.startsAt);
  }
  return out;
}

const nameFromEmail = (email: string) =>
  (email.split("@")[0] ?? email)
    .split(/[._-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");

/** Creates or updates people and their organisations. Returns how many people were new. */
export async function upsertPeople(tx: Tx, userId: string, contacts: Map<string, Contact>): Promise<{ created: number; updated: number }> {
  if (contacts.size === 0) return { created: 0, updated: 0 };
  const list = [...contacts.values()];

  // organisations by domain
  const domains = [...new Set(list.map((c) => orgDomain(c.email)).filter((d): d is string => d !== null))];
  const orgIdByDomain = new Map<string, string>();
  if (domains.length) {
    await tx
      .insert(schema.organisations)
      .values(domains.map((d) => ({ userId, domain: d, name: orgNameFromDomain(d) })))
      .onConflictDoNothing({ target: [schema.organisations.userId, schema.organisations.domain] });
    const orgs = await tx
      .select({ id: schema.organisations.id, domain: schema.organisations.domain })
      .from(schema.organisations)
      .where(inArray(schema.organisations.domain, domains));
    for (const o of orgs) if (o.domain) orgIdByDomain.set(o.domain, o.id);
  }

  // existing people with any of these emails
  const emails = list.map((c) => c.email);
  const existing = await tx
    .select({ id: schema.people.id, emails: schema.people.emails, name: schema.people.name, lastContactAt: schema.people.lastContactAt, orgId: schema.people.orgId })
    .from(schema.people)
    .where(sql`${schema.people.emails} && ${sql.param(emails)}::text[]`);
  const byEmail = new Map<string, (typeof existing)[number]>();
  for (const p of existing) for (const e of p.emails) byEmail.set(e, p);

  let updated = 0;
  const toInsert: (typeof schema.people.$inferInsert)[] = [];
  for (const c of list) {
    const p = byEmail.get(c.email);
    const domain = orgDomain(c.email);
    if (p) {
      const newer = c.lastAt && (!p.lastContactAt || c.lastAt > p.lastContactAt);
      const betterName = c.name && p.name === nameFromEmail(c.email);
      const needsOrg = !p.orgId && domain && orgIdByDomain.get(domain);
      if (newer || betterName || needsOrg) {
        await tx
          .update(schema.people)
          .set({
            ...(newer ? { lastContactAt: c.lastAt } : {}),
            ...(betterName ? { name: c.name } : {}),
            ...(needsOrg ? { orgId: orgIdByDomain.get(domain!) } : {}),
          })
          .where(and(eq(schema.people.id, p.id)));
        updated++;
      }
    } else {
      toInsert.push({
        userId,
        name: c.name ?? nameFromEmail(c.email),
        emails: [c.email],
        orgId: domain ? (orgIdByDomain.get(domain) ?? null) : null,
        lastContactAt: c.lastAt,
      });
    }
  }
  for (let i = 0; i < toInsert.length; i += 200) await tx.insert(schema.people).values(toInsert.slice(i, i + 200));

  // link emails to the people who sent them
  await tx.execute(sql`
    update messages m set from_person_id = p.id
    from people p
    where m.from_person_id is null and m.from_address is not null and m.from_address = any(p.emails)`);

  return { created: toInsert.length, updated };
}
