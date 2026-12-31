/**
 * @file src/modules/super-admin/manual-billing.service.ts
 * @description Sales before a payment gateway exists: a super admin (SUBSCRIPTIONS_MANAGE) records an
 * offline payment (bank transfer, JazzCash / EasyPaisa transfer, cash, cheque) and switches a plan on
 * by hand — an institution tier (via subscriptions.service#assignSubscription) or a student's own
 * Student AI plan (here). Every grant is audit-logged (HIGH) and notifies the people concerned.
 *
 * A recorded payment is a BillingPayment row with gateway "OFFLINE" and status COMPLETED, so it shows
 * in the school's own GET /billing/subscription → payments[] next to online payments.
 * Contract: docs/AI_AND_BILLING_CONTRACT.md → "Manual grants".
 */

import { Prisma } from "@prisma/client";
import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { getAiSettings } from "../billing/settings";
import { dailyStatus, studentAiDay } from "../ai/student-daily";
import { invalidateEntitlements } from "../billing/entitlements";
import { addMonths } from "./subscriptions.service";
import { deliverNotifications } from "./platform.delivery";
import { tpl } from "../../i18n/notificationTemplates";
import { NOT_PLATFORM, writeAudit } from "./platform.helpers";
import { pkDateKey } from "../academic-common/dates";
import { activeReversals } from "../cash/reversal.lookup";
import type { PlanEffect } from "../cash/plan-undo";

export const OFFLINE_GATEWAY = "OFFLINE";
export const OFFLINE_METHODS = ["BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CASH", "CHEQUE", "OTHER"] as const;
export type OfflineMethod = (typeof OFFLINE_METHODS)[number];

export interface OfflinePaymentInput {
  method: OfflineMethod;
  /** Bank / wallet / cheque number. Cash may have none: its receipt number is used. */
  reference?: string;
  amount: number;
  paidAt?: Date;
  note?: string;
}

type Db = Prisma.TransactionClient | typeof prisma;
type PaymentRow = Prisma.BillingPaymentGetPayload<object>;

const userBrief = { id: true, uniqueId: true, firstName: true, lastName: true } as const;

// ── Payments ─────────────────────────────────────

/** 409 when the same method + reference was already recorded (unless explicitly allowed). */
export async function assertReferenceUnused(payment: OfflinePaymentInput, allowDuplicate?: boolean, db: Db = prisma): Promise<void> {
  if (allowDuplicate || !payment.reference) return;
  const existing = await db.billingPayment.findFirst({
    where: { gateway: OFFLINE_GATEWAY, method: payment.method, reference: { equals: payment.reference.trim(), mode: "insensitive" }, status: "COMPLETED" },
    select: { id: true, tenantId: true, kind: true, createdAt: true },
  });
  if (existing) {
    throw new ApiError(
      "This reference number is already used on another payment.",
      409,
      true,
      "DUPLICATE_PAYMENT_REFERENCE",
      { paymentId: existing.id, kind: existing.kind, recordedAt: existing.createdAt }
    );
  }
}

/** ACD-YYMMDD-NNNN, numbered per Pakistan day inside the payment's transaction. */
async function nextPlanReceipt(db: Db): Promise<string> {
  const ymd = pkDateKey().replace(/-/g, "").slice(2);
  const c = await db.idCounter.upsert({
    where: { scope_prefix: { scope: "RCP:PLATFORM", prefix: ymd } },
    create: { scope: "RCP:PLATFORM", prefix: ymd, lastValue: 1 },
    update: { lastValue: { increment: 1 } },
  });
  return `ACD-${ymd}-${String(c.lastValue).padStart(4, "0")}`;
}

/** Runs inside the sale's transaction once the payment is on record (the super cashier's drawer). */
export type OnPaymentRecorded = (tx: Prisma.TransactionClient, payment: PaymentRow) => Promise<void>;

