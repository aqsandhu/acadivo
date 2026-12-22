/**
 * @file src/modules/auth/auth.service.ts
 * @description Identity: login (ID primary; email/phone accepted), account lockout, refresh
 * rotation, logout, first-login password setup via SMS OTP, forgot/reset password (SMS OTP
 * or email link), change password, 2FA login step, profile, sessions.
 */

import { AuditAction, AuditSeverity, OtpPurpose, Prisma, User, UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { hashPassword } from "../../utils/password";
import { decrypt } from "../../utils/crypto";
import { normalizeUniqueId, parseUniqueId } from "../../utils/idGenerator";
import { audit, recordLogin } from "./auth.audit";
import { sendOtpSms, sendPasswordResetLink, sendSms } from "./auth.messaging";
import { maskEmail, maskPhone, normalizePkPhone } from "./identity.utils";
import * as otp from "./otp.service";
import * as tokens from "./token.service";
import * as twoFA from "./2fa.service";
import { tenantStateOf, tenantBlockedError } from "../super-admin/platform.helpers";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
/** Stored instead of a hash when the user has no password yet. Never matches bcrypt. */
export const NO_PASSWORD = "!";

let dummyHash: string | null = null;
/** Burn comparable time when there is no real hash to compare against (anti-enumeration). */
async function dummyCompare(password: string) {
  if (!dummyHash) dummyHash = await bcrypt.hash("acadivo-dummy-password", 12);
  await bcrypt.compare(password, dummyHash);
}

export interface ClientInfo {
  ipAddress?: string;
  userAgent?: string;
}

type UserWithTenant = User & { tenant: { id: string; name: string; code: string; status: string; isDeleted: boolean; type: string; logo: string | null } };

const tenantSelect = { select: { id: true, name: true, code: true, status: true, isDeleted: true, type: true, logo: true } } as const;

// ────────────────────────────────────────────────
// Password helpers
// ────────────────────────────────────────────────

export function hasUsablePassword(user: Pick<User, "passwordHash" | "passwordSetupRequired">): boolean {
  return !user.passwordSetupRequired && typeof user.passwordHash === "string" && user.passwordHash.startsWith("$2");
}

async function passwordMatches(user: Pick<User, "passwordHash" | "passwordSetupRequired">, password: string) {
  if (!hasUsablePassword(user)) {
    await dummyCompare(password); // keep timing similar
    return false;
  }
  return bcrypt.compare(password, user.passwordHash);
}

// ────────────────────────────────────────────────
// User payload (login / me)
// ────────────────────────────────────────────────

export async function buildUserPayload(userId: string) {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: {
      tenant: tenantSelect,
      student: { include: { class: { select: { id: true, name: true, grade: true } }, section: { select: { id: true, name: true } } } },
      teacher: { select: { employeeId: true, isClassTeacher: true, assignedClassId: true, assignedSectionId: true, specialization: true } },
      parent: {
        include: {
          children: {
            where: { isDeleted: false },
            include: {
              student: {
                include: {
                  user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, avatar: true, isActive: true } },
                  class: { select: { id: true, name: true } },
                  section: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");

  const base = {
    id: user.id,
    uniqueId: user.uniqueId,
    role: user.role,
    tenantId: user.tenantId,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
    email: user.email,
    phone: user.phone,
    avatar: user.avatar,
    gender: user.gender,
    language: user.language,
    darkMode: user.darkMode,
    soundEnabled: user.soundEnabled,
    twoFactorEnabled: user.twoFactorEnabled,
    isVerified: user.isVerified,
    lastLoginAt: user.lastLoginAt,
    school: user.role === "SUPER_ADMIN" ? null : {
      id: user.tenant.id,
      name: user.tenant.name,
      code: user.tenant.code,
      type: user.tenant.type,
      logo: user.tenant.logo,
    },
  };

  const extra: Record<string, unknown> = {};
  if (user.student) {
    extra.student = {
      rollNumber: user.student.rollNumber,
      classId: user.student.classId,
      sectionId: user.student.sectionId,
      className: user.student.class?.name,
      sectionName: user.student.section?.name,
      status: user.student.status,
    };
  }
  if (user.teacher) extra.teacher = user.teacher;
  if (user.parent) {
    extra.children = user.parent.children
      .filter((l) => l.student?.user?.isActive !== false)
      .map((l) => ({
        id: l.student.userId,
        uniqueId: l.student.user.uniqueId,
        firstName: l.student.user.firstName,
        lastName: l.student.user.lastName,
        avatar: l.student.user.avatar,
        classId: l.student.classId,
        className: l.student.class?.name,
        sectionId: l.student.sectionId,
        sectionName: l.student.section?.name,
        rollNumber: l.student.rollNumber,
        relation: l.relation,
        isPrimary: l.isPrimary,
      }));
  }
  return { ...base, ...extra };
}

// ────────────────────────────────────────────────
// Lookup
// ────────────────────────────────────────────────

async function findCandidates(identifier: string): Promise<UserWithTenant[]> {
  const raw = identifier.trim();
  if (!raw) return [];
  const notDeleted = { isDeleted: false };
  if (raw.includes("@")) {
    return (await prisma.user.findMany({
      where: { ...notDeleted, email: { equals: raw, mode: "insensitive" } },
      include: { tenant: tenantSelect },
      take: 10,
    })) as UserWithTenant[];
  }
  const asId = normalizeUniqueId(raw);
  if (parseUniqueId(asId) || /^[A-Z]{2,3}-/.test(asId)) {
    const u = await prisma.user.findFirst({ where: { ...notDeleted, uniqueId: asId }, include: { tenant: tenantSelect } });
    return u ? [u as UserWithTenant] : [];
  }
  const phone = normalizePkPhone(raw);
  if (phone) {
    const local = `0${phone.slice(3)}`;
    return (await prisma.user.findMany({
      where: { ...notDeleted, phone: { in: [phone, local, phone.slice(1)] } },
      include: { tenant: tenantSelect },
      take: 10,
    })) as UserWithTenant[];
  }
  return [];
}

/** Resolve an identifier to exactly one user (or null). Used by reset flows. */
async function resolveSingle(identifier: string): Promise<UserWithTenant | null> {
  const list = (await findCandidates(identifier)).filter((u) => u.isActive);
  return list.length === 1 ? list[0] : null;
}

function assertTenantUsable(user: UserWithTenant) {
  if (!user.isActive) {
    throw ApiError.forbidden("Your account has been deactivated. Please contact your school.", "ACCOUNT_DISABLED");
  }
  if (user.role === "SUPER_ADMIN") return;
  // Any school status other than ACTIVE (or a deleted school) blocks sign-in: TENANT_<REASON>.
  const state = tenantStateOf(user.tenant);
  if (!state.active) throw tenantBlockedError(state);
}

function lockedError(user: Pick<User, "lockUntil">) {
  const seconds = Math.max(1, Math.ceil(((user.lockUntil?.getTime() ?? Date.now()) - Date.now()) / 1000));
  return new ApiError(
    `Too many failed attempts. Your account is locked for ${Math.ceil(seconds / 60)} minute(s).`,
    423,
    true,
    "ACCOUNT_LOCKED",
    { retryAfterSeconds: seconds }
  );
}

function isLocked(user: Pick<User, "lockUntil">) {
  return !!user.lockUntil && user.lockUntil > new Date();
}

async function registerFailure(user: UserWithTenant, reason: string, client: ClientInfo) {
  const attempts = (user.lockUntil && user.lockUntil <= new Date() ? 0 : user.loginAttempts) + 1;
  const lock = attempts >= MAX_FAILED_LOGINS;
  await prisma.user.update({
    where: { id: user.id },
    data: lock
      ? { loginAttempts: 0, lockUntil: new Date(Date.now() + LOCK_MINUTES * 60 * 1000) }
      : { loginAttempts: attempts },
  });
  await recordLogin({ userId: user.id, tenantId: user.tenantId, success: false, reason, ...client });
  if (lock) {
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: AuditAction.LOGIN,
      entityType: "User",
      entityId: user.id,
      event: "ACCOUNT_LOCKED",
      severity: AuditSeverity.HIGH,
      meta: { minutes: LOCK_MINUTES },
      ...client,
    });
  }
  return lock;
}

// ────────────────────────────────────────────────
// Login
// ────────────────────────────────────────────────

export interface LoginInput {
  identifier: string;
  password: string;
}

const INVALID_CREDENTIALS = () => ApiError.unauthorized("Invalid ID or password", "INVALID_CREDENTIALS");

export async function login(input: LoginInput, client: ClientInfo = {}) {
  const candidates = await findCandidates(input.identifier);
  if (candidates.length === 0) {
    await dummyCompare(input.password);
    throw INVALID_CREDENTIALS();
  }

  if (candidates.length === 1) {
    const user = candidates[0];
    if (isLocked(user)) throw lockedError(user);
    if (user.passwordSetupRequired || !hasUsablePassword(user)) {
      throw ApiError.forbidden(
        "You need to set your password first. We will send a code to your registered phone.",
        "PASSWORD_SETUP_REQUIRED"
      );
    }
    if (!(await passwordMatches(user, input.password))) {
      const locked = await registerFailure(user, "bad_password", client);
      if (locked) throw lockedError({ lockUntil: new Date(Date.now() + LOCK_MINUTES * 60 * 1000) });
      throw INVALID_CREDENTIALS();
    }
    assertTenantUsable(user);
    return completeLogin(user, client);
  }

  // Several accounts share this email/phone (e.g. a parent and child). Only accept an
  // unambiguous match.
  const matches: UserWithTenant[] = [];
  for (const u of candidates) {
    if (isLocked(u)) continue;
    if (await passwordMatches(u, input.password)) matches.push(u);
  }
  if (matches.length === 1) {
    assertTenantUsable(matches[0]);
    return completeLogin(matches[0], client);
  }
  if (matches.length > 1) {
    throw ApiError.conflict("More than one account uses these details. Please log in with your ID.", "MULTIPLE_ACCOUNTS");
  }
  for (const u of candidates) if (!isLocked(u) && hasUsablePassword(u)) await registerFailure(u, "bad_password", client);
  throw INVALID_CREDENTIALS();
}

/** Final step of any successful authentication. Branches to 2FA when enabled. */
async function completeLogin(user: UserWithTenant, client: ClientInfo, opts: { skip2FA?: boolean } = {}) {
  if (user.twoFactorEnabled && !opts.skip2FA) {
    await prisma.user.update({ where: { id: user.id }, data: { loginAttempts: 0, lockUntil: null } });
    return {
      requires2FA: true as const,
      twoFactorToken: tokens.signTwoFactorToken(user.id),
      expiresInSeconds: 300,
    };
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { loginAttempts: 0, lockUntil: null, lastLoginAt: new Date() },
  });
  await recordLogin({ userId: user.id, tenantId: user.tenantId, success: true, ...client });
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: AuditAction.LOGIN,
    entityType: "User",
    entityId: user.id,
    event: "LOGIN_SUCCESS",
    ...client,
  });
  const pair = await tokens.issueTokens(user, client);
  return { requires2FA: false as const, user: await buildUserPayload(user.id), tokens: pair };
}

export async function verifyTwoFactorLogin(twoFactorToken: string, code: string, client: ClientInfo = {}) {
  const userId = tokens.verifyTwoFactorToken(twoFactorToken);
  const user = (await prisma.user.findFirst({
    where: { id: userId, isDeleted: false },
    include: { tenant: tenantSelect },
  })) as UserWithTenant | null;
  if (!user) throw ApiError.unauthorized("Two-factor session expired. Please log in again.", "INVALID_2FA_TOKEN");
  if (isLocked(user)) throw lockedError(user);
  const result = await twoFA.checkCode(user.id, code);
  if (!result.ok) {
    const locked = await registerFailure(user, "bad_2fa_code", client);
    if (locked) throw lockedError({ lockUntil: new Date(Date.now() + LOCK_MINUTES * 60 * 1000) });
    throw ApiError.unauthorized("Invalid authentication code", "2FA_INVALID_CODE");
  }
  assertTenantUsable(user);
  const res = await completeLogin(user, client, { skip2FA: true });
  return { ...res, usedBackupCode: result.usedBackupCode };
}

// ────────────────────────────────────────────────
// Refresh / logout / sessions
// ────────────────────────────────────────────────

export async function refresh(refreshToken: string, client: ClientInfo = {}) {
  const { tokens: pair } = await tokens.rotateRefreshToken(refreshToken, client);
  return { tokens: pair };
}

export async function logout(userId: string, tenantId: string, refreshToken: string | undefined, allDevices: boolean, client: ClientInfo = {}) {
  if (allDevices) await tokens.revokeAllForUser(userId, "logout_all");
  else if (refreshToken) await tokens.revokeRefreshToken(refreshToken, userId);
  await audit({
    tenantId,
    userId,
    action: AuditAction.LOGOUT,
    entityType: "User",
    entityId: userId,
    event: allDevices ? "LOGOUT_ALL" : "LOGOUT",
    ...client,
  });
  return { loggedOut: true };
}

export const listSessions = tokens.listSessions;
export const revokeSession = tokens.revokeSession;

// ────────────────────────────────────────────────
// Password setup (first login) / forgot / reset
// ────────────────────────────────────────────────

async function setNewPassword(user: Pick<User, "id" | "tenantId">, newPassword: string, event: string, client: ClientInfo, actorId?: string) {
  const passwordHash = await hashPassword(newPassword);
  await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      passwordSetupRequired: false,
      passwordChangedAt: new Date(),
      loginAttempts: 0,
      lockUntil: null,
      isVerified: true,
    },
  });
  await tokens.revokeAllForUser(user.id, "password_changed");
  await audit({
    tenantId: user.tenantId,
    userId: actorId ?? user.id,
    action: AuditAction.UPDATE,
    entityType: "User",
    entityId: user.id,
    event,
    severity: AuditSeverity.MEDIUM,
    ...client,
  });
}

