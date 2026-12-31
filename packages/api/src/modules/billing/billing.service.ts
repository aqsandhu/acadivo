/**
 * Billing for Acadivo itself:
 *  - institution tiers (FREE / BASIC / STANDARD / PREMIUM, monthly, PKR) — self-service checkout
 *    by the principal / administration through the payment gateway interface;
 *  - the student AI plan — bought by the student or by a parent for their own child.
 *
 * Money only moves through `fee/payment.gateway` (mock in development; a production server
 * without a real gateway answers 501 GATEWAY_NOT_CONFIGURED unless ALLOW_MOCK_PAYMENTS=true).
 */
import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { Actor, assertParentOwnsChild } from "../communication/access";
import { getPaymentGateway, PaymentGateway } from "../fee/payment.gateway";
import { addMonths, listPlans, pickTierPlan, resolvePlan, startSubscription } from "../super-admin/subscriptions.service";
import { writeAudit } from "../super-admin/platform.helpers";
import { notifyUsers } from "../communication/notify.adapter";
import { tpl } from "../../i18n/notificationTemplates";
import { getUsage, nextMonthStart } from "../ai/ai.usage";
import { studentAiState } from "../ai/ai.service";
import { getTenantFeatures, getTenantTier, invalidateEntitlements } from "./entitlements";
import { getAiSettings, PAID_TIERS, PaidTier, Tier } from "./settings";

const TIERS: Tier[] = ["FREE", ...PAID_TIERS];

/** How long a started checkout may be confirmed (minutes, default 30 = the gateway session). */
function checkoutTtlMs(): number {
  const v = Number(process.env.BILLING_CHECKOUT_TTL_MINUTES);
  return (Number.isFinite(v) && v > 0 ? v : 30) * 60 * 1000;
}

function gatewayOrThrow(): PaymentGateway {
  const g = getPaymentGateway();
  if (!g) throw new ApiError("Online payment is not available yet. Please contact Acadivo to start or change your plan.", 501, true, "GATEWAY_NOT_CONFIGURED");
  return g;
}

// ── Plans & entitlements ─────────────────────────

export async function plans() {
  const [settings, dbPlans] = await Promise.all([getAiSettings(), listPlans(false)]);
  const institution = TIERS.map((tier) => {
    // The tier's own plan, never an extra plan a super admin added in the same tier.
    const plan = pickTierPlan(dbPlans, tier);
    const cfg = tier === "FREE" ? null : settings.tiers[tier];
    const features = cfg ? cfg.features.filter((f) => settings.premiumFeatures.includes(f)) : [];
    const aiOn = !!cfg && settings.teacherAiEnabled && features.includes("AI_TEACHER");
    return {
      tier,
      name: plan?.name ?? tier,
      priceMonthly: plan ? plan.priceMonthly : 0,
      currency: "PKR" as const,
      features,
      ai: { modelLabel: aiOn ? cfg!.label : null, monthlyRequests: aiOn ? cfg!.monthlyRequests : 0 },
    };
  });
  return {
    institution,
    // No monthly count (owner, 2026-12-23): `dailyLimit` checks a day on the plan's model, then checks
    // continue on a simpler model (`fallbackAfterLimit`). Count starts again at midnight Pakistan time.
    student: { priceMonthly: settings.student.priceMonthly, dailyLimit: settings.student.dailySoftLimit, fallbackAfterLimit: true as const, currency: "PKR" as const, enabled: settings.student.enabled },
  };
}

export async function entitlements(actor: Actor) {
  const ent = await getTenantFeatures(actor.tenantId);
  type StudentAiBrief = { active: boolean; usedToday: number; dailyLimit: number; onFallbackModel: boolean; resetsAt: Date; remaining: number; renewsAt: Date | null };
  const out: { tier: Tier; features: typeof ent.features; studentAi?: StudentAiBrief } = { tier: ent.tier, features: ent.features };
  if (actor.role === "STUDENT") {
    const s = await studentAiState(actor.tenantId, actor.userId);
    out.studentAi = { active: s.active, usedToday: s.usedToday, dailyLimit: s.dailyLimit, onFallbackModel: s.onFallbackModel, resetsAt: s.resetsAt, remaining: s.remaining, renewsAt: s.renewsAt };
  }
  return out;
}

