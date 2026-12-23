// ═══════════════════════════════════════════════
// Staff duties — extra module permissions a school gives to a staff account:
//   LIBRARIAN        → may run the library (catalogue, issue/return, fines)
//   CANTEEN_MANAGER  → may run the canteen (menu, orders, wallet top-ups)
// PRINCIPAL / ADMIN (and SUPER_ADMIN) always have both; a TEACHER (or a
// specific ADMIN account) can be flagged by the principal/administration.
// ═══════════════════════════════════════════════

import { StaffModulePermission } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { Actor, fullName, isStaff } from "../academic-common/access";

export type Duty = StaffModulePermission;

/** Roles that may be given a duty. */
const DUTY_ROLES = ["TEACHER", "ADMIN"] as const;

export async function hasDuty(tenantId: string, userId: string, duty: Duty): Promise<boolean> {
  const g = await prisma.staffModuleGrant.findUnique({ where: { tenantId_userId_permission: { tenantId, userId, permission: duty } }, select: { id: true } });
  return Boolean(g);
}

/** Staff always; a teacher only with the duty. */
export async function canRun(actor: Actor, duty: Duty): Promise<boolean> {
  if (isStaff(actor)) return true;
  if (actor.role === "TEACHER") return hasDuty(actor.tenantId, actor.userId, duty);
  return false;
}

export async function requireDuty(actor: Actor, duty: Duty, message: string): Promise<void> {
  if (!(await canRun(actor, duty))) throw ApiError.forbidden(message, "DUTY_REQUIRED");
}

export function requireSchoolStaff(actor: Actor, message = "Only the principal or administration can do this"): void {
  if (!isStaff(actor)) throw ApiError.forbidden(message, "RBAC_FORBIDDEN");
}

export async function listDutyHolders(actor: Actor, duty: Duty) {
  requireSchoolStaff(actor);
  const grants = await prisma.staffModuleGrant.findMany({ where: { tenantId: actor.tenantId, permission: duty }, orderBy: { createdAt: "asc" } });
  const users = await prisma.user.findMany({
    where: { tenantId: actor.tenantId, id: { in: grants.map((g) => g.userId) }, isDeleted: false },
    select: { id: true, uniqueId: true, firstName: true, lastName: true, role: true, isActive: true },
  });
  const byId = new Map(users.map((u) => [u.id, u]));
  return grants
    .filter((g) => byId.has(g.userId))
    .map((g) => {
      const u = byId.get(g.userId)!;
      return { userId: u.id, uniqueId: u.uniqueId, name: fullName(u), role: u.role, isActive: u.isActive, grantedAt: g.createdAt };
    });
}

export async function grantDuty(actor: Actor, duty: Duty, input: { userId?: string; uniqueId?: string }) {
  requireSchoolStaff(actor);
  if (!input.userId && !input.uniqueId) throw ApiError.badRequest("userId or uniqueId is required", "VALIDATION_ERROR");
  const user = await prisma.user.findFirst({
    where: { tenantId: actor.tenantId, isDeleted: false, ...(input.userId ? { id: input.userId } : { uniqueId: input.uniqueId!.trim().toUpperCase() }) },
    select: { id: true, uniqueId: true, firstName: true, lastName: true, role: true, isActive: true },
  });
  if (!user) throw ApiError.notFound("Staff member not found in this school", "USER_NOT_FOUND");
  if (!(DUTY_ROLES as readonly string[]).includes(user.role)) throw ApiError.badRequest("Only a teacher or an administration account can be given this duty", "INVALID_ROLE");
  await prisma.staffModuleGrant.upsert({
    where: { tenantId_userId_permission: { tenantId: actor.tenantId, userId: user.id, permission: duty } },
    create: { tenantId: actor.tenantId, userId: user.id, permission: duty, grantedBy: actor.userId },
    update: {},
  });
  return { userId: user.id, uniqueId: user.uniqueId, name: fullName(user), role: user.role, isActive: user.isActive };
}

export async function revokeDuty(actor: Actor, duty: Duty, userId: string) {
  requireSchoolStaff(actor);
  const res = await prisma.staffModuleGrant.deleteMany({ where: { tenantId: actor.tenantId, userId, permission: duty } });
  if (res.count === 0) throw ApiError.notFound("This person does not have the duty", "DUTY_NOT_FOUND");
  return { userId, removed: true };
}
