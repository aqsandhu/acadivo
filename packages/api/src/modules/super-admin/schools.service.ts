/**
 * @file src/modules/super-admin/schools.service.ts
 * @description School (tenant) lifecycle for the platform owner: onboarding, edits,
 * activate / deactivate / suspend, soft delete + restore, and school admin accounts.
 */

import crypto from "crypto";
import { Prisma, TenantStatus, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { hashPassword } from "../../utils/password";
import { logger } from "../../utils/logger";
import { generateUniqueId } from "../../utils/idGenerator";
import { INCLUDING_DELETED, NOT_PLATFORM, getTenantLimits, safeUser, suggestSchoolCode, writeAudit } from "./platform.helpers";
import { deliverNotifications } from "./platform.delivery";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { resolvePlan, startSubscription } from "./subscriptions.service";
import type { ListSchoolsQuery, OnboardSchoolInput, SchoolAccountInput, UpdateSchoolInput } from "./super-admin.validator";
import type { Request } from "express";
import { protectCnic } from "../auth/identity.utils";
import { ON_ROLL } from "../../lib/onRoll";

const ADMIN_SELECT = {
  id: true,
  uniqueId: true,
  role: true,
  firstName: true,
  lastName: true,
  email: true,
  phone: true,
  isActive: true,
  lastLoginAt: true,
} satisfies Prisma.UserSelect;

/** Random readable temporary password that satisfies the password policy. */
export function generateTempPassword(): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnpqrstuvwxyz";
  const digits = "23456789";
  const all = upper + lower + digits;
  const pick = (set: string) => set[crypto.randomInt(set.length)];
  const chars = [pick(upper), pick(lower), pick(digits)];
  while (chars.length < 10) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

function normalizeCnic(cnic?: string): string | undefined {
  if (!cnic) return undefined;
  const d = cnic.replace(/\D/g, "");
  return `${d.slice(0, 5)}-${d.slice(5, 12)}-${d.slice(12)}`;
}

// ── List / detail ──

export async function listSchools(q: ListSchoolsQuery) {
  const where: Prisma.TenantWhereInput = { AND: [NOT_PLATFORM], isDeleted: q.includeDeleted ? INCLUDING_DELETED.isDeleted : false };
  const and = where.AND as Prisma.TenantWhereInput[];
  if (q.status) and.push({ status: q.status });
  if (q.type) and.push({ type: q.type });
  if (q.plan) and.push({ subscriptionPlan: q.plan });
  if (q.city) and.push({ city: { equals: q.city, mode: "insensitive" } });
  if (q.province) and.push({ province: { equals: q.province, mode: "insensitive" } });
  if (q.search) {
    and.push({
      OR: [
        { name: { contains: q.search, mode: "insensitive" } },
        { code: { contains: q.search, mode: "insensitive" } },
        { email: { contains: q.search, mode: "insensitive" } },
        { city: { contains: q.search, mode: "insensitive" } },
        { phone: { contains: q.search } },
      ],
    });
  }

  const [total, rows] = await Promise.all([
    prisma.tenant.count({ where }),
    prisma.tenant.findMany({
      where,
      orderBy: { [q.sortBy]: q.sortOrder },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      select: {
        id: true,
        name: true,
        code: true,
        type: true,
        city: true,
        province: true,
        phone: true,
        email: true,
        logo: true,
        status: true,
        statusReason: true,
        subscriptionPlan: true,
        subscriptionExpiry: true,
        maxStudents: true,
        maxTeachers: true,
        isDeleted: true,
        deletedAt: true,
        createdAt: true,
        _count: { select: { students: { where: ON_ROLL }, teachers: true, parents: true, users: true } },
      },
    }),
  ]);
  return { items: rows, total };
}

export async function getSchool(id: string) {
  const school = await prisma.tenant.findFirst({
    where: { id, ...NOT_PLATFORM, ...INCLUDING_DELETED },
    include: {
      _count: { select: { users: true, students: { where: ON_ROLL }, teachers: true, parents: true, classes: true, admins: true, principals: true } },
      schoolSubscriptions: {
        where: { isDeleted: false },
        orderBy: { createdAt: "desc" },
        take: 10,
        include: { plan: { select: { id: true, name: true, tier: true } } },
      },
      users: {
        where: { role: { in: ["PRINCIPAL", "ADMIN"] }, isDeleted: false },
        select: ADMIN_SELECT,
        orderBy: { createdAt: "asc" },
      },
    },
  });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const { users, ...rest } = school;
  const limits = await getTenantLimits(id);
  const activeUsers30d = await prisma.user.count({
    where: { tenantId: id, isDeleted: false, lastLoginAt: { gte: new Date(Date.now() - 30 * 86400000) } },
  });
  return { ...rest, accounts: users, limits, activeUsers30d };
}

// ── Accounts ──

async function createAccountTx(
  tx: Prisma.TransactionClient,
  tenant: { id: string; code: string },
  input: SchoolAccountInput,
  actorId: string
) {
  const exists = await tx.user.findFirst({ where: { tenantId: tenant.id, email: input.email } });
  if (exists) throw ApiError.conflict("An account with this email already exists in this school", "EMAIL_EXISTS");
  const role: UserRole = input.role;
  const uniqueId = await generateUniqueId(tx, { role, tenantId: tenant.id, schoolCode: tenant.code });
  const temporaryPassword = input.password ? undefined : generateTempPassword();
  const user = await tx.user.create({
    data: {
      uniqueId,
      email: input.email,
      passwordHash: await hashPassword(input.password ?? temporaryPassword!),
      // Chosen by platform staff (or generated): the holder must replace it at first sign-in.
      mustChangePassword: true,
      role,
      tenantId: tenant.id,
      firstName: input.firstName,
      lastName: input.lastName,
      phone: input.phone,
      ...protectCnic(normalizeCnic(input.cnic)), // encrypted at rest + lookup hash, like every other account
      isVerified: true,
      createdBy: actorId,
    },
    select: ADMIN_SELECT,
  });
  if (role === "PRINCIPAL") {
    await tx.principal.create({ data: { userId: user.id, tenantId: tenant.id, joiningDate: new Date(), createdBy: actorId } });
  } else {
    await tx.schoolAdmin.create({ data: { userId: user.id, tenantId: tenant.id, joiningDate: new Date(), createdBy: actorId } });
  }
  return { user, temporaryPassword };
}

async function sendWelcome(user: { email: string | null; phone: string; firstName: string; lastName: string; uniqueId: string; role: string }, schoolName: string) {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const email = require("../../utils/email");
    const url = `${process.env.WEB_URL || "http://localhost:3000"}/login`;
    if (user.email && typeof email.sendWelcomeEmailToUser === "function") {
      await email.sendWelcomeEmailToUser(user.email, `${user.firstName} ${user.lastName}`, user.role, url, user.uniqueId);
    }
  } catch (err: any) {
    logger.warn(`[onboard] welcome email failed: ${err?.message}`);
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const sms = require("../../utils/sms");
    await sms.sendSMS?.(user.phone, `Acadivo: ${schoolName} account ready. Your ID: ${user.uniqueId}. Log in at the Acadivo app or website.`);
  } catch (err: any) {
    logger.warn(`[onboard] welcome SMS failed: ${err?.message}`);
  }
}

