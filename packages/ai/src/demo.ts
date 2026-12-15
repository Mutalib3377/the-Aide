import { eq } from "drizzle-orm";
import { logAction, schema, type Db } from "@aide/db";
import { generateBrief, type BriefSummary } from "./brief";
import { generateReview, type ReviewSummary } from "./review";
import { remindUser } from "./reminders";
import { addDays, atLocal, localDay } from "./localtime";
import type { Llm } from "./llm";

/*
 * A believable week for one executive, for showing Lunga to someone. Everything is dated from "now", so the
 * demo looks fresh whenever it's loaded: meetings today, a flight next week, a birthday coming up.
 * seedDemo() wipes the demo user and builds it again; it never touches anyone else.
 */

export const DEMO_EMAIL = "amaka@aster-capital.demo";
const TZ = "Africa/Lagos";

type Person = { key: string; name: string; email: string; role: string; org?: string; phone?: string; tags?: string[]; summary?: string; cadence?: number; lastDays?: number; prefs?: string[] };
const ORGS = [
  { key: "aster", name: "Aster Capital", domain: "aster-capital.demo", kind: "company", relationship: "her company", summary: "Amaka's firm: growth investments in West African logistics and fintech." },
  { key: "northwind", name: "Northwind Logistics", domain: "northwind-logistics.demo", kind: "company", relationship: "partner", summary: "Pan-African freight company. Negotiating a distribution partnership with Aster." },
  { key: "okafor", name: "Okafor Holdings", domain: "okaforholdings.demo", kind: "company", relationship: "board", summary: "Daniel Okafor's family office; he chairs Aster's board." },
  { key: "barclays", name: "Barclays", domain: "barclays-uk.demo", kind: "bank", relationship: "banker", summary: "London relationship bank for the UK fund." },
  { key: "musa", name: "Musa & Co", domain: "musaandco.demo", kind: "law firm", relationship: "lawyers", summary: "Aster's outside counsel." },
  { key: "lfw", name: "Lagos Fintech Week", domain: "lagosfintech.demo", kind: "event", relationship: "speaking", summary: "Amaka is on a panel in January." },
];
const PEOPLE: Person[] = [
  { key: "femi", name: "Femi Ade", email: "femi@northwind-logistics.demo", role: "Head of Partnerships, Northwind Logistics", org: "northwind", phone: "+234 803 555 0142", tags: ["partner", "northwind"], summary: "Leads the Northwind partnership. Direct, quick to reply. Pushing for 60-day payment terms.", cadence: 14, lastDays: 1, prefs: ["Prefers calls to long emails", "Based in Lagos, travels to Accra often"] },
  { key: "daniel", name: "Daniel Okafor", email: "daniel@okaforholdings.demo", role: "Chair of the board", org: "okafor", phone: "+234 802 555 0177", tags: ["board", "vip"], summary: "Board chair. Wants the board pack 24 hours before every meeting. Values short, numbers-first notes.", cadence: 30, lastDays: 2, prefs: ["Numbers first, narrative second", "Board pack by Wednesday noon"] },
  { key: "chidi", name: "Chidi Nwosu", email: "chidi@aster-capital.demo", role: "CFO, Aster Capital", org: "aster", tags: ["team"], summary: "Aster's CFO. Owns the 2027 budget and the Q4 numbers for the board pack.", lastDays: 0 },
  { key: "kemi", name: "Kemi Adeyemi", email: "kemi@aster-capital.demo", role: "Office manager, Aster Capital", org: "aster", tags: ["team"], summary: "Runs the office: travel bookings, couriers, the diary when Amaka is away.", lastDays: 1 },
  { key: "tolu", name: "Tolu Bakare", email: "tolu.bakare@mail.demo", role: "Friend", phone: "+234 809 555 0110", tags: ["friend"], summary: "University friend. Organises the December dinner every year.", cadence: 21, lastDays: 26, prefs: ["Loves Nok by Alara"] },
  { key: "ngozi", name: "Ngozi Eze", email: "ngozi@lagosfintech.demo", role: "Programme director, Lagos Fintech Week", org: "lfw", tags: ["speaking"], summary: "Invited Amaka to the 'Financing the last mile' panel in January.", lastDays: 3 },
  { key: "sarah", name: "Sarah Mitchell", email: "sarah.mitchell@barclays-uk.demo", role: "Relationship director, Barclays", org: "barclays", phone: "+44 20 7946 0321", tags: ["banker", "london"], summary: "UK banker for the London fund. Wants to meet while Amaka is in London.", cadence: 45, lastDays: 40 },
  { key: "ibrahim", name: "Ibrahim Musa", email: "ibrahim@musaandco.demo", role: "Partner, Musa & Co", org: "musa", tags: ["legal"], summary: "Outside counsel. Reviewing the Northwind partnership agreement.", lastDays: 5 },
  { key: "kunle", name: "Kunle Bello", email: "kunle@aster-capital.demo", role: "Investor relations, Aster Capital", org: "aster", tags: ["team"], summary: "Runs LP communications. Moderating the Lagos Fintech Week panel.", lastDays: 1 },
  { key: "mum", name: "Mum", email: "mrs.obi@mail.demo", role: "Family", phone: "+234 803 555 0100", tags: ["family"], summary: "Calls on Sundays.", lastDays: 6 },
];

