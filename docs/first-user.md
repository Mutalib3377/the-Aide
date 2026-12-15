# Onboarding the first real user

A checklist for the first person using Lunga with their real inbox, while the Google app is still in Testing.

## Before they sign in

- [ ] Deployed with HTTPS, health check green, error alerts reaching you (`docs/deploy.md`)
- [ ] `ANTHROPIC_API_KEY` set and evals run once (`pnpm --filter @aide/ai eval`) with passing scores. Read the report in `packages/ai/evals/out/`.
- [ ] Their Google address added as a **test user** (Google Auth Platform → Audience → Test users)
- [ ] Tell them, in writing:
  - Google will show an "unverified app" warning until verification is done. They'll click "Advanced", then "Go to Lunga".
  - In Testing, Google expires access every 7 days. Lunga shows "Google needs reconnecting" when that happens: one click fixes it.
  - Lunga never sends anything without their approval. Sorting and drafts can be wrong; they should tell you when they are.
  - How to delete everything (Settings → Your data).

## First session (do it together, about 20 minutes)

1. Sign in with Google, then "Connect Google". Leave every box ticked on the consent screen.
2. Wait for the first sync (a few minutes for 90 days of mail). Settings shows progress.
3. Set time zone, brief time and quiet hours in Settings.
4. Open Inbox: check the Urgent and Needs reply tabs make sense. Note any email in the wrong tab.
5. Open Promises: mark wrong ones "Dismiss" so you can see the misses later.
6. On People, set "Keep in touch" for two or three important contacts.
7. Optional: "Allow sending", then send one approved draft to yourself to see it end to end.

## First two weeks

- [ ] Check the error channel daily
- [ ] Ask them for 3 misfiled emails and 3 bad drafts per week, and add them as cases to `packages/ai/evals/*-cases.ts`
      (with made-up names). The eval then guards against those mistakes coming back.
- [ ] Watch Claude usage in the Claude Console against your budget
- [ ] Re-run the evals after any prompt change, before deploying
