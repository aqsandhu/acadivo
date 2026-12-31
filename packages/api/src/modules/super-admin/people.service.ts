/**
 * @file src/modules/super-admin/people.service.ts
 * @description Cross-school user data (USERS_DATA_VIEW), super-admin accounts and their
 * permissions (SUPER_ADMINS_MANAGE), and the audit log (AUDIT_VIEW).
 */

import { Prisma } from "@prisma/client";
import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { hashPassword } from "../../utils/password";
import { generateUniqueId } from "../../utils/idGenerator";
import {
  SA_PERMISSIONS,
  SuperAdminAccess,
  SuperAdminPermissionKey,
} from "../../middleware/superAdminPermissions";
import { safeUser, writeAudit } from "./platform.helpers";
import type { AuditQuery, CreateSuperAdminInput, SearchUsersQuery } from "./super-admin.validator";
import { cnicLookupHash } from "../auth/identity.utils";

const USER_LIST_SELECT = {
  id: true,
  uniqueId: true,
  role: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  avatar: true,
  city: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  tenant: { select: { id: true, name: true, code: true, city: true, province: true, type: true, status: true } },
} satisfies Prisma.UserSelect;

// ── All users (cross-school) ──

/**
 * A phone number is stored as it was typed (0300-1234567) or as +923001234567. Whatever way the searcher
 * writes it (03001234567, 0300-1234567, +92 300 1234567), look for every stored form.
 */
export function phoneForms(word: string): string[] {
  const forms = new Set([word]);
  const digits = word.replace(/\D/g, "");
  if (digits.length >= 7 && /^[+\d][\d\s()-]*$/.test(word)) {
    forms.add(digits);
    if (digits.length >= 10) {
      const local = digits.slice(-10); // 3001234567
      forms.add(local);
      forms.add(`${local.slice(0, 3)}-${local.slice(3)}`); // 300-1234567, inside 0300-1234567
    }
  }
  return [...forms];
}

export async function searchUsers(q: SearchUsersQuery) {
  const and: Prisma.UserWhereInput[] = [{ isDeleted: false }];
  if (q.role) and.push({ role: q.role });
  if (q.tenantId) and.push({ tenantId: q.tenantId });
  if (q.schoolCode) and.push({ tenant: { code: { equals: q.schoolCode, mode: "insensitive" } } });
  if (q.city) and.push({ tenant: { city: { equals: q.city, mode: "insensitive" } } });
  if (q.isActive !== undefined) and.push({ isActive: q.isActive });
  if (q.uniqueId) and.push({ uniqueId: { equals: q.uniqueId.trim(), mode: "insensitive" } });
  if (q.phone) and.push({ phone: { contains: q.phone.replace(/[\s-]/g, "").slice(-10) } });
  if (q.q) {
    // Every word must match one of the identity fields ("ali khan" → first + last name).
    for (const word of q.q.split(/\s+/).filter(Boolean).slice(0, 5)) {
      and.push({
        OR: [
          { firstName: { contains: word, mode: "insensitive" } },
          { lastName: { contains: word, mode: "insensitive" } },
          { email: { contains: word, mode: "insensitive" } },
          { uniqueId: { contains: word, mode: "insensitive" } },
          ...phoneForms(word).map((p) => ({ phone: { contains: p } })),
          // CNIC is encrypted at rest: match the whole number through its keyed lookup hash.
          ...(cnicLookupHash(word) ? [{ cnicHash: cnicLookupHash(word) as string }] : []),
        ],
      });
    }
  }
  const where: Prisma.UserWhereInput = { AND: and };
  const [total, items] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where,
      select: USER_LIST_SELECT,
      orderBy: [{ createdAt: "desc" }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
  ]);
  // Platform staff looking through people's data across schools is itself a recorded event.
  // The search text is not stored (it can be a name, phone or CNIC) — only which filters were used.
  await writeAudit({
    tenantId: q.tenantId ?? undefined,
    action: "READ",
    entityType: "UserSearch",
    entityId: q.tenantId ?? "-",
    newValues: { event: "USER_SEARCH", filters: Object.keys(q).filter((k) => !["page", "limit"].includes(k) && (q as Record<string, unknown>)[k] !== undefined), role: q.role, results: total, page: q.page },
    severity: "LOW",
  });
  return { items, total };
}

