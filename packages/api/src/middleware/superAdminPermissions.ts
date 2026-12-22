/**
 * @file src/middleware/superAdminPermissions.ts
 * @description Granular permissions for platform (super admin) users.
 *
 * - Several super-admin accounts can exist. Exactly one (or more) "owner" accounts
 *   hold every permission; the owner creates other super admins and grants each
 *   one or more permission keys.
 * - Permissions are read from the database on every request (SuperAdminProfile),
 *   so revoking a permission takes effect immediately, without re-login.
 * - A SUPER_ADMIN user without a SuperAdminProfile row is treated as an owner
 *   (the original platform account created by the seed).
 */

import { Request, Response, NextFunction, RequestHandler } from "express";
import { prisma } from "../lib/prisma";
import { ApiError } from "../utils/ApiError";

// ── Permission keys ──────────────────────────

export const SA_PERMISSIONS = [
  "SCHOOLS_MANAGE",
  "SUBSCRIPTIONS_MANAGE",
  "ANALYTICS_VIEW",
  "ANNOUNCEMENTS_SEND",
  "ADS_MANAGE",
  "USERS_DATA_VIEW",
  "SUPER_ADMINS_MANAGE",
  "AUDIT_VIEW",
] as const;

export type SuperAdminPermissionKey = (typeof SA_PERMISSIONS)[number];

/** Enum-like accessor: SuperAdminPermission.ADS_MANAGE === "ADS_MANAGE". */
export const SuperAdminPermission = Object.freeze(
  SA_PERMISSIONS.reduce((acc, k) => ({ ...acc, [k]: k }), {} as { [K in SuperAdminPermissionKey]: K })
);

export const SA_PERMISSION_CATALOG: { key: SuperAdminPermissionKey; label: string; labelUr: string; description: string }[] = [
  { key: "SCHOOLS_MANAGE", label: "Manage schools", labelUr: "اسکول مینیج کریں", description: "Onboard, edit, activate, deactivate, suspend and delete schools; create school admin accounts." },
  { key: "SUBSCRIPTIONS_MANAGE", label: "Manage subscriptions", labelUr: "سبسکرپشن مینیج کریں", description: "Create and edit plans; assign, upgrade, downgrade and renew school subscriptions." },
  { key: "ANALYTICS_VIEW", label: "View analytics", labelUr: "اینالیٹکس دیکھیں", description: "Platform dashboard and statistics (schools, users, activity, locations)." },
  { key: "ANNOUNCEMENTS_SEND", label: "Send announcements", labelUr: "اعلانات بھیجیں", description: "System-wide notifications, email and SMS to all or filtered schools." },
  { key: "ADS_MANAGE", label: "Manage advertisements", labelUr: "اشتہارات مینیج کریں", description: "Create, target, publish, pause and track advertisements." },
  { key: "USERS_DATA_VIEW", label: "View all users' data", labelUr: "تمام صارفین کا ڈیٹا دیکھیں", description: "Search and view any student, teacher, parent, principal or administration profile." },
  { key: "SUPER_ADMINS_MANAGE", label: "Manage super admins", labelUr: "سپر ایڈمن مینیج کریں", description: "Create super-admin accounts and grant or revoke their permissions." },
  { key: "AUDIT_VIEW", label: "View audit log", labelUr: "آڈٹ لاگ دیکھیں", description: "Read the audit trail of platform and school actions." },
];

export function isValidPermission(p: string): p is SuperAdminPermissionKey {
  return (SA_PERMISSIONS as readonly string[]).includes(p);
}

export interface SuperAdminAccess {
  userId: string;
  isOwner: boolean;
  permissions: SuperAdminPermissionKey[];
}

declare global {
  namespace Express {
    interface Request {
      superAdmin?: SuperAdminAccess;
    }
  }
}

