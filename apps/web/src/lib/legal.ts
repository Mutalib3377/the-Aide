import "server-only";

/** Who runs this deployment. Set LEGAL_NAME and CONTACT_EMAIL before going live; the gaps show until then. */
export function legal() {
  return { name: process.env.LEGAL_NAME || "[company name]", email: process.env.CONTACT_EMAIL || "[contact email]", updated: "3 December 2026" };
}
