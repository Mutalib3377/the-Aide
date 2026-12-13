# Launching for (almost) nothing

What you need: the domain you already have, a free server, a Google Cloud project (free) and an AI key.

| Piece | Free option | The catch |
|---|---|---|
| Server (web app, worker, database) | **Oracle Cloud Always Free**: an Arm server with up to 4 cores and 24 GB memory | Sign-up asks for a card to check who you are (no charge on the free tier). Popular regions sometimes say "out of capacity": try again later or another zone |
| HTTPS certificate | Caddy (included) gets one free from Let's Encrypt | None |
| Google sign-in and Gmail | Google Cloud, unverified "Testing" mode | Up to 100 users you add by email, a warning screen at sign-in, and they reconnect Google once a week (see `google-verification.md`) |
| AI | See below | Free tiers are small, and some train on what you send |
| Note-taker that joins calls (Recall.ai) | Leave it off | Paid per hour. Everything else works without it; "Record in the room" still works |
| Vector memory (Voyage) | Leave it off | Memory search uses keywords instead |

## The AI, honestly

There's no AI service that is free, private and big enough for many users. Pick based on who you're launching to:

- **Just you, or a demo:** any free tier is fine. Demo mode needs no AI for most pages.
- **A few real users (an invite-only beta):** use a free tier that doesn't train on your data, if you can find one
  (check its terms; Groq says it doesn't train on customer data, but its free tier has small daily limits).
  When the limit runs out, Aide waits and catches up later.
- **More users:** use a cheap paid model on a service that doesn't train on your data. Set a monthly spend cap in the
  service's billing page. Startup credit programs (Anthropic, Google for Startups, xAI) can cover this for a while: apply early.

Read `ai-providers.md` before choosing: it explains the Gmail data rules that make "free but trains on your data"
the wrong choice for real users' email.

## Steps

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
   Aide's worker runs all day, which usually counts, but check your email from Oracle. Upgrading the account to
   "Pay As You Go" stops reclaiming; you still pay nothing while you stay within the free limits.

## When money comes in

Switch the AI to Claude (`ai-providers.md`, two lines), turn on the note-taker and Voyage if you want them, and start
Google verification (`google-verification.md`) so you can go past 100 users.
