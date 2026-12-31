/**
 * @file src/modules/auth/auth.service.ts
 * @description Identity: login (ID primary; email/phone accepted), account lockout, refresh
 * rotation, logout, first-login password setup via SMS OTP, forgot/reset password (SMS OTP
 * or email link), change password, 2FA login step, profile, sessions.
 */

import { isPlatformRole } from "../../utils/roles";
import { AuditAction, AuditSeverity, OtpPurpose, Prisma, User, UserRole } from "@prisma/client";
import bcrypt from "bcryptjs";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { hashPassword } from "../../utils/password";
import { decrypt } from "../../utils/crypto";
import { isLoginName, normalizeUniqueId, parseUniqueId, whereLoginId } from "../../utils/idGenerator";
import { audit, recordLogin } from "./auth.audit";
import { sendOtpSms, sendPasswordResetLink, sendSms } from "./auth.messaging";
import { maskEmail, maskPhone, normalizePkPhone } from "./identity.utils";
import * as otp from "./otp.service";
import * as tokens from "./token.service";
import * as twoFA from "./2fa.service";
import * as attempts from "./attempts.service";
import { notifySafe, tpl } from "../../services/notification.service";
import { logger } from "../../utils/logger";
import { smsDeliveryAvailable } from "../../services/providers/sms.provider";
import { emailDeliveryAvailable } from "../../services/providers/email.provider";
import { randomInt } from "crypto";
import { tenantStateOf, tenantBlockedError } from "../super-admin/platform.helpers";
import { loadSuperAdminAccess } from "../../middleware/superAdminPermissions";

/** Failures (per account + network) before sign-in from that network is paused. See attempts.service. */
export const MAX_FAILED_LOGINS = attempts.PAIR_FREE_FAILURES;
/** Longest pause between attempts for one account + network pair. */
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
    school: isPlatformRole(user.role) ? null : {
      id: user.tenant.id,
      name: user.tenant.name,
      code: user.tenant.code,
      type: user.tenant.type,
      logo: user.tenant.logo,
    },
  };

  const extra: Record<string, unknown> = {};
  if (user.role === "SUPER_ADMIN") {
    // The menu needs these on every page, not only inside /super-admin.
    const access = await loadSuperAdminAccess(user.id);
    extra.permissions = access?.permissions ?? [];
    extra.isOwner = access?.isOwner ?? false;
  }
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
    let u = await prisma.user.findFirst({ where: { ...notDeleted, uniqueId: asId }, include: { tenant: tenantSelect } });
    // A former student keeps their login: STD-… still signs in after the account became ALM-… (alumni).
    if (!u && asId.startsWith("STD-")) {
      u = await prisma.user.findFirst({ where: { ...notDeleted, uniqueId: `ALM-${asId.slice(4)}`, role: "ALUMNI" }, include: { tenant: tenantSelect } });
    }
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
  if (isLoginName(raw)) {
    const u = await prisma.user.findFirst({ where: { ...notDeleted, ...whereLoginId(raw) }, include: { tenant: tenantSelect } });
    return u ? [u as UserWithTenant] : [];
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
    const who = isPlatformRole(user.role) ? "the Acadivo owner" : "your school";
    throw ApiError.forbidden(`Your account has been deactivated. Please contact ${who}.`, "ACCOUNT_DISABLED");
  }
  if (isPlatformRole(user.role)) return;
  // Any school status other than ACTIVE (or a deleted school) blocks sign-in: TENANT_<REASON>.
  const state = tenantStateOf(user.tenant);
  if (!state.active) throw tenantBlockedError(state);
}

/**
 * A wrong password / code for a known account: history, audit, counter for the admin screens and
 * — after repeated failures — an in-app warning to the account owner. The ACCOUNT is never locked
 * (see attempts.service: only the guessing network is paused).
 */
