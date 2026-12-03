import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { schema, withUser, type User } from "@aide/db";
import { appDb } from "./db";
import { env } from "./env";
import { SESSION_COOKIE, verifySession } from "./session";

export async function currentUserId(): Promise<string | null> {
  const jar = await cookies();
  return verifySession(jar.get(SESSION_COOKIE)?.value, env().SESSION_SECRET);
}

/** For pages and actions that need a signed-in user. Redirects to /login otherwise. */
export async function requireUser(): Promise<User> {
  const id = await currentUserId();
  if (!id) redirect("/login");
  const [user] = await withUser(appDb(), id, (tx) => tx.select().from(schema.users).where(eq(schema.users.id, id)));
  if (!user) redirect("/login");
  return user;
}
