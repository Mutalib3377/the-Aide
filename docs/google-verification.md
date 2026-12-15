# Google OAuth verification

Until Google verifies the app, it stays in **Testing**: at most 100 named test users, an "unverified app" warning on sign-in,
and **Google expires refresh tokens after 7 days**, so test users must press "Reconnect Google" once a week.
Verification removes all three. Google's rules change: check the current requirements in the
[OAuth verification help](https://support.google.com/cloud/answer/13463073) before submitting.

## Scopes Lunga asks for

| Scope | Google's class | Why Lunga needs it (use this wording in the form) |
|---|---|---|
| `openid`, `email`, `profile` | basic | Sign in. |
| `gmail.readonly` | **restricted** | Sort the user's inbox, find promises and follow-ups, write the morning brief and draft replies. Lunga stores message text so it can do this continuously and search it for the user. |
| `gmail.send` | sensitive | Send replies the user has reviewed and approved on the Approvals page. Asked for separately ("Allow sending"), only when the user chooses. Never sends on its own. |
| `calendar.readonly` | sensitive | Show the day's schedule, prepare meeting notes in the brief and notice who the user meets with. |
| `calendar.events` | sensitive | Add a meeting to the user's calendar, with invites, after the user approves it (when Lunga has arranged a time over email). Asked for together with `gmail.send` ("Allow sending"). Never adds events on its own. |

`gmail.readonly` is restricted, and Lunga stores Gmail data on its servers, so Google also requires an annual
**CASA security assessment** by an approved lab. Start this early: it takes weeks and has a cost (tier and price depend on the lab).

## Before submitting

- [ ] Deployed on your own domain with HTTPS (see `docs/deploy.md`). Not `localhost`, not a platform subdomain if you can avoid it.
- [ ] Domain verified in [Google Search Console](https://search.google.com/search-console) by a project owner.
- [ ] `LEGAL_NAME` and `CONTACT_EMAIL` set, so `/privacy` and `/terms` show no `[company name]` gaps.
- [ ] Privacy policy reviewed by a lawyer. It must match what the app does. It already includes the Limited Use statement Google asks for.
- [ ] OAuth consent screen (Google Cloud console, Google Auth Platform → Branding):
  - App name **Lunga** (the same name the app shows), a 120×120 logo, support email
  - Home page: `https://<your-domain>/login` (it explains what Lunga does with Google data and links to the privacy policy)
  - Privacy policy: `https://<your-domain>/privacy`; Terms: `https://<your-domain>/terms`
  - Authorised domain: your domain
- [ ] Data access: add exactly the four scopes above, nothing more, each with the justification text from the table.
- [ ] Demo video (unlisted YouTube link), in English, showing:
  1. The sign-in page and the full Google consent screen, with the address bar visible (it shows the OAuth client ID)
  2. Each scope in use: the sorted Inbox and a promise (Gmail read), Today's schedule and brief (Calendar), "Allow sending", then approving
     and sending one draft from Approvals (Gmail send)
  3. Settings → Download my data and Delete my account
- [ ] Submit, then answer Google's emails quickly. They often ask for small changes to the video or the wording.

## Security assessment (CASA) prep

Things assessors usually ask about, and where Lunga stands:

| Area | Lunga |
|---|---|
| Encryption at rest of tokens | AES-256-GCM with a key outside the database (`TOKEN_ENCRYPTION_KEY`) |
| Data isolation | Postgres row-level security on every user table; the app connects as a restricted role (`aide_app`) |
| Encryption in transit | HTTPS everywhere, HSTS header in production |
| Web security headers | CSP, frame-ancestors none, nosniff, referrer policy (see `apps/web/next.config.ts`) |
| Session security | Signed, httpOnly, SameSite=Lax cookie; origin check on the chat API |
| Least privilege | Read-only scopes by default; send asked separately; no scopes beyond the four above |
| Deletion | Self-serve account deletion revokes Google access and deletes all rows (tested in `packages/db/src/rls.test.ts`) |
| Logging and alerting | JSON logs, error webhook alerts, health endpoint (see `docs/deploy.md`) |
| AI safety | Emails treated as data, wrapper tags neutralised, no send tool for the model, every email needs human approval (tests in `packages/ai/test/injection.test.ts`) |
| Dependencies | Lockfile committed; run `pnpm audit` before the assessment and fix anything high or critical |

Still to do for the assessment: a written incident response plan and an access-control policy for whoever runs production.
