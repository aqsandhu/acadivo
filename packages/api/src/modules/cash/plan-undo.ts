// What a plan payment changed, and how to take it back. The "effect" is stored on the payment when
// it is recorded; a reversal restores the state before it, but only while nothing newer was bought
// on top (a later sale is never undone by accident).

import { Prisma, SchoolSubscriptionStatus } from "@prisma/client";
import type { Tx } from "./cash.types";

export interface SchoolPlanEffect {
  type: "SCHOOL";
  subscriptionId: string;
  /** The subscription that was running before (null: none, or already over). */
  previousId: string | null;
  previousStatus: SchoolSubscriptionStatus | null;
}
export interface StudentPlanEffect {
  type: "STUDENT";
  periodEnd: string;
  /** End of the period that was running before (null: none). */
  previousEnd: string | null;
}
/** How the period was sold, for the receipt. */
export interface SoldPeriod {
  unit: "MONTH" | "YEAR";
  count: number;
}
export type PlanEffect = (SchoolPlanEffect | StudentPlanEffect) & { sold?: SoldPeriod };

/**
 * The state a sale started from may itself be unpaid: its receipt was taken back while a newer
 * sale sat on top, so its plan was left alone (planRolledBack = false). Such a state is never
 * restored. Returns that receipt's effect, to go on to the state before it.
 */
async function unpaidState(tx: Tx, where: Prisma.BillingPaymentWhereInput): Promise<PlanEffect | null> {
  const rows = await tx.billingPayment.findMany({ where: { ...where, status: "REVERSED" }, select: { id: true, effect: true } });
  if (!rows.length) return null;
  const left = await tx.paymentReversal.findFirst({ where: { paymentId: { in: rows.map((r) => r.id) }, status: "APPROVED", planRolledBack: false }, select: { paymentId: true } });
  return left ? (rows.find((r) => r.id === left.paymentId)!.effect as unknown as PlanEffect) : null;
}

export async function undoPlanPayment(tx: Tx, payment: Prisma.BillingPaymentGetPayload<object>, actorId: string): Promise<boolean> {
  const e = payment.effect as unknown as PlanEffect | null;
  if (!e) return false;
  const now = new Date();
  if (e.type === "STUDENT") {
    if (!payment.studentId) return false;
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${payment.studentId} FOR NO KEY UPDATE`; // like a sale
    const sub = await tx.studentAiSubscription.findUnique({ where: { studentId: payment.studentId } });
    if (!sub || sub.status !== "ACTIVE" || sub.periodEnd.toISOString() !== e.periodEnd) return false;
    let previousEnd = e.previousEnd;
    for (let i = 0; previousEnd && i < 50; i++) {
      const unpaid = await unpaidState(tx, { studentId: payment.studentId, kind: "STUDENT_AI", effect: { path: ["periodEnd"], equals: previousEnd } });
      if (unpaid?.type !== "STUDENT") break;
      previousEnd = unpaid.previousEnd;
    }
    const back = previousEnd ? new Date(previousEnd) : null;
    await tx.studentAiSubscription.update({ where: { id: sub.id }, data: back && back > now ? { periodEnd: back } : { status: "CANCELLED", periodEnd: now } });
    return true;
  }
  await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${payment.tenantId} FOR NO KEY UPDATE`; // like a sale
  const current = await tx.schoolSubscription.findFirst({ where: { tenantId: payment.tenantId, isDeleted: false }, orderBy: { createdAt: "desc" } });
  if (!current || current.id !== e.subscriptionId || current.status === "CANCELLED") return false;
  // The newest subscription row decides what a school may use, so an undone sale leaves the list.
  await tx.schoolSubscription.update({ where: { id: current.id }, data: { status: "CANCELLED", isDeleted: true, deletedAt: now, updatedBy: actorId } });
  let previousId = e.previousId;
  let previousStatus = e.previousStatus;
  for (let i = 0; previousId && i < 50; i++) {
    const unpaid = await unpaidState(tx, { tenantId: payment.tenantId, kind: "INSTITUTION", effect: { path: ["subscriptionId"], equals: previousId } });
    if (unpaid?.type !== "SCHOOL") break;
    previousId = unpaid.previousId;
    previousStatus = unpaid.previousStatus;
  }
  const before = previousId ? await tx.schoolSubscription.findUnique({ where: { id: previousId }, include: { plan: true } }) : null;
  const running = before && before.endDate > now ? before : null;
  if (running) await tx.schoolSubscription.update({ where: { id: running.id }, data: { status: previousStatus ?? "ACTIVE", updatedBy: actorId } });
  const plan = running?.plan ?? (await tx.platformPlan.findFirst({ where: { tier: "FREE", isActive: true }, orderBy: { sortOrder: "asc" } }));
  await tx.tenant.update({
    where: { id: payment.tenantId },
    data: {
      subscriptionPlan: running?.plan.tier ?? "FREE",
      subscriptionExpiry: running?.endDate ?? null,
      ...(plan ? { maxStudents: plan.maxStudents, maxTeachers: plan.maxTeachers, maxStorageMb: plan.maxStorageMb, smsQuotaMonthly: plan.smsQuotaMonthly } : {}),
    },
  });
  return true;
}