// ── Institution subscription ─────────────────────

export async function subscription(actor: Actor) {
  const [t, settings, usage, history, payments] = await Promise.all([
    getTenantTier(actor.tenantId),
    getAiSettings(),
    getUsage(actor.tenantId, "TEACHER"),
    prisma.schoolSubscription.findMany({
      where: { tenantId: actor.tenantId, isDeleted: false },
      orderBy: { createdAt: "desc" },
      take: 24,
      select: { id: true, status: true, startDate: true, endDate: true, amountPaid: true, paymentMethod: true, cancelAtPeriodEnd: true, createdAt: true, plan: { select: { name: true, tier: true } } },
    }),
    prisma.billingPayment.findMany({
      where: { tenantId: actor.tenantId, kind: "INSTITUTION" },
      orderBy: { createdAt: "desc" },
      take: 24,
      select: { id: true, tier: true, amount: true, currency: true, status: true, paidAt: true, createdAt: true, gateway: true, method: true, reference: true },
    }),
  ]);
  const limit = t.tier === "FREE" ? 0 : settings.tiers[t.tier].monthlyRequests;
  return {
    tier: t.tier,
    status: t.tier === "FREE" ? (t.expired ? "EXPIRED" : "FREE") : t.subscriptionStatus ?? "ACTIVE",
    renewsAt: t.tier === "FREE" ? null : t.renewsAt,
    cancelAtPeriodEnd: t.tier === "FREE" ? false : t.cancelAtPeriodEnd,
    aiUsage: { requests: usage.requests, limit, tokens: usage.inputTokens + usage.outputTokens, resetsAt: nextMonthStart() },
    history: history.map((s) => ({ ...s, amountPaid: s.amountPaid === null ? null : Number(s.amountPaid), tier: s.plan.tier, planName: s.plan.name, plan: undefined })),
    payments: payments.map((p) => ({ ...p, amount: Number(p.amount) })),
  };
}

async function initiate(actor: Actor, kind: "INSTITUTION" | "STUDENT_AI", amount: number, description: string, extra: { tier?: PaidTier; studentId?: string; itemName?: string }) {
  const gateway = gatewayOrThrow();
  if (!(amount > 0)) throw ApiError.badRequest("This plan has no price to pay", "NOTHING_TO_PAY");
  const payer = await prisma.user.findFirst({ where: { id: actor.userId, tenantId: actor.tenantId }, select: { firstName: true, lastName: true, phone: true, email: true } });
  const payment = await prisma.billingPayment.create({
    data: { tenantId: actor.tenantId, payerId: actor.userId, kind, tier: extra.tier, studentId: extra.studentId, amount, gateway: gateway.name },
  });
  try {
    const init = await gateway.initiate({
      amount,
      currency: "PKR",
      reference: payment.id,
      method: "ONLINE",
      description,
      item: { kind: kind === "STUDENT_AI" ? "STUDENT_AI" : "PLAN", name: extra.itemName ?? null },
      customer: { name: `${payer?.firstName ?? ""} ${payer?.lastName ?? ""}`.trim() || "Acadivo user", phone: payer?.phone, email: payer?.email },
    });
    await prisma.billingPayment.update({ where: { id: payment.id }, data: { gatewayRef: init.gatewayRef } });
    return { paymentId: payment.id, checkoutUrl: init.checkoutUrl, amount, currency: "PKR" as const, expiresAt: init.expiresAt, gateway: gateway.name, isMock: gateway.isMock };
  } catch (err) {
    await prisma.billingPayment.update({ where: { id: payment.id }, data: { status: "FAILED" } });
    throw err;
  }
}

