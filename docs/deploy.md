# Deploying Lunga

Lunga is three processes sharing one Postgres database:

| Process | Command | Notes |
|---|---|---|
| Web app | `pnpm --filter @aide/web start` | Port 3000. Put HTTPS in front of it. |
| Worker | `pnpm --filter @aide/worker start` | Syncs mail and calendar, sorts, drafts, reminds and writes briefs. Safe to run more than one. |
| Migrations | `pnpm db:migrate` | Run before starting a new version. Uses the owner role. |

One Docker image (`Dockerfile`) runs all three; the command picks which.

## Option A: your own server (recommended to start)

About an hour, mostly waiting. Cost: a domain (about $10–15 a year) and a small server (about $5–25 a month).
You'll copy and paste a few commands; `deploy/setup.sh` does the rest.

### Step 1. Buy a domain

Any registrar works: Cloudflare Registrar, Porkbun or Namecheap for `.com`, or a local registrar for `.ng` / `.com.ng`.
You'll use a subdomain for Lunga, e.g. `aide.yourcompany.com`. Use a domain you control: Google verification needs it.

### Step 2. Create the server

At Hetzner Cloud, DigitalOcean or similar, create a server with:
- **Ubuntu 24.04**, **2 vCPU and 4 GB RAM** (2 GB is too little for the first build)
- a region close to your users (for Lagos: London, Frankfurt or similar)
- your SSH key added (the provider shows you how; it's safer than a password)

Note the server's public IP address.

### Step 3. Point the domain at the server

In your registrar's DNS settings, add an **A record**: name `aide`, value = the server's IP.
On Cloudflare, set it to **DNS only** (grey cloud) so the server can get its own HTTPS certificate.
Check it from your computer after a few minutes: `ping aide.yourcompany.com` should show the server's IP.

### Step 4. Google Cloud

In the Google Cloud project you used for local testing (or a new one for production; see "Google setup" in the README):
1. Credentials → your OAuth client → add the authorised redirect URI `https://aide.yourcompany.com/api/auth/google/callback`
2. Google Auth Platform → Branding → add `yourcompany.com` under authorised domains
3. Audience → add each early user as a **test user** (up to 100 until verification; see `docs/google-verification.md`)

Keep the client ID and client secret handy.

### Step 5. Claude API key

At platform.claude.com, create an API key for Lunga. Set a monthly spend limit under billing so a surprise can't run up a bill.

### Step 5b. Recall.ai key (optional, for the note-taker)

The note-taker that joins calls and writes minutes is run by Recall.ai. Sign up at recall.ai, note which region your account is in (shown in the dashboard URL, e.g. `us-east-1`), and create an API key. The setup script asks for both; you can also add them to `.env` later as `RECALL_API_KEY` and `RECALL_REGION` and run `docker compose up -d`. Recall bills per hour of recording, so set a usage alert in their dashboard. Lunga only books a bot for meetings marked "Take notes" (her meeting rules decide, and she can override each one), and cancels it if the meeting is skipped, moved or deleted. No webhook setup is needed: the worker checks on bots itself.

### Step 6. Install Lunga

Connect to the server and run:

```bash
ssh root@aide.yourcompany.com
```

```bash
git clone https://github.com/Mutalib3377/the-Lunga.git aide && cd aide
```

(If the repository is private, GitHub asks for a username and a token: create a read-only fine-grained token for this repo.)

```bash
sudo bash deploy/setup.sh
```

It asks for the domain, a contact email and company name (for the privacy policy), the Google client ID and secret, the Claude key,
and an optional Slack/Discord webhook for error alerts. Then it installs Docker and a firewall, generates the other secrets,
builds and starts Lunga with HTTPS, and schedules nightly backups. At the end it prints the address.

**Then copy `TOKEN_ENCRYPTION_KEY` from `.env` into your password manager** (`grep TOKEN_ENCRYPTION_KEY .env`).

### Step 7. Check it

1. Open `https://aide.yourcompany.com`, sign in with Google, connect Gmail and Calendar.
2. Settings should say "Background updates are running" and show the first sync.
3. Add an uptime monitor for `https://aide.yourcompany.com/api/health?strict=1` (see Monitoring below).
4. Copy backups off the server (Backups below).

### Updating to a new version

```bash
cd aide && git pull && docker compose --profile https up -d --build
```

Migrations run automatically before the new version starts.

### Useful commands (on the server, in the `aide` folder)

| What | Command |
|---|---|
| Status | `docker compose ps` |
| Logs | `docker compose logs -f web worker` |
| Restart | `docker compose --profile https restart` |
| Back up now | `sudo bash deploy/backup.sh` |
| Change a setting | edit `.env`, then `docker compose --profile https up -d` |

Running locally without HTTPS: `docker compose up -d --build` serves http://localhost:3000.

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

- On your own server, `setup.sh` installs a nightly backup (`deploy/backup.sh`, 03:17, 14 days kept in `/var/backups/aide`).
  Copy them off the server too, e.g. the provider's snapshot/backup add-on, or `rclone` to object storage.
  Restore (replaces the current data):
  1. `docker compose stop web worker`
  2. `docker compose exec -T db psql -U postgres -c "DROP DATABASE aide WITH (FORCE)" -c "CREATE DATABASE aide"`
  3. `gunzip -c /var/backups/aide/aide-YYYYMMDD-HHMM.sql.gz | docker compose exec -T db psql -U postgres -d aide`
  4. `docker compose --profile https up -d`
- On managed Postgres, turn on daily automated backups with at least 7 days retention.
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
