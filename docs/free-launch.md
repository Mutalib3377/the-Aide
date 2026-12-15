# Launching for free

What you need: the domain you already have and four free accounts. **Option A** needs no bank card.
**Option B** is one free server, but Oracle only takes some cards.

## Option A: no card (Neon + Render + cron-job.org)

| Piece | Service | The catch |
|---|---|---|
| Database | **Neon** (free plan) | 1 GB, plenty for a beta. It pauses when nothing uses it and wakes in about a second |
| Web app | **Render** (free web service) | 512 MB memory and 5 GB of traffic a month. It sleeps after 15 minutes without visits, which the timer below prevents |
| Background work (sync, sorting, drafts, reminders, briefs) | The web app does it each time **cron-job.org** calls it, every 14 minutes | New email shows up within about 15 minutes instead of 2. If the timer stops, the site falls asleep and the next visit takes up to a minute |
| Google sign-in and Gmail | Google Cloud, "Testing" mode | Up to 100 users you add by email, a warning at sign-in, and they reconnect Google once a week |
| AI | See "The AI, honestly" below | Small daily limits on free tiers |

The note-taker that joins calls (Recall.ai) and vector memory (Voyage) stay off; everything else works.

### A1. Neon: the database (10 minutes)

1. Go to **neon.tech** and sign up with your Google or GitHub account (no card).
2. Create a project: name `aide`, region **AWS Europe Central 1 (Frankfurt)**.
3. Open **SQL Editor** and run this, with your own long password made of letters and numbers only (at least 20 characters):
   ```sql
   CREATE ROLE aide_app LOGIN PASSWORD 'PutYourOwnLongPasswordHere123';
   ```
   This is the restricted login the app uses for people's data.
4. Press **Connect** on the dashboard. Turn **Connection pooling off**, and copy the connection string.
   It looks like `postgresql://neondb_owner:abc123@ep-xxxx.eu-central-1.aws.neon.tech/neondb?sslmode=require`.
   - That is your **DATABASE_URL**.
   - Make a copy and replace `neondb_owner:abc123` with `aide_app:` and your password from step 3. That is your **DATABASE_APP_URL**.

### A2. Render: the web app (15 minutes, plus a few minutes of building)