export async function checkoutSubscription(actor: Actor, tier: PaidTier) {
  const plan = await resolvePlan({ tier });
  return initiate(actor, "INSTITUTION", Number(plan.priceMonthly), `Acadivo ${plan.name} plan — 1 month`, { tier, itemName: plan.name });
}

export async function cancelSubscription(actor: Actor, req?: Request) {
  const t = await getTenantTier(actor.tenantId);
  if (t.tier === "FREE") throw ApiError.badRequest("Your institution is on the Free plan", "NO_PAID_PLAN");
  const sub = await prisma.schoolSubscription.findFirst({ where: { tenantId: actor.tenantId, isDeleted: false, status: { in: ["ACTIVE", "TRIAL"] } }, orderBy: { createdAt: "desc" } });
  if (sub) await prisma.schoolSubscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true, autoRenew: false, updatedBy: actor.userId } });
  else {
    // Plan set directly on the tenant (no subscription row): it simply ends now + stays until expiry if one is set.
    await prisma.tenant.update({ where: { id: actor.tenantId }, data: t.renewsAt ? {} : { subscriptionPlan: "FREE", subscriptionExpiry: null } });
  }
  invalidateEntitlements(actor.tenantId);
  await writeAudit({ req, tenantId: actor.tenantId, userId: actor.userId, action: "UPDATE", entityType: "SchoolSubscription", entityId: sub?.id ?? actor.tenantId, oldValues: { tier: t.tier, cancelAtPeriodEnd: false }, newValues: { cancelAtPeriodEnd: true, endsAt: t.renewsAt }, severity: "HIGH" });
  const after = await getTenantTier(actor.tenantId);
  return { tier: after.tier, cancelAtPeriodEnd: after.tier !== "FREE", endsAt: after.tier === "FREE" ? null : after.renewsAt };
}

// ── Student AI plan ──────────────────────────────

/** Resolve whose plan this is: a student acts for self, a parent for an own child. studentId = the student's user id. */
async function resolveStudent(actor: Actor, studentId?: string): Promise<string> {
  if (actor.role === "STUDENT") {
    if (studentId && studentId !== actor.userId) throw ApiError.forbidden("You can only manage your own plan", "NOT_YOUR_PLAN");
    return actor.userId;
  }
  if (!studentId) throw ApiError.badRequest("studentId is required", "STUDENT_ID_REQUIRED");
  const student = await prisma.student.findFirst({ where: { tenantId: actor.tenantId, isDeleted: false, userId: studentId }, select: { userId: true } });
  if (!student) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
  await assertParentOwnsChild(actor.userId, student.userId, actor.tenantId);
  return student.userId;
}

/** Only a current student can use the plan: never charge for a child who has left (alumni / inactive). */
async function assertCurrentStudent(tenantId: string, studentId: string) {
  const ok = await prisma.student.findFirst({ where: { tenantId, userId: studentId, isDeleted: false, status: "ACTIVE", user: { role: "STUDENT", isActive: true } }, select: { userId: true } });
  if (!ok) throw ApiError.badRequest("The Student AI plan is only for current students", "STUDENT_NOT_ACTIVE");
}

export async function studentAi(actor: Actor, studentId?: string) {
  const sid = await resolveStudent(actor, studentId);
  const [settings, s] = await Promise.all([getAiSettings(), studentAiState(actor.tenantId, sid)]);
  return {
    studentId: sid,
    active: s.active,
    renewsAt: s.renewsAt,
    priceMonthly: settings.student.priceMonthly,
    usedToday: s.usedToday,
    dailyLimit: s.dailyLimit,
    onFallbackModel: s.onFallbackModel,
    resetsAt: s.resetsAt,
    fallbackAfterLimit: true as const,
    /** @deprecated max(0, dailyLimit - usedToday); 0 without an active plan. */
    remaining: s.remaining,
    enabled: settings.student.enabled,
  };
}

