import "server-only";
import { z } from "zod";

/** Demo mode needs no Google app: these get placeholders so the rest of the code doesn't change. */
const demo = ["1", "true", "yes"].includes(String(process.env.DEMO_MODE ?? "").toLowerCase());
const google = demo ? z.string().min(1).default("demo") : z.string().min(1);

const schema = z.object({
  /** Runs Lunga on mock data for showing it: sign in with one click, nothing is sent to Google. */
  DEMO_MODE: z.string().optional().transform(() => demo),
  DATABASE_URL: z.string().url(),
  DATABASE_APP_URL: z.string().url(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  GOOGLE_CLIENT_ID: google,
  GOOGLE_CLIENT_SECRET: google,
  /** Which AI runs Lunga (see docs/ai-providers.md). Without any, AI features explain how to turn them on. */
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  AI_PROVIDER: z.string().optional(),
  AI_API_KEY: z.string().optional(),
  AI_MODEL: z.string().optional(),
  AI_MODEL_FAST: z.string().optional(),
  AI_BASE_URL: z.string().optional(),
  AI_MAX_OUTPUT_TOKENS: z.string().optional(),
  VOYAGE_API_KEY: z.string().min(1).optional(),
  /** Free hosting: the secret an outside timer sends to /api/cron/tick to run the background work. */
  CRON_SECRET: z.preprocess((v) => (v === "" ? undefined : v), z.string().min(24, "CRON_SECRET must be at least 24 characters").optional()),
  /** Optional Slack/Discord-style incoming webhook for error alerts. */
  ALERT_WEBHOOK_URL: z.string().url().optional(),
  /** Shown on the privacy policy and terms: who runs this service and how to reach them. */
  LEGAL_NAME: z.string().min(1).optional(),
  CONTACT_EMAIL: z.string().email().optional(),
});

export type Env = z.infer<typeof schema>;
let cached: Env | undefined;

/** Read lazily so `next build` works without secrets. Throws a clear message when one is missing. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Environment is not configured: ${missing}. Copy .env.example to apps/web/.env.local.`);
  }
  cached = parsed.data;
  return cached;
}

/** True when Lunga runs on mock data (DEMO_MODE=1). Safe to call where secrets may be missing. */
export const isDemo = () => demo;
