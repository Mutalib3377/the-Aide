/**
 * What Lunga may do on its own. Every tool that acts in the user's name asks
 * `decide()` first. Anything not listed falls back to "ask".
 */
export type Preset = "cautious" | "balanced" | "handsoff";
export type Decision = "run" | "ask" | "never";

export type ActionKind =
  | "read" // reading mail, calendar, memory
  | "draft" // creating a draft nobody sees yet
  | "send_email"
  | "reply_routine" // routine replies such as scheduling
  | "decline_cold_sales"
  | "file_receipt"
  | "calendar_accept"
  | "calendar_create"
  | "share_external"
  | "payment"
  | "sign_document"
  | "message_board_or_investor";

/** Always ask, whatever the preset. */
const ALWAYS_ASK: ReadonlySet<ActionKind> = new Set(["payment", "sign_document", "share_external", "message_board_or_investor"]);

const TABLE: Record<Preset, Partial<Record<ActionKind, Decision>>> = {
  cautious: { read: "run", draft: "run" },
  balanced: { read: "run", draft: "run", decline_cold_sales: "run", file_receipt: "run" },
  handsoff: { read: "run", draft: "run", decline_cold_sales: "run", file_receipt: "run", reply_routine: "run", calendar_accept: "run" },
};

export function decide(preset: Preset, action: ActionKind): Decision {
  if (ALWAYS_ASK.has(action)) return "ask";
  return TABLE[preset][action] ?? "ask";
}
