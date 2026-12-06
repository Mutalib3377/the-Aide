import "server-only";
import { parseKey } from "@aide/core";
import type { SendDeps } from "@aide/sync";
import { appDb } from "./db";
import { env } from "./env";

/** What sending email and adding calendar events needs. In demo mode nothing reaches Google. */
export function sendDeps(): SendDeps {
  const e = env();
  return { appDb: appDb(), key: parseKey(e.TOKEN_ENCRYPTION_KEY), clientId: e.GOOGLE_CLIENT_ID, clientSecret: e.GOOGLE_CLIENT_SECRET, demo: e.DEMO_MODE };
}