const SETUP_NOT_AVAILABLE = () =>
  ApiError.badRequest(
    "We couldn't start password setup for this ID. If you already set a password, log in or use 'Forgot password'. Otherwise please contact your school.",
    "SETUP_NOT_AVAILABLE"
  );

/** First login: send an OTP to the phone already stored on the record. */
export async function requestPasswordSetup(identifier: string, client: ClientInfo = {}) {
  const asId = normalizeUniqueId(identifier);
  const user = await prisma.user.findFirst({ where: { uniqueId: asId, isDeleted: false } });
  if (!user || !user.isActive || !user.passwordSetupRequired) throw SETUP_NOT_AVAILABLE();
  const phone = normalizePkPhone(user.phone);
  if (!phone) throw SETUP_NOT_AVAILABLE();
  const { code, expiresAt } = await otp.issueSmsOtp(user.id, OtpPurpose.PASSWORD_SETUP, phone);
  await sendOtpSms(phone, code, "setup");
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: AuditAction.UPDATE,
    entityType: "User",
    entityId: user.id,
    event: "PASSWORD_SETUP_OTP_SENT",
    ...client,
  });
  return {
    maskedPhone: maskPhone(phone),
    expiresInSeconds: Math.round((expiresAt.getTime() - Date.now()) / 1000),
    resendAfterSeconds: Math.round(otp.OTP_RESEND_COOLDOWN_MS / 1000),
  };
}