export async function getUserProfile(id: string, req?: Request) {
  const user = await prisma.user.findFirst({
    where: { id, isDeleted: false },
    include: {
      tenant: { select: { id: true, name: true, code: true, city: true, province: true, type: true, status: true } },
      principal: true,
      admin: true,
      superAdminProfile: { select: { isOwner: true, permissions: true } },
      teacher: {
        include: {
          assignedClass: { select: { id: true, name: true } },
          assignedSection: { select: { id: true, name: true } },
          subjects: {
            where: { isActive: true },
            select: { subject: { select: { id: true, name: true } }, class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } } },
          },
        },
      },
      student: {
        include: {
          class: { select: { id: true, name: true, grade: true } },
          section: { select: { id: true, name: true } },
          parentLinks: {
            select: {
              relation: true,
              isPrimary: true,
              parent: { select: { user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, phone: true, email: true } } } },
            },
          },
        },
      },
      parent: {
        include: {
          children: {
            select: {
              relation: true,
              student: {
                select: {
                  rollNumber: true,
                  class: { select: { id: true, name: true } },
                  section: { select: { id: true, name: true } },
                  user: { select: { id: true, uniqueId: true, firstName: true, lastName: true } },
                },
              },
            },
          },
        },
      },
    },
  });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");

  const [notifications, messagesSent, lastLogins] = await Promise.all([
    prisma.notification.count({ where: { userId: id, isDeleted: false } }),
    prisma.message.count({ where: { senderId: id, isDeleted: false } }),
    prisma.loginHistory.findMany({
      where: { userId: id },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { createdAt: true, status: true, deviceType: true, ipAddress: true },
    }),
  ]);

  // Viewing another person's profile is logged (privacy).
  await writeAudit({ req, tenantId: user.tenantId, action: "READ", entityType: "User", entityId: id, severity: "LOW" });

  return { ...safeUser(user, { revealCnic: true }), stats: { notifications, messagesSent }, recentLogins: lastLogins };
}

// ── Super admins ──

const SA_SELECT = {
  id: true,
  uniqueId: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  isActive: true,
  lastLoginAt: true,
  createdAt: true,
  superAdminProfile: { select: { isOwner: true, permissions: true, createdById: true } },
} satisfies Prisma.UserSelect;

function shapeSuperAdmin(u: Prisma.UserGetPayload<{ select: typeof SA_SELECT }>) {
  const isOwner = !u.superAdminProfile || u.superAdminProfile.isOwner;
  const { superAdminProfile, ...rest } = u;
  return {
    ...rest,
    isOwner,
    permissions: isOwner ? [...SA_PERMISSIONS] : superAdminProfile!.permissions,
    createdById: superAdminProfile?.createdById ?? null,
  };
}

export async function listSuperAdmins() {
  const users = await prisma.user.findMany({
    where: { role: "SUPER_ADMIN", isDeleted: false },
    select: SA_SELECT,
    orderBy: { createdAt: "asc" },
  });
  return users.map(shapeSuperAdmin);
}

export async function getMe(access: SuperAdminAccess) {
  const user = await prisma.user.findUnique({ where: { id: access.userId }, select: SA_SELECT });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  return { ...shapeSuperAdmin(user), permissions: access.permissions, isOwner: access.isOwner };
}

/** A non-owner may only grant what it has itself; only owners grant SUPER_ADMINS_MANAGE. */
function assertCanGrant(actor: SuperAdminAccess, permissions: SuperAdminPermissionKey[]) {
  if (actor.isOwner) return;
  const notHeld = permissions.filter((p) => !actor.permissions.includes(p));
  if (notHeld.length) throw ApiError.forbidden(`You cannot grant permissions you do not have: ${notHeld.join(", ")}`, "SA_GRANT_DENIED");
  if (permissions.includes("SUPER_ADMINS_MANAGE")) {
    throw ApiError.forbidden("Only the platform owner can grant SUPER_ADMINS_MANAGE", "SA_GRANT_DENIED");
  }
}

async function loadTarget(id: string, actor: SuperAdminAccess) {
  const target = await prisma.user.findFirst({ where: { id, role: "SUPER_ADMIN", isDeleted: false }, select: SA_SELECT });
  if (!target) throw ApiError.notFound("Super admin not found", "SA_NOT_FOUND");
  if (target.id === actor.userId) throw ApiError.forbidden("You cannot change your own access", "SA_SELF_CHANGE");
  const targetIsOwner = !target.superAdminProfile || target.superAdminProfile.isOwner;
  if (targetIsOwner) throw ApiError.forbidden("The platform owner account cannot be changed here", "SA_OWNER_PROTECTED");
  return target;
}

