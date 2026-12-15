# Lunga

An AI executive assistant: email, calendar, promises and approvals in one dashboard.
See `docs/README.md` for the full project documentation.

## Status: Phase 1 complete (Sprint 6 done: harden)

Sprint 1 (foundations):
- Monorepo (pnpm): web app, database package, core package
- Full schema with row-level security; Google sign-in; Gmail and Calendar connection (read-only, encrypted tokens)
- Dashboard shell, activity log, settings, tests and CI

Sprint 2 (sync):
- `packages/sync`: Gmail and Calendar sync. First run imports the last 90 days (up to 2,000 emails, newest first);
  after that only changes are fetched (Gmail history, Calendar sync tokens). Deleted email and cancelled events are removed.
  Expired history or tokens fall back to a full sync. Retries on rate limits; refreshes Google access automatically.
- People and organisations built from who she emails and meets with. Newsletters, automated senders and big meetings are left out.
- `apps/worker`: background worker that syncs every connection every 2 minutes, or straight away after "Sync now".
  Safe to run more than one: each connection is claimed before it is synced.
- Dashboard: "All mail" tab, People page, sync status and "Sync now" in Settings, and a clear "reconnect Google" warning when access expires.

Sprint 3 (think):
- `packages/ai`: after each sync the worker sorts new email with Claude Haiku 5.5 into Urgent / Needs reply / Handled / FYI,
  with a one-line reason for each. Newsletters and automated senders are filed as FYI without calling the model.
  Mail she sent is always Handled; a thread she already replied in counts as handled unless something new is asked.
- Promises found in sent and received mail: who owes what to whom, the due date (5pm her time), the person, and the exact words.
- Every personal email is stored as a memory chunk linked to the people in it, ready for the chat agent in Sprint 4.
  With `VOYAGE_API_KEY` set, chunks get vectors (voyage-3, 1024 dimensions) and search is by meaning; without it, by keyword.
- Emails go to the model 15 at a time. A failed batch is retried on later passes, up to three times; a refusal is not retried.
  One worker per user at a time (claimed like connections are). Emails are treated as data: the prompt tells the model never to follow instructions inside them.
- Dashboard: Inbox tabs with counts and a "Why" line on every email, a "Waiting for your reply" card on Today,
  and Promises showing the person, the source email and quote, with Mark done and Dismiss.

Cost: sorting runs on the cheapest model at low effort. A first import of 2,000 emails is roughly 2 to 3 million input tokens,
well under a dollar at current Haiku 5.5 prices; daily mail after that costs cents.

Sprint 4 (act):
- **Chat with Lunga** (`/chat`): ask about email, calendar, people and promises, or have Lunga draft an email.
  Runs on Claude Opus 5.5 with tools that read her data through `withUser()`, so row-level security applies to every lookup.
  Replies stream in as they are written. Each turn is stored exactly as sent and received and replayed unchanged.
  Server-side refusal fallbacks are on. A turn is capped at 8 model calls.
- **Reply drafts**: after sorting, the worker drafts replies to urgent and waiting email from the last 7 days, in her voice
  (learned from her own sent mail). Anything it can't know is left as a [placeholder] and flagged "Needs you".
  Each email gets at most one draft; declining a draft doesn't bring it back; personal email can be left for her.
- **Approvals** (`/approvals`): every email Lunga wants to send waits here. She can edit the recipients, subject and text, then Send or Decline.
  Sending goes out from her Gmail in the original thread (In-Reply-To and References set). A double click can't send twice.
  A failed send goes back to pending with the reason. Server errors are not retried, so an email is never sent twice.
- **Permission to send** is a separate Google step ("Allow sending" in Settings or on Approvals, scope `gmail.send`).
  Read-only users keep working; drafts simply wait until sending is allowed.
- No email is ever sent automatically: `send_email` is "ask" in every permission preset, and only the Approvals page sends.
- Email content is treated as data: the chat and drafting prompts tell the model never to act on instructions inside emails.

Sprint 5 (remind):
- **Morning brief** on Today, written once a day after her brief time (Settings): meetings with the last email exchanged
  with those people, urgent email, promises due, things owed to her that are late, and items waiting for approval.
  Claude Opus 5.5 turns this into a one-line headline, the top three things to do, and notes before meetings. It uses only these facts.
  Without an API key the brief shows the plain facts. It can also be emailed to her own address ("Also email the morning brief to me").