/** First login: verify OTP, set password, log the user in. */
export async function completePasswordSetup(identifier: string, code: string, newPassword: string, client: ClientInfo = {}) {
  const asId = normalizeUniqueId(identifier);
  const user = (await prisma.user.findFirst({
    where: { uniqueId: asId, isDeleted: false },
    include: { tenant: tenantSelect },
  })) as UserWithTenant | null;
  if (!user || !user.isActive || !user.passwordSetupRequired) throw ApiError.badRequest("Invalid or expired code", "OTP_INVALID");
  await otp.verifySmsOtp(user.id, OtpPurpose.PASSWORD_SETUP, code);
  await setNewPassword(user, newPassword, "PASSWORD_SET_FIRST_LOGIN", client);
  const fresh = (await prisma.user.findFirst({ where: { id: user.id }, include: { tenant: tenantSelect } })) as UserWithTenant;
  assertTenantUsable(fresh);
  return completeLogin(fresh, client);
}

const GENERIC_RESET_MESSAGE =
  "If an account matches, a code has been sent to the phone number on record (or a reset link to the email on record).";

/** Forgot password: SMS OTP to stored phone, or email link. Response never reveals existence. */
export async function forgotPassword(identifier: string, channel: "sms" | "email" | undefined, client: ClientInfo = {}) {
  const response = {
    message: GENERIC_RESET_MESSAGE,
    otpLength: otp.OTP_LENGTH,
    expiresInSeconds: Math.round(otp.OTP_TTL_MS / 1000),
    resendAfterSeconds: Math.round(otp.OTP_RESEND_COOLDOWN_MS / 1000),
  };
  const user = await resolveSingle(identifier);
  if (!user) return response;
  const phone = normalizePkPhone(user.phone);
  const useEmail = (channel === "email" && !!user.email) || (!phone && !!user.email);
  try {
    if (useEmail && user.email) {
      const { token } = await otp.issueEmailToken(user.id, OtpPurpose.PASSWORD_RESET, user.email);
      await sendPasswordResetLink(user.email, token, user.firstName);
    } else if (phone) {
      // A user who never set a password uses the same OTP; resetting completes setup too.
      const { code } = await otp.issueSmsOtp(user.id, OtpPurpose.PASSWORD_RESET, phone);
      await sendOtpSms(phone, code, "reset");
    } else {
      return response;
    }
  } catch (err) {
    if (err instanceof otp.OtpCooldownError) return response; // do not leak existence
    throw err;
  }
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: AuditAction.UPDATE,
    entityType: "User",
    entityId: user.id,
    event: useEmail ? "PASSWORD_RESET_EMAIL_SENT" : "PASSWORD_RESET_OTP_SENT",
    ...client,
  });
  return response;
}

