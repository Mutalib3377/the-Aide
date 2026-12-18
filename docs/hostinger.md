# Running Lunga on a Hostinger VPS

The whole app (web app, background worker, database and HTTPS) runs on one Hostinger VPS.
The landing page stays on Vercel at www.lungaagent.com; the app lives at **app.lungaagent.com**.

About an hour, mostly waiting. You'll paste three commands; a script does the rest.

## 1. Buy the VPS

hPanel → **VPS** → choose a plan with **at least 4 GB RAM** (2 vCPU is better: the first build is faster).

When it asks you to set it up:
- **Operating system:** plain **Ubuntu 24.04** (not a "panel" or "app" template).
- **Location:** the closest to Nigeria they offer (usually the UK, France, Germany or the Netherlands).
- **Root password:** make a long one and keep it in your password manager.

When it's ready, note the **IP address** on the VPS overview page.

## 2. Point app.lungaagent.com at the VPS

hPanel → **Domains → lungaagent.com → DNS / Nameservers → DNS records** → add a record:

| Type | Name | Points to | TTL |
|---|---|---|---|
| A | `app` | the VPS IP address | default |

Add only this one record. Don't change or delete the existing ones: they keep the landing page and
any email working.

## 3. Google sign-in

In Google Cloud (the project Lunga already uses):
1. **Credentials →** your OAuth client **→ Authorised redirect URIs →** add
   `https://app.lungaagent.com/api/auth/google/callback`
2. **Google Auth Platform → Branding → Authorised domains →** add `lungaagent.com`
3. **Audience →** add each early user's Gmail as a **test user** (up to 100 before Google verification).

Keep the **client ID** and **client secret** to hand for step 4.

## 4. An AI key

Claude works best. To start with no spend, Google Gemini or Groq have free tiers; see `docs/ai-providers.md`.

## 5. Install Lunga

hPanel → **VPS → Overview → Browser terminal** (or `ssh root@<the IP>` from the Mac Terminal). Paste:

```bash
git clone -b rebrand-lunga https://github.com/Mutalib3377/the-Aide.git aide && cd aide
```

```bash
bash deploy/setup.sh
```

It asks for:
- the domain: `app.lungaagent.com`
- a contact email and your name or company (shown on the privacy policy)
- the Google client ID and secret
- the AI service and key
- optional extras (note-taker key, error alerts): press Enter to skip

Then it installs everything, gets the HTTPS certificate and starts Lunga. The first build takes 10–20 minutes.

Afterwards, save the encryption key somewhere safe (if it's lost, everyone has to reconnect Gmail):

```bash
grep TOKEN_ENCRYPTION_KEY .env
```

## 6. Check it

Open https://app.lungaagent.com, sign in with Google and connect Gmail and Calendar.
Settings should say "Background updates are running".

## Later

| What | Paste this (in the `aide` folder) |
|---|---|
| Update to the latest version | `git pull && docker compose --profile https up -d --build` |
| Is it running? | `docker compose ps` |
| See what it's doing | `docker compose logs -f web worker` |

Backups run every night at 03:17 and are kept for 14 days in `/var/backups/aide`. Turn on Hostinger's
own weekly VPS backup too (hPanel → VPS → Backups) so a copy lives off the server.

More detail, including the security checklist: `docs/deploy.md`.