export async function createSchoolAccount(tenantId: string, input: SchoolAccountInput, actorId: string, req?: Request) {
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, isDeleted: false, ...NOT_PLATFORM } });
  if (!tenant) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const result = await prisma.$transaction((tx) => createAccountTx(tx, tenant, input, actorId));
  await writeAudit({ req, tenantId, action: "CREATE", entityType: "User", entityId: result.user.id, newValues: { role: input.role, uniqueId: result.user.uniqueId } });
  setImmediate(() => void sendWelcome({ ...result.user, role: input.role }, tenant.name));
  return result;
}

// ── Onboarding ──

export async function onboardSchool(input: OnboardSchoolInput, actorId: string, req?: Request) {
  const code = input.code ?? (await suggestSchoolCode(input.city));
  if (await prisma.tenant.findFirst({ where: { code, ...INCLUDING_DELETED } })) {
    throw ApiError.conflict(`School code ${code} is already taken`, "SCHOOL_CODE_EXISTS");
  }
  const plan = await resolvePlan({ planId: input.planId, tier: input.plan ?? "FREE" });

  const created = await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.create({
      data: {
        name: input.name,
        code,
        type: input.type,
        city: input.city,
        province: input.province,
        address: input.address,
        phone: input.phone,
        email: input.email,
        contactPerson: input.contactPerson,
        logo: input.logoUrl,
        status: "ACTIVE",
        subscriptionPlan: plan.tier,
        maxStudents: plan.maxStudents,
        maxTeachers: plan.maxTeachers,
        maxStorageMb: plan.maxStorageMb,
        smsQuotaMonthly: plan.smsQuotaMonthly,
        createdBy: actorId,
      },
    });
    const subscription = await startSubscription(tx, tenant.id, plan, {
      billingCycle: input.billingCycle,
      status: input.trialDays ? "TRIAL" : "ACTIVE",
      durationDays: input.trialDays || undefined,
      actorId,
    });
    const account = await createAccountTx(tx, tenant, input.admin, actorId);
    return { tenant, subscription, account };
  });

  await writeAudit({
    req,
    tenantId: created.tenant.id,
    action: "CREATE",
    entityType: "Tenant",
    entityId: created.tenant.id,
    newValues: { code, name: input.name, plan: plan.tier },
    severity: "HIGH",
  });
  setImmediate(() => void sendWelcome({ ...created.account.user, role: input.admin.role }, created.tenant.name));
  logger.info(`[super-admin] onboarded school ${code}`);

  return {
    school: created.tenant,
    subscription: created.subscription,
    account: {
      ...created.account.user,
      // Shown once so the owner can hand it to the school. Not stored in plain text anywhere.
      temporaryPassword: created.account.temporaryPassword,
    },
  };
}