export async function resetPasswordWithOtp(identifier: string, code: string, newPassword: string, client: ClientInfo = {}) {
  const user = await resolveSingle(identifier);
  if (!user) throw ApiError.badRequest("Invalid or expired code", "OTP_INVALID");
  await otp.verifySmsOtp(user.id, OtpPurpose.PASSWORD_RESET, code);
  await setNewPassword(user, newPassword, "PASSWORD_RESET", client);
  return { reset: true, message: "Password has been reset. Please log in with your new password." };
}

export async function resetPasswordWithToken(token: string, newPassword: string, client: ClientInfo = {}) {
  const userId = await otp.consumeEmailToken(token, OtpPurpose.PASSWORD_RESET);
  const user = await prisma.user.findFirst({ where: { id: userId, isDeleted: false } });
  if (!user) throw ApiError.badRequest("This reset link is invalid or has expired", "RESET_TOKEN_INVALID");
  await setNewPassword(user, newPassword, "PASSWORD_RESET_EMAIL", client);
  return { reset: true, message: "Password has been reset. Please log in with your new password." };
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string, client: ClientInfo = {}) {
  const user = (await prisma.user.findFirst({ where: { id: userId }, include: { tenant: tenantSelect } })) as UserWithTenant | null;
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  if (!(await passwordMatches(user, currentPassword))) {
    throw ApiError.badRequest("Current password is incorrect", "WRONG_PASSWORD");
  }
  if (await bcrypt.compare(newPassword, user.passwordHash)) {
    throw ApiError.badRequest("New password must be different from the current one", "PASSWORD_REUSED");
  }
  await setNewPassword(user, newPassword, "PASSWORD_CHANGED", client);
  const pair = await tokens.issueTokens(user, client);
  return { changed: true, tokens: pair };
}

