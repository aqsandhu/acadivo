// ═══════════════════════════════════════════════
// Plans sold by Acadivo: what schools and students pay the platform. This is ALL the platform's
// super cashier can reach: school names, their plan and its end date, one student at a time by ID,
// and the plan payments. Never a school's own fees, people or records.
//
// The price is the plan's price: a cashier can neither give a plan away nor discount it (a super
// admin still can, on the subscriptions page).
// ═══════════════════════════════════════════════

import { Prisma, SubscriptionPlan } from "@prisma/client";
import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { fullName, pageMeta } from "../academic-common/access";
import { addMonths as addKeyMonths, dateFromKey, keyOf, pkDateKey, schoolDayStart } from "../academic-common/dates";
import { renderPlanReceiptPdf } from "../academic-common/pdf";
import { getAiSettings } from "../billing/settings";
import { TIER_ORDER } from "../super-admin/platform.constants";
import { NOT_PLATFORM } from "../super-admin/platform.helpers";
import { assignSubscription, ensureDefaultPlans, resolvePlan } from "../super-admin/subscriptions.service";
import { findStudent, grantStudentAi, OfflineMethod, OfflinePaymentInput, OnPaymentRecorded } from "../super-admin/manual-billing.service";
import { dayRange } from "./day-range";
import { CashActor, money, num, people } from "./cash.types";
import { assertDrawerOpen, takeCash } from "./drawer";
import { activeReversals } from "./reversal.lookup";
import type { PlanEffect } from "./plan-undo";

const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY);

export const PLAN_METHOD_LABEL: Record<string, string> = { CASH: "Cash", BANK_TRANSFER: "Bank transfer", JAZZCASH: "JazzCash", EASYPAISA: "EasyPaisa", CHEQUE: "Cheque", OTHER: "Other" };

export async function catalog() {
  await ensureDefaultPlans();
  const [plans, ai] = await Promise.all([
    prisma.platformPlan.findMany({ where: { isActive: true, tier: { not: "FREE" } }, orderBy: [{ sortOrder: "asc" }, { priceMonthly: "asc" }], select: { id: true, name: true, tier: true, priceMonthly: true, priceYearly: true } }),
    getAiSettings(),
  ]);
  return {
    plans: plans.map((p) => ({ ...p, priceMonthly: num(p.priceMonthly), priceYearly: num(p.priceYearly) })),
    studentAi: { priceMonthly: ai.student.priceMonthly, enabled: ai.student.enabled },
  };
}

// ── Schools ──

export type SchoolFilter = "all" | "expiring" | "expired" | "paid" | "free";

const running = (): Prisma.TenantWhereInput => ({ subscriptionPlan: { not: "FREE" }, subscriptionExpiry: { gt: new Date() } });
const ended = (): Prisma.TenantWhereInput => ({ subscriptionPlan: { not: "FREE" }, subscriptionExpiry: { lte: new Date() } });
const endingIn = (days: number): Prisma.TenantWhereInput => ({ subscriptionPlan: { not: "FREE" }, subscriptionExpiry: { gt: new Date(), lte: inDays(days) } });
const schools = (): Prisma.TenantWhereInput => ({ isDeleted: false, ...NOT_PLATFORM });

export function countExpiringSchools(days: number): Promise<number> {
  return prisma.tenant.count({ where: { AND: [schools(), endingIn(days)] } });
}

