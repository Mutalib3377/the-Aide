import { actionsLog } from "./schema";
import type { Tx } from "./client";

/** Writes one line to the activity log. Every action Lunga or the user takes goes through here. */
export async function logAction(
  tx: Tx,
  entry: { userId: string; actor: "aide" | "user" | "system"; action: string; summary: string; reason?: string; objectType?: string; objectId?: string },
) {
  await tx.insert(actionsLog).values(entry);
}