export async function checkoutStudentAi(actor: Actor, studentId?: string) {
  const sid = await resolveStudent(actor, studentId);
  await assertCurrentStudent(actor.tenantId, sid);
  const settings = await getAiSettings();
  if (!settings.student.enabled) throw new ApiError("The Student AI plan is not available right now", 402, true, "FEATURE_NOT_IN_PLAN", { feature: "AI_STUDENT_VERIFY" });
  return initiate(actor, "STUDENT_AI", settings.student.priceMonthly, "Acadivo Student AI — 1 month", { studentId: sid });
}

// ── Confirm (mock gateway only) ──────────────────

export async function confirmPayment(actor: Actor, paymentId: string, success: boolean | undefined, req?: Request) {
  const payment = await prisma.billingPayment.findFirst({ where: { id: paymentId, tenantId: actor.tenantId } });
  if (!payment) throw ApiError.notFound("Payment not found", "PAYMENT_NOT_FOUND");
  if (payment.payerId !== actor.userId) throw ApiError.forbidden("Only the person who started this payment can confirm it", "NOT_YOUR_PAYMENT");
  const gateway = gatewayOrThrow();
  if (!gateway.isMock || payment.gateway !== gateway.name) throw ApiError.badRequest("This payment is confirmed by the payment provider, not here", "CONFIRM_NOT_ALLOWED");
  if (payment.status === "COMPLETED") return { paymentId, status: "COMPLETED", alreadyConfirmed: true };
  if (payment.status !== "PENDING") throw ApiError.conflict("This payment can no longer be confirmed", "PAYMENT_NOT_PENDING");
  // A checkout session is short-lived (the gateway's own expiry). An old pending payment must not
  // be confirmable later, e.g. at yesterday's price after a price change (security review W4-5).
  if (Date.now() - payment.createdAt.getTime() > checkoutTtlMs()) {
    await prisma.billingPayment.updateMany({ where: { id: paymentId, tenantId: actor.tenantId, status: "PENDING" }, data: { status: "FAILED" } });
    throw ApiError.conflict("This checkout has expired. Please start the payment again.", "PAYMENT_EXPIRED");
  }

  const verified = await gateway.verify({ gatewayRef: payment.gatewayRef, success });
  if (verified.status !== "COMPLETED") {
    await prisma.billingPayment.updateMany({ where: { id: paymentId, tenantId: actor.tenantId, status: "PENDING" }, data: { status: "FAILED" } });
    return { paymentId, status: "FAILED", alreadyConfirmed: false };
  }
  return activate(payment.id, actor, verified.transactionId, gateway.name, req);
}