/* What Claude would have written for the brief and the weekly review (the demo doesn't call Claude for these). */
const BRIEF: BriefSummary = {
  headline: "Four meetings today, and Chidi needs your budget sign-off by 17:00.",
  top_three: [
    { text: "Sign off the 2027 budget for Chidi", why: "He needs it by 17:00 to lock the board pack." },
    { text: "Send Femi the signed SOW", why: "You promised it for today; Northwind is waiting to start." },
    { text: "Reply to Daniel about the board pack", why: "He asked for it by Wednesday noon." },
  ],
  meeting_prep: [
    { meeting: "Northwind partnership: pricing", note: "Femi still owes you the final pricing schedule (due yesterday). Payment terms are the open point: they want 60 days, finance can do 45." },
    { meeting: "Budget review with Chidi", note: "Bring the Q4 actuals; Daniel will ask about the logistics portfolio first." },
  ],
};
const REVIEW: ReviewSummary = {
  headline: "A heavy week of meetings, but you kept 5 promises and ran 4 mornings out of 5.",
  wins: ["Northwind kick-off went well and the SOW is nearly signed", "5 promises kept, including the LP update", "Morning runs on 4 of 5 weekdays"],
  slipping: ["Femi's pricing schedule is a day late", "You haven't spoken to Sarah at Barclays in 40 days"],
  next_week: ["Lock the board pack by Wednesday noon", "Book time with Sarah while you're in London", "Mum's birthday on Saturday: order the flowers by Thursday"],
};
const scripted = (): Llm => ({
  async structured(req: { system: string }) {
    return (req.system.includes("weekly review") ? REVIEW : BRIEF) as never;
  },
}) as unknown as Llm;