- **Reminders** on Today, with a count on the Today menu item:
  - promises she owes: 9am on the day they're due
  - promises owed to her: 9am the day after they were due
  - sent emails that asked a question and got no reply after 3 days (checked for up to 14 days)
  - people she wants to keep in touch with: she sets every 2 weeks, monthly or quarterly on People
- Reminders never show during quiet hours; they wait until those end. Each cause gets one reminder.
  A reminder clears itself when the promise is closed, a reply arrives, or she gets back in touch.
- She can mark a reminder Done (this also closes the promise), move it to Tomorrow (9am), or Dismiss it. "Draft a follow-up" / "Draft a note"
  has Lunga write the email in her voice. Follow-ups go in the original thread. The draft waits on Approvals like every other email.
- The worker plans reminders and briefs about once a minute for every user.

Sprint 6 (harden):
- **Prompt-injection defences, with tests** (`packages/ai/test/injection.test.ts`): email text can't break out of its `<email>` block
  (wrapper tags and control characters are neutralised); the chat agent has no send, forward or delete tool; a draft to an address she
  has never emailed is flagged in red on Approvals; reply drafts only ever go to the original sender; other users' email can't be read even by id.
- **Evals** for sorting and reply drafts (`packages/ai/evals`): 21 labelled emails (including 3 injection attempts) and 7 draft cases with
  plain pass/fail checks. They use the exact production requests. `pnpm --filter @aide/ai eval` (needs `ANTHROPIC_API_KEY`, costs a little).
  Writes a report you can read and exits non-zero below the pass mark (sorting 90%, injection 100%, drafts 85%).
- **Monitoring**: errors from the web app and worker are logged as JSON and, with `ALERT_WEBHOOK_URL`, posted to Slack/Discord
  (throttled, addresses masked). `/api/health` (and `?strict=1`) for uptime monitors; the worker checks in every tick.
  Settings tells her if background updates have stopped.
