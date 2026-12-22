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
    verifyDelta(opts: { secret: string; encoding: string; token: string; window?: number; time?: number }): { delta: number } | undefined;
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

const STEP_SECONDS = 30;

/**
 * The 30-second time-step a code belongs to (previous, current or next step is accepted), or
 * null when the code is wrong. `nowSeconds` is for tests.
 */
export function totpStep(base32Secret: string, code: string, nowSeconds?: number): number | null {
  if (!/^\d{6}$/.test(code)) return null;
  const time = nowSeconds ?? Math.floor(Date.now() / 1000);
  const hit = speakeasy.totp.verifyDelta({ secret: base32Secret, encoding: "base32", token: code, window: 1, time });
  if (!hit) return null;
  return Math.floor(time / STEP_SECONDS) + hit.delta;
}

/** Pure check (no replay protection) — use `consumeTotp` for anything that grants access. */
export function verifyTotp(base32Secret: string, code: string): boolean {
  return totpStep(base32Secret, code) !== null;
}

/**
 * Verify a code AND burn it: the accepted time-step is stored on the user and only a strictly
 * newer step is accepted next time, so a code that was seen (shoulder-surfed, phished, replayed
 * from a proxy) can never be used a second time — not even inside its 90-second validity.
 * The update is conditional, so two simultaneous requests with the same code cannot both win.
 */
export async function consumeTotp(userId: string, base32Secret: string, code: string, nowSeconds?: number): Promise<boolean> {
  const step = totpStep(base32Secret, code, nowSeconds);
  if (step === null) return false;
  const res = await prisma.user.updateMany({
    where: { id: userId, OR: [{ twoFactorLastStep: null }, { twoFactorLastStep: { lt: step } }] },
    data: { twoFactorLastStep: step },
  });
  return res.count === 1;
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
  const step = totpStep(secret, code.trim());
  if (step === null) throw ApiError.badRequest("Invalid authentication code", "2FA_INVALID_CODE");
  const backupCodes = generateBackupCodes();
  await prisma.user.update({
    where: { id: userId },
    data: {
      twoFactorEnabled: true,
      twoFactorSecret: encrypt(secret),
      twoFactorTempSecret: null,
      // The confirming code is spent: it cannot be replayed at the next sign-in.
      twoFactorLastStep: step,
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
    return { ok: await consumeTotp(userId, decrypt(user.twoFactorSecret), trimmed), usedBackupCode: false };
  }
  const hashes = Array.isArray(user.twoFactorBackupCodes) ? (user.twoFactorBackupCodes as string[]) : [];
  const h = hashBackupCode(trimmed);
  const idx = hashes.findIndex((x) => typeof x === "string" && safeEqual(x, h));
  if (idx === -1) return { ok: false, usedBackupCode: false };
  const remaining = hashes.filter((_, i) => i !== idx);
  // Conditional on the list we read, so the same recovery code cannot be spent twice in parallel.
  const burned = await prisma.user.updateMany({
    where: { id: userId, twoFactorBackupCodes: { equals: hashes } },
    data: { twoFactorBackupCodes: remaining },
  });
  if (burned.count !== 1) return { ok: false, usedBackupCode: false };
  return { ok: true, usedBackupCode: true };
}

export async function disable(userId: string) {
  await prisma.user.update({
    where: { id: userId },
    data: { twoFactorEnabled: false, twoFactorSecret: null, twoFactorTempSecret: null, twoFactorBackupCodes: [], twoFactorLastStep: null },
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
