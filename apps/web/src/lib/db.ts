import "server-only";
import { createDb, type Db } from "@aide/db";
import { env } from "./env";

/**
 * Two connections:
 *  - appDb: restricted role, row-level security. Use with withUser() for all user data.
 *  - systemDb: owner role. Only for sign-in lookups and system jobs.
 */
const g = globalThis as unknown as { __aideApp?: Db; __aideSystem?: Db };

export function appDb(): Db {
  return (g.__aideApp ??= createDb(env().DATABASE_APP_URL).db);
}
export function systemDb(): Db {
  return (g.__aideSystem ??= createDb(env().DATABASE_URL, { max: 2 }).db);
}
