import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

/**
 * Encrypts OAuth tokens and other secrets before they are stored.
 * Format: "v1:<iv>:<tag>:<ciphertext>", each part base64url. AES-256-GCM.
 * The key is 32 random bytes, given base64-encoded (TOKEN_ENCRYPTION_KEY).
 */
const VERSION = "v1";

export function parseKey(base64Key: string | undefined): Buffer {
  if (!base64Key) throw new Error("TOKEN_ENCRYPTION_KEY is not set");
  const key = Buffer.from(base64Key, "base64");
  if (key.length === 32) return key;
  // A long random string made by a host (e.g. Render's "generate value") that isn't exactly 32 bytes: hash it to one.
  if (base64Key.length >= 40) return createHash("sha256").update(base64Key).digest();
  throw new Error("TOKEN_ENCRYPTION_KEY must be 32 bytes, base64-encoded (or a random string of at least 40 characters)");
}

export function encryptSecret(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), data.toString("base64url")].join(":");
}

export function decryptSecret(stored: string, key: Buffer): string {
  const [version, iv, tag, data] = stored.split(":");
  if (version !== VERSION || !iv || !tag || data === undefined) throw new Error("Unrecognised encrypted value");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}
