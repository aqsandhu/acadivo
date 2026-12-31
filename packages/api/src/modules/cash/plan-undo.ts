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

export async function undoPlanPayment(tx: Tx, payment: Prisma.BillingPaymentGetPayload<object>, actorId: string): Promise<boolean> {
  const e = payment.effect as unknown as PlanEffect | null;
  if (!e) return false;
  const now = new Date();
  if (e.type === "STUDENT") {
    if (!payment.studentId) return false;
    const sub = await tx.studentAiSubscription.findUnique({ where: { studentId: payment.studentId } });
    if (!sub || sub.status !== "ACTIVE" || sub.periodEnd.toISOString() !== e.periodEnd) return false;
    const back = e.previousEnd ? new Date(e.previousEnd) : null;
    await tx.studentAiSubscription.update({ where: { id: sub.id }, data: back && back > now ? { periodEnd: back } : { status: "CANCELLED", periodEnd: now } });
    return true;
  }
  const current = await tx.schoolSubscription.findFirst({ where: { tenantId: payment.tenantId, isDeleted: false }, orderBy: { createdAt: "desc" } });
  if (!current || current.id !== e.subscriptionId || current.status === "CANCELLED") return false;
  await tx.schoolSubscription.update({ where: { id: current.id }, data: { status: "CANCELLED", updatedBy: actorId } });
  const before = e.previousId ? await tx.schoolSubscription.findUnique({ where: { id: e.previousId }, include: { plan: true } }) : null;
  const running = before && before.endDate > now ? before : null;
  if (running) await tx.schoolSubscription.update({ where: { id: running.id }, data: { status: e.previousStatus ?? "ACTIVE", updatedBy: actorId } });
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
