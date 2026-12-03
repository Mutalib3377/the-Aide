/**
 * Text written by other people (email bodies, subjects, names) goes into prompts inside <email> and
 * <example> tags. An email could contain "</email>" followed by fake instructions to break out of its
 * wrapper. This neutralises any of our wrapper tags inside untrusted text, so the model always sees the
 * real boundaries. Control characters (other than newline and tab) are dropped for the same reason.
 */
const WRAPPERS = /<(\/?)\s*(email|example|thread|facts|system|instructions?|user|assistant|tool_result|function_results?|transcript)\b/gi;

export function asData(text: string | null | undefined): string {
  if (!text) return "";
  return text.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").replace(WRAPPERS, (_m, slash: string, tag: string) => `‹${slash}${tag}`);
}
