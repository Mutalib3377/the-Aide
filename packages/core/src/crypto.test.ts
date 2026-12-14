import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret, parseKey } from "./crypto";

const key = parseKey(randomBytes(32).toString("base64"));

describe("token encryption", () => {
  it("round-trips a secret", () => {
    const enc = encryptSecret("1//refresh-token-value", key);
    expect(enc.startsWith("v1:")).toBe(true);
    expect(enc).not.toContain("refresh-token-value");
    expect(decryptSecret(enc, key)).toBe("1//refresh-token-value");
  });
  it("uses a fresh IV each time", () => {
    expect(encryptSecret("same", key)).not.toBe(encryptSecret("same", key));
  });
  it("rejects a tampered value", () => {
    const enc = encryptSecret("secret", key);
    const parts = enc.split(":");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join(":"), key)).toThrow();
  });
  it("rejects the wrong key", () => {
    const enc = encryptSecret("secret", key);
    expect(() => decryptSecret(enc, parseKey(randomBytes(32).toString("base64")))).toThrow();
  });
  it("validates key length", () => {
    expect(() => parseKey(Buffer.from("short").toString("base64"))).toThrow(/32 bytes/);
    expect(() => parseKey(undefined)).toThrow(/not set/);
  });
  it("turns a long random string from a host into a stable 32-byte key", () => {
    const made = randomBytes(48).toString("base64");
    expect(parseKey(made)).toHaveLength(32);
    expect(parseKey(made).equals(parseKey(made))).toBe(true);
  });
});