export async function createSuperAdmin(input: CreateSuperAdminInput, actor: SuperAdminAccess, actorTenantId: string, req?: Request) {
  const permissions = [...new Set(input.permissions)];
  assertCanGrant(actor, permissions);
  const dup = await prisma.user.findFirst({ where: { role: "SUPER_ADMIN", email: input.email, isDeleted: false } });
  if (dup) throw ApiError.conflict("A super admin with this email already exists", "EMAIL_EXISTS");

  const user = await prisma.$transaction(async (tx) => {
    const uniqueId = await generateUniqueId(tx, { role: "SUPER_ADMIN" });
    const created = await tx.user.create({
      data: {
        uniqueId,
        email: input.email,
        passwordHash: await hashPassword(input.password),
        // Set by another administrator: must be replaced at first sign-in.
        mustChangePassword: true,
        role: "SUPER_ADMIN",
        tenantId: actorTenantId,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        isVerified: true,
        createdBy: actor.userId,
      },
    });
    await tx.superAdminProfile.create({ data: { userId: created.id, permissions, isOwner: false, createdById: actor.userId } });
    return tx.user.findUniqueOrThrow({ where: { id: created.id }, select: SA_SELECT });
  });
  await writeAudit({ req, tenantId: actorTenantId, action: "CREATE", entityType: "SuperAdmin", entityId: user.id, newValues: { permissions }, severity: "CRITICAL" });
  return shapeSuperAdmin(user);
}

export async function updateSuperAdminPermissions(id: string, permissions: SuperAdminPermissionKey[], actor: SuperAdminAccess, req?: Request) {
  const target = await loadTarget(id, actor);
  const next = [...new Set(permissions)];
  const prev = target.superAdminProfile?.permissions ?? [];
  // A non-owner can neither add nor remove permissions it does not hold itself.
  const changed = [...next.filter((p) => !prev.includes(p)), ...prev.filter((p) => !next.includes(p as SuperAdminPermissionKey))] as SuperAdminPermissionKey[];
  assertCanGrant(actor, changed);
  await prisma.superAdminProfile.upsert({
    where: { userId: id },
    create: { userId: id, permissions: next, createdById: actor.userId },
    update: { permissions: next },
  });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "UPDATE", entityType: "SuperAdmin", entityId: id, oldValues: { permissions: prev }, newValues: { permissions: next }, severity: "CRITICAL" });
  const updated = await prisma.user.findUniqueOrThrow({ where: { id }, select: SA_SELECT });
  return shapeSuperAdmin(updated);
}

export async function setSuperAdminStatus(id: string, isActive: boolean, actor: SuperAdminAccess, req?: Request) {
  const target = await loadTarget(id, actor);
  if (!actor.isOwner && target.superAdminProfile?.permissions.includes("SUPER_ADMINS_MANAGE")) {
    throw ApiError.forbidden("Only the platform owner can deactivate another manager", "SA_OWNER_ONLY");
  }
  await prisma.user.update({ where: { id }, data: { isActive, updatedBy: actor.userId } });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: isActive ? "ACTIVATE" : "SUSPEND", entityType: "SuperAdmin", entityId: id, severity: "CRITICAL" });
  const updated = await prisma.user.findUniqueOrThrow({ where: { id }, select: SA_SELECT });
  return shapeSuperAdmin(updated);
}

// ── Audit ──

export async function listAuditLogs(q: AuditQuery) {
  const where: Prisma.AuditLogWhereInput = { isDeleted: false };
  if (q.tenantId) where.tenantId = q.tenantId;
  if (q.userId) where.userId = q.userId;
  if (q.action) where.action = q.action;
  if (q.severity) where.severity = q.severity;
  if (q.entityType) where.entityType = { equals: q.entityType, mode: "insensitive" };
  if (q.entityId) where.entityId = q.entityId;
  if (q.ipAddress) where.ipAddress = q.ipAddress;
  // Named security events (LOGIN_FAILED, PASSWORD_CHANGED, 2FA_DISABLED, USER_SEARCH …) live in newValues.
  if (q.event) where.OR = [{ newValues: { path: ["event"], equals: q.event } }, { newValues: { path: ["_action"], equals: q.event } }];
  if (q.from || q.to) where.createdAt = { gte: q.from, lte: q.to };
  const [total, items] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      include: {
        user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, role: true } },
        tenant: { select: { id: true, name: true, code: true } },
      },
    }),
  ]);
  return { items, total };
}