export async function listSchools(q: { q?: string; filter: SchoolFilter; page: number; limit: number }) {
  const by: Record<SchoolFilter, () => Prisma.TenantWhereInput> = { all: () => ({}), expiring: () => endingIn(30), expired: ended, paid: running, free: () => ({ subscriptionPlan: "FREE" }) };
  const where: Prisma.TenantWhereInput = {
    AND: [
      schools(),
      by[q.filter](),
      ...(q.q ? [{ OR: [{ name: { contains: q.q, mode: "insensitive" as const } }, { code: { contains: q.q, mode: "insensitive" as const } }, { city: { contains: q.q, mode: "insensitive" as const } }] }] : []),
    ],
  };
  const [rows, total] = await Promise.all([
    prisma.tenant.findMany({
      where,
      select: { id: true, name: true, code: true, city: true, subscriptionPlan: true, subscriptionExpiry: true },
      orderBy: q.filter === "expiring" || q.filter === "expired" ? [{ subscriptionExpiry: q.filter === "expiring" ? "asc" : "desc" }] : [{ name: "asc" }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.tenant.count({ where }),
  ]);
  const ids = rows.map((r) => r.id);
  const [subs, payments, plans] = await Promise.all([
    prisma.schoolSubscription.findMany({ where: { tenantId: { in: ids }, isDeleted: false }, orderBy: { createdAt: "desc" }, distinct: ["tenantId"], select: { tenantId: true, plan: { select: { id: true, name: true, tier: true } } } }),
    prisma.billingPayment.findMany({ where: { tenantId: { in: ids }, kind: "INSTITUTION", status: "COMPLETED" }, orderBy: { paidAt: "desc" }, distinct: ["tenantId"], select: { tenantId: true, amount: true, paidAt: true, createdAt: true } }),
    prisma.platformPlan.findMany({ where: { isActive: true }, orderBy: { sortOrder: "asc" }, select: { id: true, name: true, tier: true } }),
  ]);
  return {
    items: rows.map((r) => {
      const sub = subs.find((s) => s.tenantId === r.id)?.plan;
      const plan = sub?.tier === r.subscriptionPlan ? sub : plans.find((p) => p.tier === r.subscriptionPlan) ?? null;
      const last = payments.find((p) => p.tenantId === r.id);
      const expiresAt = r.subscriptionPlan === "FREE" ? null : r.subscriptionExpiry;
      return {
        schoolId: r.id, name: r.name, code: r.code, city: r.city, plan, expiresAt,
        daysLeft: expiresAt ? Math.ceil((expiresAt.getTime() - Date.now()) / DAY) : null,
        lastPayment: last ? { amount: num(last.amount), paidAt: last.paidAt ?? last.createdAt } : null,
      };
    }),
    meta: pageMeta(q.page, q.limit, total),
  };
}

// ── Taking the money ──

export interface PaymentBody {
  method: OfflineMethod;
  amount: number;
  reference?: string;
  paidAt?: Date;
  note?: string;
}

/** Cash is taken now; other methods keep the day on the slip. The amount must be the price. */
async function checkedPayment(actor: CashActor, p: PaymentBody, due: number): Promise<OfflinePaymentInput> {
  if (money(p.amount) !== due) throw new ApiError("The amount is not the price of this plan", 400, true, "AMOUNT_MISMATCH", { due });
  if (p.method === "CASH") await assertDrawerOpen(actor);
  return { method: p.method, amount: due, reference: p.reference, note: p.note, paidAt: p.method === "CASH" ? undefined : p.paidAt };
}

const intoDrawer = (actor: CashActor, partyName: string): OnPaymentRecorded => async (tx, payment) => {
  if (payment.method !== "CASH") return;
  await takeCash(tx, actor, { source: "PLAN_PAYMENT", sourceId: payment.id, amount: num(payment.amount), description: payment.receiptNumber ?? "", partyName, reference: payment.reference });
};

export async function schoolPayment(actor: CashActor, input: { schoolId: string; planId: string; billingCycle: "MONTHLY" | "YEARLY"; periods: number; payment: PaymentBody }, req?: Request) {
  const plan = await resolvePlan({ planId: input.planId });
  const price = num(input.billingCycle === "YEARLY" ? plan.priceYearly : plan.priceMonthly);
  if (plan.tier === "FREE" || price <= 0) throw ApiError.badRequest("Choose a paid plan", "PLAN_NOT_FOR_SALE");
  const school = await prisma.tenant.findFirst({ where: { AND: [{ id: input.schoolId }, schools()] }, select: { id: true, name: true, subscriptionPlan: true, subscriptionExpiry: true } });
  if (!school) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const noDowngrade = (s: { subscriptionPlan: SubscriptionPlan; subscriptionExpiry: Date | null }) => {
    if (s.subscriptionExpiry && s.subscriptionExpiry > new Date() && TIER_ORDER[plan.tier] < TIER_ORDER[s.subscriptionPlan]) {
      throw ApiError.conflict("A bigger plan is still running for this school. Only a super admin can change it to a smaller one.", "PLAN_DOWNGRADE_NEEDS_ADMIN");
    }
  };
  noDowngrade(school);
  const payment = await checkedPayment(actor, input.payment, money(price * input.periods));
  const result = await assignSubscription(
    school.id,
    {
      planId: plan.id,
      billingCycle: input.billingCycle,
      durationMonths: input.billingCycle === "YEARLY" ? input.periods * 12 : input.periods,
      extend: true,
      status: "ACTIVE",
      autoRenew: false,
      force: false,
      allowDuplicateReference: false,
      payment,
    },
    actor.userId,
    req,
    { onPayment: intoDrawer(actor, school.name), check: noDowngrade }
  );
  return {
    payment: await getPlanPayment(result.payment!.id),
    subscription: { planName: result.subscription.plan.name, tier: result.subscription.plan.tier, endDate: result.subscription.endDate },
    extended: result.extended,
  };
}

export async function studentLookup(ref: string) {
  const { user, isCurrent } = await findStudent(ref);
  const [ai, sub] = await Promise.all([getAiSettings(), prisma.studentAiSubscription.findUnique({ where: { studentId: user.id } })]);
  return {
    student: { id: user.id, uniqueId: user.uniqueId, name: fullName(user), className: user.student?.class?.name ?? null, sectionName: user.student?.section?.name ?? null, isCurrent },
    school: { name: user.tenant.name, code: user.tenant.code },
    plan: sub ? { active: sub.status === "ACTIVE" && sub.periodEnd > new Date(), periodEnd: sub.periodEnd } : null,
    priceMonthly: ai.student.priceMonthly,
    enabled: ai.student.enabled,
  };
}

export async function studentPayment(actor: CashActor, input: { student: string; months: number; payment: PaymentBody }, req?: Request) {
  const { user } = await findStudent(input.student);
  const ai = await getAiSettings();
  if (!ai.student.enabled) throw ApiError.conflict("The student plan is switched off at the moment", "STUDENT_PLAN_OFF");
  const payment = await checkedPayment(actor, input.payment, money(ai.student.priceMonthly * input.months));
  const result = await grantStudentAi({ student: user.id, months: input.months, payment }, actor.userId, req, { onPayment: intoDrawer(actor, fullName(user)) });
  return { payment: await getPlanPayment(result.payment!.id), periodEnd: result.subscription.periodEnd, extended: result.extended };
}

// ── Ledger ──

type Row = Prisma.BillingPaymentGetPayload<object>;

async function present(rows: Row[]) {
  const [tenants, names, plans, reversals] = await Promise.all([
    prisma.tenant.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.tenantId))] }, isDeleted: {} }, select: { id: true, name: true, code: true } }),
    people(rows.flatMap((r) => [r.studentId, r.recordedBy])),
    // A level can have an older or withdrawn plan beside the one on sale: only a plan on sale names a receipt.
    prisma.platformPlan.findMany({ where: { isActive: true }, select: { tier: true, name: true }, orderBy: { sortOrder: "asc" } }),
    activeReversals(rows.map((r) => r.id)),
  ]);
  return rows.map((r) => {
    const student = names.get(r.studentId ?? "");
    const by = names.get(r.recordedBy ?? "");
    const sold = (r.effect as unknown as PlanEffect | null)?.sold ?? null;
    return {
      id: r.id,
      receiptNumber: r.receiptNumber,
      kind: r.kind,
      school: tenants.find((t) => t.id === r.tenantId) ?? null,
      student: student ? { uniqueId: student.uniqueId, name: student.name } : null,
      tier: r.tier,
      planName: r.kind === "STUDENT_AI" ? null : plans.find((p) => p.tier === r.tier)?.name ?? r.tier,
      sold,
      period: sold ? `${sold.count} ${sold.unit === "YEAR" ? "year" : "month"}${sold.count === 1 ? "" : "s"}` : null,
      amount: num(r.amount),
      method: r.method ?? "ONLINE",
      reference: r.reference ?? r.transactionId ?? r.gatewayRef,
      note: r.note,
      status: r.status,
      gateway: r.gateway,
      paidAt: r.paidAt ?? r.createdAt,
      recordedBy: by ? { id: by.id, name: by.name, uniqueId: by.uniqueId } : null,
      reversal: reversals.get(r.id) ?? null,
    };
  });
}