async function registerFailure(user: UserWithTenant, reason: string, client: ClientInfo) {
  let total = 0;
  try {
    const row = await prisma.user.update({ where: { id: user.id }, data: { loginAttempts: { increment: 1 } }, select: { loginAttempts: true } });
    total = row.loginAttempts;
  } catch {
    /* counter is informational */
  }
  await recordLogin({ userId: user.id, tenantId: user.tenantId, success: false, reason, ...client });
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: AuditAction.LOGIN,
    entityType: "User",
    entityId: user.id,
    event: "LOGIN_FAILED",
    severity: AuditSeverity.LOW,
    meta: { reason },
    ...client,
  });
  if (total >= attempts.NOTIFY_AFTER_FAILURES && (await attempts.claimFailureNotification(user.id))) {
    await audit({
      tenantId: user.tenantId,
      userId: user.id,
      action: AuditAction.LOGIN,
      entityType: "User",
      entityId: user.id,
      event: "LOGIN_FAILURES_REPEATED",
      severity: AuditSeverity.HIGH,
      meta: { failures: total, reason },
      ...client,
    });
    await notifySafe({
      tenantId: user.tenantId,
      recipientIds: [user.id],
      template: tpl("security.failedLogins", { reason, failures: total }),
      type: "ANNOUNCEMENT",
      priority: "HIGH",
      data: { kind: "SECURITY_ALERT", event: "LOGIN_FAILURES", failures: total },
      channels: ["inApp"],
    });
  }
}

/** Audit a throttle / protected-mode decision (known accounts only; unknown IDs go to the log). */
async function auditThrottle(candidates: UserWithTenant[], event: string, meta: Record<string, unknown>, client: ClientInfo) {
  if (candidates.length === 0) {
    logger.warn(`[auth] ${event} for an unknown identifier from ${client.ipAddress ?? "unknown"}`);
    return;
  }
  for (const u of candidates) {
    await audit({ tenantId: u.tenantId, userId: u.id, action: AuditAction.LOGIN, entityType: "User", entityId: u.id, event, severity: AuditSeverity.HIGH, meta, ...client });
  }
}

// ────────────────────────────────────────────────
// Login
// ────────────────────────────────────────────────

export interface LoginInput {
  identifier: string;
  password: string;
}

/** One answer for "no such ID", "wrong password" and "this ID has no password yet". */
const INVALID_CREDENTIALS = () =>
  ApiError.unauthorized('Invalid ID or password. First time here? Use "First login / Set password".', "INVALID_CREDENTIALS");

/** Minutes a temporary-password holder has to choose their own password after signing in with it. */
export const PASSWORD_SETUP_TOKEN_SECONDS = 600;

