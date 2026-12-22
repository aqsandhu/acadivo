/**
 * @file src/modules/auth/2fa.service.ts
 * @description Optional TOTP two-factor authentication (RFC 6238, Google Authenticator /
 * Microsoft Authenticator compatible). Secrets are encrypted at rest; recovery codes are
 * stored as SHA-256 hashes and are single use.
 */

import crypto from "crypto";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { encrypt, decrypt, sha256, safeEqual } from "../../utils/crypto";

// speakeasy / qrcode ship without type declarations; describe the parts we use.
interface SpeakeasyLike {
  generateSecret(opts: { name: string; issuer?: string; length?: number }): { base32: string; otpauth_url?: string };
  otpauthURL(opts: { secret: string; label: string; issuer?: string; encoding?: string }): string;
  totp: {
    (opts: { secret: string; encoding: string; time?: number }): string;
    verify(opts: { secret: string; encoding: string; token: string; window?: number; time?: number }): boolean;
  };
}
interface QrCodeLike {
  toDataURL(text: string): Promise<string>;
}
// eslint-disable-next-line @typescript-eslint/no-var-requires
const speakeasy: SpeakeasyLike = require("speakeasy");
// eslint-disable-next-line @typescript-eslint/no-var-requires
const QRCode: QrCodeLike = require("qrcode");

export const ISSUER = "Acadivo";
const BACKUP_CODE_COUNT = 8;

export function verifyTotp(base32Secret: string, code: string): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  return speakeasy.totp.verify({ secret: base32Secret, encoding: "base32", token: code, window: 1 });
}

/** For tests / tooling: current TOTP code for a secret. */
export function currentTotp(base32Secret: string): string {
  return speakeasy.totp({ secret: base32Secret, encoding: "base32" });
}

function generateBackupCodes(): string[] {
  return Array.from({ length: BACKUP_CODE_COUNT }, () => {
    const raw = crypto.randomBytes(5).toString("hex").toUpperCase(); // 10 hex chars
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });
}

function normalizeBackupCode(code: string): string {
  return code.replace(/[\s-]/g, "").toUpperCase();
}

function hashBackupCode(code: string): string {
  return sha256(`backup:${normalizeBackupCode(code)}`);
}

async function getUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  return user;
}

/** Step 1: create a pending secret and return the QR code. */
export async function setup(userId: string) {
  const user = await getUser(userId);
  if (user.twoFactorEnabled) {
    throw ApiError.conflict("Two-factor authentication is already enabled", "2FA_ALREADY_ENABLED");
  }
  const secret = speakeasy.generateSecret({ name: `${ISSUER} (${user.uniqueId})`, issuer: ISSUER, length: 20 });
  const otpauthUrl = speakeasy.otpauthURL({
    secret: secret.base32,
    label: `${ISSUER}:${user.uniqueId}`,
    issuer: ISSUER,
    encoding: "base32",
  });
  await prisma.user.update({ where: { id: userId }, data: { twoFactorTempSecret: encrypt(secret.base32) } });
  const qrCodeDataUrl = await QRCode.toDataURL(otpauthUrl);
  return { secret: secret.base32, otpauthUrl, qrCodeDataUrl };
}

/** Step 2: confirm with a code from the authenticator app; returns one-time recovery codes. */
export async function enable(userId: string, code: string) {
  const user = await getUser(userId);
  if (user.twoFactorEnabled) {
    throw ApiError.conflict("Two-factor authentication is already enabled", "2FA_ALREADY_ENABLED");
  }
  if (!user.twoFactorTempSecret) {
    throw ApiError.badRequest("Start two-factor setup first", "2FA_SETUP_REQUIRED");
  }
  const secret = decrypt(user.twoFactorTempSecret);
  if (!verifyTotp(secret, code)) throw ApiError.badRequest("Invalid authentication code", "2FA_INVALID_CODE");
  const backupCodes = generateBackupCodes();
  await prisma.user.update({
    where: { id: userId },
    data: {
      twoFactorEnabled: true,
      twoFactorSecret: encrypt(secret),
      twoFactorTempSecret: null,
      twoFactorBackupCodes: backupCodes.map(hashBackupCode),
    },
  });
  return { enabled: true, backupCodes };
}

/**
 * Check a login/disable code: a TOTP code or an unused recovery code (which is then burned).
 */
export async function checkCode(userId: string, code: string): Promise<{ ok: boolean; usedBackupCode: boolean }> {
  const user = await getUser(userId);
  if (!user.twoFactorEnabled || !user.twoFactorSecret) return { ok: false, usedBackupCode: false };
  const trimmed = code.trim();
  if (/^\d{6}$/.test(trimmed)) {
    return { ok: verifyTotp(decrypt(user.twoFactorSecret), trimmed), usedBackupCode: false };
  }
  const hashes = Array.isArray(user.twoFactorBackupCodes) ? (user.twoFactorBackupCodes as string[]) : [];
  const h = hashBackupCode(trimmed);
  const idx = hashes.findIndex((x) => typeof x === "string" && safeEqual(x, h));
  if (idx === -1) return { ok: false, usedBackupCode: false };
  const remaining = hashes.filter((_, i) => i !== idx);
  await prisma.user.update({ where: { id: userId }, data: { twoFactorBackupCodes: remaining } });
  return { ok: true, usedBackupCode: true };
}

export async function disable(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorTempSecret: null, twoFactorBackupCodes: [] },
  });
  return { enabled: false };
}

export async function regenerateBackupCodes(userId: string) {
  const backupCodes = generateBackupCodes();
  await prisma.user.update({ where: { id: userId }, data: { twoFactorBackupCodes: backupCodes.map(hashBackupCode) } });
  return { backupCodes };
}

export async function status(userId: string) {
  const user = await getUser(userId);
  const codes = Array.isArray(user.twoFactorBackupCodes) ? (user.twoFactorBackupCodes as unknown[]) : [];
  return { enabled: user.twoFactorEnabled, backupCodesRemaining: user.twoFactorEnabled ? codes.length : 0 };
}
