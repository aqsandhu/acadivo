/**
 * @file src/utils/crypto.ts
 * @description Field-level encryption helpers (AES-256-GCM) and keyed hashing for lookups.
 *
 * Key: ENCRYPTION_KEY env var (64 hex chars = 32 bytes, or any long passphrase, which is
 * stretched with SHA-256). In production a missing key is a fatal error; in dev/test a
 * deterministic development key is used so the app still runs.
 *
 * Ciphertext format: "enc:v1:<iv b64>:<tag b64>:<data b64>". Values without the prefix are
 * treated as legacy plaintext by decrypt() so older rows keep working.
 */

import crypto from "crypto";

const PREFIX = "enc:v1:";
let cachedKey: Buffer | null = null;

function getKey(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.ENCRYPTION_KEY;
  if (!raw) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("ENCRYPTION_KEY must be set in production");
    }
    cachedKey = crypto.createHash("sha256").update("acadivo-dev-encryption-key").digest();
    return cachedKey;
  }
  cachedKey = /^[0-9a-fA-F]{64}$/.test(raw)
    ? Buffer.from(raw, "hex")
    : crypto.createHash("sha256").update(raw).digest();
  return cachedKey;
}

/** Encrypt a UTF-8 string. Returns null/undefined unchanged. */
export function encrypt(plain: string): string;
export function encrypt(plain: string | null | undefined): string | null | undefined;
export function encrypt(plain: string | null | undefined): string | null | undefined {
  if (plain === null || plain === undefined) return plain;
  if (isEncrypted(plain)) return plain;
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getKey(), iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${PREFIX}${iv.toString("base64")}:${tag.toString("base64")}:${data.toString("base64")}`;
}

/** Decrypt a value produced by encrypt(). Legacy plaintext is returned as-is. */
export function decrypt(value: string): string;
export function decrypt(value: string | null | undefined): string | null | undefined;
export function decrypt(value: string | null | undefined): string | null | undefined {
  if (value === null || value === undefined) return value;
  if (!isEncrypted(value)) return value;
  const [ivB64, tagB64, dataB64] = value.slice(PREFIX.length).split(":");
  const decipher = crypto.createDecipheriv("aes-256-gcm", getKey(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}

export function isEncrypted(value: string | null | undefined): boolean {
  return typeof value === "string" && value.startsWith(PREFIX);
}

/** Deterministic keyed hash (HMAC-SHA256, hex) for searching encrypted values. */
export function hmacHash(value: string): string {
  return crypto.createHmac("sha256", getKey()).update(value).digest("hex");
}

/** Plain SHA-256 hex digest. */
export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return crypto.timingSafeEqual(ab, bb);
}

// ── Additional helpers (CORE) ────────────────────

/** Encrypt an optional column value: empty → null. */
export function encryptNullable(v: string | null | undefined): string | null {
  return v === null || v === undefined || v === "" ? null : encrypt(v);
}

/** Decrypt an optional column value; returns null when it cannot be decrypted. */
export function decryptNullable(v: string | null | undefined): string | null {
  if (v === null || v === undefined) return null;
  try {
    return decrypt(v);
  } catch {
    return null;
  }
}

/** Alias of hmacHash on a normalised value — equality lookups on encrypted fields. */
export function blindIndex(value: string): string {
  return hmacHash(value.trim().toLowerCase());
}

/** Mask for display: `35202-1234567-1` → `***********67-1`. */
export function maskSensitive(value: string | null | undefined, visible = 4): string | null {
  if (!value) return null;
  const s = String(value);
  return s.length <= visible ? "*".repeat(s.length) : "*".repeat(s.length - visible) + s.slice(-visible);
}

/** For tests: forget the cached key after changing ENCRYPTION_KEY. */
export function __resetKeyCache(): void {
  cachedKey = null;
}
