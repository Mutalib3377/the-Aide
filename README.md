# Aide

An AI executive assistant: email, calendar, promises and approvals in one dashboard.
See `docs/README.md` for the full project documentation.

## Status: Phase 1, Sprint 2 done (sync)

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

Next: Sprint 3 sorts email into Urgent / Handled / FYI with a reason, and finds promises in email.

Not yet: Gmail and Calendar push notifications (instant updates instead of every 2 minutes). They need a public HTTPS URL
and a Google Cloud Pub/Sub topic, so they come with the first deployment.

## Layout

```
apps/web         Next.js dashboard and API routes
apps/worker      Background worker: Gmail and Calendar sync
packages/db      Schema, migrations, row-level security, withUser()
packages/core    Token encryption, permission rules
packages/sync    Gmail, Calendar and people sync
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