export async function login(input: LoginInput, client: ClientInfo = {}) {
  // 1. Is this network paused for this identifier? (Same answer whether or not the ID exists.)
  const gate = await attempts.loginGate(input.identifier, client.ipAddress);
  if (gate.blockedSeconds > 0) throw attempts.throttledError(gate.blockedSeconds);

  const candidates = await findCandidates(input.identifier);

  // 2. Account under distributed attack: only networks that signed in before may try.
  if (gate.protectedMode && !(await attempts.isTrustedNetwork(candidates.map((c) => c.id), client.ipAddress))) {
    throw attempts.throttledError(await attempts.protectedSecondsLeft(input.identifier));
  }

  // 3. Check the password against every candidate (several accounts can share an email / phone).
  const matches: UserWithTenant[] = [];
  if (candidates.length === 0) await dummyCompare(input.password);
  for (const u of candidates) if (await passwordMatches(u, input.password)) matches.push(u);

  if (matches.length > 1) {
    throw ApiError.conflict("More than one account uses these details. Please log in with your ID.", "MULTIPLE_ACCOUNTS");
  }
  if (matches.length === 0) {
    const f = await attempts.recordLoginFailure(input.identifier, client.ipAddress);
    for (const u of candidates) if (hasUsablePassword(u)) await registerFailure(u, "bad_password", client);
    if (f.enteredProtectedMode) await auditThrottle(candidates, "ACCOUNT_PROTECTED_MODE", { failures: f.accountFailures, windowMinutes: attempts.ACCOUNT_WINDOW_SECONDS / 60 }, client);
    if (f.blockedSeconds > 0) {
      await auditThrottle(candidates, "LOGIN_THROTTLED", { failures: f.pairFailures, seconds: f.blockedSeconds }, client);
      throw attempts.throttledError(f.blockedSeconds);
    }
    throw INVALID_CREDENTIALS();
  }

  const user = matches[0];
  assertTenantUsable(user);
  await attempts.clearLoginFailures([input.identifier, user.uniqueId], client.ipAddress);

  // 4. The password was chosen by somebody else (temporary / admin-set): it only opens the
  //    "choose your own password" step, never a session.
  if (user.mustChangePassword) {
    await audit({ tenantId: user.tenantId, userId: user.id, action: AuditAction.LOGIN, entityType: "User", entityId: user.id, event: "TEMP_PASSWORD_ACCEPTED", ...client });
    throw new ApiError(
      "This is a temporary password. Please choose your own password to continue.",
      403,
      true,
      "PASSWORD_SETUP_REQUIRED",
      {
        reason: "TEMPORARY_PASSWORD",
        uniqueId: user.uniqueId,
        setupToken: tokens.signPasswordSetupToken(user.id),
        expiresInSeconds: PASSWORD_SETUP_TOKEN_SECONDS,
      }
    );
  }
  return completeLogin(user, client);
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
  // Reaching this step needs the correct password, so pausing it cannot be abused by strangers.
  await attempts.assertReauthAllowed(user.id, "2fa-login");
  const result = await twoFA.checkCode(user.id, code);
  if (!result.ok) {
    const paused = await attempts.recordReauthFailure(user.id, "2fa-login");
    await registerFailure(user, "bad_2fa_code", client);
    if (paused) {
      await auditThrottle([user], "2FA_LOGIN_PAUSED", { minutes: attempts.REAUTH_WINDOW_SECONDS / 60 }, client);
      throw attempts.throttledError(attempts.REAUTH_WINDOW_SECONDS);
    }
    throw ApiError.unauthorized("Invalid authentication code", "2FA_INVALID_CODE");
  }
  await attempts.clearReauth(user.id, "2fa-login");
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
  if (allDevices) await tokens.revokeAllForUser(userId, "logout_all"); // also drops every live socket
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

export async function auditSessionRevoked(userId: string, tenantId: string, sessionId: string, client: ClientInfo = {}) {
  await audit({ tenantId, userId, action: AuditAction.LOGOUT, entityType: "User", entityId: userId, event: "SESSION_REVOKED", meta: { sessionId }, ...client });
}

// ────────────────────────────────────────────────
// Password setup (first login) / forgot / reset
// ────────────────────────────────────────────────

async function setNewPassword(user: Pick<User, "id" | "tenantId">, newPassword: string, event: string, client: ClientInfo, actorId?: string) {
  const passwordHash = await hashPassword(newPassword);
  const saved = await prisma.user.update({
    where: { id: user.id },
    data: {
      passwordHash,
      passwordSetupRequired: false,
      mustChangePassword: false,
      passwordChangedAt: new Date(),
      loginAttempts: 0,
      lockUntil: null,
      isVerified: true,
    },
    select: { uniqueId: true, email: true, phone: true },
  });
  await tokens.revokeAllForUser(user.id, "password_changed"); // sessions + live sockets
  // The owner proved control of the account: end every pause / protected mode on it.
  await attempts.clearAllFailures([saved.uniqueId, saved.email, saved.phone]);
  await attempts.clearReauth(user.id, "password");
  await attempts.clearReauth(user.id, "2fa-login");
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

/** Said instead of "a code has been sent" when no text message can leave this server. */
const NO_SMS_MESSAGE =
  "This site cannot send SMS codes yet. Ask your school office for a temporary password, then log in with it.";

const GENERIC_SETUP_MESSAGE =
  "If this ID is waiting for its first password, a 6-digit code has been sent to the mobile number registered with the school.";

/**
 * First login: send an OTP to the phone already stored on the record.
 *
 * The answer is the same for every ID — existing or not, already set up or not, in cooldown or not —
 * and never shows any part of the phone number: IDs are sequential by design, so anything else
 * would let a stranger list a school's accounts and harvest phone-number fragments.
 */
export async function requestPasswordSetup(identifier: string, client: ClientInfo = {}) {
  const response = {
    message: GENERIC_SETUP_MESSAGE,
    /** Kept for older clients; never revealed any more. */
    maskedPhone: null as string | null,
    otpLength: otp.OTP_LENGTH,
    expiresInSeconds: Math.round(otp.OTP_TTL_MS / 1000),
    resendAfterSeconds: Math.round(otp.OTP_RESEND_COOLDOWN_MS / 1000),
    /** False when this server has no SMS company: no code can arrive, the screen must say so. Same for every ID. */
    smsAvailable: smsDeliveryAvailable(),
  };
  if (!response.smsAvailable) return { ...response, message: NO_SMS_MESSAGE };
  const user = await prisma.user.findFirst({ where: { ...whereLoginId(identifier), isDeleted: false } });
  if (!user || !user.isActive || !(user.passwordSetupRequired || user.mustChangePassword)) return response;
  const phone = normalizePkPhone(user.phone);
  if (!phone) return response;
  try {
    const { code } = await otp.issueSmsOtp(user.id, OtpPurpose.PASSWORD_SETUP, phone);
    await sendOtpSms(phone, code, "setup");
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
    event: "PASSWORD_SETUP_OTP_SENT",
    ...client,
  });
  return response;
}

/**
 * First login: set the password and sign in. Proof is either the SMS code, or — for an account
 * that was given a temporary password — the short-lived `setupToken` that a login with that
 * temporary password returned.
 */
export async function completePasswordSetup(
  identifier: string,
  proof: { code?: string; setupToken?: string },
  newPassword: string,
  client: ClientInfo = {}
) {
  const invalid = () => ApiError.badRequest("Invalid or expired code", "OTP_INVALID");
  const user = (await prisma.user.findFirst({
    where: { ...whereLoginId(identifier), isDeleted: false },
    include: { tenant: tenantSelect },
  })) as UserWithTenant | null;
  if (proof.setupToken) {
    const tokenUserId = tokens.verifyPasswordSetupToken(proof.setupToken);
    if (!user || !user.isActive || !user.mustChangePassword || user.id !== tokenUserId) {
      throw ApiError.unauthorized("This step has expired. Please sign in again with your temporary password.", "INVALID_SETUP_TOKEN");
    }
    if (hasUsablePassword(user) && (await bcrypt.compare(newPassword, user.passwordHash))) {
      throw ApiError.badRequest("New password must be different from the temporary one", "PASSWORD_REUSED");
    }
  } else {
    if (!user || !user.isActive || !(user.passwordSetupRequired || user.mustChangePassword) || !proof.code) throw invalid();
    await otp.verifySmsOtp(user.id, OtpPurpose.PASSWORD_SETUP, proof.code);
  }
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
    /** What this server can really deliver (the same for every ID, so it reveals nothing about an account). */
    smsAvailable: smsDeliveryAvailable(),
    emailAvailable: emailDeliveryAvailable(),
  };
  if (!response.smsAvailable && !response.emailAvailable) return { ...response, message: NO_SMS_MESSAGE };
  const user = await resolveSingle(identifier);
  if (!user) return response;
  const phone = response.smsAvailable ? normalizePkPhone(user.phone) : null;
  const useEmail = response.emailAvailable && ((channel === "email" && !!user.email) || (!phone && !!user.email));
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

/** Is this emailed reset link still usable? Lets the page say so on load instead of after typing a password. */
export async function checkResetToken(token: string) {
  return { valid: await otp.isEmailTokenUsable(token, OtpPurpose.PASSWORD_RESET) };
}

export async function resetPasswordWithToken(token: string, newPassword: string, client: ClientInfo = {}) {
  const userId = await otp.consumeEmailToken(token, OtpPurpose.PASSWORD_RESET);
  const user = await prisma.user.findFirst({ where: { id: userId, isDeleted: false } });
  if (!user) throw ApiError.badRequest("This reset link is invalid or has expired", "RESET_TOKEN_INVALID");
  await setNewPassword(user, newPassword, "PASSWORD_RESET_EMAIL", client);
  return { reset: true, message: "Password has been reset. Please log in with your new password." };
}

/** Wrong current password / code on an authenticated prompt: count it, pause after 5. */
async function reauthFailed(user: Pick<User, "id" | "tenantId">, event: string, error: ApiError, client: ClientInfo): Promise<never> {
  const paused = await attempts.recordReauthFailure(user.id, "password");
  await audit({
    tenantId: user.tenantId,
    userId: user.id,
    action: AuditAction.UPDATE,
    entityType: "User",
    entityId: user.id,
    event: paused ? "REAUTH_PAUSED" : "REAUTH_FAILED",
    severity: paused ? AuditSeverity.HIGH : AuditSeverity.LOW,
    meta: { during: event },
    ...client,
  });
  if (paused) throw attempts.throttledError(attempts.REAUTH_WINDOW_SECONDS);
  throw error;
}

export async function changePassword(userId: string, currentPassword: string, newPassword: string, client: ClientInfo = {}) {
  const user = (await prisma.user.findFirst({ where: { id: userId }, include: { tenant: tenantSelect } })) as UserWithTenant | null;
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  await attempts.assertReauthAllowed(user.id);
  if (!(await passwordMatches(user, currentPassword))) {
    await reauthFailed(user, "CHANGE_PASSWORD", ApiError.badRequest("Current password is incorrect", "WRONG_PASSWORD"), client);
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
/** Easy to read out and type: no 0/O, 1/l/I. Always has letters and digits (password rule). */
function makeTemporaryPassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyz";
  const digits = "23456789";
  let out = "";
  for (let i = 0; i < 6; i++) out += letters[randomInt(letters.length)];
  for (let i = 0; i < 4; i++) out += digits[randomInt(digits.length)];
  return out[0].toUpperCase() + out.slice(1);
}

export async function adminResetPassword(targetUserId: string, actor: { id: string; tenantId: string }, client: ClientInfo = {}) {
  const user = await prisma.user.findFirst({ where: { id: targetUserId, tenantId: actor.tenantId, isDeleted: false} });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  // No SMS company on this server: an SMS code could never arrive and the person would be locked out.
  // Give the office a one-time temporary password to hand over instead; the first login with it
  // forces the person to choose their own.
  if (!smsDeliveryAvailable()) {
    const temporaryPassword = makeTemporaryPassword();
    await prisma.user.update({
      where: { id: user.id },
      data: { passwordHash: await hashPassword(temporaryPassword), passwordSetupRequired: false, mustChangePassword: true, loginAttempts: 0, lockUntil: null, passwordChangedAt: new Date() },
    });
    await tokens.revokeAllForUser(user.id, "admin_reset");
    await attempts.clearAllFailures([user.uniqueId, user.email, user.phone]);
    await audit({ tenantId: user.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "User", entityId: user.id, event: "PASSWORD_RESET_BY_ADMIN", severity: AuditSeverity.MEDIUM, ...client });
    return { uniqueId: user.uniqueId, passwordSetupRequired: false, smsSentTo: null, temporaryPassword };
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { passwordHash: NO_PASSWORD, passwordSetupRequired: true, mustChangePassword: false, loginAttempts: 0, lockUntil: null, passwordChangedAt: new Date() },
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

export async function unlockAccount(targetUserId: string, actor: { id: string; tenantId: string }, client: ClientInfo = {}) {
  const res = await prisma.user.updateMany({
    where: { id: targetUserId, tenantId: actor.tenantId },
    data: { loginAttempts: 0, lockUntil: null },
  });
  if (res.count === 0) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  const target = await prisma.user.findFirst({ where: { id: targetUserId, tenantId: actor.tenantId }, select: { uniqueId: true, email: true, phone: true } });
  if (target) await attempts.clearAllFailures([target.uniqueId, target.email, target.phone]);
  await attempts.clearReauth(targetUserId, "password");
  await attempts.clearReauth(targetUserId, "2fa-login");
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.UPDATE, entityType: "User", entityId: targetUserId, event: "ACCOUNT_UNLOCKED", severity: AuditSeverity.MEDIUM, ...client });
  return { unlocked: true };
}

// ────────────────────────────────────────────────
// 2FA management (authenticated)
// ────────────────────────────────────────────────

export async function setup2FA(userId: string) {
  return twoFA.setup(userId);
}

export async function enable2FA(userId: string, tenantId: string, code: string, client: ClientInfo = {}) {
  await attempts.assertReauthAllowed(userId);
  let res: Awaited<ReturnType<typeof twoFA.enable>>;
  try {
    res = await twoFA.enable(userId, code);
  } catch (err) {
    if (err instanceof ApiError && err.code === "2FA_INVALID_CODE") return reauthFailed({ id: userId, tenantId }, "2FA_ENABLE", err, client);
    throw err;
  }
  await attempts.clearReauth(userId);
  await audit({ tenantId, userId, action: AuditAction.UPDATE, entityType: "User", entityId: userId, event: "2FA_ENABLED", severity: AuditSeverity.MEDIUM, ...client });
  return res;
}

export async function disable2FA(userId: string, tenantId: string, password: string, code: string, client: ClientInfo = {}) {
  const user = await prisma.user.findFirst({ where: { id: userId } });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  if (!user.twoFactorEnabled) throw ApiError.badRequest("Two-factor authentication is not enabled", "2FA_NOT_ENABLED");
  await attempts.assertReauthAllowed(userId);
  if (!(await passwordMatches(user, password))) {
    await reauthFailed(user, "2FA_DISABLE", ApiError.badRequest("Current password is incorrect", "WRONG_PASSWORD"), client);
  }
  const check = await twoFA.checkCode(userId, code);
  if (!check.ok) await reauthFailed(user, "2FA_DISABLE", ApiError.badRequest("Invalid authentication code", "2FA_INVALID_CODE"), client);
  await attempts.clearReauth(userId);
  const res = await twoFA.disable(userId);
  await audit({ tenantId, userId, action: AuditAction.UPDATE, entityType: "User", entityId: userId, event: "2FA_DISABLED", severity: AuditSeverity.HIGH, ...client });
  return res;
}

export async function regenerateBackupCodes(userId: string, code: string, client: ClientInfo = {}) {
  const user = await prisma.user.findFirst({ where: { id: userId } });
  if (!user?.twoFactorEnabled || !user.twoFactorSecret) {
    throw ApiError.badRequest("Two-factor authentication is not enabled", "2FA_NOT_ENABLED");
  }
  await attempts.assertReauthAllowed(userId);
  // Authenticator code only (a recovery code cannot mint new recovery codes); single use.
  if (!/^\d{6}$/.test(code.trim()) || !(await twoFA.consumeTotp(userId, decrypt(user.twoFactorSecret), code.trim()))) {
    await reauthFailed(user, "2FA_BACKUP_CODES", ApiError.badRequest("Invalid authentication code", "2FA_INVALID_CODE"), client);
  }
  await attempts.clearReauth(userId);
  const res = await twoFA.regenerateBackupCodes(userId);
  await audit({ tenantId: user.tenantId, userId, action: AuditAction.UPDATE, entityType: "User", entityId: userId, event: "2FA_BACKUP_CODES_REGENERATED", severity: AuditSeverity.MEDIUM, ...client });
  return res;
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
