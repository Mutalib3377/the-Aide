# Demo mode

Demo mode lets you show Lunga to someone without a Google account. It fills the app with sample data for
Amaka Obi, a made-up executive at a made-up firm in Lagos, and switches off everything that would reach the
outside world.

## What changes in demo mode

- The sign-in page shows a **See the demo** button instead of "Continue with Google".
- Pressing it loads fresh sample data (about 3 seconds) and signs you in as Amaka.
- Approving a draft marks it as sent, but **no email leaves Lunga**. Booking a meeting gives a calendar link
  instead of writing to a real calendar.
- Syncing, disconnecting Google and deleting the account are switched off.
- A green strip at the top says it's a demo. **Start over** puts all the sample data back.

## Run it

1. Add this line to `apps/web/.env.local`:
   ```
   DEMO_MODE=1
   ```
   The Google settings can stay empty. You still need `DATABASE_URL`, `DATABASE_APP_URL`, `SESSION_SECRET`
   and `TOKEN_ENCRYPTION_KEY`.
2. `pnpm install`, then `pnpm db:migrate`.
3. `pnpm dev` and open http://localhost:3000.
4. Press **See the demo**.

You don't need the worker. Ask Lunga (chat) and Memory answer live, so they need `ANTHROPIC_API_KEY`;
every other page works without it.

To reload the sample data from a terminal instead: `pnpm demo:seed`.

To show it to someone who isn't next to you, deploy it (see `deploy.md`) with `DEMO_MODE=1` on a separate
copy. Don't turn demo mode on for a copy that real people use.

## A 10-minute walkthrough

The dates in the sample data are set relative to today, so the story always looks current.

1. **Overview.** A greeting for Amaka, then meetings today, drafts waiting, people waiting on her. Point at the
   morning brief ("Chidi needs your budget sign-off by 17:00") and the reminders (a bill due tomorrow, a
   friend she hasn't spoken to in weeks).
2. **Inbox.** Emails already sorted: what needs her, what's waiting on others, newsletters out of the way.
3. **Approvals.** Five replies Lunga drafted in her voice. Open the reply to Daniel, change a word, press
   **Send**. It's marked as sent and the count goes down. Nothing really leaves.
4. **Meetings.** Open "Northwind Logistics: partnership kick-off": summary, who promised what, decisions,
   open questions and a recap email ready to review. Mention **Record in the room** for in-person meetings.
5. **Promises.** Everything she said she'd do (and what others owe her), pulled from emails and meetings.
6. **Arrange.** One meeting waiting for a reply, one booked, one that needs her. Lunga offers three free times,
   reads the reply and books it.
7. **Trips.** The London trip next week: flight, hotel and a dinner, all from emails.
8. **Bills, Deliveries, Dates, Routines.** Quick tour: Mum's birthday in 6 days, a passport that expires in
   4 months, a parcel with a problem, a reading habit.
9. **Weekly review.** The "Read it" link on the Overview.
10. **Ask Lunga** (needs the API key). Try "What do I owe Femi?" or "Draft a reply to Tolu saying Thursday works".
11. Press **Start over** when you're done, ready for the next person.
