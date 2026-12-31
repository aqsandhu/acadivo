/**
 * @file src/modules/super-admin/subscriptions.service.ts
 * @description Subscription plans (Free / Basic / Standard / Premium and custom) and
 * school subscriptions: assign, upgrade, downgrade, renew, expire.
 */

import { PlatformPlan, Prisma, SchoolSubscriptionStatus, SubscriptionPlan } from "@prisma/client";
import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { DEFAULT_PLANS, TIER_ORDER } from "./platform.constants";
import { NOT_PLATFORM, getTenantLimits, writeAudit } from "./platform.helpers";
import { deliverNotifications } from "./platform.delivery";
import { tpl } from "../../i18n/notificationTemplates";
import { invalidateEntitlements } from "../billing/entitlements";
import { assertReferenceUnused, OnPaymentRecorded, presentPayment, recordOfflinePayment } from "./manual-billing.service";
import type { SoldPeriod } from "../cash/plan-undo";
import type { AssignSubscriptionInput, CreatePlanInput, ListSubscriptionsQuery, UpdatePlanInput, UpdateSubscriptionInput } from "./super-admin.validator";

type Db = Prisma.TransactionClient | typeof prisma;

// ── Plans ──

let defaultsEnsured: Promise<void> | null = null;

/** Make sure one plan exists per built-in tier (idempotent; matches existing plans by name). */
export function ensureDefaultPlans(): Promise<void> {
  if (!defaultsEnsured) {
    defaultsEnsured = (async () => {
      // 1) Older rows (seed) predate the tier column: align tier with a built-in plan name.
      for (const p of DEFAULT_PLANS) {
        await prisma.platformPlan.updateMany({
          where: { name: { equals: p.name, mode: "insensitive" }, NOT: { tier: p.tier } },
          data: { tier: p.tier, sortOrder: p.sortOrder },
        });
      }
      // 2) Create a plan for every tier that has none.
      for (const p of DEFAULT_PLANS) {
        const existing = await prisma.platformPlan.findFirst({ where: { tier: p.tier } });
        if (existing) continue;
        await prisma.platformPlan.create({
          data: {
            name: p.name,
            tier: p.tier,
            description: p.description,
            priceMonthly: p.priceMonthly,
            priceYearly: p.priceYearly,
            maxStudents: p.maxStudents,
            maxTeachers: p.maxTeachers,
            maxStorageMb: p.maxStorageMb,
            smsQuotaMonthly: p.smsQuotaMonthly,
            maxUsersPerSchool: p.maxStudents + p.maxTeachers,
            features: p.features,
            sortOrder: p.sortOrder,
          },
        });
      }
    })().catch((err) => {
      defaultsEnsured = null;
      throw err;
    });
  }
  return defaultsEnsured;
}

/** Reset the in-process cache (tests that wipe tables). */
export function resetPlanCache(): void {
  defaultsEnsured = null;
}

function serializePlan(p: PlatformPlan & { _count?: { subscriptions: number } }) {
  return {
    ...p,
    priceMonthly: Number(p.priceMonthly),
    priceYearly: Number(p.priceYearly),
    features: Array.isArray(p.features) ? p.features : typeof p.features === "string" ? safeJsonArray(p.features) : [],
  };
}

