// Shared bits of the cash office (docs/CASH_OFFICE_CONTRACT.md).

import type { Request } from "express";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { fullName } from "../academic-common/access";
import { pkDateKey } from "../academic-common/dates";
import { academicNotify } from "../academic-common/notify";
import type { TemplateRef } from "../../i18n/notificationTemplates";

export type Tx = Prisma.TransactionClient;
export type Db = Tx | typeof prisma;

/**
 * Who is at the cash office. The tenant is ALWAYS the caller's own: a super admin's `?tenantId=`
 * is ignored here on purpose, so the platform can never look into a school's drawers.
 */
export interface CashActor {
  userId: string;
  role: string;
  tenantId: string;
}

export function cashActor(req: Request): CashActor {
  const u = req.user;
  if (!u) throw ApiError.unauthorized("Authentication required", "AUTH_REQUIRED");
  return { userId: u.userId, role: u.role, tenantId: u.tenantId };
}

/** Roles that own a drawer. */
export const isDrawerRole = (role: string) => role === "CASHIER" || role === "SUPER_CASHIER";
/** The platform's side (plan sales) as opposed to a school's. */
export const isPlatformSide = (role: string) => role === "SUPER_CASHIER" || role === "SUPER_ADMIN";

export const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
export const money = (x: number) => Math.round(x * 100) / 100;

export interface PersonRef {
  id: string;
  name: string;
  uniqueId: string;
  role: string;
}

/** Names for a set of user ids (removed accounts included: history keeps its names). */
export async function people(ids: Array<string | null | undefined>): Promise<Map<string, PersonRef>> {
  const wanted = [...new Set(ids.filter((x): x is string => !!x))];
  if (!wanted.length) return new Map();
  const rows = await prisma.user.findMany({
    where: { id: { in: wanted }, isDeleted: {} },
    select: { id: true, firstName: true, lastName: true, uniqueId: true, role: true },
  });
  return new Map(rows.map((u) => [u.id, { id: u.id, name: fullName(u), uniqueId: u.uniqueId, role: u.role }]));
}

export const brief = (p?: PersonRef | null) => (p ? { id: p.id, name: p.name, uniqueId: p.uniqueId } : null);

/** School code for printed numbers; the platform's own tenant prints as ACD. */
async function codeOf(tx: Db, tenantId: string): Promise<string> {
  const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { code: true } });
  return !t ? "SCH" : t.code === "SYSTEM" ? "ACD" : t.code;
}

/** PREFIX-CODE-YYMMDD-NN, numbered per tenant per Pakistan day (row-locked counter). */
export async function nextNumber(tx: Tx, prefix: "CD" | "CV", tenantId: string, pad: number): Promise<string> {
  const ymd = pkDateKey().replace(/-/g, "").slice(2);
  const scope = `${prefix}:${tenantId}`;
  const c = await tx.idCounter.upsert({
    where: { scope_prefix: { scope, prefix: ymd } },
    create: { scope, prefix: ymd, lastValue: 1 },
    update: { lastValue: { increment: 1 } },
  });
  return `${prefix}-${await codeOf(tx, tenantId)}-${ymd}-${String(c.lastValue).padStart(pad, "0")}`;
}

/** The people who check the cashier's work: the school's office, or super admins who manage subscriptions. */
export async function officeUserIds(tenantId: string, platform: boolean): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { tenantId, isActive: true, isDeleted: false, role: { in: platform ? ["SUPER_ADMIN"] : ["PRINCIPAL", "ADMIN"] } },
    select: { id: true, superAdminProfile: { select: { isOwner: true, permissions: true } } },
  });
  return users
    .filter((u) => !platform || !u.superAdminProfile || u.superAdminProfile.isOwner || u.superAdminProfile.permissions.includes("SUBSCRIPTIONS_MANAGE"))
    .map((u) => u.id);
}

export async function tell(actor: CashActor, userIds: string[], template: TemplateRef, data: Record<string, unknown>, priority: "LOW" | "NORMAL" | "HIGH" = "NORMAL") {
  await academicNotify({ tenantId: actor.tenantId, userIds: userIds.filter((id) => id !== actor.userId), template, type: "FEE_DUE", priority, senderId: actor.userId, data });
}