/** Builds (or rebuilds) the demo account and returns its user id. Uses the owner connection. */
export async function seedDemo(systemDb: Db, appDb: Db, now = new Date()): Promise<string> {
  await systemDb.delete(schema.users).where(eq(schema.users.email, DEMO_EMAIL));
  const today = localDay(now, TZ);
  const at = (days: number, hhmm: string) => atLocal(addDays(today, days), hhmm, TZ);
  const ago = (hours: number) => new Date(now.getTime() - hours * 3600_000);
  const day = (days: number) => addDays(today, days);
  const md = (days: number) => {
    const [, m, d] = day(days).split("-").map(Number);
    return { month: m!, day: d! };
  };

  const [user] = await systemDb
    .insert(schema.users)
    .values({ email: DEMO_EMAIL, name: "Amaka Obi", timezone: TZ, briefTime: "07:30", permissionPreset: "balanced", reviewDay: 0, meetingJoin: "external", meetingSkipWords: ["1:1", "personal"] })
    .returning();
  const userId = user!.id;
  const db = systemDb;

  // A Google connection that looks healthy. It has no tokens: in demo mode nothing ever calls Google.
  await db.insert(schema.connections).values({
    userId,
    provider: "google",
    accountEmail: DEMO_EMAIL,
    scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly", "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/calendar.events"],
    status: "active",
    lastSyncAt: ago(0.1),
  });

  /* ---------------- people */
  const orgId: Record<string, string> = {};
  for (const o of ORGS) {
    const [r] = await db.insert(schema.organisations).values({ userId, name: o.name, domain: o.domain, kind: o.kind, relationship: o.relationship, summary: o.summary }).returning({ id: schema.organisations.id });
    orgId[o.key] = r!.id;
  }
  const pid: Record<string, string> = {};
  for (const p of PEOPLE) {
    const [r] = await db
      .insert(schema.people)
      .values({ userId, name: p.name, emails: [p.email], phones: p.phone ? [p.phone] : [], role: p.role, orgId: p.org ? orgId[p.org] : null, tags: p.tags ?? [], summary: p.summary, cadenceDays: p.cadence ?? null, lastContactAt: p.lastDays === undefined ? null : ago(p.lastDays * 24 + 3), preferences: p.prefs ?? [], strength: p.tags?.includes("vip") || p.tags?.includes("partner") ? "strong" : null })
      .returning({ id: schema.people.id });
    pid[p.key] = r!.id;
  }
  const person = (k: string) => PEOPLE.find((p) => p.key === k)!;

  /* ---------------- email */
  type Mail = { key: string; from: string; subject: string; body: string; hours: number; triage?: "urgent" | "needs_reply" | "handled" | "fyi"; why?: string; thread?: string; mine?: boolean; to?: string[]; bulk?: boolean; fromName?: string; fromAddress?: string };
  const MAIL: Mail[] = [
    { key: "budget", from: "chidi", subject: "Budget sign-off needed by 17:00", hours: 2, triage: "urgent", why: "Chidi needs your 2027 budget sign-off by 5pm today to lock the board pack.", body: "Hi Amaka,\n\nThe 2027 budget is final on our side. Headline: opex up 8%, two new hires in the Accra office, and the logistics fund drawdown moved to Q2.\n\nCan you sign off by 17:00 today? I need it to lock the board pack tonight.\n\nThanks,\nChidi" },
    { key: "board", from: "daniel", subject: "Board pack for Thursday", hours: 20, triage: "urgent", why: "Daniel needs the board pack by Wednesday noon for Thursday's board.", body: "Amaka,\n\nA reminder that I'd like the board pack by Wednesday noon, so the directors have a full day with it.\n\nPlease lead with the Q4 numbers and the Northwind partnership. I expect questions on the logistics portfolio.\n\nDaniel" },
    { key: "sow", from: "femi", subject: "SOW draft attached", hours: 26, triage: "needs_reply", why: "Femi sent the SOW draft and is waiting for your comments.", thread: "t-sow", body: "Hi Amaka,\n\nGreat session yesterday. Attached is the SOW draft reflecting what we agreed: a 12-month pilot on the Lagos–Accra corridor, with volumes reviewed quarterly.\n\nWe'll share the final pricing schedule early next week. The open point is payment terms: we'd like 60 days.\n\nBest,\nFemi" },
    { key: "sow-reply", from: "me", mine: true, to: ["femi"], subject: "Re: SOW draft attached", hours: 24, thread: "t-sow", body: "Thanks Femi. This looks right. I'll send the signed SOW back by Friday once Ibrahim has had a look.\n\nOn payment terms, let me check with finance.\n\nAmaka" },
    { key: "dinner", from: "tolu", subject: "Dinner next week?", hours: 5, triage: "needs_reply", why: "Tolu asked if you're free for the December dinner next week.", body: "Amaka!!\n\nIt's that time of year. Dinner at Nok by Alara, usual crew. Are you free Tuesday or Wednesday next week?\n\nTolu" },
    { key: "london", from: "sarah", subject: "Meeting in London?", hours: 30, triage: "needs_reply", why: "Sarah would like to meet while you're in London next week.", body: "Dear Amaka,\n\nI understand you'll be in London next week. Would you have an hour for coffee to discuss the UK fund's facility? I can come to you.\n\nKind regards,\nSarah Mitchell\nBarclays" },
    { key: "panel", from: "ngozi", subject: "Panel prep: Financing the last mile", hours: 50, triage: "needs_reply", why: "Ngozi wants a 30-minute prep call for the January panel.", thread: "t-panel", body: "Hi Amaka,\n\nThank you again for joining the 'Financing the last mile' panel on 21 January. Could we do a 30-minute prep call with the other panellists before Christmas?\n\nWarmly,\nNgozi" },
    { key: "contract", from: "ibrahim", subject: "Northwind agreement: first comments", hours: 28, triage: "fyi", why: "Ibrahim sent first comments on the Northwind agreement; full redline to follow.", body: "Amaka,\n\nFirst comments on the Northwind agreement: the termination clause is too one-sided and the liability cap should be 12 months of fees, not 6.\n\nI'll send a full redline by Thursday.\n\nIbrahim" },
    { key: "lp", from: "kunle", subject: "LP update sent", hours: 44, triage: "handled", why: "Kunle confirmed the quarterly LP update went out.", body: "Hi Amaka, the Q3 LP update went out to all 14 LPs this morning. Two have asked for a call; I'll set those up.\n\nKunle" },
    { key: "courier", from: "kemi", subject: "Courier for the signed documents", hours: 6, triage: "fyi", why: "Kemi has a courier booked for 15:00 for the signed documents.", body: "Hi Amaka, I've booked a courier for 15:00 today to take the signed documents to Musa & Co. Please leave them at reception.\n\nKemi" },
    { key: "jumia", from: "x", fromName: "Jumia", fromAddress: "orders@jumia.demo", subject: "Your order is out for delivery", hours: 3, triage: "fyi", why: "Your office chair is out for delivery today.", bulk: true, body: "Good news! Your order JUM-8829104 (Ergonomic office chair) is out for delivery today with GIG Logistics." },
    { key: "ba", from: "x", fromName: "British Airways", fromAddress: "ba@email.ba.demo", subject: "Your booking confirmation: Lagos to London", hours: 70, triage: "fyi", why: "Flight BA 75 to London is booked.", bulk: true, body: "Booking reference XK7P2M. BA 75 Lagos (LOS) to London Heathrow (LHR)." },
    { key: "dstv", from: "x", fromName: "DStv", fromAddress: "noreply@dstv.demo", subject: "Your DStv Premium renewal", hours: 60, triage: "fyi", why: "DStv Premium renews soon for ₦44,500.", bulk: true, body: "Your DStv Premium subscription renews soon. Amount: ₦44,500." },
    { key: "news", from: "x", fromName: "BusinessDay", fromAddress: "newsletter@businessday.demo", subject: "Morning briefing: CBN holds rates", hours: 4, triage: "fyi", why: "Newsletter.", bulk: true, body: "Today: CBN holds the policy rate; fintech funding in Q4; Lagos port congestion eases." },
  ];
  const mid: Record<string, { id: string; externalId: string; threadId: string }> = {};
  for (const m of MAIL) {
    const p = m.from === "me" || m.from === "x" ? null : person(m.from);
    const externalId = `demo-${m.key}`;
    const threadId = m.thread ?? `t-${m.key}`;
    const [r] = await db
      .insert(schema.messages)
      .values({
        userId,
        externalId,
        threadId,
        fromAddress: m.mine ? DEMO_EMAIL : (p?.email ?? m.fromAddress!),
        fromName: m.mine ? "Amaka Obi" : (p?.name ?? m.fromName!),
        fromPersonId: p ? pid[p.key] : null,
        toAddresses: m.mine ? (m.to ?? []).map((k) => person(k).email) : [DEMO_EMAIL],
        subject: m.subject,
        snippet: m.body.replace(/\s+/g, " ").slice(0, 140),
        bodyText: m.body,
        receivedAt: ago(m.hours),
        isFromUser: !!m.mine,
        isBulk: !!m.bulk,
        triage: m.mine ? null : (m.triage ?? "fyi"),
        triageReason: m.why ?? null,
        billsCheckedAt: now,
        tripsCheckedAt: now,
        deliveriesCheckedAt: now,
        labels: m.mine ? ["SENT"] : ["INBOX"],
      })
      .returning({ id: schema.messages.id });
    mid[m.key] = { id: r!.id, externalId, threadId };
  }

  /* ---------------- drafts waiting for her */
  const reply = async (key: string, to: string, subject: string, body: string, detail: string) =>
    db.insert(schema.approvals).values({
      userId,
      kind: "email_reply",
      title: `Reply to ${person(to).name}: ${subject.replace(/^Re: /, "")}`,
      detail,
      action: "send_email",
      payload: { to: [person(to).email], cc: [], subject, body, threadId: mid[key]!.threadId, replyToExternalId: mid[key]!.externalId, messageId: mid[key]!.id },
      sourceId: mid[key]!.id,
      createdAt: ago(1),
    });
  await reply("budget", "chidi", "Re: Budget sign-off needed by 17:00", "Hi Chidi,\n\nThanks for pulling this together. I'm happy with the headline numbers and the Accra hires. Approved: go ahead and lock the board pack.\n\nOne thing for the pack: add a line on why the drawdown moved to Q2. Daniel will ask.\n\nAmaka", "Chidi needs your budget sign-off by 5pm today.");
  await reply("board", "daniel", "Re: Board pack for Thursday", "Daniel,\n\nNoted. You'll have the pack by Wednesday noon, leading with the Q4 numbers and the Northwind partnership. I'll include a one-page note on the logistics portfolio.\n\nAmaka", "Daniel needs the board pack by Wednesday noon for Thursday's board.");
  await reply("dinner", "tolu", "Re: Dinner next week?", "Tolu!\n\nCount me in. Tuesday works best for me. Nok by Alara is perfect.\n\nAmaka", "Tolu asked if you're free for dinner next week. You're free Tuesday evening.");
  await reply("london", "sarah", "Re: Meeting in London?", "Dear Sarah,\n\nThank you, I'd be glad to. I'm in London from " + fmtShort(day(9)) + " to " + fmtShort(day(13)) + ". Would coffee on " + fmtShort(day(10)) + " at 10:00 near Mayfair work?\n\nBest regards,\nAmaka", "Sarah would like to meet while you're in London. You're free the morning after you land.");

  /* ---------------- calendar */
  type Ev = { key: string; title: string; d: number; from: string; to: string; who?: string[]; video?: boolean; location?: string; allDay?: boolean; rel?: number; mins?: number };
  // Today's meetings sit around the moment the demo is opened, so some are done and some are still to come.
  const half = 30 * 60_000;
  const rel = (hours: number) => new Date(Math.round((now.getTime() + hours * 3600_000) / half) * half);
  const EVENTS: Ev[] = [
    { key: "standup", title: "Leadership stand-up", d: 0, from: "", to: "", rel: -2, mins: 30, who: ["chidi", "kunle", "kemi"], video: true },
    { key: "northwind", title: "Northwind partnership: pricing", d: 0, from: "", to: "", rel: 1, mins: 60, who: ["femi"], video: true },
    { key: "lunch", title: "Lunch with Kunle", d: 0, from: "", to: "", rel: 2.5, mins: 60, who: ["kunle"], location: "Terra Kulture, Victoria Island" },
    { key: "budget", title: "Budget review with Chidi", d: 0, from: "", to: "", rel: 4, mins: 45, who: ["chidi"], location: "Aster office, 3rd floor" },
    { key: "ib", title: "Call with Ibrahim: Northwind agreement", d: 1, from: "10:00", to: "10:30", who: ["ibrahim"], video: true },
    { key: "lp1", title: "LP call: Sahel Pension Fund", d: 1, from: "15:00", to: "15:45", who: ["kunle"], video: true },
    { key: "board", title: "Board meeting", d: 4, from: "10:00", to: "13:00", who: ["daniel", "chidi"], location: "Okafor Holdings, Ikoyi" },
    { key: "panel", title: "Lagos Fintech Week: speaker briefing", d: 2, from: "14:00", to: "14:30", who: ["ngozi"], video: true },
    { key: "gym", title: "Pilates", d: 2, from: "07:00", to: "08:00" },
    { key: "kickoff", title: "Northwind Logistics: partnership kick-off", d: -1, from: "11:00", to: "12:00", who: ["femi", "kunle"], video: true },
    { key: "london", title: "London trip", d: 9, from: "00:00", to: "00:00", allDay: true },
  ];
  const eid: Record<string, string> = {};
  for (const e of EVENTS) {
    const startsAt = e.allDay ? new Date(`${day(e.d)}T00:00:00Z`) : e.rel !== undefined ? rel(e.rel) : at(e.d, e.from);
    const endsAt = e.allDay ? new Date(`${day(e.d + 5)}T00:00:00Z`) : e.rel !== undefined ? new Date(startsAt.getTime() + e.mins! * 60_000) : at(e.d, e.to);
    const [r] = await db
      .insert(schema.events)
      .values({
        userId,
        externalId: `demo-ev-${e.key}`,
        title: e.title,
        startsAt,
        endsAt,
        allDay: !!e.allDay,
        attendees: [{ email: DEMO_EMAIL, name: "Amaka Obi", response: "accepted" }, ...(e.who ?? []).map((k) => ({ email: person(k).email, name: person(k).name, response: "accepted" }))],
        videoLink: e.video ? `https://meet.google.com/demo-${e.key}` : null,
        location: e.location ?? null,
        joinDecision: e.video && e.who?.some((k) => !person(k).email.endsWith("aster-capital.demo")) ? "join" : null,
        joinReason: e.video && e.who?.some((k) => !person(k).email.endsWith("aster-capital.demo")) ? "A call with people outside Aster." : null,
      })
      .returning({ id: schema.events.id });
    eid[e.key] = r!.id;
  }

  /* ---------------- meeting notes from yesterday */
  const transcript = [
    ["00:00:12", "Amaka Obi", "Morning everyone. Thanks for making the time. Femi, do you want to start with where Northwind is on the corridor?"],
    ["00:00:31", "Femi Ade", "Sure. We're running about forty trucks a week Lagos to Accra now, and we want Aster's financing to take that to a hundred by the end of next year."],
    ["00:02:05", "Kunle Bello", "From the LP side, a pilot with quarterly volume reviews is much easier to explain than a three-year commitment."],
    ["00:03:40", "Amaka Obi", "Agreed. Let's do a twelve-month pilot on the Lagos to Accra corridor and review volumes every quarter."],
    ["00:05:18", "Femi Ade", "That works. The one thing we need to settle is payment terms. Our standard is sixty days."],
    ["00:05:44", "Amaka Obi", "Finance is comfortable with forty-five. Let me take sixty back to Chidi, but I can't promise it."],
    ["00:07:02", "Femi Ade", "Fair. We'll share the final pricing schedule early next week so you can model it."],
    ["00:08:15", "Amaka Obi", "Great. I'll send the signed SOW back by Friday once Ibrahim has reviewed it."],
    ["00:09:30", "Kunle Bello", "I'll draft a short note for the LPs once the SOW is signed."],
  ].map(([a, s, t]) => ({ at: a!, speaker: s!, text: t! }));
  const [mtg] = await db
    .insert(schema.meetings)
    .values({
      userId,
      eventId: eid.kickoff,
      title: "Northwind Logistics: partnership kick-off",
      startedAt: at(-1, "11:00"),
      source: "recall",
      status: "ready",
      transcript,
      summary: "Aster and Northwind agreed a 12-month pilot on the Lagos–Accra corridor, with volumes reviewed quarterly. Payment terms are still open: Northwind wants 60 days, Aster's finance team prefers 45. Northwind will send the final pricing schedule early next week, and Amaka will return the signed SOW by Friday.",
      decisions: ["12-month pilot on the Lagos–Accra corridor", "Volumes reviewed quarterly", "Kunle to brief LPs once the SOW is signed"],
      risks: ["Payment terms (60 vs 45 days) could delay signing", "Pricing schedule not yet received"],
      minutes: {
        actionItems: [
          { owner: "Amaka Obi", mine: true, text: "Send the signed SOW to Femi", due: day(0), quote: "I'll send the signed SOW back by Friday once Ibrahim has reviewed it." },
          { owner: "Amaka Obi", mine: true, text: "Take 60-day payment terms back to Chidi", due: day(1), quote: "Let me take sixty back to Chidi, but I can't promise it." },
          { owner: "Femi Ade", mine: false, text: "Share the final pricing schedule", due: day(-1), quote: "We'll share the final pricing schedule early next week so you can model it." },
          { owner: "Kunle Bello", mine: false, text: "Draft an LP note once the SOW is signed", due: null, quote: "I'll draft a short note for the LPs once the SOW is signed." },
        ],
        followUp: { subject: "Northwind kick-off: summary and next steps", body: "Hi Femi, Kunle,\n\nThanks for a productive session. To recap:\n\n- 12-month pilot on the Lagos–Accra corridor, volumes reviewed quarterly\n- Payment terms still open (60 vs 45 days): I'll come back to you after speaking to Chidi\n- Femi to share the final pricing schedule early next week\n- I'll return the signed SOW by Friday\n\nBest,\nAmaka" },
      },
    })
    .returning({ id: schema.meetings.id });
  await db.insert(schema.approvals).values({
    userId,
    kind: "email_new",
    title: "Recap of Northwind Logistics: partnership kick-off",
    detail: "Follow-up to 2 attendees, from the meeting minutes.",
    action: "send_email",
    payload: { to: [person("femi").email, person("kunle").email], cc: [], subject: "Northwind kick-off: summary and next steps", body: "Hi Femi, Kunle,\n\nThanks for a productive session. To recap:\n\n- 12-month pilot on the Lagos–Accra corridor, volumes reviewed quarterly\n- Payment terms still open (60 vs 45 days): I'll come back to you after speaking to Chidi\n- Femi to share the final pricing schedule early next week\n- I'll return the signed SOW by Friday\n\nBest,\nAmaka", threadId: null, replyToExternalId: null, messageId: null },
    sourceId: `meeting:${mtg!.id}`,
    createdAt: ago(22),
  });

  /* ---------------- promises */
  const promise = (v: { direction: "owe" | "owed"; who: string; text: string; due: number | null; source: "email" | "meeting" | "manual" | "chat"; sourceId?: string; excerpt?: string; status?: "open" | "done"; doneDays?: number; createdHours?: number }) =>
    db.insert(schema.promises).values({
      userId,
      direction: v.direction,
      personId: pid[v.who],
      text: v.text,
      dueAt: v.due === null ? null : at(v.due, "17:00"),
      sourceType: v.source,
      sourceId: v.sourceId ?? null,
      sourceExcerpt: v.excerpt ?? null,
      status: v.status ?? "open",
      completedAt: v.status === "done" ? ago((v.doneDays ?? 1) * 24) : null,
      createdAt: ago(v.createdHours ?? 30),
    });
  await promise({ direction: "owe", who: "femi", text: "Send Femi the signed SOW", due: 0, source: "email", sourceId: mid["sow-reply"]!.id, excerpt: "I'll send the signed SOW back by Friday once Ibrahim has had a look." });
  await promise({ direction: "owe", who: "chidi", text: "Take 60-day payment terms to Chidi", due: 1, source: "meeting", sourceId: mtg!.id, excerpt: "Let me take sixty back to Chidi, but I can't promise it." });
  await promise({ direction: "owe", who: "daniel", text: "Board pack to Daniel", due: 2, source: "email", sourceId: mid.board!.id, excerpt: "I'd like the board pack by Wednesday noon." });
  await promise({ direction: "owe", who: "tolu", text: "Introduce Tolu to Sarah at Barclays", due: 6, source: "chat" });
  await promise({ direction: "owed", who: "femi", text: "Femi shares the final pricing schedule", due: -1, source: "meeting", sourceId: mtg!.id, excerpt: "We'll share the final pricing schedule early next week so you can model it." });
  await promise({ direction: "owed", who: "ibrahim", text: "Ibrahim sends the full redline of the Northwind agreement", due: 3, source: "email", sourceId: mid.contract!.id, excerpt: "I'll send a full redline by Thursday." });
  await promise({ direction: "owed", who: "kunle", text: "Kunle drafts the LP note once the SOW is signed", due: null, source: "meeting", sourceId: mtg!.id });
  await promise({ direction: "owe", who: "kunle", text: "Review the Q3 LP update", due: -3, source: "manual", status: "done", doneDays: 2, createdHours: 120 });
  await promise({ direction: "owe", who: "ngozi", text: "Confirm the panel for Lagos Fintech Week", due: -4, source: "email", status: "done", doneDays: 4, createdHours: 150 });

  /* ---------------- routines, with two weeks of history */
  const routines = [
    { name: "Morning run", kind: "check" as const, target: null, days: [1, 2, 3, 4, 5], remindAt: "06:15", log: (i: number) => (i % 6 === 2 ? null : 1) },
    { name: "Water", kind: "count" as const, target: 8, days: [0, 1, 2, 3, 4, 5, 6], remindAt: null, log: (i: number) => [8, 6, 9, 7, 8, 5, 8, 8, 7, 6, 8, 9, 4, 8][i % 14]! },
    { name: "Read", kind: "minutes" as const, target: 20, days: [0, 1, 2, 3, 4, 5, 6], remindAt: "21:30", log: (i: number) => (i % 4 === 3 ? null : [25, 15, 30, 20, 40, 10][i % 6]!) },
    { name: "Sleep quality", kind: "rating" as const, target: null, days: [0, 1, 2, 3, 4, 5, 6], remindAt: null, log: (i: number) => [4, 3, 5, 4, 2, 4, 5][i % 7]! },
  ];
  for (const r of routines) {
    const [row] = await db.insert(schema.routines).values({ userId, name: r.name, kind: r.kind, target: r.target, days: r.days, remindAt: r.remindAt, createdAt: ago(24 * 30) }).returning({ id: schema.routines.id });
    for (let i = 1; i <= 14; i++) {
      const d = day(-i);
      if (!r.days.includes(new Date(`${d}T12:00:00Z`).getUTCDay())) continue;
      const v = r.log(i);
      if (v !== null) await db.insert(schema.routineLogs).values({ userId, routineId: row!.id, day: d, value: v });
    }
    if (r.name === "Water") await db.insert(schema.routineLogs).values({ userId, routineId: row!.id, day: today, value: 3 });
  }

  /* ---------------- bills */
  const bill = (v: Partial<typeof schema.bills.$inferInsert> & { name: string; dueDay: string }) => db.insert(schema.bills).values({ userId, ...v });
  await bill({ name: "DStv Premium", kind: "renewal", amount: "44500", currency: "NGN", dueDay: day(3), repeat: "monthly", source: "email", messageId: mid.dstv!.id, excerpt: "Your DStv Premium subscription renews soon. Amount: ₦44,500." });
  await bill({ name: "Ikeja Electric", kind: "bill", amount: "62300", currency: "NGN", dueDay: day(1), repeat: "monthly", source: "manual" });
  await bill({ name: "Office rent, Victoria Island", kind: "bill", amount: "4500000", currency: "NGN", dueDay: day(12), repeat: "quarterly", source: "manual", note: "Pay by transfer to Landmark Properties." });
  await bill({ name: "Notion Plus (free trial)", kind: "trial", amount: "10", currency: "USD", dueDay: day(2), source: "email", note: "Cancel before it ends if the team isn't using it." });
  await bill({ name: "Netflix", kind: "renewal", amount: "7000", currency: "NGN", dueDay: day(-2), repeat: "monthly", status: "paid", paidAt: ago(50) });

  /* ---------------- important dates */
  const date = (v: Partial<typeof schema.importantDates.$inferInsert> & { title: string; month: number; day: number }) => db.insert(schema.importantDates).values({ userId, ...v });
  await date({ title: "Mum's birthday", kind: "birthday", personId: pid.mum, ...md(6), year: 1958, note: "Peonies from Flower Hub, and call in the morning." });
  await date({ title: "Tolu's birthday", kind: "birthday", personId: pid.tolu, ...md(23), year: 1987 });
  await date({ title: "Wedding anniversary", kind: "anniversary", ...md(40), year: 2014 });
  await date({ title: "Passport expires", kind: "expiry", ...md(120), year: Number(day(120).slice(0, 4)), repeats: false, remindDays: 90, note: "Renew before the March Dubai trip." });
  await date({ title: "Daniel's birthday", kind: "birthday", personId: pid.daniel, ...md(2) });

  /* ---------------- trips */
  const [london] = await db.insert(schema.trips).values({ userId, title: "Trip to London", destination: "London", timezone: "Europe/London", startDay: day(9), endDay: day(13), source: "email", note: "Barclays, two LP meetings, and the UK fund's annual meeting." }).returning();
  await db.insert(schema.tripItems).values([
    { userId, tripId: london!.id, kind: "flight", title: "BA 75 Lagos to London", provider: "British Airways", reference: "XK7P2M", startsAt: atLocal(day(9), "23:15", TZ), endsAt: atLocal(day(10), "05:40", "Europe/London"), startTz: TZ, endTz: "Europe/London", fromPlace: "Lagos (LOS)", toPlace: "London Heathrow (LHR)", source: "email", messageId: mid.ba!.id, details: "Seat 3A, Club World" },
    { userId, tripId: london!.id, kind: "hotel", title: "The Connaught", provider: "The Connaught", reference: "CN-44812", startsAt: atLocal(day(10), "15:00", "Europe/London"), endsAt: atLocal(day(13), "12:00", "Europe/London"), startTz: "Europe/London", endTz: "Europe/London", toPlace: "Carlos Place, Mayfair", source: "manual" },
    { userId, tripId: london!.id, kind: "flight", title: "BA 74 London to Lagos", provider: "British Airways", reference: "XK7P2M", startsAt: atLocal(day(13), "13:20", "Europe/London"), endsAt: atLocal(day(13), "20:10", TZ), startTz: "Europe/London", endTz: TZ, fromPlace: "London Heathrow (LHR)", toPlace: "Lagos (LOS)", source: "email" },
  ]);
  const [abuja] = await db.insert(schema.trips).values({ userId, title: "Trip to Abuja", destination: "Abuja", timezone: TZ, startDay: day(-12), endDay: day(-10), source: "manual" }).returning();
  await db.insert(schema.tripItems).values({ userId, tripId: abuja!.id, kind: "flight", title: "Air Peace P4 7120 Lagos to Abuja", provider: "Air Peace", reference: "AP99ZK", startsAt: at(-12, "07:00"), endsAt: at(-12, "08:10"), startTz: TZ, endTz: TZ, fromPlace: "Lagos (LOS)", toPlace: "Abuja (ABV)", source: "manual" });

  /* ---------------- deliveries */
  const parcel = (v: Partial<typeof schema.deliveries.$inferInsert> & { title: string }) => db.insert(schema.deliveries).values({ userId, ...v });
  await parcel({ title: "Ergonomic office chair", merchant: "Jumia", carrier: "GIG Logistics", trackingNumber: "GIG4471029", orderRef: "JUM-8829104", status: "out_for_delivery", expectedDay: today, source: "email", messageId: mid.jumia!.id, note: "Leave with security at the gate" });
  await parcel({ title: "MacBook charger (USB-C, 96W)", merchant: "iStore Lagos", carrier: "DHL", trackingNumber: "1Z99X0012", status: "shipped", expectedDay: day(2), source: "manual" });
  await parcel({ title: "Books: 'The Hard Thing About Hard Things'", merchant: "Amazon", carrier: "Aramex", status: "problem", expectedDay: day(-3), statusNote: "Held at customs: duty of ₦12,000 to pay before release.", source: "manual" });
  await parcel({ title: "Printer ink", merchant: "Konga", status: "delivered", expectedDay: day(-2), deliveredAt: ago(48), source: "manual" });

  /* ---------------- snaps */
  await db.insert(schema.snaps).values([
    { userId, kind: "card", title: "Business card: Ngozi Eze", summary: "Programme director at Lagos Fintech Week.", text: "Ngozi Eze\nProgramme Director\nLagos Fintech Week\nngozi@lagosfintech.demo", status: "filed", filed: [{ type: "person", id: pid.ngozi!, label: "Added Ngozi Eze to People" }], createdAt: ago(24 * 20) },
    { userId, kind: "receipt", title: "Receipt: Transcorp Hilton Abuja", summary: "Two nights at Transcorp Hilton.", text: "Transcorp Hilton Abuja\n2 nights\nTotal ₦385,000", status: "filed", filed: [{ type: "trip", id: abuja!.id, label: "Kept with Trip to Abuja" }], tripId: abuja!.id, amount: "385000", currency: "NGN", day: day(-10), createdAt: ago(24 * 10) },
    { userId, kind: "receipt", title: "Receipt: Bolt ride, Abuja", summary: "Airport to hotel.", text: "Bolt\nNnamdi Azikiwe Airport → Transcorp Hilton\n₦14,500", status: "filed", filed: [{ type: "trip", id: abuja!.id, label: "Kept with Trip to Abuja" }], tripId: abuja!.id, amount: "14500", currency: "NGN", day: day(-12), createdAt: ago(24 * 12) },
    { userId, kind: "letter", title: "Letter from Lagos State IRS", summary: "Annual tax return due by the end of January.", text: "Lagos State Internal Revenue Service\nNotice: file your annual tax return by 31 January.", status: "new", createdAt: ago(8) },
  ]);

  /* ---------------- meetings Lunga is arranging */
  const slot = (d: number, hhmm: string, mins: number) => ({ start: at(d, hhmm).toISOString(), end: new Date(at(d, hhmm).getTime() + mins * 60_000).toISOString() });
  const step = (hours: number, text: string) => ({ at: ago(hours).toISOString(), text });
  const req = (v: Partial<typeof schema.meetingRequests.$inferInsert> & { withEmail: string; title: string }) =>
    db.insert(schema.meetingRequests).values({ userId, fromDay: day(1), toDay: day(7), ...v }).returning({ id: schema.meetingRequests.id });
  const ngozi = person("ngozi");
  const [panelReq] = await req({ personId: pid.ngozi, withEmail: ngozi.email, withName: ngozi.name, title: "Panel prep call", durationMin: 30, mode: "phone", status: "needs_you", statusNote: "Ngozi asked if Kunle, the moderator, can join too.", slots: [slot(1, "11:00", 30), slot(2, "10:00", 30), slot(3, "14:00", 30)], threadId: "t-panel", sentAt: ago(46), readUntil: ago(4), history: [step(47, "Found 3 free times and drafted the email to Ngozi Eze."), step(46, "Sent the times to Ngozi Eze."), step(4, "Ngozi asked if Kunle, the moderator, can join too.")] });
  void panelReq;
  await req({ personId: pid.femi, withEmail: person("femi").email, withName: "Femi Ade", title: "Northwind: payment terms", durationMin: 30, mode: "video", status: "waiting", statusNote: "Waiting for Femi Ade to pick a time.", slots: [slot(1, "14:00", 30), slot(2, "11:00", 30), slot(3, "10:00", 30)], threadId: "t-terms", sentAt: ago(20), readUntil: ago(20), history: [step(21, "Found 3 free times and drafted the email to Femi Ade."), step(20, "Sent the times to Femi Ade.")] });
  const daniel = person("daniel");
  await req({ personId: pid.daniel, withEmail: daniel.email, withName: daniel.name, title: "Board pack walkthrough", durationMin: 45, mode: "video", status: "booked", chosen: slot(3, "15:00", 45), statusNote: `Booked and sent Daniel Okafor the invite.`, slots: [slot(2, "16:00", 45), slot(3, "15:00", 45), slot(5, "10:00", 45)], threadId: "t-walk", sentAt: ago(30), eventId: "demo-walkthrough", eventLink: "https://calendar.google.com/", history: [step(31, "Found 3 free times and drafted the email to Daniel Okafor."), step(30, "Sent the times to Daniel Okafor."), step(9, "Daniel Okafor picked the second time."), step(8, "Booked it and sent Daniel Okafor the invite.")] });

  /* ---------------- her email rule, and a chat */
  await db.insert(schema.rules).values({ userId, name: "Newsletters are FYI", trigger: "email", condition: { field: "from", contains: "newsletter@" }, action: { type: "fyi" } });
  const [conv] = await db.insert(schema.conversations).values({ userId, title: "What do I owe Femi?", createdAt: ago(3), updatedAt: ago(3) }).returning();
  await db.insert(schema.chatMessages).values([
    { userId, conversationId: conv!.id, position: 0, role: "user", content: [{ type: "text", text: "What do I owe Femi, and what does he owe me?" }], createdAt: ago(3) },
    { userId, conversationId: conv!.id, position: 1, role: "assistant", content: [{ type: "text", text: "You owe Femi the **signed SOW**, due today. You told him you'd send it back by Friday once Ibrahim had a look.\n\nFemi owes you the **final pricing schedule**. It was due yesterday and hasn't arrived. Want me to draft a friendly nudge?" }], createdAt: ago(3) },
  ]);

  /* ---------------- activity, then the brief, reminders and weekly review made the real way */
  const log = (hours: number, actor: "aide" | "user", action: string, summary: string, reason?: string) => db.insert(schema.actionsLog).values({ userId, actor, action, summary, reason: reason ?? null, createdAt: ago(hours) });
  await log(48, "aide", "email.sent", 'Sent "Re: Panel prep" to ngozi@lagosfintech.demo', "You approved it.");
  await log(26, "aide", "promise.found", "Found a promise in Femi's email: Femi shares the final pricing schedule.");
  await log(22, "aide", "meeting.minutes", "Wrote the minutes for Northwind Logistics: partnership kick-off (4 action items).");
  await log(9, "aide", "meeting_request.booked", "Booked the board pack walkthrough with Daniel Okafor and sent the invite.");
  await log(2, "aide", "triage", "Sorted 9 new emails: 2 urgent, 4 need a reply.");
  await log(1, "aide", "approval.created", "Drafted for your approval: Reply to Chidi Nwosu: Budget sign-off needed by 17:00");
  await logAction(db as never, { userId, actor: "system", action: "demo.seeded", summary: "Demo data loaded." });

  await remindUser(userId, { appDb, now: () => now });
  // The brief is written as if it were made at 07:30 this morning (or now, if it's later).
  const briefAt = new Date(Math.max(now.getTime(), at(0, "07:31").getTime()));
  await generateBrief(userId, { appDb, llm: scripted(), now: () => briefAt }).catch(() => null);
  await generateReview(userId, { appDb, llm: scripted(), force: true, now: () => now }).catch(() => null);
  return userId;
}

function fmtShort(d: string) {
  return new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
}
