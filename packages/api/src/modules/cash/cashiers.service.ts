// Cashier accounts: a school's office makes CSH-… accounts, the super admin makes SC-… accounts.

import { AuditAction, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { hashPassword } from "../../utils/password";
import { generateUniqueId } from "../../utils/idGenerator";
import { normalizePkPhone } from "../auth/identity.utils";
import { initialCredentials } from "../auth/initialCredentials";
import { sendSms } from "../auth/auth.messaging";
import { audit } from "../auth/auth.audit";
import { revokeAllForUser } from "../auth/token.service";
import { disconnectUser } from "../../realtime";
import { fullName } from "../academic-common/access";
import { CashActor, isPlatformSide } from "./cash.types";
import { presentSessions } from "./cash.service";

export interface CashierInput {
  firstName: string;
  lastName?: string;
  phone: string;
  email?: string | null;
  password?: string;
  isActive?: boolean;
}

const roleFor = (actor: CashActor): UserRole => (isPlatformSide(actor.role) ? "SUPER_CASHIER" : "CASHIER");
const select = { id: true, uniqueId: true, firstName: true, lastName: true, phone: true, email: true, isActive: true, passwordSetupRequired: true, mustChangePassword: true, lastLoginAt: true, createdAt: true } satisfies Prisma.UserSelect;

async function present(users: Array<Prisma.UserGetPayload<{ select: typeof select }>>) {
  const open = await presentSessions(await prisma.cashSession.findMany({ where: { openKey: { in: users.map((u) => u.id) }, cashierId: { in: users.map((u) => u.id) } } }));
  return users.map((u) => {
    const s = open.find((o) => o.cashier.id === u.id);
    return { ...u, name: fullName(u), openSession: s ? { id: s.id, number: s.number, openedAt: s.openedAt, expected: s.expected } : null };
  });
}

export async function listCashiers(actor: CashActor) {
  return present(await prisma.user.findMany({ where: { tenantId: actor.tenantId, role: roleFor(actor) }, select, orderBy: [{ isActive: "desc" }, { createdAt: "asc" }] }));
}

function phoneOf(raw: string): string {
  const phone = normalizePkPhone(raw);
  if (!phone) throw ApiError.badRequest("A valid Pakistani mobile number is required", "INVALID_PHONE");
  return phone;
}

async function assertEmailFree(actor: CashActor, email: string | null | undefined, exceptId?: string) {
  if (!email) return;
  const clash = await prisma.user.findFirst({ where: { tenantId: actor.tenantId, email: { equals: email, mode: "insensitive" }, isDeleted: {}, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (clash) throw ApiError.conflict("This email is already used by another account", "EMAIL_EXISTS");
}

/** The sign-in code goes to this number: two cashiers on one phone could open each other's drawer. */
async function assertPhoneFree(actor: CashActor, phone: string, exceptId?: string) {
  const clash = await prisma.user.findFirst({ where: { tenantId: actor.tenantId, role: roleFor(actor), phone, isActive: true, ...(exceptId ? { NOT: { id: exceptId } } : {}) }, select: { id: true } });
  if (clash) throw ApiError.conflict("Another cashier already uses this mobile number. Each cashier needs an own number for the sign-in code.", "CASHIER_PHONE_EXISTS");
}

export async function createCashier(actor: CashActor, input: CashierInput) {
  const platform = isPlatformSide(actor.role);
  // No text message goes out for platform accounts, so they start with a temporary password.
  if (platform && (!input.email || !input.password)) throw ApiError.badRequest("An email and a temporary password are needed for a super cashier", "VALIDATION_ERROR");
  const role = roleFor(actor);
  const phone = phoneOf(input.phone);
  const email = input.email ? input.email.toLowerCase() : null;
  await assertEmailFree(actor, email);
  await assertPhoneFree(actor, phone);
  const school = await prisma.tenant.findUniqueOrThrow({ where: { id: actor.tenantId }, select: { code: true, name: true } });
  const { fields, temporaryPassword } = await initialCredentials(input.password);
  const user = await prisma.$transaction(async (tx) =>
    tx.user.create({
      data: {
        uniqueId: await generateUniqueId(tx, { role, tenantId: actor.tenantId, schoolCode: school.code }),
        tenantId: actor.tenantId, role, firstName: input.firstName, lastName: input.lastName ?? "", phone, email,
        ...fields, isVerified: platform, createdBy: actor.userId,
      },
      select,
    })
  );
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.CREATE, entityType: "Cashier", entityId: user.id, event: "CASHIER_CREATED", severity: "HIGH", meta: { uniqueId: user.uniqueId, role } });
  if (fields.passwordSetupRequired) {
    await sendSms(phone, `Welcome to Acadivo, ${school.name}. Your cashier ID is ${user.uniqueId}. Open the Acadivo app or website, choose "First time here?", enter ${user.uniqueId} and set your password with the code we text you.`).catch(() => false);
  }
  // Shown once: only when no password was typed and this server cannot text a code.
  return { ...(await present([user]))[0], temporaryPassword };
}

export async function updateCashier(actor: CashActor, id: string, input: Partial<CashierInput>) {
  const before = await prisma.user.findFirst({ where: { id, tenantId: actor.tenantId, role: roleFor(actor) }, select });
  if (!before) throw ApiError.notFound("Cashier not found", "CASHIER_NOT_FOUND");
  if (input.isActive === false && before.isActive && (await prisma.cashSession.findUnique({ where: { openKey: id }, select: { id: true } }))) {
    throw ApiError.conflict("This cashier's drawer is still open. It has to be counted and closed first.", "DRAWER_STILL_OPEN");
  }
  if (input.email !== undefined) await assertEmailFree(actor, input.email, id);
  if (input.phone !== undefined && phoneOf(input.phone) !== before.phone) await assertPhoneFree(actor, phoneOf(input.phone), id);
  const user = await prisma.user.update({
    where: { id },
    data: {
      updatedBy: actor.userId,
      ...(input.firstName !== undefined ? { firstName: input.firstName } : {}),
      ...(input.lastName !== undefined ? { lastName: input.lastName } : {}),
      ...(input.phone !== undefined ? { phone: phoneOf(input.phone) } : {}),
      ...(input.email !== undefined ? { email: input.email ? input.email.toLowerCase() : null } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.password ? { passwordHash: await hashPassword(input.password), passwordSetupRequired: false, mustChangePassword: true, passwordChangedAt: new Date() } : {}),
    },
    select,
  });
  if (input.password || input.isActive === false) {
    await revokeAllForUser(id, input.isActive === false ? "deactivated" : "password reset");
    disconnectUser(id, input.isActive === false ? "deactivated" : "password reset");
  }
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.UPDATE, entityType: "Cashier", entityId: id, event: "CASHIER_UPDATED", severity: "HIGH", meta: { uniqueId: user.uniqueId, changed: Object.keys(input) } });
  return (await present([user]))[0];
}
