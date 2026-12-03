# Deploying Aide

Aide is three processes sharing one Postgres database:

| Process | Command | Notes |
|---|---|---|
| Web app | `pnpm --filter @aide/web start` | Port 3000. Put HTTPS in front of it. |
| Worker | `pnpm --filter @aide/worker start` | Syncs mail and calendar, sorts, drafts, reminds and writes briefs. Safe to run more than one. |
| Migrations | `pnpm db:migrate` | Run before starting a new version. Uses the owner role. |

One Docker image (`Dockerfile`) runs all three; the command picks which.

## Option A: one server with Docker Compose (simplest)

Good for the first users. Any small VM works (2 vCPU, 4 GB RAM).

1. Install Docker, clone the repo, then `cp .env.example .env` and fill it in:
   - `POSTGRES_PASSWORD`, `AIDE_APP_PASSWORD`: long random strings (`openssl rand -base64 24`). Compose builds the database URLs from these.
   - `APP_URL`: your public HTTPS address, e.g. `https://aide.example.com`
   - `SESSION_SECRET` (`openssl rand -base64 48`) and `TOKEN_ENCRYPTION_KEY` (`openssl rand -base64 32`).
     **Back up `TOKEN_ENCRYPTION_KEY` somewhere safe.** Without it, stored Google tokens can't be decrypted and everyone must reconnect.
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ANTHROPIC_API_KEY`, and optionally `VOYAGE_API_KEY`, `ALERT_WEBHOOK_URL`.
   - `LEGAL_NAME`, `CONTACT_EMAIL` for the privacy policy and terms.
2. `docker compose up -d --build`. This starts Postgres, runs the migrations, then starts the web app and the worker.
3. HTTPS: the simplest is [Caddy](https://caddyserver.com) on the same machine with a two-line Caddyfile:
   ```
   aide.example.com {
     reverse_proxy localhost:3000
   }
   ```
4. In Google Cloud console, add `https://aide.example.com/api/auth/google/callback` as an authorised redirect URI.
5. Check `https://aide.example.com/api/health?strict=1` returns 200.

Updating: `git pull && docker compose up -d --build` (migrations run first, automatically).

## Option B: a managed platform

Any host that runs a Docker image works (Render, Railway, Fly.io, Google Cloud Run plus a separate worker, AWS ECS):

- A managed **Postgres 16 with the pgvector extension** (Neon, Supabase, RDS, Cloud SQL all offer it).
  Create the restricted role once: `CREATE ROLE aide_app LOGIN PASSWORD '...';`
- Set `DATABASE_URL` (owner role) and `DATABASE_APP_URL` (`aide_app` role) plus the variables above.
- Three services from the same image: web (default command), worker (`pnpm --filter @aide/worker start`, no public port, keep it always on),
  and a release/pre-deploy step running `pnpm db:migrate`.
- Health check path: `/api/health`.

The worker must stay running. Serverless "scale to zero" hosting is fine for the web app but not for the worker.

## Monitoring

- **Uptime**: point a free uptime monitor (UptimeRobot, Better Stack) at `/api/health?strict=1`. It returns 503 if the database is
  down or no worker has checked in for 5 minutes. The response contains no user data.
- **Errors**: set `ALERT_WEBHOOK_URL` to a Slack or Discord incoming webhook. Crashes in sync, sorting, reminders, chat and any page or
  action error are posted there (at most once per place every 10 minutes; email addresses masked, no email content).
- **Logs**: both processes log one JSON object per line to stdout. `docker compose logs -f worker` or your platform's log viewer.
- Settings shows users whether background updates are running.

## Backups

- Turn on daily automated backups with at least 7 days retention (managed Postgres does this; on a VM, a nightly `pg_dump` to object storage).
- The privacy policy says deleted data leaves backups within 30 days. Keep retention at 30 days or less, or update the policy.
- Test a restore once before onboarding real users.

## Security checklist before real users

- [ ] HTTPS only; `APP_URL` starts with `https://`
- [ ] Secrets set as platform secrets, not committed. `.env` is gitignored.
- [ ] Database not reachable from the internet (private network or IP allow list)
- [ ] `aide_app` has its own password, different from the owner's
- [ ] `TOKEN_ENCRYPTION_KEY` backed up offline
- [ ] Uptime monitor and error webhook working (stop the worker for 6 minutes and check you get alerted)
- [ ] Backups on and a restore tested