/** Insert the COMPLETED offline payment row (inside the grant's transaction). */
export async function recordOfflinePayment(
  db: Db,
  p: OfflinePaymentInput,
  ctx: { tenantId: string; kind: "INSTITUTION" | "STUDENT_AI"; tier?: string | null; studentId?: string | null; actorId: string; effect?: PlanEffect }
) {
  const receiptNumber = await nextPlanReceipt(db);
  const reference = p.reference?.trim() || receiptNumber;
  return db.billingPayment.create({
    data: {
      tenantId: ctx.tenantId,
      payerId: ctx.actorId,
      recordedBy: ctx.actorId,
      kind: ctx.kind,
      tier: ctx.tier ?? null,
      studentId: ctx.studentId ?? null,
      amount: p.amount,
      currency: "PKR",
      status: "COMPLETED",
      gateway: OFFLINE_GATEWAY,
      method: p.method,
      reference,
      transactionId: reference,
      receiptNumber,
      effect: ctx.effect ? (ctx.effect as unknown as Prisma.InputJsonValue) : undefined,
      note: p.note?.trim() || null,
      paidAt: p.paidAt ?? new Date(),
    },
  });
}

export async function presentPayments(rows: PaymentRow[]) {
  const tenantIds = [...new Set(rows.map((r) => r.tenantId))];
  const userIds = [...new Set(rows.flatMap((r) => [r.studentId, r.recordedBy]).filter((x): x is string => !!x))];
  const [tenants, users, reversals] = await Promise.all([
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, code: true } }) : [],
    userIds.length ? prisma.user.findMany({ where: { id: { in: userIds } }, select: userBrief }) : [],
    activeReversals(rows.map((r) => r.id)),
  ]);
  const t = new Map(tenants.map((x) => [x.id, x]));
  const u = new Map(users.map((x) => [x.id, x]));
  return rows.map((r) => ({
    id: r.id,
    receiptNumber: r.receiptNumber,
    reversal: reversals.get(r.id) ?? null,
    kind: r.kind,
    tenantId: r.tenantId,
    school: t.get(r.tenantId) ?? null,
    studentId: r.studentId,
    student: r.studentId ? u.get(r.studentId) ?? null : null,
    tier: r.tier,
    amount: Number(r.amount),
    currency: r.currency,
    status: r.status,
    gateway: r.gateway,
    method: r.method,
    // An online payment has no typed reference: the payment company's own transaction number is shown.
    reference: r.reference ?? r.transactionId ?? r.gatewayRef,
    note: r.note,
    paidAt: r.paidAt,
    recordedBy: r.recordedBy ? u.get(r.recordedBy) ?? null : null,
    createdAt: r.createdAt,
  }));
}

export async function presentPayment(row: PaymentRow | null) {
  if (!row) return null;
  return (await presentPayments([row]))[0];
}

export interface ListPaymentsQuery {
  page: number;
  limit: number;
  kind?: "INSTITUTION" | "STUDENT_AI";
  gateway?: string;
  method?: OfflineMethod;
  status?: "PENDING" | "COMPLETED" | "FAILED" | "REVERSED";
  tenantId?: string;
  q?: string;
  from?: Date;
  to?: Date;
}

