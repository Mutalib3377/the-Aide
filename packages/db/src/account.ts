import { eq, getTableColumns } from "drizzle-orm";
import { withUser, type Db } from "./client";
import * as s from "./schema";

/**
 * Everything Lunga holds about one user, as plain JSON, read through row-level security.
 * Left out: OAuth tokens (secrets, useless outside Lunga) and memory vectors (numbers derived from the text, which is included).
 */
export async function exportAccount(appDb: Db, userId: string) {
  return withUser(appDb, userId, async (tx) => {
    const [user] = await tx.select().from(s.users).where(eq(s.users.id, userId));
    const { accessTokenEnc: _a, refreshTokenEnc: _r, ...connCols } = getTableColumns(s.connections);
    const { embedding: _e, ...memoryCols } = getTableColumns(s.memoryChunks);
    return {
      exportedAt: new Date().toISOString(),
      user,
      connections: await tx.select(connCols).from(s.connections),
      people: await tx.select().from(s.people),
      organisations: await tx.select().from(s.organisations),
      messages: await tx.select().from(s.messages),
      events: await tx.select().from(s.events),
      promises: await tx.select().from(s.promises),
      approvals: await tx.select().from(s.approvals),
      reminders: await tx.select().from(s.reminders),
      briefs: await tx.select().from(s.briefs),
      conversations: await tx.select().from(s.conversations),
      chatMessages: await tx.select().from(s.chatMessages),
      memory: await tx.select(memoryCols).from(s.memoryChunks),
      notes: await tx.select().from(s.notes),
      rules: await tx.select().from(s.rules),
      meetings: await tx.select().from(s.meetings),
      routines: await tx.select().from(s.routines),
      bills: await tx.select().from(s.bills),
      importantDates: await tx.select().from(s.importantDates),
      trips: await tx.select().from(s.trips),
      tripItems: await tx.select().from(s.tripItems),
      deliveries: await tx.select().from(s.deliveries),
      snaps: await tx.select().from(s.snaps),
      meetingRequests: await tx.select().from(s.meetingRequests),
      weeklyReviews: await tx.select().from(s.weeklyReviews),
      routineLogs: await tx.select().from(s.routineLogs),
      activity: await tx.select().from(s.actionsLog),
    };
  });
}

/** Deletes the user and, through ON DELETE CASCADE, every row that belongs to them. Runs as the user (RLS). */
export async function deleteAccount(appDb: Db, userId: string): Promise<boolean> {
  const gone = await withUser(appDb, userId, (tx) => tx.delete(s.users).where(eq(s.users.id, userId)).returning({ id: s.users.id }));
  return gone.length === 1;
}
