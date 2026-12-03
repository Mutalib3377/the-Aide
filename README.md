# Aide

An AI executive assistant: email, calendar, promises and approvals in one dashboard.
See `docs/README.md` for the full project documentation.

## Status: Phase 1, Sprint 1 (foundations)

Done in this sprint:
- Monorepo (pnpm): `apps/web` (Next.js 16), `packages/db` (Drizzle + Postgres), `packages/core` (encryption, permissions)
- Full database schema for Phase 1–3 with row-level security (each user only ever sees their own rows)
- Sign in with Google; connect Gmail and Calendar (read-only) with encrypted token storage
- Dashboard shell: Today, Inbox, Calendar, Promises, Activity log, Settings (daily rhythm, permission preset)
- Activity log for sign-in, connections and settings changes
- Tests: encryption, permissions, sessions, Google OAuth flow, time zones, row-level security

Next: Sprint 2 adds the worker that syncs Gmail and Calendar.

## Layout

```
apps/web         Next.js dashboard and API routes
packages/db      Schema, migrations, row-level security, withUser()
packages/core    Token encryption, permission rules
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
5. Start: `pnpm dev`, then open http://localhost:3000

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