/**
 * Admin-initiated reset: the account goes back to "set password via SMS OTP" state, all
 * sessions are revoked and the user is told by SMS how to continue.
 */
export async function adminResetPassword(targetUserId: string, actor: { id: string; tenantId: string }, client: ClientInfo = {}) {
  const user = await prisma.user.findFirst({ where: { id: targetUserId, tenantId: actor.tenantId, isDeleted: false} });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: NO_PASSWORD, passwordSetupRequired: true, loginAttempts: 0, lockUntil: null, passwordChangedAt: new Date() },
  });
  await tokens.revokeAllForUser(user.id, "admin_reset");
  const phone = normalizePkPhone(user.phone);
  if (phone) {
    await sendSms(phone, `Acadivo: your password was reset by your school. Open Acadivo, enter your ID ${user.uniqueId} and tap "First login / Set password" to choose a new one.`);
  }
  await audit({
    tenantId: user.tenantId,
    userId: actor.id,
    action: AuditAction.UPDATE,
    entityType: "User",
    entityId: user.id,
    event: "PASSWORD_RESET_BY_ADMIN",
    severity: AuditSeverity.MEDIUM,
    ...client,
  });
  return { uniqueId: user.uniqueId, passwordSetupRequired: true, smsSentTo: maskPhone(phone) };
}

