/**
 * @file src/modules/super-admin/platform.helpers.ts
 * @description Platform helpers exported for other modules:
 *   - isTenantActive / assertTenantActive / requireActiveTenant   (suspended schools can't log in or work)
 *   - assertWithinPlanLimits / getTenantLimits / recordUsage      (subscription plan limits)
 *   - writeAudit                                                   (audit trail for platform actions)
 *   - suggestSchoolCode                                            (LHR001, KHI004, …)
 */

import { schoolDateKey } from "../academic-common/dates";
import { getRequestContext, markExplicitAudit } from "../../lib/requestContext";
import { NextFunction, Request, Response } from "express";
import { AuditAction, AuditSeverity, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { DEFAULT_PLANS, PK_CITY_CODES, PLATFORM_TENANT_CODE } from "./platform.constants";
import { maskCnic, revealCnic } from "../auth/identity.utils";

// ─────────────────────────────────────────────
// Tenant status
// ─────────────────────────────────────────────

export type TenantBlockReason = "NOT_FOUND" | "DELETED" | "SUSPENDED" | "INACTIVE" | "PENDING";

export interface TenantActiveState {
  active: boolean;
  reason?: TenantBlockReason;
  statusReason?: string | null;
}

/** Full state of a tenant (why it is blocked, if it is). */
export async function getTenantActiveState(tenantId: string | null | undefined): Promise<TenantActiveState> {
  if (!tenantId) return { active: false, reason: "NOT_FOUND" };
  const t = await prisma.tenant.findFirst({
    where: { id: tenantId, ...INCLUDING_DELETED },
    select: { status: true, isDeleted: true, statusReason: true },
  });
  return tenantStateOf(t);
}

/**
 * Pure version of getTenantActiveState for callers that already loaded the tenant row
 * (login, authMiddleware). Any status other than ACTIVE, or a deleted / missing tenant, is blocked.
 */
export function tenantStateOf(
  t: { status: string; isDeleted: boolean; statusReason?: string | null } | null | undefined
): TenantActiveState {
  if (!t) return { active: false, reason: "NOT_FOUND" };
  if (t.isDeleted) return { active: false, reason: "DELETED", statusReason: t.statusReason ?? null };
  if (t.status !== "ACTIVE") return { active: false, reason: t.status as TenantBlockReason, statusReason: t.statusReason ?? null };
  return { active: true };
}

/**
 * True when the school exists, is not deleted and its status is ACTIVE.
 * Wire into login and the auth middleware: users of a suspended / inactive / deleted
 * school must not be able to log in or use existing tokens.
 */
export async function isTenantActive(tenantId: string | null | undefined): Promise<boolean> {
  return (await getTenantActiveState(tenantId)).active;
}

const BLOCK_MESSAGES: Record<TenantBlockReason, string> = {
  NOT_FOUND: "Your institution account was not found.",
  DELETED: "Your institution account has been removed from Acadivo.",
  SUSPENDED: "Your institution account is suspended. Please contact Acadivo support.",
  INACTIVE: "Your institution account is inactive. Please contact Acadivo support.",
  PENDING: "Your institution account is awaiting activation.",
};

/** Throws 403 TENANT_<REASON> if the tenant cannot be used. */
export async function assertTenantActive(tenantId: string | null | undefined): Promise<void> {
  const state = await getTenantActiveState(tenantId);
  if (!state.active) throw tenantBlockedError(state);
}

/** 403 error with code TENANT_<REASON> (TENANT_SUSPENDED, TENANT_INACTIVE, TENANT_PENDING, TENANT_DELETED, TENANT_NOT_FOUND). */
export function tenantBlockedError(state: TenantActiveState): ApiError {
  const reason = state.reason ?? "NOT_FOUND";
  return ApiError.forbidden(BLOCK_MESSAGES[reason], `TENANT_${reason}`);
}

/** Express middleware: blocks school users whose tenant is not active. Super admins pass. */
export function requireActiveTenant(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) return next(ApiError.unauthorized("Authentication required", "AUTH_REQUIRED"));
  if (req.user.role === "SUPER_ADMIN") return next();
  assertTenantActive(req.user.tenantId).then(() => next(), next);
}

// ─────────────────────────────────────────────
// Plan limits
// ─────────────────────────────────────────────

export type LimitKind = "STUDENT" | "TEACHER" | "SMS" | "STORAGE";

export interface TenantLimits {
  plan: string;
  subscriptionStatus: string | null;
  expiresAt: Date | null;
  expired: boolean;
  limits: { students: number; teachers: number; storageMb: number; smsPerMonth: number };
  usage: { students: number; teachers: number; storageMb: number; smsThisMonth: number };
}

/** Limits applied when a paid subscription has expired. */
export const FREE_FALLBACK_LIMITS = {
  students: DEFAULT_PLANS[0].maxStudents,
  teachers: DEFAULT_PLANS[0].maxTeachers,
  storageMb: DEFAULT_PLANS[0].maxStorageMb,
  smsPerMonth: DEFAULT_PLANS[0].smsQuotaMonthly,
};