function safeJsonArray(s: string): unknown[] {
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export async function listPlans(includeInactive = false, withSchoolCounts = false) {
  await ensureDefaultPlans();
  const plans = await prisma.platformPlan.findMany({
    where: includeInactive ? {} : { isActive: true },
    orderBy: [{ sortOrder: "asc" }, { priceMonthly: "asc" }],
    include: { _count: { select: { subscriptions: true } } },
  });
  // Counting schools reads every school's subscription: only for the platform (super admin) view.
  // School users (billing page) must not run a cross-tenant query (tenant guard → 500).
  if (!withSchoolCounts) return plans.map(serializePlan);
  const schoolsOnPlan = await countSchoolsOnPlans(plans);
  // _count.subscriptions counted every past (cancelled / expired) row too; show the schools on the plan now.
  return plans.map((p) => ({ ...serializePlan(p), _count: { subscriptions: schoolsOnPlan.get(p.id) ?? 0 }, schoolCount: schoolsOnPlan.get(p.id) ?? 0 }));
}

/**
 * Schools whose current (ACTIVE / TRIAL, not ended) subscription is each plan. A school with no
 * current subscription is on the free tier, counted under the first active FREE plan.
 */
async function countSchoolsOnPlans(plans: PlatformPlan[]): Promise<Map<string, number>> {
  const now = new Date();
  const current = await prisma.schoolSubscription.findMany({
    where: { isDeleted: false, status: { in: ["ACTIVE", "TRIAL"] }, endDate: { gte: now }, tenant: { isDeleted: false, ...NOT_PLATFORM } },
    select: { tenantId: true, planId: true },
    orderBy: { startDate: "desc" },
  });
  const planOfTenant = new Map<string, string>();
  for (const s of current) if (!planOfTenant.has(s.tenantId)) planOfTenant.set(s.tenantId, s.planId);
  const counts = new Map<string, number>();
  for (const planId of planOfTenant.values()) counts.set(planId, (counts.get(planId) ?? 0) + 1);
  const freePlan = plans.find((p) => p.tier === "FREE" && p.isActive);
  if (freePlan) {
    const withoutPlan = await prisma.tenant.count({ where: { isDeleted: false, ...NOT_PLATFORM, id: { notIn: [...planOfTenant.keys()] } } });
    counts.set(freePlan.id, (counts.get(freePlan.id) ?? 0) + withoutPlan);
  }
  return counts;
}

export async function resolvePlan(opts: { planId?: string; tier?: SubscriptionPlan }): Promise<PlatformPlan> {
  await ensureDefaultPlans();
  if (opts.planId) {
    const plan = await prisma.platformPlan.findUnique({ where: { id: opts.planId } });
    if (!plan || !plan.isActive) throw ApiError.notFound("Plan not found or inactive", "PLAN_NOT_FOUND");
    return plan;
  }
  const tier = opts.tier ?? "FREE";
  const plan = pickTierPlan(await prisma.platformPlan.findMany({ where: { tier, isActive: true } }), tier);
  if (!plan) throw ApiError.notFound(`No active ${opts.tier} plan`, "PLAN_NOT_FOUND");
  return plan;
}

/**
 * The plan that stands for a tier (what "Standard" means on a school's billing page, at onboarding and in a
 * tier-only plan change). A super admin may add extra plans in the same tier; those are given to a school by
 * name only and must never replace the tier's own price. The tier's own plan is the one with the built-in
 * name, or (if it was renamed) the oldest plan of the tier.
 */
export function pickTierPlan<T extends { tier: string; name: string; createdAt: Date | string }>(plans: readonly T[], tier: string): T | undefined {
  const ofTier = plans.filter((p) => p.tier === tier);
  const builtInName = DEFAULT_PLANS.find((d) => d.tier === tier)?.name.toLowerCase();
  return (
    ofTier.find((p) => p.name.toLowerCase() === builtInName) ??
    [...ofTier].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())[0]
  );
}

export async function createPlan(input: CreatePlanInput, req?: Request) {
  if (await prisma.platformPlan.findUnique({ where: { name: input.name } })) {
    throw ApiError.conflict("A plan with this name already exists", "PLAN_EXISTS");
  }
  const plan = await prisma.platformPlan.create({
    data: { ...input, maxUsersPerSchool: input.maxStudents + input.maxTeachers, features: input.features },
  });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "CREATE", entityType: "PlatformPlan", entityId: plan.id, newValues: input });
  return serializePlan(plan);
}

export async function updatePlan(id: string, input: UpdatePlanInput, req?: Request) {
  const plan = await prisma.platformPlan.findUnique({ where: { id } });
  if (!plan) throw ApiError.notFound("Plan not found", "PLAN_NOT_FOUND");
  if (input.name && input.name !== plan.name && (await prisma.platformPlan.findUnique({ where: { name: input.name } }))) {
    throw ApiError.conflict("A plan with this name already exists", "PLAN_EXISTS");
  }
  const updated = await prisma.platformPlan.update({ where: { id }, data: { ...input, features: input.features ?? undefined } });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "UPDATE", entityType: "PlatformPlan", entityId: id, newValues: input });
  return serializePlan(updated);
}