export async function unlockAccount(targetUserId: string, actor: { id: string; tenantId: string }) {
  const res = await prisma.user.updateMany({
    where: { id: targetUserId, tenantId: actor.tenantId },
    data: { loginAttempts: 0, lockUntil: null },
  });
  if (res.count === 0) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "User", entityId: targetUserId, event: "ACCOUNT_UNLOCKED" });
  return { unlocked: true };
}

// ────────────────────────────────────────────────
// 2FA management (authenticated)
// ────────────────────────────────────────────────

export async function setup2FA(userId: string) {
  return twoFA.setup(userId);
}

export async function enable2FA(userId: string, tenantId: string, code: string, client: ClientInfo = {}) {
  const res = await twoFA.enable(userId, code);
  await audit({ tenantId, userId, action: AuditAction.UPDATE, entityType: "User", entityId: userId, event: "2FA_ENABLED", severity: AuditSeverity.MEDIUM, ...client });
  return res;
}

export async function disable2FA(userId: string, tenantId: string, password: string, code: string, client: ClientInfo = {}) {
  const user = await prisma.user.findFirst({ where: { id: userId } });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  if (!user.twoFactorEnabled) throw ApiError.badRequest("Two-factor authentication is not enabled", "2FA_NOT_ENABLED");
  if (!(await passwordMatches(user, password))) throw ApiError.badRequest("Current password is incorrect", "WRONG_PASSWORD");
  const check = await twoFA.checkCode(userId, code);
  if (!check.ok) throw ApiError.badRequest("Invalid authentication code", "2FA_INVALID_CODE");
  const res = await twoFA.disable(userId);
  await audit({ tenantId, userId, action: AuditAction.UPDATE, entityType: "User", entityId: userId, event: "2FA_DISABLED", severity: AuditSeverity.HIGH, ...client });
  return res;
}

export async function regenerateBackupCodes(userId: string, code: string) {
  const user = await prisma.user.findFirst({ where: { id: userId } });
  if (!user?.twoFactorEnabled || !user.twoFactorSecret) {
    throw ApiError.badRequest("Two-factor authentication is not enabled", "2FA_NOT_ENABLED");
  }
  if (!twoFA.verifyTotp(decrypt(user.twoFactorSecret), code)) {
    throw ApiError.badRequest("Invalid authentication code", "2FA_INVALID_CODE");
  }
  return twoFA.regenerateBackupCodes(userId);
}

export const twoFactorStatus = twoFA.status;

// ────────────────────────────────────────────────
// Profile
// ────────────────────────────────────────────────

export interface UpdateProfileInput {
  firstName?: string;
  lastName?: string;
  email?: string | null;
  avatar?: string | null;
  language?: string;
  darkMode?: boolean;
  soundEnabled?: boolean;
}

export async function updateProfile(userId: string, tenantId: string, input: UpdateProfileInput) {
  const data: Prisma.UserUpdateInput = {};
  if (input.firstName !== undefined) data.firstName = input.firstName;
  if (input.lastName !== undefined) data.lastName = input.lastName;
  if (input.avatar !== undefined) data.avatar = input.avatar;
  if (input.language !== undefined) data.language = input.language;
  if (input.darkMode !== undefined) data.darkMode = input.darkMode;
  if (input.soundEnabled !== undefined) data.soundEnabled = input.soundEnabled;
  if (input.email !== undefined) {
    const email = input.email ? input.email.toLowerCase() : null;
    if (email) {
      const clash = await prisma.user.findFirst({ where: { tenantId, email, NOT: { id: userId }} });
      if (clash) throw ApiError.conflict("This email is already used by another account in your school", "EMAIL_EXISTS");
    }
    data.email = email;
  }
  await prisma.user.update({ where: { id: userId }, data });
  return buildUserPayload(userId);
}

/** For other modules: mask helpers re-exported for consistent display. */
export { maskEmail, maskPhone };
export type { UserRole };