function monthKey(d = new Date()): string {
  return schoolDateKey(d).slice(0, 7); // the month in Pakistan: SMS counts start again at the school's midnight
}

export async function getTenantLimits(tenantId: string): Promise<TenantLimits> {
  const tenant = await prisma.tenant.findFirst({
    where: { id: tenantId, ...INCLUDING_DELETED },
    select: {
      subscriptionPlan: true,
      subscriptionExpiry: true,
      maxStudents: true,
      maxTeachers: true,
      maxStorageMb: true,
      smsQuotaMonthly: true,
      storageUsedMb: true,
      smsUsedThisMonth: true,
      smsUsageMonth: true,
      schoolSubscriptions: {
        where: { isDeleted: false },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { status: true, endDate: true },
      },
    },
  });
  if (!tenant) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");

  const sub = tenant.schoolSubscriptions[0];
  const expiresAt = sub?.endDate ?? tenant.subscriptionExpiry ?? null;
  const expired =
    tenant.subscriptionPlan !== "FREE" &&
    (!!(expiresAt && expiresAt.getTime() < Date.now()) || sub?.status === "EXPIRED" || sub?.status === "CANCELLED");

  const [students, teachers] = await Promise.all([
    prisma.student.count({ where: { tenantId, isDeleted: false, status: "ACTIVE", user: { isActive: true, isDeleted: false } } }),
    prisma.teacher.count({ where: { tenantId, isDeleted: false, user: { isActive: true, isDeleted: false } } }),
  ]);

  // An expired paid plan falls back to FREE for what the plan pays for (SMS, storage). The
  // student / teacher ceiling is not a plan benefit, so it stays as configured for the school.
  const limits = expired
    ? { ...FREE_FALLBACK_LIMITS, students: Math.max(tenant.maxStudents, FREE_FALLBACK_LIMITS.students), teachers: Math.max(tenant.maxTeachers, FREE_FALLBACK_LIMITS.teachers) }
    : {
        students: tenant.maxStudents,
        teachers: tenant.maxTeachers,
        storageMb: tenant.maxStorageMb,
        smsPerMonth: tenant.smsQuotaMonthly,
      };

  return {
    plan: tenant.subscriptionPlan,
    subscriptionStatus: sub?.status ?? null,
    expiresAt,
    expired,
    limits,
    usage: {
      students,
      teachers,
      storageMb: tenant.storageUsedMb,
      smsThisMonth: tenant.smsUsageMonth === monthKey() ? tenant.smsUsedThisMonth : 0,
    },
  };
}

/**
 * Throws 403 PLAN_LIMIT_REACHED when adding `amount` more of `kind` would exceed the school's plan.
 * Call before creating students/teachers (kind STUDENT/TEACHER), sending SMS (SMS, amount = messages)
 * or storing files (STORAGE, amount = megabytes).
 */
export async function assertWithinPlanLimits(tenantId: string, kind: LimitKind, amount = 1): Promise<void> {
  const info = await getTenantLimits(tenantId);
  const map = {
    STUDENT: [info.usage.students, info.limits.students, "students"],
    TEACHER: [info.usage.teachers, info.limits.teachers, "teachers"],
    SMS: [info.usage.smsThisMonth, info.limits.smsPerMonth, "SMS messages this month"],
    STORAGE: [info.usage.storageMb, info.limits.storageMb, "MB of storage"],
  } as const;
  const [used, max, label] = map[kind];
  if (Number(used) + amount > Number(max)) {
    // Students / teachers are free on every tier: this limit is only a safety ceiling against abuse
    // (or a custom limit a super admin set for the school). SMS and storage depend on the plan.
    const people = kind === "STUDENT" || kind === "TEACHER";
    const suffix = people
      ? " Please contact Acadivo support to raise this limit."
      : info.expired
        ? " Your subscription has expired; renew it to restore your plan limits."
        : " Please upgrade your plan.";
    const err = ApiError.forbidden(
      people
        ? `Limit reached: this institution may have up to ${max} ${label} (currently ${used}).${suffix}`
        : `Plan limit reached: your ${info.plan} plan allows ${max} ${label} (currently ${used}).${suffix}`,
      "PLAN_LIMIT_REACHED"
    );
    throw err;
  }
}

/** Record SMS or storage usage after a successful send / upload. */
export async function recordUsage(tenantId: string, kind: "SMS" | "STORAGE", amount: number): Promise<void> {
  if (kind === "STORAGE") {
    await prisma.tenant.update({ where: { id: tenantId }, data: { storageUsedMb: { increment: amount } } });
    return;
  }
  const key = monthKey();
  const t = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { smsUsageMonth: true } });
  if (!t) return;
  if (t.smsUsageMonth !== key) {
    await prisma.tenant.update({ where: { id: tenantId }, data: { smsUsageMonth: key, smsUsedThisMonth: amount } });
  } else {
    await prisma.tenant.update({ where: { id: tenantId }, data: { smsUsedThisMonth: { increment: amount } } });
  }
}

