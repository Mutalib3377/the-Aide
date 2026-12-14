import { z } from "zod";
import { hostname } from "node:os";
import { parseKey } from "@aide/core";
import { createDb } from "@aide/db";
import { aiConfigFromEnv, createLlm, createRecallClient, createVoyageEmbedder, createWorkerPass, RECALL_REGIONS } from "@aide/ai";

/**
 * Background worker. Every TICK_SECONDS it finds Google connections that are due
 * (never synced, "Sync now" pressed, or not synced for SYNC_EVERY_MINUTES) and syncs them.
 * Several workers can run at once: each connection is claimed before it is synced.
 * After syncing, it sorts new email with Claude (triage, promises, memory) and drafts
 * replies to urgent and waiting email for her approval, when an AI provider is set up (docs/ai-providers.md).
 * About once a minute it also plans and shows reminders (promises, follow-ups, keep in touch) and writes
 * each user's morning brief once her brief time has passed (emailed to herself only if she turned that on).
 * It also applies her meeting rules (which calls the note-taker should join) and writes minutes for
 * meetings with a new transcript, saving action items as promises and drafting a recap for approval.
 * With RECALL_API_KEY set, it books the Recall.ai note-taker for meetings marked "take notes", cancels it
 * when plans change, and collects the transcript after the call (all by polling: no public URL needed).
 * Nothing is ever sent to anyone else from here: sending happens only when she approves in the dashboard. VOYAGE_API_KEY is optional and adds vector memory search.
 * `--once` runs a single pass and exits (handy locally and for cron-style hosting).
 */
const env = z
  .object({
    DATABASE_URL: z.string().url(),
    DATABASE_APP_URL: z.string().url(),
    TOKEN_ENCRYPTION_KEY: z.string().min(1),
    GOOGLE_CLIENT_ID: z.string().min(1),
    GOOGLE_CLIENT_SECRET: z.string().min(1),
    TICK_SECONDS: z.coerce.number().int().positive().default(15),
    SYNC_EVERY_MINUTES: z.coerce.number().int().positive().default(2),
    SYNC_CONCURRENCY: z.coerce.number().int().positive().default(3),
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    AI_PROVIDER: z.string().optional(),
    AI_API_KEY: z.string().optional(),
    AI_MODEL: z.string().optional(),
    AI_MODEL_FAST: z.string().optional(),
    AI_BASE_URL: z.string().optional(),
    AI_MAX_OUTPUT_TOKENS: z.string().optional(),
    VOYAGE_API_KEY: z.string().min(1).optional(),
    ALERT_WEBHOOK_URL: z.string().url().optional(),
    RECALL_API_KEY: z.string().min(1).optional(),
    RECALL_REGION: z.enum(RECALL_REGIONS).default("us-east-1"),
  })
  .parse(process.env);

const system = createDb(env.DATABASE_URL, { max: 2 });
const app = createDb(env.DATABASE_APP_URL, { max: 10 });
const deps = {
  appDb: app.db,
  systemDb: system.db,
  key: parseKey(env.TOKEN_ENCRYPTION_KEY),
  clientId: env.GOOGLE_CLIENT_ID,
  clientSecret: env.GOOGLE_CLIENT_SECRET,
};

const ai = aiConfigFromEnv(process.env);
const thinkDeps = ai
  ? {
      appDb: app.db,
      systemDb: system.db,
      llm: createLlm(ai),
      ...(env.VOYAGE_API_KEY ? { embed: createVoyageEmbedder(env.VOYAGE_API_KEY) } : {}),
    }
  : null;

const recall = env.RECALL_API_KEY ? createRecallClient({ apiKey: env.RECALL_API_KEY, region: env.RECALL_REGION }) : null;

const pass = createWorkerPass({
  systemDb: system.db,
  appDb: app.db,
  google: { key: deps.key, clientId: deps.clientId, clientSecret: deps.clientSecret },
  ...(thinkDeps ? { llm: thinkDeps.llm, ...(thinkDeps.embed ? { embed: thinkDeps.embed } : {}) } : {}),
  recall,
  syncEveryMinutes: env.SYNC_EVERY_MINUTES,
  syncConcurrency: env.SYNC_CONCURRENCY,
  workerId: `${hostname()}:${process.pid}`,
  alertWebhookUrl: env.ALERT_WEBHOOK_URL,
});
const log = pass.log;

let stopping = false;
let wake: () => void = () => {};
async function main() {
  log("worker started", { tick: env.TICK_SECONDS, every: env.SYNC_EVERY_MINUTES, ai: ai ? `${ai.label}${ai.provider === "claude" ? "" : ` (${ai.model})`}${thinkDeps?.embed ? ", with vector memory" : ""}` : "off (see docs/ai-providers.md)", noteTaker: recall ? `on (${env.RECALL_REGION})` : "off (set RECALL_API_KEY)" });
  if (process.argv.includes("--once")) {
    await pass.tick().catch(() => {});
  } else {
    while (!stopping) {
      await pass.tick().catch(() => {}); // already reported and recorded in the heartbeat
      await new Promise<void>((r) => {
        wake = r;
        setTimeout(r, env.TICK_SECONDS * 1000);
      });
    }
  }
  await pass.stop();
  await Promise.all([system.close(), app.close()]);
  log("worker stopped");
}

for (const sig of ["SIGINT", "SIGTERM"] as const)
  process.on(sig, () => {
    stopping = true;
    wake(); // don't wait out the sleep: hosts kill the process a few seconds after asking it to stop
  });
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
