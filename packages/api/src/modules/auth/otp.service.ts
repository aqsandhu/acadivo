/**
 * @file src/modules/auth/otp.service.ts
 * @description One-time codes stored in the OtpCode table.
 * - SMS OTP: 6 digits, HMAC-hashed (keyed, so a DB leak does not reveal codes), 5-minute
 *   expiry, max 5 attempts, 60-second resend cooldown, max 5 sends per hour per purpose.
 * - Email reset token: 32 random bytes (URL-safe), hashed, 30-minute expiry.
 * Issuing a new code invalidates earlier unconsumed codes of the same purpose.
 */

import crypto from "crypto";
import { OtpChannel, OtpPurpose } from "@prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { hmacHash, safeEqual } from "../../utils/crypto";

export const OTP_LENGTH = 6;
export const OTP_TTL_MS = 5 * 60 * 1000;
export const EMAIL_TOKEN_TTL_MS = 30 * 60 * 1000;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000;
export const OTP_MAX_PER_HOUR = 5;

function hashCode(userId: string, purpose: OtpPurpose, code: string): string {
  return hmacHash(`otp:${userId}:${purpose}:${code}`);
}

function generateNumericCode(): string {
  return String(crypto.randomInt(0, 10 ** OTP_LENGTH)).padStart(OTP_LENGTH, "0");
}

export class OtpCooldownError extends ApiError {
  public readonly retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(`Please wait ${retryAfterSeconds} seconds before requesting a new code`, 429, true, "OTP_COOLDOWN", { retryAfterSeconds });
    this.retryAfterSeconds = retryAfterSeconds;
    Object.setPrototypeOf(this, OtpCooldownError.prototype);
  }
}

/** Throws OtpCooldownError if a code was sent too recently / too often. */
export async function assertCanSend(userId: string, purpose: OtpPurpose) {
  const since = new Date(Date.now() - 3600 * 1000);
  const recent = await prisma.otpCode.findMany({
    where: { userId, purpose, createdAt: { gte: since } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true },
  });
  if (recent.length > 0) {
    const elapsed = Date.now() - recent[0].createdAt.getTime();
    if (elapsed < OTP_RESEND_COOLDOWN_MS) {
      throw new OtpCooldownError(Math.ceil((OTP_RESEND_COOLDOWN_MS - elapsed) / 1000));
    }
  }
  if (recent.length >= OTP_MAX_PER_HOUR) {
    const oldest = recent[recent.length - 1].createdAt.getTime();
    throw new OtpCooldownError(Math.max(1, Math.ceil((oldest + 3600 * 1000 - Date.now()) / 1000)));
  }
}

async function invalidateOpen(userId: string, purpose: OtpPurpose) {
  await prisma.otpCode.updateMany({
    where: { userId, purpose, consumedAt: null },
    data: { consumedAt: new Date() },
  });
}

/** Create an SMS OTP. Returns the plain code (to be sent, never stored). */
export async function issueSmsOtp(userId: string, purpose: OtpPurpose, destination: string) {
  await assertCanSend(userId, purpose);
  await invalidateOpen(userId, purpose);
  const code = generateNumericCode();
  const expiresAt = new Date(Date.now() + OTP_TTL_MS);
  await prisma.otpCode.create({
    data: {
      userId,
      purpose,
      channel: OtpChannel.SMS,
      codeHash: hashCode(userId, purpose, code),
      destination,
      maxAttempts: OTP_MAX_ATTEMPTS,
      expiresAt,
    },
  });
  return { code, expiresAt };
}

/** Create an email reset token. Returns the plain token for the link. */
export async function issueEmailToken(userId: string, purpose: OtpPurpose, destination: string) {
  await assertCanSend(userId, purpose);
  await invalidateOpen(userId, purpose);
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + EMAIL_TOKEN_TTL_MS);
  await prisma.otpCode.create({
    data: {
      userId,
      purpose,
      channel: OtpChannel.EMAIL,
      codeHash: hmacHash(`emailtoken:${token}`),
      destination,
      maxAttempts: 1,
      expiresAt,
    },
  });
  return { token, expiresAt };
}

const INVALID = () => ApiError.badRequest("Invalid or expired code", "OTP_INVALID");

/**
 * Verify (and consume) the latest SMS OTP for a user/purpose.
 * Wrong codes count against maxAttempts; after that the code is burned.
 */
export async function verifySmsOtp(userId: string, purpose: OtpPurpose, code: string): Promise<void> {
  const row = await prisma.otpCode.findFirst({
    where: { userId, purpose, channel: OtpChannel.SMS, consumedAt: null },
    orderBy: { createdAt: "desc" },
  });
  if (!row || row.expiresAt < new Date()) throw INVALID();
  // Claim one attempt atomically BEFORE comparing, so parallel guesses cannot exceed the limit
  // (the database re-checks `attempts < maxAttempts` under the row lock for every request).
  const claimed = await prisma.otpCode.updateMany({
    where: { id: row.id, consumedAt: null, attempts: { lt: row.maxAttempts } },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count === 0) {
    await prisma.otpCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
    throw ApiError.badRequest("Too many wrong attempts. Please request a new code.", "OTP_ATTEMPTS_EXCEEDED");
  }
  const ok = /^\d{6}$/.test(code) && safeEqual(row.codeHash, hashCode(userId, purpose, code));
  if (!ok) {
    const current = await prisma.otpCode.findUnique({ where: { id: row.id }, select: { attempts: true, maxAttempts: true } });
    if (current && current.attempts >= current.maxAttempts) {
      await prisma.otpCode.updateMany({ where: { id: row.id, consumedAt: null }, data: { consumedAt: new Date() } });
      throw ApiError.badRequest("Too many wrong attempts. Please request a new code.", "OTP_ATTEMPTS_EXCEEDED");
    }
    throw INVALID();
  }
  // Single use: conditional consume protects against double submission.
  const res = await prisma.otpCode.updateMany({
    where: { id: row.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (res.count === 0) throw INVALID();
}

/** Verify and consume an email reset token; returns the user id. */
/** True while an emailed link token is unused and unexpired (does not use it up). */
export async function isEmailTokenUsable(token: string, purpose: OtpPurpose): Promise<boolean> {
  const row = await prisma.otpCode.findFirst({
    where: { codeHash: hmacHash(`emailtoken:${token}`), purpose, channel: OtpChannel.EMAIL },
    select: { consumedAt: true, expiresAt: true },
  });
  return !!row && !row.consumedAt && row.expiresAt >= new Date();
}

export async function consumeEmailToken(token: string, purpose: OtpPurpose): Promise<string> {
  const row = await prisma.otpCode.findFirst({
    where: { codeHash: hmacHash(`emailtoken:${token}`), purpose, channel: OtpChannel.EMAIL },
  });
  if (!row || row.consumedAt || row.expiresAt < new Date()) {
    throw ApiError.badRequest("This reset link is invalid or has expired", "RESET_TOKEN_INVALID");
  }
  const res = await prisma.otpCode.updateMany({
    where: { id: row.id, consumedAt: null },
    data: { consumedAt: new Date() },
  });
  if (res.count === 0) throw ApiError.badRequest("This reset link is invalid or has expired", "RESET_TOKEN_INVALID");
  return row.userId;
}
