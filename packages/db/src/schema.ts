import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  boolean,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  vector,
} from "drizzle-orm/pg-core";

/* ---------- enums ---------- */
export const permissionPreset = pgEnum("permission_preset", ["cautious", "balanced", "handsoff"]);
export const provider = pgEnum("provider", ["google", "microsoft", "zoom", "whatsapp"]);
export const connectionStatus = pgEnum("connection_status", ["active", "revoked", "error"]);
export const messageSource = pgEnum("message_source", ["email", "whatsapp"]);
export const triage = pgEnum("triage", ["urgent", "needs_reply", "handled", "fyi"]);
export const joinDecision = pgEnum("join_decision", ["join", "skip", "ask"]);
export const meetingStatus = pgEnum("meeting_status", ["scheduled", "recording", "processing", "ready", "failed"]);
export const promiseDirection = pgEnum("promise_direction", ["owe", "owed"]);
export const sourceType = pgEnum("source_type", ["email", "meeting", "chat", "whatsapp", "manual", "snap"]);
export const promiseStatus = pgEnum("promise_status", ["open", "done", "dropped"]);
export const approvalStatus = pgEnum("approval_status", ["pending", "approved", "rejected", "expired", "executed", "failed"]);
export const actor = pgEnum("actor", ["aide", "user", "system"]);
export const subjectType = pgEnum("subject_type", ["person", "org"]);
export const reminderChannel = pgEnum("reminder_channel", ["dashboard", "email", "whatsapp"]);
export const reminderStatus = pgEnum("reminder_status", ["scheduled", "sent", "cancelled", "failed"]);

/* ---------- shared columns ---------- */
const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());
const owner = () =>
  uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" });