/** Plans are never hard-deleted while subscriptions reference them: they are deactivated. */
export async function deactivatePlan(id: string, req?: Request) {
  const plan = await prisma.platformPlan.findUnique({ where: { id } });
  if (!plan) throw ApiError.notFound("Plan not found", "PLAN_NOT_FOUND");
  const updated = await prisma.platformPlan.update({ where: { id }, data: { isActive: false } });
  await writeAudit({ req, tenantId: req?.user?.tenantId, action: "DELETE", entityType: "PlatformPlan", entityId: id });
  return serializePlan(updated);
}

// ── Subscriptions ──

function addDays(d: Date, days: number) {
  return new Date(d.getTime() + days * 86400000);
}
/**
 * Calendar months later, keeping the time of day and clamping to the month's last day
 * (31 Jan + 1 month = 28/29 Feb, not 2/3 Mar as Date#setMonth would give).
 */
export function addMonths(d: Date, months: number): Date {
  const r = new Date(d);
  const day = r.getUTCDate();
  r.setUTCDate(1);
  r.setUTCMonth(r.getUTCMonth() + months);
  const lastDay = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate();
  r.setUTCDate(Math.min(day, lastDay));
  return r;
}

export interface StartOptions {
  billingCycle?: "MONTHLY" | "YEARLY";
  durationMonths?: number;
  durationDays?: number;
  startDate?: Date;
  endDate?: Date;
  status?: SchoolSubscriptionStatus;
  amountPaid?: number;
  paymentMethod?: string;
  autoRenew?: boolean;
  actorId?: string;
  paymentReference?: string | null;
}

/** Cancel the current subscription(s) and start a new one; syncs plan limits onto the tenant. */
export async function startSubscription(db: Db, tenantId: string, plan: PlatformPlan, o: StartOptions) {
  const startDate = o.startDate ?? new Date();
  const endDate =
    o.endDate ??
    (o.durationDays
      ? addDays(startDate, o.durationDays)
      : addMonths(startDate, o.durationMonths ?? (o.billingCycle === "MONTHLY" ? 1 : 12)));
  await db.schoolSubscription.updateMany({
    where: { tenantId, status: { in: ["ACTIVE", "TRIAL"] }, isDeleted: false },
    data: { status: "CANCELLED", updatedBy: o.actorId },
  });
  const sub = await db.schoolSubscription.create({
    data: {
      tenantId,
      planId: plan.id,
      status: o.status ?? "ACTIVE",
      startDate,
      endDate,
      amountPaid: o.amountPaid,
      paymentMethod: o.paymentMethod,
      autoRenew: o.autoRenew ?? false,
      paymentReference: o.paymentReference ?? null,
      createdBy: o.actorId,
    },
    include: { plan: { select: { id: true, name: true, tier: true } } },
  });
  await db.tenant.update({
    where: { id: tenantId },
    data: {
      subscriptionPlan: plan.tier,
      subscriptionExpiry: endDate,
      maxStudents: plan.maxStudents,
      maxTeachers: plan.maxTeachers,
      maxStorageMb: plan.maxStorageMb,
      smsQuotaMonthly: plan.smsQuotaMonthly,
    },
  });
  return { ...sub, amountPaid: sub.amountPaid === null ? null : Number(sub.amountPaid) };
}

/** The period on the receipt: whole years when sold by the year, otherwise months; none for custom dates. */
function soldPeriod(input: AssignSubscriptionInput): SoldPeriod | undefined {
  if (input.startDate || input.endDate) return undefined;
  if (!input.durationMonths) return { unit: input.billingCycle === "MONTHLY" ? "MONTH" : "YEAR", count: 1 };
  return input.billingCycle === "YEARLY" && input.durationMonths % 12 === 0 ? { unit: "YEAR", count: input.durationMonths / 12 } : { unit: "MONTH", count: input.durationMonths };
}