export async function listPayments(q: ListPaymentsQuery) {
  const where: Prisma.BillingPaymentWhereInput = {};
  if (q.kind) where.kind = q.kind;
  if (q.gateway) where.gateway = q.gateway;
  if (q.method) where.method = q.method;
  if (q.status) where.status = q.status;
  if (q.tenantId) where.tenantId = q.tenantId;
  if (q.from || q.to) {
    // The ledger shows the day the money was paid ("Paid on"), so the dates filter by that day; a payment
    // without one (an online payment still waiting) goes by the day it was started.
    const range = { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) };
    where.AND = [{ OR: [{ paidAt: range }, { paidAt: null, createdAt: range }] }];
  }
  if (q.q) {
    const term = q.q.trim();
    const tenants = await prisma.tenant.findMany({
      where: { OR: [{ name: { contains: term, mode: "insensitive" } }, { code: { contains: term, mode: "insensitive" } }] },
      select: { id: true },
      take: 200,
    });
    where.OR = [{ reference: { contains: term, mode: "insensitive" } }, { receiptNumber: { contains: term, mode: "insensitive" } }, { transactionId: { contains: term, mode: "insensitive" } }, { tenantId: { in: tenants.map((x) => x.id) } }];
  }
  const [total, rows] = await Promise.all([
    prisma.billingPayment.count({ where }),
    prisma.billingPayment.findMany({ where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
  ]);
  return { items: await presentPayments(rows), total };
}

// ── Student AI ───────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Find a student account by student ID (STD-…) or user id, in any school (never the platform tenant). */
export async function findStudent(ref: string) {
  const key = ref.trim();
  const user = await prisma.user.findFirst({
    where: { ...(UUID_RE.test(key) ? { id: key } : { uniqueId: { equals: key, mode: "insensitive" } }), role: { in: ["STUDENT", "ALUMNI"] }, isDeleted: false, tenant: NOT_PLATFORM },
    select: {
      ...userBrief,
      role: true,
      isActive: true,
      tenantId: true,
      tenant: { select: { id: true, name: true, code: true } },
      student: {
        select: {
          status: true,
          isDeleted: true,
          class: { select: { name: true } },
          section: { select: { name: true } },
          parentLinks: { where: { isDeleted: false }, select: { parent: { select: { user: { select: { ...userBrief, isActive: true, isDeleted: true, tenantId: true } } } } } },
        },
      },
    },
  });
  if (!user) throw ApiError.notFound("No student with this ID", "STUDENT_NOT_FOUND");
  const isCurrent = user.role === "STUDENT" && user.isActive && !!user.student && !user.student.isDeleted && user.student.status === "ACTIVE";
  const parents = (user.student?.parentLinks ?? []).map((l) => l.parent.user).filter((p) => p.isActive && !p.isDeleted);
  return { user, isCurrent, parents };
}

type SubRow = Prisma.StudentAiSubscriptionGetPayload<object>;

async function presentSubs(rows: SubRow[]) {
  const studentIds = [...new Set(rows.map((r) => r.studentId))];
  const tenantIds = [...new Set(rows.map((r) => r.tenantId))];
  const { day } = studentAiDay();
  const [users, tenants, settings, todays] = await Promise.all([
    studentIds.length ? prisma.user.findMany({ where: { id: { in: studentIds } }, select: userBrief }) : [],
    tenantIds.length ? prisma.tenant.findMany({ where: { id: { in: tenantIds } }, select: { id: true, name: true, code: true } }) : [],
    getAiSettings(),
    studentIds.length ? prisma.studentAiDailyUsage.findMany({ where: { studentId: { in: studentIds }, day }, select: { studentId: true, checks: true } }) : [],
  ]);
  const u = new Map(users.map((x) => [x.id, x]));
  const t = new Map(tenants.map((x) => [x.id, x]));
  const used = new Map(todays.map((x) => [x.studentId, x.checks]));
  const now = Date.now();
  return rows.map((r) => {
    const active = r.status === "ACTIVE" && r.periodEnd.getTime() > now;
    const today = dailyStatus(used.get(r.studentId) ?? 0, settings.student);
    return {
      id: r.id,
      studentId: r.studentId,
      student: u.get(r.studentId) ?? null,
      school: t.get(r.tenantId) ?? null,
      status: r.status === "ACTIVE" && !active ? "EXPIRED" : r.status,
      active,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      // No monthly count (2026-12-23): today's checks against the daily soft limit.
      usedToday: today.usedToday,
      dailyLimit: today.dailyLimit,
      onFallbackModel: today.onFallbackModel,
      resetsAt: today.resetsAt,
      /** @deprecated max(0, dailyLimit - usedToday); 0 when the plan is not active. */
      remaining: active ? today.remaining : 0,
      purchasedBy: r.purchasedBy,
      updatedAt: r.updatedAt,
    };
  });
}

export interface ListStudentAiQuery {
  page: number;
  limit: number;
  q?: string;
  tenantId?: string;
  status?: "ACTIVE" | "EXPIRED" | "CANCELLED";
}

export async function listStudentAi(q: ListStudentAiQuery) {
  const now = new Date();
  const where: Prisma.StudentAiSubscriptionWhereInput = {};
  if (q.tenantId) where.tenantId = q.tenantId;
  if (q.status === "ACTIVE") Object.assign(where, { status: "ACTIVE", periodEnd: { gt: now } });
  else if (q.status === "EXPIRED") where.OR = [{ status: "EXPIRED" }, { status: "ACTIVE", periodEnd: { lte: now } }];
  else if (q.status === "CANCELLED") where.status = "CANCELLED";
  if (q.q) {
    const term = q.q.trim();
    const [users, tenants] = await Promise.all([
      prisma.user.findMany({
        where: {
          role: { in: ["STUDENT", "ALUMNI"] },
          OR: [{ uniqueId: { contains: term, mode: "insensitive" } }, { firstName: { contains: term, mode: "insensitive" } }, { lastName: { contains: term, mode: "insensitive" } }],
        },
        select: { id: true },
        take: 500,
      }),
      prisma.tenant.findMany({ where: { OR: [{ name: { contains: term, mode: "insensitive" } }, { code: { contains: term, mode: "insensitive" } }] }, select: { id: true }, take: 200 }),
    ]);
    where.AND = [{ OR: [{ studentId: { in: users.map((x) => x.id) } }, { tenantId: { in: tenants.map((x) => x.id) } }] }];
  }
  const [total, rows] = await Promise.all([
    prisma.studentAiSubscription.count({ where }),
    prisma.studentAiSubscription.findMany({ where, orderBy: { updatedAt: "desc" }, skip: (q.page - 1) * q.limit, take: q.limit }),
  ]);
  return { items: await presentSubs(rows), total };
}

export async function lookupStudentAi(ref: string) {
  const { user, isCurrent, parents } = await findStudent(ref);
  const [settings, sub] = await Promise.all([getAiSettings(), prisma.studentAiSubscription.findFirst({ where: { tenantId: user.tenantId, studentId: user.id } })]);
  return {
    student: {
      id: user.id,
      uniqueId: user.uniqueId,
      firstName: user.firstName,
      lastName: user.lastName,
      className: user.student?.class?.name ?? null,
      sectionName: user.student?.section?.name ?? null,
      isCurrent,
    },
    school: user.tenant,
    parents: parents.map((p) => ({ id: p.id, uniqueId: p.uniqueId, firstName: p.firstName, lastName: p.lastName })),
    subscription: sub ? (await presentSubs([sub]))[0] : null,
    plan: { priceMonthly: settings.student.priceMonthly, dailyLimit: settings.student.dailySoftLimit, dailyHardCap: settings.student.dailyHardCap, fallbackAfterLimit: true as const, enabled: settings.student.enabled },
  };
}

export interface GrantStudentAiInput {
  student: string;
  months: number;
  verifications?: number;
  payment?: OfflinePaymentInput;
  allowDuplicateReference?: boolean;
  note?: string;
}

export async function grantStudentAi(input: GrantStudentAiInput, actorId: string, req?: Request, sale: { onPayment?: OnPaymentRecorded } = {}) {
  const { user, isCurrent, parents } = await findStudent(input.student);
  if (!isCurrent) throw ApiError.badRequest("The Student AI plan is only for current students", "STUDENT_NOT_ACTIVE");
  const settings = await getAiSettings();
  if (input.payment) await assertReferenceUnused(input.payment, input.allowDuplicateReference);

  const warnings: string[] = [];
  if (!settings.student.enabled) warnings.push("Student AI is switched off in AI settings: the plan is saved but cannot be used until it is switched on.");
  // The plan has no monthly check count any more (owner, 2026-12-23): `verifications` is accepted
  // from older clients and ignored.
  if (input.verifications !== undefined) {
    warnings.push(`"verifications" is no longer used: the Student AI plan has a daily limit of ${settings.student.dailySoftLimit} checks (then a simpler AI model), set in AI settings.`);
  }
  const now = new Date();

  const outcome = await prisma.$transaction(async (tx) => {
    // One sale per student at a time: two receipts at once must give two periods, not one.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${user.id} FOR NO KEY UPDATE`;
    if (input.payment) await assertReferenceUnused(input.payment, input.allowDuplicateReference, tx);
    const existing = await tx.studentAiSubscription.findUnique({ where: { studentId: user.id } });
    const running = !!existing && existing.tenantId === user.tenantId && existing.status === "ACTIVE" && existing.periodEnd > now;
    const data = {
      tenantId: user.tenantId,
      status: "ACTIVE",
      periodStart: running ? existing!.periodStart : now,
      periodEnd: addMonths(running ? existing!.periodEnd : now, input.months),
      quota: 0,
      used: 0,
      purchasedBy: actorId,
    };
    const sub = await tx.studentAiSubscription.upsert({ where: { studentId: user.id }, create: { studentId: user.id, ...data }, update: data });
    const payment = input.payment
      ? await recordOfflinePayment(tx, input.payment, {
          tenantId: user.tenantId,
          kind: "STUDENT_AI",
          studentId: user.id,
          actorId,
          effect: { type: "STUDENT", periodEnd: sub.periodEnd.toISOString(), previousEnd: running ? existing!.periodEnd.toISOString() : null, sold: { unit: "MONTH", count: input.months } },
        })
      : null;
    if (payment) await sale.onPayment?.(tx, payment);
    return { sub, payment, extended: running, before: existing ? { status: existing.status, periodEnd: existing.periodEnd } : null };
  });

  invalidateEntitlements(user.tenantId);
  await writeAudit({
    req,
    tenantId: user.tenantId,
    userId: actorId,
    action: outcome.before ? "UPDATE" : "CREATE",
    entityType: "StudentAiSubscription",
    entityId: outcome.sub.id,
    oldValues: outcome.before ?? undefined,
    newValues: {
      via: "MANUAL_GRANT",
      studentId: user.id,
      studentUniqueId: user.uniqueId,
      months: input.months,
      periodEnd: outcome.sub.periodEnd,
      dailyLimit: settings.student.dailySoftLimit,
      extended: outcome.extended,
      paymentId: outcome.payment?.id ?? null,
      method: input.payment?.method ?? null,
      reference: input.payment?.reference ?? null,
      amount: input.payment?.amount ?? null,
      note: input.note ?? null,
    },
    severity: "HIGH",
  });

  const daily = settings.student.dailySoftLimit;
  await deliverNotifications({
    recipients: [{ id: user.id, tenantId: user.tenantId }],
    template: tpl("billing.studentAiActive", { endDate: outcome.sub.periodEnd, dailyLimit: daily }),
    type: "MESSAGE",
    senderId: actorId,
    data: { kind: "STUDENT_AI_ACTIVE", periodEnd: outcome.sub.periodEnd, dailyLimit: daily },
  });
  if (parents.length) {
    await deliverNotifications({
      recipients: parents.map((p) => ({ id: p.id, tenantId: p.tenantId })),
      template: tpl("billing.studentAiActiveParent", { student: user.firstName, endDate: outcome.sub.periodEnd, dailyLimit: daily }),
      type: "MESSAGE",
      senderId: actorId,
      data: { kind: "STUDENT_AI_ACTIVE", studentId: user.id, periodEnd: outcome.sub.periodEnd, dailyLimit: daily },
    });
  }

  return { subscription: (await presentSubs([outcome.sub]))[0], payment: await presentPayment(outcome.payment), extended: outcome.extended, warnings };
}

export async function revokeStudentAi(studentId: string, reason: string, actorId: string, req?: Request) {
  const sub = await prisma.studentAiSubscription.findUnique({ where: { studentId } });
  if (!sub || sub.status === "CANCELLED") throw ApiError.notFound("No Student AI plan to end for this student", "SUBSCRIPTION_NOT_FOUND");
  const updated = await prisma.studentAiSubscription.update({ where: { id: sub.id }, data: { status: "CANCELLED", periodEnd: new Date() } });
  invalidateEntitlements(sub.tenantId);
  await writeAudit({
    req,
    tenantId: sub.tenantId,
    userId: actorId,
    action: "UPDATE",
    entityType: "StudentAiSubscription",
    entityId: sub.id,
    oldValues: { status: sub.status, periodEnd: sub.periodEnd },
    newValues: { status: "CANCELLED", via: "MANUAL_REVOKE", reason },
    severity: "HIGH",
  });
  await deliverNotifications({
    recipients: [{ id: sub.studentId, tenantId: sub.tenantId }],
    template: tpl("billing.studentAiEnded"),
    type: "MESSAGE",
    senderId: actorId,
    data: { kind: "STUDENT_AI_ENDED" },
  });
  return (await presentSubs([updated]))[0];
}