/** Load a super admin's effective permissions from the database. */
export async function loadSuperAdminAccess(userId: string): Promise<SuperAdminAccess | null> {
  const user = await prisma.user.findFirst({
    where: { id: userId, role: "SUPER_ADMIN", isActive: true, isDeleted: false },
    select: { id: true, superAdminProfile: { select: { isOwner: true, permissions: true } } },
  });
  if (!user) return null;
  const profile = user.superAdminProfile;
  const isOwner = !profile || profile.isOwner;
  const permissions = isOwner
    ? [...SA_PERMISSIONS]
    : (profile!.permissions.filter(isValidPermission) as SuperAdminPermissionKey[]);
  return { userId: user.id, isOwner, permissions };
}

/** Resolve (and cache on req) the caller's super-admin access. Rejects non super admins. */
async function resolveAccess(req: Request): Promise<SuperAdminAccess> {
  if (!req.user) throw ApiError.unauthorized("Authentication required", "AUTH_REQUIRED");
  if (req.user.role !== "SUPER_ADMIN") throw ApiError.forbidden("Super Admin access required", "SA_ONLY");
  if (req.superAdmin) return req.superAdmin;
  const access = await loadSuperAdminAccess(req.user.userId || req.user.id);
  if (!access) throw ApiError.forbidden("Super Admin account is inactive", "SA_INACTIVE");
  req.superAdmin = access;
  return access;
}

/** Any active super admin (permissions loaded onto req.superAdmin). */
export const requireSuperAdminAccess: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  resolveAccess(req).then(() => next(), next);
};

/** Caller must hold ALL of the given permissions. */
export function requireSuperAdminPermission(...required: SuperAdminPermissionKey[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    resolveAccess(req)
      .then((access) => {
        const missing = required.filter((p) => !access.permissions.includes(p));
        if (missing.length) {
          return next(ApiError.forbidden(`Permission denied: requires ${missing.join(", ")}`, "SA_PERMISSION_DENIED"));
        }
        next();
      })
      .catch(next);
  };
}

/** Caller must hold AT LEAST ONE of the given permissions. */
export function requireAnySuperAdminPermission(...anyOf: SuperAdminPermissionKey[]): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    resolveAccess(req)
      .then((access) => {
        if (!anyOf.some((p) => access.permissions.includes(p))) {
          return next(ApiError.forbidden(`Permission denied: requires any of ${anyOf.join(", ")}`, "SA_PERMISSION_DENIED"));
        }
        next();
      })
      .catch(next);
  };
}

/** Caller must be a platform owner. */
export const requireSuperAdminOwner: RequestHandler = (req, _res, next) => {
  resolveAccess(req)
    .then((access) => (access.isOwner ? next() : next(ApiError.forbidden("Only the platform owner can do this", "SA_OWNER_ONLY"))))
    .catch(next);
};

/**
 * Guard for school (tenant) data routes that also admit SUPER_ADMIN (fee, results, exams,
 * exports …). Without it a sub super admin holding e.g. only ADS_MANAGE could read or change
 * any school's records through those routes. Other roles pass straight through.
 *   read  (GET/HEAD/OPTIONS) → USERS_DATA_VIEW
 *   write (anything else)    → SCHOOLS_MANAGE
 * Platform owners hold every permission.
 */
export const superAdminTenantDataGuard: RequestHandler = (req, _res, next) => {
  if (req.user?.role !== "SUPER_ADMIN") return next();
  const needed: SuperAdminPermissionKey = ["GET", "HEAD", "OPTIONS"].includes(req.method) ? "USERS_DATA_VIEW" : "SCHOOLS_MANAGE";
  resolveAccess(req)
    .then((access) =>
      access.permissions.includes(needed) ? next() : next(ApiError.forbidden(`Permission denied: requires ${needed}`, "SA_PERMISSION_DENIED"))
    )
    .catch(next);
};

/** Pure helper for services / UI decisions. */
export function hasSuperAdminPermission(access: SuperAdminAccess | undefined, permission: SuperAdminPermissionKey): boolean {
  return !!access && access.permissions.includes(permission);
}
