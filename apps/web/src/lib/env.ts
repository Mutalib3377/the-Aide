import "server-only";
import { z } from "zod";

const schema = z.object({
  DATABASE_URL: z.string().url(),
  DATABASE_APP_URL: z.string().url(),
  APP_URL: z.string().url().default("http://localhost:3000"),
  SESSION_SECRET: z.string().min(32, "SESSION_SECRET must be at least 32 characters"),
  TOKEN_ENCRYPTION_KEY: z.string().min(1),
  GOOGLE_CLIENT_ID: z.string().min(1),
  GOOGLE_CLIENT_SECRET: z.string().min(1),
  /** Needed for chat. Without it the chat page explains how to turn it on. */
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  VOYAGE_API_KEY: z.string().min(1).optional(),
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