export async function getPlanPayment(id: string) {
  const row = await prisma.billingPayment.findUnique({ where: { id } });
  if (!row) throw ApiError.notFound("Payment not found", "PAYMENT_NOT_FOUND");
  return (await present([row]))[0];
}

export interface PlanPaymentsQuery {
  q?: string;
  kind?: "INSTITUTION" | "STUDENT_AI";
  method?: string;
  status?: string;
  schoolId?: string;
  from?: string;
  to?: string;
  page: number;
  limit: number;
}

export async function listPlanPayments(q: PlanPaymentsQuery) {
  const and: Prisma.BillingPaymentWhereInput[] = [q.status ? { status: q.status } : { status: { in: ["COMPLETED", "REVERSED"] } }];
  if (q.kind) and.push({ kind: q.kind });
  if (q.method) and.push({ method: q.method });
  if (q.schoolId) and.push({ tenantId: q.schoolId });
  const range = dayRange(q.from, q.to);
  if (range) and.push({ paidAt: range });
  if (q.q) {
    const has = { contains: q.q, mode: "insensitive" as const };
    const [tenants, students] = await Promise.all([
      prisma.tenant.findMany({ where: { OR: [{ name: has }, { code: has }], isDeleted: {} }, select: { id: true }, take: 300 }),
      prisma.user.findMany({ where: { role: { in: ["STUDENT", "ALUMNI"] }, isDeleted: {}, OR: [{ uniqueId: has }, { firstName: has }, { lastName: has }] }, select: { id: true }, take: 500 }),
    ]);
    and.push({ OR: [{ receiptNumber: has }, { reference: has }, { studentId: { in: students.map((s) => s.id) } }, { kind: "INSTITUTION", tenantId: { in: tenants.map((t) => t.id) } }] });
  }
  const where: Prisma.BillingPaymentWhereInput = { AND: and };
  const [rows, total, good] = await Promise.all([
    prisma.billingPayment.findMany({ where, orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
    prisma.billingPayment.count({ where }),
    prisma.billingPayment.aggregate({ where: { AND: [...and, { status: "COMPLETED" }] }, _sum: { amount: true }, _count: { _all: true } }),
  ]);
  // `counted`: the payments behind totalAmount (receipts that were taken back are listed, not counted).
  return { items: await present(rows), meta: { ...pageMeta(q.page, q.limit, total), totalAmount: num(good._sum.amount), counted: good._count._all } };
}

export async function planReceiptPdf(id: string) {
  const p = await getPlanPayment(id);
  if (p.status !== "COMPLETED" && p.status !== "REVERSED") throw ApiError.badRequest("No receipt: this payment is not completed", "PAYMENT_NOT_COMPLETED");
  const receiptNumber = p.receiptNumber ?? p.reference ?? p.id.slice(0, 8).toUpperCase();
  return {
    filename: `${receiptNumber.replace(/[^\w-]+/g, "_")}.pdf`,
    buffer: await renderPlanReceiptPdf({
      receiptNumber,
      paidAt: new Date(p.paidAt),
      buyer: p.student?.name ?? p.school?.name ?? "",
      buyerId: p.student?.uniqueId ?? p.school?.code ?? "",
      school: p.school?.name ?? "",
      item: p.kind === "STUDENT_AI" ? "Acadivo Student AI plan" : `Acadivo ${p.planName} plan`,
      period: p.period,
      method: PLAN_METHOD_LABEL[p.method] ?? p.method,
      reference: p.reference,
      amount: p.amount,
      receivedBy: p.recordedBy?.name ?? null,
      reversed: p.status === "REVERSED",
    }),
  };
}

export async function planSummary(q: { from?: string; to?: string }) {
  const today = pkDateKey();
  const from = q.from ?? `${today.slice(0, 7)}-01`;
  const to = q.to ?? today;
  const firstMonth = keyOf(addKeyMonths(dateFromKey(`${today.slice(0, 7)}-01`), -11));
  const [rows, year, in7, in30, expired] = await Promise.all([
    prisma.billingPayment.groupBy({ by: ["kind", "method", "tier"], where: { status: "COMPLETED", paidAt: dayRange(from, to) }, _sum: { amount: true }, _count: { _all: true } }),
    prisma.billingPayment.findMany({ where: { status: "COMPLETED", paidAt: { gte: schoolDayStart(firstMonth) } }, select: { amount: true, paidAt: true } }),
    countExpiringSchools(7),
    countExpiringSchools(30),
    prisma.tenant.count({ where: { AND: [schools(), ended()] } }),
  ]);
  const by = (key: (r: (typeof rows)[number]) => string | null) => {
    const m = new Map<string, { amount: number; count: number }>();
    for (const r of rows) {
      const k = key(r);
      if (!k) continue;
      const g = m.get(k) ?? { amount: 0, count: 0 };
      m.set(k, { amount: money(g.amount + num(r._sum.amount)), count: g.count + r._count._all });
    }
    return [...m.entries()].map(([k, v]) => ({ key: k, ...v })).sort((a, b) => b.amount - a.amount);
  };
  const months = new Map(Array.from({ length: 12 }, (_, i) => [keyOf(addKeyMonths(dateFromKey(firstMonth), i)).slice(0, 7), 0]));
  for (const p of year) {
    const m = pkDateKey(p.paidAt!).slice(0, 7);
    months.set(m, money((months.get(m) ?? 0) + num(p.amount)));
  }
  return {
    from,
    to,
    total: money(rows.reduce((s, r) => s + num(r._sum.amount), 0)),
    count: rows.reduce((s, r) => s + r._count._all, 0),
    byKind: by((r) => r.kind),
    byMethod: by((r) => r.method ?? "ONLINE"),
    byTier: by((r) => r.tier),
    byMonth: [...months.entries()].map(([month, amount]) => ({ month, amount })),
    expiring: { in7, in30 },
    expired,
  };
}