// ─────────────────────────────────────────────
// Platform tenant & school codes
// ─────────────────────────────────────────────

/**
 * WHERE fragment that excludes the internal platform tenant (code SYSTEM, or any tenant that
 * hosts super-admin accounts) from school lists, analytics and audiences.
 */
export const NOT_PLATFORM: Prisma.TenantWhereInput = {
  code: { not: PLATFORM_TENANT_CODE },
  users: { none: { role: "SUPER_ADMIN" } },
};

/**
 * The Prisma soft-delete middleware adds `isDeleted: false` to every read unless the query
 * sets isDeleted itself. Spread this into a where clause to include soft-deleted rows.
 */
export const INCLUDING_DELETED: { isDeleted: Prisma.BoolFilter } = { isDeleted: {} };

export function cityPrefix(city: string): string {
  const key = city.trim().toLowerCase().replace(/\s+/g, " ");
  if (PK_CITY_CODES[key]) return PK_CITY_CODES[key];
  const letters = key.toUpperCase().replace(/[^A-Z]/g, "");
  if (!letters) return "SCH";
  const consonants = letters[0] + letters.slice(1).replace(/[AEIOU]/g, "");
  return (consonants.length >= 3 ? consonants : letters + "XXX").slice(0, 3);
}

/** Suggest the next free school code for a city, e.g. Lahore → LHR001, LHR002, … */
export async function suggestSchoolCode(city: string): Promise<string> {
  const prefix = cityPrefix(city);
  const rows = await prisma.tenant.findMany({ where: { code: { startsWith: prefix }, ...INCLUDING_DELETED }, select: { code: true } });
  let max = 0;
  for (const { code } of rows) {
    const m = new RegExp(`^${prefix}(\\d+)$`).exec(code);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

// ─────────────────────────────────────────────
// Audit trail
// ─────────────────────────────────────────────

export interface AuditInput {
  tenantId: string | null | undefined;
  userId?: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  oldValues?: unknown;
  newValues?: unknown;
  severity?: AuditSeverity;
  req?: Request;
}

/** Best-effort audit write; never throws into the request. */
export async function writeAudit(a: AuditInput): Promise<void> {
  try {
    // Fall back to the request context so no call site can forget actor / network / device.
    const ctx = getRequestContext();
    const tenantId = a.tenantId ?? a.req?.user?.tenantId ?? ctx?.user?.tenantId;
    if (!tenantId) return;
    // This row names the deed itself; the generic request trail must not echo it (reads are never echoed anyway).
    if (a.action !== "READ") markExplicitAudit(a.req);
    await prisma.auditLog.create({
      data: {
        tenantId,
        userId: a.userId ?? a.req?.user?.userId ?? ctx?.user?.id ?? null,
        action: a.action,
        entityType: a.entityType,
        entityId: a.entityId,
        oldValues: a.oldValues === undefined ? undefined : (JSON.parse(JSON.stringify(a.oldValues)) as Prisma.InputJsonValue),
        newValues: a.newValues === undefined ? undefined : (JSON.parse(JSON.stringify(a.newValues)) as Prisma.InputJsonValue),
        severity: a.severity ?? "MEDIUM",
        ipAddress: (a.req?.ip ?? ctx?.ip ?? null)?.slice(0, 100) ?? null,
        userAgent: ((a.req?.headers["user-agent"] as string | undefined) ?? ctx?.userAgent ?? null)?.slice(0, 500) ?? null,
      },
    });
  } catch (err: any) {
    logger.warn(`[audit] write failed: ${err?.message}`);
  }
}

/** Strip secrets before returning a user row. */
/** Fields of a User row that must never be serialised, whoever is asking. */
const USER_SECRET_FIELDS = ["passwordHash", "twoFactorSecret", "twoFactorTempSecret", "twoFactorBackupCodes", "cnicHash", "loginAttempts"] as const;

/**
 * Strip secrets from a User row before it leaves the API. The CNIC column holds ciphertext, so
 * it is replaced by the masked number (`cnicMasked`); `cnic` itself is only filled (decrypted)
 * when `revealCnic` is asked for on a single-record view.
 */
export function safeUser<T extends Record<string, any>>(u: T, opts: { revealCnic?: boolean } = {}): Omit<T, (typeof USER_SECRET_FIELDS)[number]> & { cnicMasked?: string | null } {
  const rest: Record<string, any> = { ...u };
  for (const k of USER_SECRET_FIELDS) delete rest[k];
  if ("cnic" in rest) {
    const stored = rest.cnic as string | null | undefined;
    rest.cnicMasked = maskCnic(stored);
    rest.cnic = opts.revealCnic ? revealCnic(stored) : null;
  }
  return rest as Omit<T, (typeof USER_SECRET_FIELDS)[number]> & { cnicMasked?: string | null };
}
