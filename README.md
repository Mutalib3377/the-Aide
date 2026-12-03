# Aide

An AI executive assistant: email, calendar, promises and approvals in one dashboard.
See `docs/README.md` for the full project documentation.

## Status: Phase 1, Sprint 3 done (think)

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

Next: Sprint 4 (act): chat with Aide, reply drafts, approvals and sending.

Not yet: Gmail and Calendar push notifications (instant updates instead of every 2 minutes). They need a public HTTPS URL
and a Google Cloud Pub/Sub topic, so they come with the first deployment.

## Layout

```
apps/web         Next.js dashboard and API routes
apps/worker      Background worker: Gmail and Calendar sync, then email sorting
packages/db      Schema, migrations, row-level security, withUser()
packages/core    Token encryption, permission rules
packages/sync    Gmail, Calendar and people sync
packages/ai      Claude client, email triage, promise extraction, memory
docs/            Documentation links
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
   For email sorting, add `ANTHROPIC_API_KEY` (a Claude API key from platform.claude.com).
4. Apply migrations: `DATABASE_URL=postgres://... pnpm db:migrate`
5. Start the web app: `pnpm dev`, then open http://localhost:3000
6. In a second terminal, start the worker: `pnpm --filter @aide/worker dev`
   (or `pnpm --filter @aide/worker once` for a single sync pass)

## Google setup (one time)

1. In Google Cloud console, create a project.
2. Enable the **Gmail API** and the **Google Calendar API**.
3. OAuth consent screen: type External, publishing status Testing. Add yourself (and up to 100 people) as test users.
   Add the scopes `gmail.readonly` and `calendar.readonly`.
4. Credentials → Create credentials → OAuth client ID → Web application.
   Authorised redirect URI: `http://localhost:3000/api/auth/google/callback` (and your production URL later).
5. Put the client ID and secret in `apps/web/.env.local`.

Before more than 100 people can connect Gmail, Google requires app verification and a security assessment
for restricted scopes. Start that process early (planned for Sprint 6).

## Tests

```
pnpm typecheck
pnpm test        # database tests run when TEST_DATABASE_URL and TEST_DATABASE_APP_URL are set
```

Database tests wipe the database they are given. Point them at a throwaway database such as `aide_test`.

## Security notes

- The app reads user data only through `withUser()` on the restricted `aide_app` connection, so row-level security applies to every query.
- The owner connection (`DATABASE_URL`) is used only for migrations and sign-in.
- OAuth tokens are encrypted with AES-256-GCM (`TOKEN_ENCRYPTION_KEY`) and never sent to the browser.