export async function assignSubscription(tenantId: string, input: AssignSubscriptionInput, actorId: string, req?: Request, sale: { onPayment?: OnPaymentRecorded; check?: (school: { subscriptionPlan: SubscriptionPlan; subscriptionExpiry: Date | null }) => void } = {}) {
  const tenant = await prisma.tenant.findFirst({ where: { id: tenantId, isDeleted: false, ...NOT_PLATFORM } });
  if (!tenant) throw ApiError.notFound("School not found", "SCHOOL_NOT_FOUND");
  const plan = await resolvePlan({ planId: input.planId, tier: input.plan });

  const usage = (await getTenantLimits(tenantId)).usage;
  const over: string[] = [];
  if (usage.students > plan.maxStudents) over.push(`${usage.students} students (plan allows ${plan.maxStudents})`);
  if (usage.teachers > plan.maxTeachers) over.push(`${usage.teachers} teachers (plan allows ${plan.maxTeachers})`);
  if (usage.storageMb > plan.maxStorageMb) over.push(`${Math.round(usage.storageMb)} MB storage (plan allows ${plan.maxStorageMb})`);
  if (over.length && !input.force) {
    throw new ApiError(
      `The school is above the limits of ${plan.name}: ${over.join("; ")}. Send force=true to change anyway.`,
      409,
      true,
      "PLAN_DOWNGRADE_BLOCKED",
      { usage: over }
    );
  }

  if (input.payment) await assertReferenceUnused(input.payment, input.allowDuplicateReference);

  // extend=true on the same tier that is still running: the new period starts where the current one
  // ends, so days already paid for are kept (a renewal sold by bank transfer).
  const now = new Date();

  const { subscription, payment, prevTier, extending } = await prisma.$transaction(async (tx) => {
    // One sale per school at a time: two receipts at once must give two periods, not one.
    await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${tenantId} FOR NO KEY UPDATE`;
    const before = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { subscriptionPlan: true, subscriptionExpiry: true } });
    sale.check?.(before);
    if (input.payment) await assertReferenceUnused(input.payment, input.allowDuplicateReference, tx);
    const extending =
      !!input.extend && !input.startDate && !input.endDate && before.subscriptionPlan === plan.tier && !!before.subscriptionExpiry && before.subscriptionExpiry > now;
    const endDate = extending ? addMonths(before.subscriptionExpiry!, input.durationMonths ?? (input.billingCycle === "MONTHLY" ? 1 : 12)) : input.endDate;
    const previous = await tx.schoolSubscription.findFirst({ where: { tenantId, isDeleted: false, status: { in: ["ACTIVE", "TRIAL"] }, endDate: { gt: now } }, orderBy: { createdAt: "desc" }, select: { id: true, status: true } });
    const sub = await startSubscription(tx, tenantId, plan, {
      billingCycle: input.billingCycle,
      durationMonths: input.durationMonths,
      startDate: input.startDate,
      endDate,
      status: input.status,
      amountPaid: input.amountPaid ?? input.payment?.amount,
      paymentMethod: input.paymentMethod ?? input.payment?.method,
      autoRenew: input.autoRenew,
      actorId,
      paymentReference: input.payment?.reference?.trim() || null,
    });
    const pay = input.payment
      ? await recordOfflinePayment(tx, input.payment, {
          tenantId,
          kind: "INSTITUTION",
          tier: plan.tier,
          actorId,
          effect: { type: "SCHOOL", subscriptionId: sub.id, previousId: previous?.id ?? null, previousStatus: previous?.status ?? null, sold: soldPeriod(input) },
        })
      : null;
    if (pay) await sale.onPayment?.(tx, pay);
    return { subscription: sub, payment: pay, prevTier: before.subscriptionPlan, extending };
  });
  const change =
    TIER_ORDER[plan.tier] > TIER_ORDER[prevTier] ? "UPGRADE" : TIER_ORDER[plan.tier] < TIER_ORDER[prevTier] ? "DOWNGRADE" : "RENEWAL";
  invalidateEntitlements(tenantId);

  await writeAudit({
    req,
    tenantId,
    action: "UPDATE",
    entityType: "SchoolSubscription",
    entityId: subscription.id,
    oldValues: { plan: prevTier },
    newValues: {
      plan: plan.tier,
      planId: plan.id,
      change,
      endDate: subscription.endDate,
      via: "MANUAL_GRANT",
      extended: extending,
      paymentId: payment?.id ?? null,
      method: input.payment?.method ?? null,
      reference: input.payment?.reference ?? null,
      amount: input.payment?.amount ?? input.amountPaid ?? null,
      note: input.note ?? null,
    },
    severity: "HIGH",
  });

  const admins = await prisma.user.findMany({
    where: { tenantId, role: { in: ["PRINCIPAL", "ADMIN"] }, isDeleted: false, isActive: true },
    select: { id: true, tenantId: true },
  });
  await deliverNotifications({
    recipients: admins,
    template: tpl("billing.subscriptionUpdated", { plan: plan.name, endDate: subscription.endDate }),
    type: "ANNOUNCEMENT",
    senderId: actorId,
    data: { kind: "subscription", planId: plan.id, tier: plan.tier, change },
  });

  return { change, subscription, warnings: over, extended: extending, payment: await presentPayment(payment) };
}

export async function updateSubscription(id: string, input: UpdateSubscriptionInput, actorId: string, req?: Request) {
  const sub = await prisma.schoolSubscription.findFirst({ where: { id, isDeleted: false } });
  if (!sub) throw ApiError.notFound("Subscription not found", "SUBSCRIPTION_NOT_FOUND");
  if (input.endDate && input.endDate <= sub.startDate) throw ApiError.badRequest("endDate must be after the start date", "INVALID_END_DATE");
  const updated = await prisma.schoolSubscription.update({
    where: { id },
    data: { ...input, updatedBy: actorId },
    include: { plan: { select: { id: true, name: true, tier: true } } },
  });
  // Keep the tenant's expiry in sync with its current subscription.
  const latest = await prisma.schoolSubscription.findFirst({ where: { tenantId: sub.tenantId, isDeleted: false }, orderBy: { createdAt: "desc" } });
  if (latest?.id === id) {
    await prisma.tenant.update({ where: { id: sub.tenantId }, data: { subscriptionExpiry: updated.endDate } });
  }
  invalidateEntitlements(sub.tenantId);
  await writeAudit({ req, tenantId: sub.tenantId, action: "UPDATE", entityType: "SchoolSubscription", entityId: id, oldValues: { status: sub.status, endDate: sub.endDate }, newValues: input });
  return { ...updated, amountPaid: updated.amountPaid === null ? null : Number(updated.amountPaid) };
}

export async function listSubscriptions(q: ListSubscriptionsQuery) {
  // A deleted school's subscription is not listed (renewing it would answer 404 SCHOOL_NOT_FOUND).
  const where: Prisma.SchoolSubscriptionWhereInput = { isDeleted: false, tenant: { ...NOT_PLATFORM, isDeleted: false } };
  if (q.status) where.status = q.status;
  if (q.tenantId) where.tenantId = q.tenantId;
  if (q.plan) where.plan = { tier: q.plan };
  if (q.expiringWithinDays !== undefined) {
    where.status = q.status ?? { in: ["ACTIVE", "TRIAL"] };
    where.endDate = { gte: new Date(), lte: addDays(new Date(), q.expiringWithinDays) };
  }
  const [total, rows] = await Promise.all([
    prisma.schoolSubscription.count({ where }),
    prisma.schoolSubscription.findMany({
      where,
      orderBy: q.expiringWithinDays !== undefined ? { endDate: "asc" } : { createdAt: "desc" },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      include: {
        tenant: { select: { id: true, name: true, code: true, city: true, status: true } },
        plan: { select: { id: true, name: true, tier: true, priceMonthly: true, priceYearly: true } },
      },
    }),
  ]);
  const items = rows.map((s) => ({
    ...s,
    amountPaid: s.amountPaid === null ? null : Number(s.amountPaid),
    plan: { ...s.plan, priceMonthly: Number(s.plan.priceMonthly), priceYearly: Number(s.plan.priceYearly) },
    daysLeft: Math.ceil((s.endDate.getTime() - Date.now()) / 86400000),
  }));
  return { items, total };
}

/** Mark ACTIVE/TRIAL subscriptions whose end date has passed as EXPIRED. Run daily (cron). */
export async function expireDueSubscriptions(now = new Date()): Promise<{ expired: number }> {
  const res = await prisma.schoolSubscription.updateMany({
    where: { status: { in: ["ACTIVE", "TRIAL"] }, endDate: { lt: now }, isDeleted: false },
    data: { status: "EXPIRED" },
  });
  return { expired: res.count };
}