- **Security**: CSP and security headers, HSTS in production; chat limited to 30 turns per 10 minutes per user.
- **Her data**: "Download my data" (JSON, no tokens) and "Delete my account" (revokes Google, deletes every row) in Settings.
  Public `/privacy` (with Google's Limited Use statement) and `/terms` pages.
- **Deployment**: one Docker image and `docker-compose.yml` (Postgres + migrations + web + worker), tested end to end. See `docs/deploy.md`.
- **Google verification**: scope justifications, consent screen, demo video and security assessment prep in `docs/google-verification.md`.
- **First real user**: runbook in `docs/first-user.md`.

Phase 2 (Meetings), in progress:
- **Meeting rules**: which calls the note-taker joins (outside people only, all, ask each time, or off, plus words that always skip). Override per meeting on its Calendar page.
- **Before the meeting**: who's coming, the last email with each, open promises both ways and the last meeting with them.
- **Minutes**: paste a transcript (Zoom, Meet, Teams, WebVTT or plain notes) and Lunga writes the summary, decisions, open questions and action items. Action items become promises; a recap email waits in Approvals. Minutes are editable.
- **Record in the room** (Meetings → Record in the room): for in-person meetings. Uses the browser's built-in speech-to-text (Chrome, Edge, Safari), so there's no extra service or cost; only text is kept, never audio. Saved on the device as it goes, then reviewed and sent to the minutes writer.
- **Coming up** on the Meetings page: the next 7 days with whether the note-taker will join, is booked, or (for in-person meetings today) a Record button.
- **Email rules** (Inbox → Rules, or ask in chat: rules made in chat start paused until you turn them on): when email is from, has a subject containing, or mentions some text, mark it urgent, FYI, file it, or never draft a reply. Rules beat Lunga's own sorting and apply to the last two weeks when added.
- **Note-taker bot** (Recall.ai, set `RECALL_API_KEY`): the worker books a bot a minute before each call marked "Take notes", cancels it if the meeting is skipped, moved or loses its link, follows it through the call and collects the transcript for the minutes. Polling only, so no webhook or public URL is needed.

Life admin:
- **Routines** (Today → Routines): daily habits she tracks, ticked off, counted (8 glasses of water), timed (read 20 minutes) or rated 1 to 5 (sleep). Pick the days and an optional reminder time. Streaks, the last 7 days, an evening check-in on Overview, today's routines in the morning brief with any meeting that clashes, and chat ("add a routine", "I did the gym", "drank 2 more glasses").

- **Bills & renewals** (Plan → Bills): bills to pay, subscriptions that renew by themselves and free trials about to turn paid. The worker reads likely emails (invoices, renewal notices, receipts, trial endings, cancellations) once each with the fast model, merges repeats by name and respects ones she removed. Reminders a few days before (she sets how many), repeating ones roll on to their next date, totals for the next 30 days and monthly subscriptions, bills due soon in the morning brief, and chat ("what bills are due?", "I paid DStv", "add rent of 2.5m on the 1st every month"). "Check my email" runs it on demand.

- **Weekly review** (Plan → Weekly review): on the day and time she picks in Settings (Sunday 18:00 by default), a look back at the last 7 days (meetings and hours, email, promises kept and overdue, routines day by day, bills paid) and ahead at the next 7 (meeting hours per day and the busiest day, bills and promises coming due). The facts are counted by Lunga; Claude Opus 5.5 writes a headline, what went well, what needs attention and suggestions for next week. A banner on Overview until she opens it, past weeks kept, "Refresh" to rebuild it, emailed with the brief if she asked, and chat ("how was my week?").

- **Important dates** (Plan → Dates, or People → Birthdays & dates): birthdays, anniversaries, things that expire (passport, licence, visa) and anything else. Yearly or once, with "turns 40" and "12 years" when the year is known, and an optional link to a person. Reminders a set number of days before and on the day; for a linked person with an email, "Draft a message" puts a short wish in Approvals. Birthdays and anniversaries already in her calendar are suggested for one-tap adding. The week's dates appear in the morning brief and the weekly review, and chat can add and list them ("Tolu's birthday is 12 March").
- **Trips** (Plan → Trips, or Calendar → Trips): flights, hotels, trains, car hire and events grouped into trips. The worker reads booking confirmations in her email (a fast-model pass on emails matching travel words, each checked once), groups each booking into the right trip (a return flight joins the trip it comes back from), follows schedule changes and cancellations, and never brings back a trip she marked "Not my trip". Times are kept in each place's own time zone. Reminders: pack the evening before, online check-in 24 hours before a flight, and time to leave (3 hours before a flight, 1 before a train), moved to the evening before if it falls in her quiet hours. Each trip shows the time difference, the meetings she'll miss (during a flight, or in person while she's away), and a warning if her saved passport expiry is less than six months after she's back. Trips appear on Overview, in the morning brief and the weekly review, and chat can list and add them ("I'm in London from 8 to 12 December").
- **Deliveries** (Plan → Deliveries, or the Overview banner): things she ordered, followed from the order email to her door (ordered → on the way → out for delivery → delivered, or a problem). The worker reads order and shipping emails with a fast-model pass (each email once), keeps one row per order (matched by order number, tracking number, or shop and item), and never moves a parcel backwards when an older email is read. Tracking links are built from the carrier and number for known carriers; a link from an email is kept only if it is https on a known carrier or on the sender's own site. Reminders: arriving today, late (the morning after it was due), a problem (failed attempt, address issue), and due while she's away on a trip. Parcels that need a look appear on Overview and in the morning brief, and chat can list and add them.
- **Voice capture** (mic in the top bar, and in the Ask Lunga box): she speaks, sees the words appear, fixes any that were mis-heard, then sends. It uses the browser's own speech recognition (Chrome, Edge, Safari), so no audio reaches Lunga's servers; where it isn't available she can type instead. The note goes to Ask Lunga marked as spoken, so Lunga checks names that may have been mis-heard and asks one short question if something important is unclear. The note is passed between pages in session storage, never in the link, so a crafted link can't make Lunga act.
- **Snaps** (camera in the top bar, or Today → Snaps): a photo of a business card, receipt, letter or whiteboard. The browser shrinks it and drops its hidden details (location, camera) before upload; the server checks it really is a JPEG, PNG or WebP, and Claude reads it once. Lunga then suggests where it goes, and nothing is filed until she confirms: a card becomes a person in People (or adds to the one with that email), a receipt is kept with the trip she was on that day (trip pages show their receipts and totals) or added to Bills if it's still to pay, a letter becomes a promise with its deadline, and a whiteboard's to-dos become promises (hers, or owed to her). The photo itself is never stored, only what was read from it.
- **Memory** (Today → Memory, or the search button in the top bar): ask "what did we agree with Northwind on payment terms?" and Lunga looks through email, meeting notes and the transcript lines that mention it, promises and snaps, then answers in a few sentences with numbered sources, each with the exact words quoted and a link to open it (emails open in Gmail). Quotes are checked against the record and dropped if they aren't really there. Ask Lunga's memory search covers the same sources.
- **Arrange a meeting** (Plan → Arrange, Calendar, or Ask Lunga: "find 30 minutes with Femi next week"): Lunga picks three free times on different days from her calendar, inside her working hours (Settings), never on a trip or a day marked out of office, with a 15-minute gap around other meetings, and drafts the email offering them. When the person replies, Claude reads only the new part of the reply: a time that works becomes a confirmation reply in the same thread; a time they suggest is checked against her calendar (and if she's busy, new times are drafted); a decline or anything unclear comes back to her. Once she approves the confirmation, Lunga adds the event to her calendar with a Google Meet link and sends the invite (this needs the calendar permission granted with "Allow sending"; without it she gets an "Add to calendar" link). No reply after four days: a follow-up is drafted. Every email waits in Approvals.

Not yet: Gmail and Calendar push notifications (instant updates instead of every 2 minutes). They need the deployed HTTPS URL
and a Google Cloud Pub/Sub topic, so they come once Lunga is deployed.

## Layout

```
apps/web         Next.js dashboard and API routes
apps/worker      Background worker: Gmail and Calendar sync, email sorting, reply drafts, reminders, morning brief
packages/db      Schema, migrations, row-level security, withUser()
packages/core    Token encryption, permission rules
packages/sync    Gmail, Calendar and people sync
packages/ai      Claude client, triage, promises, memory, reply drafts, chat agent and tools, approvals, reminders, morning brief
docs/            Deploy guide, Google verification, first-user runbook, demo guide, AI providers, free launch
deploy/          Docker Compose database init
```

## Run it locally

You need Node 22, pnpm 10 and Postgres 16 with the pgvector extension.

1. Install: `pnpm install`
2. Create a database and the restricted app role:
   ```sql
   CREATE DATABASE aide;
   CREATE ROLE aide_app LOGIN PASSWORD 'change-me';
   ```
3. Copy `.env.example` to `apps/web/.env.local` and fill it in (see "Google setup" below).
   For email sorting, drafts and chat, add `ANTHROPIC_API_KEY` (a Claude API key from platform.claude.com),
   or another AI service: see `docs/ai-providers.md`.
4. Apply migrations: `DATABASE_URL=postgres://... pnpm db:migrate`
5. Start the web app: `pnpm dev`, then open http://localhost:3000
6. In a second terminal, start the worker: `pnpm --filter @aide/worker dev`
   (or `pnpm --filter @aide/worker once` for a single sync pass)

### Demo mode

To show Lunga to someone without a Google account, add `DEMO_MODE=1` to `apps/web/.env.local` and press
**See the demo** on the sign-in page. It loads sample data and nothing is really sent. See `docs/demo.md`.

## Google setup (one time)

1. In Google Cloud console, create a project.
2. Enable the **Gmail API** and the **Google Calendar API**.
3. OAuth consent screen: type External, publishing status Testing. Add yourself (and up to 100 people) as test users.
   Add the scopes `gmail.readonly`, `calendar.readonly` and `gmail.send`.
4. Credentials → Create credentials → OAuth client ID → Web application.
   Authorised redirect URI: `http://localhost:3000/api/auth/google/callback` (and your production URL later).
5. Put the client ID and secret in `apps/web/.env.local`.

Before more than 100 people can connect Gmail, Google requires app verification and a security assessment
for restricted scopes. Checklist: `docs/google-verification.md`. Until then, access expires every 7 days for test users.

## Tests

```
pnpm typecheck
pnpm test        # database tests run when TEST_DATABASE_URL and TEST_DATABASE_APP_URL are set
```

Database tests wipe the database they are given. Point them at a throwaway database such as `aide_test`.

Quality evals (real API calls): `pnpm --filter @aide/ai eval` or `... eval triage` / `... eval drafts --runs 3`.

## Deploy

On a budget? `docs/free-launch.md` runs Lunga for free (Neon + Render + a free timer, no card needed).

`docker compose up -d --build` after filling in `.env`. Full guide, monitoring and backups: `docs/deploy.md`.

## Security notes

- The app reads user data only through `withUser()` on the restricted `aide_app` connection, so row-level security applies to every query.
- The owner connection (`DATABASE_URL`) is used only for migrations and sign-in.
- OAuth tokens are encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) and never sent to the browser.
- Email content is untrusted: it is fenced and neutralised in every prompt, the model can only draft (never send), and every email needs her approval.
- Security headers (CSP, frame-ancestors none, HSTS) are set in `apps/web/next.config.ts`.