/** Mark a pending payment paid and switch on what it bought. Safe against double confirmation. */
async function activate(paymentId: string, actor: Actor, transactionId: string | null, gatewayName: string, req?: Request) {
  const now = new Date();
  // Everything read outside `tx` is loaded BEFORE the transaction (security review W4-10): a query
  // on the global client inside it needs a second pool connection while this one holds the row
  // lock, so a burst of simultaneous confirmations exhausted the pool and every request failed.
  const pre = await prisma.billingPayment.findFirst({ where: { id: paymentId, tenantId: actor.tenantId }, select: { kind: true, tier: true } });
  if (!pre) throw ApiError.notFound("Payment not found", "PAYMENT_NOT_FOUND");
  const prePlan = pre.kind === "INSTITUTION" ? await resolvePlan({ tier: pre.tier as PaidTier }) : null;
  const preSettings = await getAiSettings();
  const outcome = await prisma.$transaction(async (tx) => {
    const claimed = await tx.billingPayment.updateMany({ where: { id: paymentId, tenantId: actor.tenantId, status: "PENDING" }, data: { status: "COMPLETED", paidAt: now, transactionId } });
    if (claimed.count !== 1) return null;
    const p = await tx.billingPayment.findUniqueOrThrow({ where: { id: paymentId } });
    if (p.kind === "INSTITUTION") {
      const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: p.tenantId }, select: { subscriptionPlan: true, subscriptionExpiry: true } });
      const plan = prePlan!;
      // Renewing the same tier before it ends keeps the days already paid for.
      const stillRunning = tenant.subscriptionPlan === plan.tier && tenant.subscriptionExpiry && tenant.subscriptionExpiry > now;
      const endDate = addMonths(stillRunning ? tenant.subscriptionExpiry! : now, 1);
      const sub = await startSubscription(tx, p.tenantId, plan, { startDate: now, endDate, status: "ACTIVE", amountPaid: Number(p.amount), paymentMethod: gatewayName.toUpperCase(), actorId: actor.userId });
      return { kind: p.kind, previousTier: tenant.subscriptionPlan, tier: plan.tier, planName: plan.name, endDate, entityId: sub.id, amount: Number(p.amount) };
    }
    const existing = await tx.studentAiSubscription.findUnique({ where: { studentId: p.studentId! } });
    const running = existing && existing.status === "ACTIVE" && existing.periodEnd > now;
    // Renewing early extends the period (days already paid are kept). No monthly count: the daily
    // limit comes from AI settings.
    const data = {
      tenantId: p.tenantId,
      status: "ACTIVE",
      periodStart: running ? existing!.periodStart : now,
      periodEnd: addMonths(running ? existing!.periodEnd : now, 1),
      quota: 0,
      used: 0,
      purchasedBy: p.payerId,
    };
    const sub = await tx.studentAiSubscription.upsert({ where: { studentId: p.studentId! }, create: { studentId: p.studentId!, ...data }, update: data });
    return { kind: p.kind, studentId: p.studentId!, endDate: sub.periodEnd, entityId: sub.id, amount: Number(p.amount), dailyLimit: preSettings.student.dailySoftLimit };
  });
  if (!outcome) return { paymentId, status: "COMPLETED", alreadyConfirmed: true };

  invalidateEntitlements(actor.tenantId);
  if (outcome.kind === "INSTITUTION") {
    await writeAudit({ req, tenantId: actor.tenantId, userId: actor.userId, action: "UPDATE", entityType: "SchoolSubscription", entityId: outcome.entityId, oldValues: { tier: outcome.previousTier }, newValues: { tier: outcome.tier, endDate: outcome.endDate, amountPaid: outcome.amount, paymentId, via: "SELF_SERVICE" }, severity: "HIGH" });
    const admins = await prisma.user.findMany({ where: { tenantId: actor.tenantId, role: { in: ["PRINCIPAL", "ADMIN"] }, isActive: true, isDeleted: false }, select: { id: true } });
    await notifyUsers({ tenantId: actor.tenantId, userIds: admins.map((a) => a.id), template: tpl("billing.subscriptionUpdated", { plan: outcome.planName, endDate: outcome.endDate }), type: "ANNOUNCEMENT", senderId: actor.userId, data: { kind: "subscription", tier: outcome.tier } });
  } else {
    await writeAudit({ req, tenantId: actor.tenantId, userId: actor.userId, action: "CREATE", entityType: "StudentAiSubscription", entityId: outcome.entityId, newValues: { studentId: outcome.studentId, periodEnd: outcome.endDate, dailyLimit: outcome.dailyLimit, amountPaid: outcome.amount, paymentId } });
    await notifyUsers({ tenantId: actor.tenantId, userIds: [outcome.studentId!], template: tpl("billing.studentAiActive", { endDate: outcome.endDate, dailyLimit: outcome.dailyLimit ?? null }), type: "MESSAGE", data: { kind: "STUDENT_AI_ACTIVE" } });
  }
  return { paymentId, status: "COMPLETED", alreadyConfirmed: false, kind: outcome.kind, tier: outcome.kind === "INSTITUTION" ? outcome.tier : undefined, renewsAt: outcome.endDate };
}