export async function updateSchool(id: string, input: UpdateSchoolInput, req?: Request) {
  const school = await prisma.tenant.findFirst({ where: { id, ...NOT_PLATFORM } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const { logoUrl, ...rest } = input;
  const data: Prisma.TenantUpdateInput = { ...rest, updatedByUser: req?.user ? { connect: { id: req.user.userId } } : undefined };
  if (logoUrl !== undefined) data.logo = logoUrl;
  const updated = await prisma.tenant.update({ where: { id }, data });
  await writeAudit({ req, tenantId: id, action: "UPDATE", entityType: "Tenant", entityId: id, oldValues: pick(school, Object.keys(input)), newValues: input });
  return updated;
}

function pick(obj: Record<string, any>, keys: string[]) {
  return Object.fromEntries(keys.map((k) => [k, obj[k === "logoUrl" ? "logo" : k]]));
}

const STATUS_TEXT: Record<string, string> = {
  ACTIVE: "has been activated",
  INACTIVE: "has been deactivated",
  SUSPENDED: "has been suspended",
};

async function notifySchoolAdmins(tenantId: string, template: TemplateRef, senderId: string, data: Record<string, unknown>) {
  const admins = await prisma.user.findMany({
    where: { tenantId, role: { in: ["PRINCIPAL", "ADMIN"] }, isDeleted: false },
    select: { id: true, tenantId: true, email: true, phone: true, firstName: true },
  });
  await deliverNotifications({ recipients: admins, template, type: "ANNOUNCEMENT", priority: "HIGH", senderId, data, channels: ["IN_APP", "PUSH", "EMAIL"] });
}

/**
 * Activate / deactivate / suspend. User rows are NOT mass-deactivated (that would lose
 * individual account states); access is blocked through isTenantActive() at login / auth.
 */
export async function setSchoolStatus(
  id: string,
  status: Extract<TenantStatus, "ACTIVE" | "INACTIVE" | "SUSPENDED">,
  reason: string | undefined,
  notify: boolean,
  actorId: string,
  req?: Request
) {
  const school = await prisma.tenant.findFirst({ where: { id, ...NOT_PLATFORM, ...INCLUDING_DELETED } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  if (school.isDeleted) throw ApiError.badRequest("Restore the school before changing its status", "SCHOOL_DELETED");
  const updated = await prisma.tenant.update({
    where: { id },
    data: { status, statusReason: status === "ACTIVE" ? null : reason ?? null, updatedBy: actorId },
  });
  await writeAudit({
    req,
    tenantId: id,
    action: status === "ACTIVE" ? "ACTIVATE" : "SUSPEND",
    entityType: "Tenant",
    entityId: id,
    oldValues: { status: school.status },
    newValues: { status, reason },
    severity: "HIGH",
  });
  // Active users of the school learn about it in-app (they can still read it if re-activated).
  if (notify && status === "ACTIVE" && school.status !== "ACTIVE") {
    await notifySchoolAdmins(id, tpl("school.statusChanged", { school: school.name, status }), actorId, { kind: "school_status", status });
  } else if (notify && status !== "ACTIVE") {
    await notifySchoolAdmins(id, tpl("school.statusChanged", { school: school.name, status, reason: reason ?? null }), actorId, { kind: "school_status", status });
  }
  return updated;
}

export async function softDeleteSchool(id: string, reason: string | undefined, actorId: string, req?: Request) {
  const school = await prisma.tenant.findFirst({ where: { id, ...NOT_PLATFORM, ...INCLUDING_DELETED } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  if (school.isDeleted) throw ApiError.conflict("School is already deleted", "SCHOOL_ALREADY_DELETED");
  const updated = await prisma.tenant.update({
    where: { id },
    data: { isDeleted: true, deletedAt: new Date(), status: "SUSPENDED", statusReason: reason ?? "Deleted by platform", updatedBy: actorId },
  });
  await writeAudit({ req, tenantId: id, action: "DELETE", entityType: "Tenant", entityId: id, newValues: { reason }, severity: "CRITICAL" });
  return { id: updated.id, code: updated.code, deletedAt: updated.deletedAt };
}

export async function restoreSchool(id: string, actorId: string, req?: Request) {
  const school = await prisma.tenant.findFirst({ where: { id, ...NOT_PLATFORM, ...INCLUDING_DELETED } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  if (!school.isDeleted) throw ApiError.conflict("School is not deleted", "SCHOOL_NOT_DELETED");
  const updated = await prisma.tenant.update({
    where: { id },
    data: { isDeleted: false, deletedAt: null, status: "ACTIVE", statusReason: null, updatedBy: actorId },
  });
  await writeAudit({ req, tenantId: id, action: "ACTIVATE", entityType: "Tenant", entityId: id, newValues: { restored: true }, severity: "HIGH" });
  return updated;
}

export async function listSchoolAccounts(tenantId: string) {
  const users = await prisma.user.findMany({
    where: { tenantId, role: { in: ["PRINCIPAL", "ADMIN"] }, isDeleted: false },
    select: ADMIN_SELECT,
    orderBy: { createdAt: "asc" },
  });
  await writeAudit({ tenantId, action: "READ", entityType: "SchoolAccounts", entityId: tenantId, newValues: { event: "SCHOOL_ACCOUNTS_VIEWED", results: users.length }, severity: "LOW" });
  return users.map((u) => safeUser(u));
}