/* ---------- tables ---------- */
export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name"),
  googleSub: text("google_sub").unique(),
  timezone: text("timezone").notNull().default("Africa/Lagos"),
  briefTime: text("brief_time").notNull().default("07:30"),
  quietFrom: text("quiet_from").notNull().default("21:00"),
  quietTo: text("quiet_to").notNull().default("07:00"),
  /** Her working day ("HH:MM", her time zone), Monday to Friday: when Lunga offers meeting times. */
  workFrom: text("work_from").notNull().default("09:00"),
  workTo: text("work_to").notNull().default("17:30"),
  permissionPreset: permissionPreset("permission_preset").notNull().default("cautious"),
  /** Also email the morning brief to her own inbox (needs send permission). */
  briefByEmail: boolean("brief_by_email").notNull().default(false),
  /** Day of the weekly review, 0 = Sunday ... 6 = Saturday; null turns it off. */
  reviewDay: integer("review_day").default(0),
  /** "HH:MM" in her time zone on that day. */
  reviewTime: text("review_time").notNull().default("18:00"),
  /** Which meetings the note-taker joins: off, ask each time, only calls with people outside her company, or all calls with a video link. */
  meetingJoin: text("meeting_join").$type<MeetingJoinMode>().notNull().default("external"),
  /** Meetings whose title contains any of these words are never joined (e.g. "1:1", "personal"). */
  meetingSkipWords: text("meeting_skip_words").array().notNull().default(sql`'{}'::text[]`),
  /** Set while a worker is triaging this user's mail, so two workers never do it at once. */
  thinkStartedAt: timestamp("think_started_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const connections = pgTable(
  "connections",
  {
    id: id(),
    userId: owner(),
    provider: provider("provider").notNull(),
    accountEmail: text("account_email").notNull(),
    scopes: text("scopes").array().notNull().default(sql`'{}'::text[]`),
    accessTokenEnc: text("access_token_enc"),
    refreshTokenEnc: text("refresh_token_enc"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    status: connectionStatus("status").notNull().default("active"),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    /** Gmail history id: the point incremental sync continues from. */
    gmailHistoryId: text("gmail_history_id"),
    /** Calendar sync token: lets Google return only changed events. */
    calendarSyncToken: text("calendar_sync_token"),
    /** Set by "Sync now"; the worker picks it up on its next tick. */
    syncRequestedAt: timestamp("sync_requested_at", { withTimezone: true }),
    /** Set while a worker holds this connection, so two workers never sync it at once. */
    syncStartedAt: timestamp("sync_started_at", { withTimezone: true }),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("connections_user_provider_account").on(t.userId, t.provider, t.accountEmail)],
);

export const organisations = pgTable(
  "organisations",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    domain: text("domain"),
    kind: text("kind"),
    relationship: text("relationship"),
    summary: text("summary"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("organisations_user").on(t.userId), uniqueIndex("organisations_user_domain").on(t.userId, t.domain)],
);

export const people = pgTable(
  "people",
  {
    id: id(),
    userId: owner(),
    orgId: uuid("org_id").references(() => organisations.id, { onDelete: "set null" }),
    name: text("name").notNull(),
    emails: text("emails").array().notNull().default(sql`'{}'::text[]`),
    phones: text("phones").array().notNull().default(sql`'{}'::text[]`),
    role: text("role"),
    tags: text("tags").array().notNull().default(sql`'{}'::text[]`),
    strength: text("strength"),
    cadenceDays: integer("cadence_days"),
    lastContactAt: timestamp("last_contact_at", { withTimezone: true }),
    summary: text("summary"),
    preferences: text("preferences").array().notNull().default(sql`'{}'::text[]`),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("people_user").on(t.userId), index("people_emails").using("gin", t.emails)],
);

export const messages = pgTable(
  "messages",
  {
    id: id(),
    userId: owner(),
    connectionId: uuid("connection_id").references(() => connections.id, { onDelete: "set null" }),
    source: messageSource("source").notNull().default("email"),
    externalId: text("external_id").notNull(),
    threadId: text("thread_id"),
    fromAddress: text("from_address"),
    fromName: text("from_name"),
    fromPersonId: uuid("from_person_id").references(() => people.id, { onDelete: "set null" }),
    toAddresses: text("to_addresses").array().notNull().default(sql`'{}'::text[]`),
    ccAddresses: text("cc_addresses").array().notNull().default(sql`'{}'::text[]`),
    subject: text("subject"),
    snippet: text("snippet"),
    bodyText: text("body_text"),
    labels: text("labels").array().notNull().default(sql`'{}'::text[]`),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
    isFromUser: boolean("is_from_user").notNull().default(false),
    /** Newsletters and notifications (List-Unsubscribe header or a Gmail category). */
    isBulk: boolean("is_bulk").notNull().default(false),
    triage: triage("triage"),
    triageReason: text("triage_reason"),
    /** Failed triage attempts; a message is skipped after three, so one bad email can't block the rest. */
    aiAttempts: integer("ai_attempts").notNull().default(0),
    /** The email rule of hers that matched, if any (it decided the category, or stops drafting). */
    ruleId: uuid("rule_id").references((): AnyPgColumn => rules.id, { onDelete: "set null" }),
    /** When Lunga looked at it for bills and renewals (null: not yet, or it didn't look like one). */
    billsCheckedAt: timestamp("bills_checked_at", { withTimezone: true }),
    /** When Lunga looked at it for flights, hotels and other bookings. */
    tripsCheckedAt: timestamp("trips_checked_at", { withTimezone: true }),
    /** When Lunga looked at it for orders and deliveries. */
    deliveriesCheckedAt: timestamp("deliveries_checked_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("messages_user_source_external").on(t.userId, t.source, t.externalId),
    index("messages_user_received").on(t.userId, t.receivedAt),
    index("messages_user_thread").on(t.userId, t.threadId),
  ],
);

export const events = pgTable(
  "events",
  {
    id: id(),
    userId: owner(),
    connectionId: uuid("connection_id").references(() => connections.id, { onDelete: "set null" }),
    externalId: text("external_id").notNull(),
    title: text("title").notNull().default("(no title)"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }).notNull(),
    allDay: boolean("all_day").notNull().default(false),
    attendees: jsonb("attendees").$type<{ email: string; name?: string; response?: string }[]>().notNull().default([]),
    videoLink: text("video_link"),
    location: text("location"),
    joinDecision: joinDecision("join_decision"),
    joinReason: text("join_reason"),
    /** She chose join or skip for this meeting herself; the rules no longer change it. */
    joinOverride: boolean("join_override").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("events_user_external").on(t.userId, t.externalId), index("events_user_start").on(t.userId, t.startsAt)],
);

export type MeetingJoinMode = "off" | "ask" | "external" | "all";
export type TranscriptLine = { at: string; speaker: string; text: string };
export type ActionItem = { owner: string; mine: boolean; text: string; due: string | null; quote: string };
export type MeetingMinutes = { actionItems: ActionItem[]; followUp: { subject: string; body: string } | null };

/**
 * A meeting Lunga has notes for. Status: scheduled (bot booked), recording, processing (transcript in,
 * minutes being written), ready, failed. A transcript can come from the note-taker bot or be pasted in.
 */
export const meetings = pgTable(
  "meetings",
  {
    id: id(),
    userId: owner(),
    eventId: uuid("event_id").references(() => events.id, { onDelete: "set null" }),
    title: text("title").notNull().default("Meeting"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    /** upload (pasted by her) or recall (the note-taker bot). */
    source: text("source").$type<"upload" | "recall">().notNull().default("upload"),
    botId: text("bot_id"),
    /** When the bot was asked to join, and the call link it was given: a change to either means a new bot. */
    botJoinAt: timestamp("bot_join_at", { withTimezone: true }),
    botMeetingUrl: text("bot_meeting_url"),
    /** The latest status Recall.ai reported (joining_call, in_call_recording, done, fatal...). */
    botStatus: text("bot_status"),
    botCheckedAt: timestamp("bot_checked_at", { withTimezone: true }),
    status: meetingStatus("status").notNull().default("scheduled"),
    transcript: jsonb("transcript").$type<TranscriptLine[]>(),
    summary: text("summary"),
    decisions: jsonb("decisions").$type<string[]>(),
    risks: jsonb("risks").$type<string[]>(),
    minutes: jsonb("minutes").$type<MeetingMinutes>(),
    aiAttempts: integer("ai_attempts").notNull().default(0),
    lastError: text("last_error"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("meetings_user_event").on(t.userId, t.eventId).where(sql`${t.eventId} is not null`),
    index("meetings_status").on(t.status),
    index("meetings_user_started").on(t.userId, t.startedAt),
    index("meetings_bot").on(t.source, t.status).where(sql`${t.botId} is not null`),
  ],
);

export const promises = pgTable(
  "promises",
  {
    id: id(),
    userId: owner(),
    direction: promiseDirection("direction").notNull(),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    text: text("text").notNull(),
    dueAt: timestamp("due_at", { withTimezone: true }),
    sourceType: sourceType("source_type").notNull().default("manual"),
    sourceId: text("source_id"),
    sourceExcerpt: text("source_excerpt"),
    status: promiseStatus("status").notNull().default("open"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("promises_user_status_due").on(t.userId, t.status, t.dueAt), index("promises_user_source").on(t.userId, t.sourceType, t.sourceId)],
);

export const approvals = pgTable(
  "approvals",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    detail: text("detail"),
    /** The tool to run on approval and its arguments. */
    action: text("action").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull().default({}),
    status: approvalStatus("status").notNull().default("pending"),
    /** What prompted it, e.g. the email a reply draft answers. One open approval per source. */
    sourceId: text("source_id"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [
    index("approvals_user_status").on(t.userId, t.status),
    uniqueIndex("approvals_user_kind_source").on(t.userId, t.kind, t.sourceId).where(sql`${t.sourceId} is not null`),
  ],
);

export const actionsLog = pgTable(
  "actions_log",
  {
    id: id(),
    userId: owner(),
    actor: actor("actor").notNull(),
    action: text("action").notNull(),
    summary: text("summary").notNull(),
    reason: text("reason"),
    objectType: text("object_type"),
    objectId: text("object_id"),
    createdAt: createdAt(),
  },
  (t) => [index("actions_log_user_created").on(t.userId, t.createdAt)],
);

/** What an email rule looks at, and what it does. */
export type RuleCondition = { field: "from" | "subject" | "any"; contains: string };
export type RuleAction = { type: "urgent" | "fyi" | "handled" | "no_draft" };

/** Her own rules. trigger "email": checked on each new email before Lunga sorts it. */
export const rules = pgTable("rules", {
  id: id(),
  userId: owner(),
  name: text("name").notNull(),
  trigger: text("trigger").notNull(),
  condition: jsonb("condition").$type<RuleCondition>().notNull(),
  action: jsonb("action").$type<RuleAction>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const notes = pgTable("notes", {
  id: id(),
  userId: owner(),
  subjectType: subjectType("subject_type").notNull(),
  subjectId: uuid("subject_id").notNull(),
  text: text("text").notNull(),
  createdAt: createdAt(),
});

/** Embedding size matches Voyage AI's voyage-3 family (1024). Change with a migration if the model changes. */
export const EMBEDDING_DIMENSIONS = 1024;

export const memoryChunks = pgTable(
  "memory_chunks",
  {
    id: id(),
    userId: owner(),
    text: text("text").notNull(),
    embedding: vector("embedding", { dimensions: EMBEDDING_DIMENSIONS }),
    sourceType: sourceType("source_type").notNull(),
    sourceId: text("source_id").notNull(),
    personIds: uuid("person_ids").array().notNull().default(sql`'{}'::uuid[]`),
    createdAt: createdAt(),
  },
  (t) => [
    index("memory_chunks_user").on(t.userId),
    uniqueIndex("memory_chunks_user_source").on(t.userId, t.sourceType, t.sourceId),
    index("memory_chunks_embedding").using("hnsw", t.embedding.op("vector_cosine_ops")),
  ],
);

export const reminders = pgTable(
  "reminders",
  {
    id: id(),
    userId: owner(),
    /** promise_due (she owes), promise_owed (someone owes her), follow_up (no reply to her email), keep_in_touch. */
    kind: text("kind").$type<ReminderKind>().notNull().default("promise_due"),
    promiseId: uuid("promise_id").references(() => promises.id, { onDelete: "cascade" }),
    personId: uuid("person_id").references(() => people.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "cascade" }),
    routineId: uuid("routine_id").references((): AnyPgColumn => routines.id, { onDelete: "cascade" }),
    billId: uuid("bill_id").references((): AnyPgColumn => bills.id, { onDelete: "cascade" }),
    dateId: uuid("date_id").references((): AnyPgColumn => importantDates.id, { onDelete: "cascade" }),
    tripId: uuid("trip_id").references((): AnyPgColumn => trips.id, { onDelete: "cascade" }),
    deliveryId: uuid("delivery_id").references((): AnyPgColumn => deliveries.id, { onDelete: "cascade" }),
    text: text("text").notNull(),
    fireAt: timestamp("fire_at", { withTimezone: true }).notNull(),
    channel: reminderChannel("channel").notNull().default("dashboard"),
    status: reminderStatus("status").notNull().default("scheduled"),
    /** One reminder per cause, e.g. "promise:<id>". Stops the planner creating duplicates. */
    dedupeKey: text("dedupe_key"),
    firedAt: timestamp("fired_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [
    index("reminders_status_fire").on(t.status, t.fireAt),
    uniqueIndex("reminders_user_dedupe").on(t.userId, t.dedupeKey).where(sql`${t.dedupeKey} is not null`),
  ],
);

export type ReminderKind = "promise_due" | "promise_owed" | "follow_up" | "keep_in_touch" | "routine" | "bill" | "date" | "trip" | "delivery";

/* ---------------------------------------------------------------- routines */

/** check: done or not. count: e.g. 8 glasses of water. minutes: e.g. read 20 minutes. rating: 1 to 5 (sleep, mood). */
export type RoutineKind = "check" | "count" | "minutes" | "rating";

export const routines = pgTable(
  "routines",
  {
    id: id(),
    userId: owner(),
    name: text("name").notNull(),
    kind: text("kind").$type<RoutineKind>().notNull().default("check"),
    /** For count and minutes: the daily goal. */
    target: integer("target"),
    /** Days it applies, 0 = Sunday to 6 = Saturday. */
    days: integer("days").array().notNull().default(sql`'{0,1,2,3,4,5,6}'::int[]`),
    /** "HH:MM" in her time zone: when to remind her (and the slot it takes in her day). Null for no reminder. */
    remindAt: text("remind_at"),
    archived: boolean("archived").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("routines_user").on(t.userId, t.archived)],
);

export const routineLogs = pgTable(
  "routine_logs",
  {
    id: id(),
    userId: owner(),
    routineId: uuid("routine_id")
      .notNull()
      .references(() => routines.id, { onDelete: "cascade" }),
    /** Her local day, YYYY-MM-DD. */
    day: text("day").notNull(),
    /** check: 1, count/minutes: the amount, rating: 1 to 5. */
    value: integer("value").notNull(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex("routine_logs_one_per_day").on(t.routineId, t.day), index("routine_logs_user_day").on(t.userId, t.day)],
);

export type Routine = typeof routines.$inferSelect;
export type RoutineLog = typeof routineLogs.$inferSelect;

/* ---------------------------------------------------------------- bills and renewals */

/** bill: she has to pay it. renewal: renews and charges by itself unless she cancels. trial: a free trial that turns paid. */
export type BillKind = "bill" | "renewal" | "trial";
export type BillRepeat = "none" | "weekly" | "monthly" | "quarterly" | "yearly";
/** upcoming, paid (or renewed), cancelled (she stopped it), dismissed (not hers / not a bill). */
export type BillStatus = "upcoming" | "paid" | "cancelled" | "dismissed";

export const bills = pgTable(
  "bills",
  {
    id: id(),
    userId: owner(),
    /** Who it's to, e.g. "Netflix", "DStv", "Ikeja Electric", "Office rent". */
    name: text("name").notNull(),
    kind: text("kind").$type<BillKind>().notNull().default("bill"),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    /** ISO code, e.g. NGN, USD, GBP. */
    currency: text("currency"),
    /** Her local day it's due or renews, YYYY-MM-DD. */
    dueDay: text("due_day").notNull(),
    repeat: text("repeat").$type<BillRepeat>().notNull().default("none"),
    status: text("status").$type<BillStatus>().notNull().default("upcoming"),
    /** Days before the due day to remind her. */
    remindDays: integer("remind_days").notNull().default(3),
    /** Found in an email (and which), or added by her. */
    source: text("source").$type<"email" | "manual" | "chat" | "snap">().notNull().default("manual"),
    messageId: uuid("message_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
    excerpt: text("excerpt"),
    note: text("note"),
    paidAt: timestamp("paid_at", { withTimezone: true }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("bills_user_status_due").on(t.userId, t.status, t.dueDay)],
);

export type Bill = typeof bills.$inferSelect;

/** The morning brief for one local day. */
export const briefs = pgTable(
  "briefs",
  {
    id: id(),
    userId: owner(),
    /** Her local date, YYYY-MM-DD. */
    day: text("day").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    summary: jsonb("summary").$type<Record<string, unknown> | null>(),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("briefs_user_day").on(t.userId, t.day)],
);

/* ---------------------------------------------------------------- important dates */

/** birthday, anniversary, expiry (passport, licence, visa), or anything else she wants to remember. */
export type DateKind = "birthday" | "anniversary" | "expiry" | "other";

export const importantDates = pgTable(
  "important_dates",
  {
    id: id(),
    userId: owner(),
    title: text("title").notNull(),
    kind: text("kind").$type<DateKind>().notNull().default("birthday"),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    month: integer("month").notNull(),
    day: integer("day").notNull(),
    /** Birth or wedding year (for "turns 40"), or the year of a one-off date. Optional for yearly dates. */
    year: integer("year"),
    /** Every year (birthdays, anniversaries) or once (a passport expiring). */
    repeats: boolean("repeats").notNull().default(true),
    /** Days before to remind her, besides on the day. 0 for the day only. */
    remindDays: integer("remind_days").notNull().default(7),
    note: text("note"),
    archived: boolean("archived").notNull().default(false),
    source: text("source").$type<"manual" | "chat" | "calendar">().notNull().default("manual"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("important_dates_user").on(t.userId, t.archived), index("important_dates_person").on(t.personId)],
);

export type ImportantDate = typeof importantDates.$inferSelect;

/* ---------------------------------------------------------------- trips */

export type TripStatus = "planned" | "cancelled" | "dismissed";
export type TripItemKind = "flight" | "hotel" | "train" | "car" | "event" | "other";

/** A trip: where she's going and when. Bookings (flights, hotels) hang off it as items. */
export const trips = pgTable(
  "trips",
  {
    id: id(),
    userId: owner(),
    title: text("title").notNull(),
    /** City she's going to, e.g. "London". */
    destination: text("destination"),
    /** Time zone of the destination, IANA, e.g. Europe/London. */
    timezone: text("timezone"),
    /** Her first and last day away, YYYY-MM-DD (local to where she is). */
    startDay: text("start_day").notNull(),
    endDay: text("end_day").notNull(),
    status: text("status").$type<TripStatus>().notNull().default("planned"),
    source: text("source").$type<"manual" | "chat" | "email">().notNull().default("manual"),
    note: text("note"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("trips_user_start").on(t.userId, t.status, t.startDay)],
);

export type Trip = typeof trips.$inferSelect;

/** One booking or plan on a trip: a flight, a hotel stay, a train, a hire car, an event. */
export const tripItems = pgTable(
  "trip_items",
  {
    id: id(),
    userId: owner(),
    tripId: uuid("trip_id").notNull().references(() => trips.id, { onDelete: "cascade" }),
    kind: text("kind").$type<TripItemKind>().notNull().default("other"),
    /** "BA 75 Lagos to London", "The Savoy". */
    title: text("title").notNull(),
    /** Airline, hotel or company. */
    provider: text("provider"),
    /** Booking reference or flight number. */
    reference: text("reference"),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
    /** Time zones the times are shown in (where it starts, where it ends). */
    startTz: text("start_tz"),
    endTz: text("end_tz"),
    fromPlace: text("from_place"),
    toPlace: text("to_place"),
    /** Seat, terminal, room type, address. */
    details: text("details"),
    cancelled: boolean("cancelled").notNull().default(false),
    source: text("source").$type<"manual" | "chat" | "email">().notNull().default("manual"),
    messageId: uuid("message_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
    excerpt: text("excerpt"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("trip_items_trip").on(t.tripId, t.startsAt), index("trip_items_user_start").on(t.userId, t.startsAt)],
);

export type TripItem = typeof tripItems.$inferSelect;

/* ---------------------------------------------------------------- deliveries */

/** Where a parcel is. Moves forward only (ordered → shipped → out_for_delivery → delivered), or to problem. */
export type DeliveryStatus = "ordered" | "shipped" | "out_for_delivery" | "delivered" | "problem" | "cancelled" | "dismissed";

/** Something she ordered that is on its way to her. */
export const deliveries = pgTable(
  "deliveries",
  {
    id: id(),
    userId: owner(),
    /** What it is, short: "Office chair", "2 books". */
    title: text("title").notNull(),
    /** Shop: "Jumia", "Amazon", "Konga". */
    merchant: text("merchant"),
    carrier: text("carrier"),
    trackingNumber: text("tracking_number"),
    /** Carrier tracking page, only kept when it's https. */
    trackingUrl: text("tracking_url"),
    orderRef: text("order_ref"),
    status: text("status").$type<DeliveryStatus>().notNull().default("ordered"),
    /** Her local day it's expected, YYYY-MM-DD (the latest day if a range was given). */
    expectedDay: text("expected_day"),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    /** What the last email said, e.g. "Delivery attempted, no one home". */
    statusNote: text("status_note"),
    note: text("note"),
    source: text("source").$type<"email" | "manual" | "chat">().notNull().default("manual"),
    messageId: uuid("message_id").references((): AnyPgColumn => messages.id, { onDelete: "set null" }),
    excerpt: text("excerpt"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("deliveries_user_status").on(t.userId, t.status, t.expectedDay)],
);

export type Delivery = typeof deliveries.$inferSelect;

/* ---------------------------------------------------------------- snaps */

/** card (business card), receipt, letter (or any document asking something of her), notes (whiteboard, handwritten), other. */
export type SnapKind = "card" | "receipt" | "letter" | "notes" | "other";
/** new: read, waiting for her to say where it goes. filed: she put it somewhere (or kept it). dismissed: not needed. */
export type SnapStatus = "new" | "filed" | "dismissed";
/** What a snap turned into, so the page can link to it. */
export type SnapFiled = { type: "person" | "bill" | "promise" | "trip"; id: string; label: string };

/**
 * A photo she took (business card, receipt, letter, whiteboard) and what Lunga read from it.
 * The photo itself is never stored: only the text and the details read from it.
 */
export const snaps = pgTable(
  "snaps",
  {
    id: id(),
    userId: owner(),
    kind: text("kind").$type<SnapKind>().notNull().default("other"),
    title: text("title").notNull(),
    summary: text("summary"),
    /** All the text Lunga could read, for search and recall. */
    text: text("text"),
    /** Everything read, as the reader returned it (card, receipt, letter or notes details). */
    reading: jsonb("reading").$type<Record<string, unknown>>().notNull().default({}),
    status: text("status").$type<SnapStatus>().notNull().default("new"),
    filed: jsonb("filed").$type<SnapFiled[]>().notNull().default([]),
    /** A receipt kept with a trip, for its expenses. */
    tripId: uuid("trip_id").references((): AnyPgColumn => trips.id, { onDelete: "set null" }),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    currency: text("currency"),
    /** The day on the receipt or letter, YYYY-MM-DD. */
    day: text("day"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("snaps_user_created").on(t.userId, t.createdAt), index("snaps_trip").on(t.tripId)],
);

export type Snap = typeof snaps.$inferSelect;

/* ---------------------------------------------------------------- arranging meetings */

/**
 * draft: the email offering times waits for her approval. waiting: sent, waiting for their reply.
 * confirming: they picked a time; the confirmation waits for her approval. booked: done.
 * needs_you: Lunga can't go on by itself (they declined, asked something, or the times passed). cancelled.
 */
export type MeetingRequestStatus = "draft" | "waiting" | "confirming" | "booked" | "needs_you" | "cancelled";
export type MeetingMode = "video" | "in_person" | "phone";
export type Slot = { start: string; end: string };
export type RequestStep = { at: string; text: string };

/** A meeting Lunga is arranging for her over email. */
export const meetingRequests = pgTable(
  "meeting_requests",
  {
    id: id(),
    userId: owner(),
    personId: uuid("person_id").references(() => people.id, { onDelete: "set null" }),
    withEmail: text("with_email").notNull(),
    withName: text("with_name"),
    title: text("title").notNull(),
    durationMin: integer("duration_min").notNull().default(30),
    /** Her local days to look between, YYYY-MM-DD. */
    fromDay: text("from_day").notNull(),
    toDay: text("to_day").notNull(),
    mode: text("mode").$type<MeetingMode>().notNull().default("video"),
    location: text("location"),
    note: text("note"),
    status: text("status").$type<MeetingRequestStatus>().notNull().default("draft"),
    /** Plain words on where it stands, e.g. "Femi asked if Thursday works instead." */
    statusNote: text("status_note"),
    /** The times offered in the latest email. */
    slots: jsonb("slots").$type<Slot[]>().notNull().default([]),
    /** The time agreed (waiting for her OK, or booked). */
    chosen: jsonb("chosen").$type<Slot | null>(),
    /** Each offer is a new approval: 1, 2, ... */
    round: integer("round").notNull().default(1),
    threadId: text("thread_id"),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** Replies up to this time have been read. */
    readUntil: timestamp("read_until", { withTimezone: true }),
    nudgedAt: timestamp("nudged_at", { withTimezone: true }),
    /** The Google Calendar event, once booked. */
    eventId: text("event_id"),
    eventLink: text("event_link"),
    history: jsonb("history").$type<RequestStep[]>().notNull().default([]),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("meeting_requests_user_status").on(t.userId, t.status)],
);

export type MeetingRequest = typeof meetingRequests.$inferSelect;

/** The weekly review: the 7 days ending `weekEnd` (her local date) and the week after. */
export const weeklyReviews = pgTable(
  "weekly_reviews",
  {
    id: id(),
    userId: owner(),
    weekEnd: text("week_end").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull().default({}),
    summary: jsonb("summary").$type<Record<string, unknown> | null>(),
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    seenAt: timestamp("seen_at", { withTimezone: true }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("weekly_reviews_user_week").on(t.userId, t.weekEnd)],
);

export type WeeklyReview = typeof weeklyReviews.$inferSelect;

/** A chat with Lunga. */
export const conversations = pgTable(
  "conversations",
  {
    id: id(),
    userId: owner(),
    title: text("title").notNull().default("New chat"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index("conversations_user_updated").on(t.userId, t.updatedAt)],
);

/**
 * One turn of a chat, stored exactly as sent to or received from the model
 * (text, tool calls, tool results, thinking), so the history can be replayed unchanged.
 */
export const chatMessages = pgTable(
  "chat_messages",
  {
    id: id(),
    userId: owner(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    role: text("role").$type<"user" | "assistant">().notNull(),
    content: jsonb("content").$type<unknown[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("chat_messages_conversation_position").on(t.conversationId, t.position)],
);

/** Tables holding one user's data. Each gets row-level security keyed on user_id. */
/** One row per running worker, updated every tick. System-only: the app role can't read it. */
export const workerHeartbeats = pgTable("worker_heartbeats", {
  id: text("id").primaryKey(),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull(),
  lastTickAt: timestamp("last_tick_at", { withTimezone: true }).notNull(),
  lastError: text("last_error"),
  lastErrorAt: timestamp("last_error_at", { withTimezone: true }),
});

export const USER_SCOPED_TABLES = [
  "connections",
  "organisations",
  "people",
  "messages",
  "events",
  "meetings",
  "promises",
  "approvals",
  "actions_log",
  "rules",
  "notes",
  "memory_chunks",
  "reminders",
  "conversations",
  "chat_messages",
  "briefs",
] as const;

export type User = typeof users.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type ChatMessage = typeof chatMessages.$inferSelect;
export type Reminder = typeof reminders.$inferSelect;
export type Brief = typeof briefs.$inferSelect;
export type Connection = typeof connections.$inferSelect;
export type Approval = typeof approvals.$inferSelect;
export type Promise_ = typeof promises.$inferSelect;
export type Event = typeof events.$inferSelect;
export type Meeting = typeof meetings.$inferSelect;
export type Rule = typeof rules.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type ActionLog = typeof actionsLog.$inferSelect;