1. Go to **render.com** and sign up with GitHub (no card). Allow Render to see the `the-Lunga` repository.
2. **New → Blueprint**, pick the repository. Render reads `render.yaml` and shows one free web service called `aide`.
3. Fill in the values it asks for:
   - **APP_URL**: `https://aide.yourdomain.com` (the address you'll use)
   - **DATABASE_URL** and **DATABASE_APP_URL**: from A1
   - **GOOGLE_CLIENT_ID** and **GOOGLE_CLIENT_SECRET**: from A4 (you can come back and add them)
   - **AI_PROVIDER**, **AI_API_KEY**, **AI_MODEL**: see `ai-providers.md` (leave empty to start without AI)
   - **CONTACT_EMAIL** and **LEGAL_NAME**: shown on the privacy page
4. Press **Apply**. The first build takes a few minutes. When it says **Live**, open the `.onrender.com` address it shows: you should see the sign-in page.
5. In the service's **Environment** tab, copy **TOKEN_ENCRYPTION_KEY** and **CRON_SECRET** into a safe place
   (a password manager or a private note). Without TOKEN_ENCRYPTION_KEY, everyone has to reconnect Google if you ever move.

Use only one free service in this Render account: the free plan covers one service running all month.

### A3. Your domain on Hostinger (5 minutes, then up to an hour to take effect)

1. In Render, open the `aide` service → **Settings → Custom Domains → Add**, enter `aide.yourdomain.com`.
   Render shows a **CNAME** target like `aide-xxxx.onrender.com`.
2. In Hostinger: **hPanel → Domains → your domain → DNS / Nameservers → DNS records**. Add a record:
   - Type **CNAME**, Name **aide**, Target the `….onrender.com` address from Render, TTL as suggested.
3. Back in Render, press **Verify**. Render gets the padlock (HTTPS) certificate by itself once the record works.

### A4. Google Cloud (20 minutes)

Follow "Google setup" in the README, with these addresses:
- Authorised redirect URI: `https://aide.yourdomain.com/api/auth/google/callback`
- Authorised domain: `yourdomain.com`
- Audience → add each person you invite as a **test user** (up to 100)

Put the client ID and secret into Render (**Environment** tab). Render restarts the app by itself.

### A5. cron-job.org: the timer (5 minutes)

1. Sign up at **cron-job.org** (free, no card).
2. **Create cronjob**:
   - URL: `https://aide.yourdomain.com/api/cron/tick`
   - Schedule: **Custom**, minutes `*/14` (every 14 minutes, so Render never reaches its 15-minute sleep)
   - **Advanced → Headers**: add `Authorization` with the value `Bearer ` followed by your CRON_SECRET from A2
3. Save, then press **Test run**. The answer should say `"ok":true`.

In Lunga, **Settings** should now say the background work is running.

### A6. Try it

Sign in with your own Google account first. Within 15 minutes your email and calendar appear. Then invite your first users
(add them as test users in Google Cloud first).

**If something's wrong:** Render → `aide` → **Logs** shows what the app is doing. Each timer call ends with a `round done` line.

### When the free limits run out

- **Neon** stops the database for the rest of the month if it uses more than its free compute hours. If that happens, in Neon set the
  compute size to the smallest (0.25) and the timer to every 20 minutes.
- **Render** traffic (5 GB) is plenty for a beta; pictures from Snap are the biggest use.

## The AI, honestly

There's no AI service that is free, private and big enough for many users. Pick based on who you're launching to:

- **Just you, or a demo:** any free tier is fine. Demo mode needs no AI for most pages.
- **A few real users (an invite-only beta):** use a free tier that doesn't train on your data, if you can find one
  (check its terms; Groq says it doesn't train on customer data, but its free tier has small daily limits).
  When the limit runs out, Lunga waits and catches up later.
- **More users:** use a cheap paid model on a service that doesn't train on your data. Set a monthly spend cap in the
  service's billing page. Startup credit programs (Anthropic, Google for Startups, xAI) can cover this for a while: apply early.

Read `ai-providers.md` before choosing: it explains the Gmail data rules that make "free but trains on your data"
the wrong choice for real users' email.

## Option B: one free server (Oracle Cloud), if a card works

1. **Oracle Cloud:** sign up at oracle.com/cloud/free. Your "home region" is permanent and the free server must live there,
   so pick one near your users (for Lagos: Johannesburg, London or Frankfurt).
2. **Create the server:** Compute → Instances → Create. Image: **Ubuntu 24.04**. Shape: **Ampere (VM.Standard.A1.Flex)**,
   2 cores and 12 GB memory (well inside the free limit). Add your SSH key. Note the public IP.
3. **Open the ports:** in the instance's subnet → Security List, add ingress rules for TCP **80** and **443** from `0.0.0.0/0`.
   Oracle's Ubuntu images also block ports inside the server; `deploy/setup.sh` doesn't know about that, so run this once on the server:
   ```bash
   sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT && sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT && sudo netfilter-persistent save
   ```
4. **Then follow `deploy.md` from Step 3** (point your domain at the IP, Google Cloud, install). When the setup script asks
   which AI service to use, give the one you chose. You can change it any time (`ai-providers.md`).
5. **Keep the server busy enough:** Oracle may reclaim Always Free servers that stay almost idle for a week.
   Lunga's worker runs all day, which usually counts, but check your email from Oracle. Upgrading the account to
   "Pay As You Go" stops reclaiming; you still pay nothing while you stay within the free limits.

## When money comes in

Switch the AI to Claude (`ai-providers.md`, two lines), turn on the note-taker and Voyage if you want them, and start
Google verification (`google-verification.md`) so you can go past 100 users.
