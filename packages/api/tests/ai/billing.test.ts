/**
 * Billing + entitlements (wave 4): free core, paid tiers unlock premium features, self-service
 * checkout through the payment gateway interface, student AI plan, super-admin AI settings.
 */
import request from "supertest";
import { app, prisma } from "../helpers";
import { makeSchool, School, auth, notificationsFor } from "../communication.fixtures";
import { getPlatform, makeSuperAdmin, FUser as PUser, auth as pauth } from "../platform.fixtures";
import { hasFeature, getTenantTier } from "../../src/modules/billing/entitlements";
import { setPaymentGateway } from "../../src/modules/fee/payment.gateway";
import { notify } from "../../src/services/notification.service";
import { assertWithinPlanLimits } from "../../src/modules/super-admin/platform.helpers";
import { expireDueSubscriptions } from "../../src/modules/super-admin/subscriptions.service";
import * as smsService from "../../src/services/sms.service";
import { testOutbox } from "../../src/modules/auth/auth.messaging";

const B = "/api/v1/billing";
const SA = "/api/v1/super-admin";
let sc: School;
let other: School;
let owner: PUser;

beforeAll(async () => {
  await prisma.platformSetting.deleteMany({}); // start from the shipped defaults
  sc = await makeSchool();
  other = await makeSchool();
  owner = (await getPlatform()).owner;
});
afterAll(async () => {
  await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ premiumFeatures: ["AI_TEACHER", "AI_STUDENT_VERIFY", "SMS", "ONLINE_CLASSES"], student: { enabled: true, priceMonthly: 199, dailySoftLimit: 20 } });
  setPaymentGateway(null);
  await prisma.$disconnect();
});

async function pay(u: { token: string }, paymentId: string, body: Record<string, unknown> = {}) {
  return request(app).post(`${B}/payments/${paymentId}/confirm`).set(auth(u as never)).send(body);
}

describe("plans and entitlements", () => {
  it("lists the four tiers with the approved PKR prices, features and neutral AI labels", async () => {
    const res = await request(app).get(`${B}/plans`).set(auth(sc.s1)).expect(200);
    const tiers = res.body.data.institution;
    expect(tiers.map((t: any) => [t.tier, t.priceMonthly])).toEqual([["FREE", 0], ["BASIC", 2999], ["STANDARD", 6999], ["PREMIUM", 14999]]);
    expect(tiers.every((t: any) => t.currency === "PKR")).toBe(true);
    expect(tiers[0]).toMatchObject({ features: [], ai: { modelLabel: null, monthlyRequests: 0 } });
    expect(tiers[1].features).toEqual(expect.arrayContaining(["AI_TEACHER", "SMS", "ONLINE_CLASSES"]));
    expect(tiers[1].ai).toMatchObject({ modelLabel: "Basic AI", monthlyRequests: expect.any(Number) });
    expect(tiers[3].ai.modelLabel).toBe("Premium AI");
    expect(res.body.data.student).toMatchObject({ priceMonthly: 199, dailyLimit: 20, fallbackAfterLimit: true });
    expect(res.body.data.student).not.toHaveProperty("monthlyVerifications");
    // no vendor model ids or keys in what clients see
    expect(JSON.stringify(res.body)).not.toMatch(/deepseek|claude|gpt|api[_-]?key/i);
    await request(app).get(`${B}/plans`).expect(401);
  });

  it("a FREE institution has no premium features; a paid one has them; an expired one falls back", async () => {
    const free = await request(app).get(`${B}/entitlements`).set(auth(sc.mathTeacher)).expect(200);
    expect(free.body.data).toMatchObject({ tier: "FREE", features: { AI_TEACHER: false, SMS: false, ONLINE_CLASSES: false, AI_STUDENT_VERIFY: true } });
    expect(free.body.data.studentAi).toBeUndefined();
    expect(await hasFeature(sc.tenantId, "SMS")).toBe(false);

    await prisma.tenant.update({ where: { id: other.tenantId }, data: { subscriptionPlan: "STANDARD", subscriptionExpiry: new Date(Date.now() + 86400000) } });
    const paid = await request(app).get(`${B}/entitlements`).set(auth(other.s1)).expect(200);
    expect(paid.body.data).toMatchObject({ tier: "STANDARD", features: { AI_TEACHER: true, SMS: true, ONLINE_CLASSES: true }, studentAi: { active: false, usedToday: 0, dailyLimit: 20, onFallbackModel: false, remaining: 0, renewsAt: null } });
    expect(await hasFeature(other.tenantId, "ONLINE_CLASSES")).toBe(true);

    await prisma.tenant.update({ where: { id: other.tenantId }, data: { subscriptionExpiry: new Date(Date.now() - 1000) } });
    expect((await getTenantTier(other.tenantId)).tier).toBe("FREE");
    expect(await hasFeature(other.tenantId, "AI_TEACHER")).toBe(false);
    await prisma.tenant.update({ where: { id: other.tenantId }, data: { subscriptionPlan: "FREE", subscriptionExpiry: null } });
  });

  it("FREE has no practical student / teacher limit", async () => {
    await expect(assertWithinPlanLimits(sc.tenantId, "STUDENT", 5000)).resolves.toBeUndefined();
    await expect(assertWithinPlanLimits(sc.tenantId, "TEACHER", 500)).resolves.toBeUndefined();
  });
});

describe("institution subscription — checkout, confirm, cancel", () => {
  let paymentId: string;

  it("only the principal / administration can see or buy the plan", async () => {
    for (const u of [sc.mathTeacher, sc.s1, sc.parent1]) {
      await request(app).get(`${B}/subscription`).set(auth(u)).expect(403);
      await request(app).post(`${B}/subscription/checkout`).set(auth(u)).send({ tier: "BASIC" }).expect(403);
      await request(app).post(`${B}/subscription/cancel`).set(auth(u)).expect(403);
    }
    await request(app).post(`${B}/subscription/checkout`).set(auth(sc.principal)).send({ tier: "FREE" }).expect(400);
    await request(app).post(`${B}/subscription/checkout`).set(auth(sc.principal)).send({}).expect(400);
    await request(app).post(`${B}/subscription/cancel`).set(auth(sc.principal)).expect(400);
  });

  it("starts a checkout through the gateway; nothing changes until it is confirmed", async () => {
    const res = await request(app).post(`${B}/subscription/checkout`).set(auth(sc.principal)).send({ tier: "STANDARD" }).expect(201);
    paymentId = res.body.data.paymentId;
    expect(res.body.data).toMatchObject({ amount: 6999, currency: "PKR", isMock: true });
    expect(res.body.data.checkoutUrl).toContain("/payments/mock/");
    const q = new URL(res.body.data.checkoutUrl).searchParams;
    expect(q.get("amount")).toBe("6999");
    expect(q.get("kind")).toBe("plan");
    expect(q.get("item")).toBeTruthy();
    expect((await getTenantTier(sc.tenantId)).tier).toBe("FREE");
    const sub = await request(app).get(`${B}/subscription`).set(auth(sc.admin)).expect(200);
    expect(sub.body.data).toMatchObject({ tier: "FREE", status: "FREE", renewsAt: null, aiUsage: { requests: 0, limit: 0 } });
    expect(sub.body.data.payments[0]).toMatchObject({ id: paymentId, status: "PENDING", tier: "STANDARD" });
  });

  it("only the payer can confirm; another school cannot even see the payment", async () => {
    expect((await pay(sc.admin, paymentId)).status).toBe(403);
    expect((await pay(other.principal, paymentId)).status).toBe(404);
    expect((await pay(sc.mathTeacher, paymentId)).status).toBe(403);
    expect((await getTenantTier(sc.tenantId)).tier).toBe("FREE");
  });

  it("confirming activates the tier for a month, writes the audit log and tells the administration", async () => {
    const res = await pay(sc.principal, paymentId);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: "COMPLETED", tier: "STANDARD", alreadyConfirmed: false });
    const again = await pay(sc.principal, paymentId);
    expect(again.body.data).toMatchObject({ status: "COMPLETED", alreadyConfirmed: true });

    const t = await getTenantTier(sc.tenantId);
    expect(t.tier).toBe("STANDARD");
    const days = (t.renewsAt!.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);
    expect(await prisma.schoolSubscription.count({ where: { tenantId: sc.tenantId, status: "ACTIVE" } })).toBe(1);
    expect(await hasFeature(sc.tenantId, "AI_TEACHER")).toBe(true);

    const sub = await request(app).get(`${B}/subscription`).set(auth(sc.principal)).expect(200);
    expect(sub.body.data).toMatchObject({ tier: "STANDARD", status: "ACTIVE", cancelAtPeriodEnd: false, aiUsage: { requests: 0, limit: expect.any(Number), tokens: 0 } });
    expect(sub.body.data.aiUsage.limit).toBeGreaterThan(0);
    expect(sub.body.data.history[0]).toMatchObject({ tier: "STANDARD", status: "ACTIVE", amountPaid: 6999 });

    const audit = await prisma.auditLog.findFirst({ where: { tenantId: sc.tenantId, entityType: "SchoolSubscription", userId: sc.principal.id }, orderBy: { createdAt: "desc" } });
    expect(audit).toMatchObject({ action: "UPDATE", severity: "HIGH" });
    expect((audit!.newValues as any).tier).toBe("STANDARD");
    const notes = await notificationsFor(sc.admin.id);
    expect(notes.some((n) => n.title === "Subscription updated")).toBe(true);
  });

  it("renewing the same tier early keeps the days already paid for", async () => {
    const before = (await getTenantTier(sc.tenantId)).renewsAt!;
    const co = await request(app).post(`${B}/subscription/checkout`).set(auth(sc.principal)).send({ tier: "STANDARD" }).expect(201);
    await pay(sc.principal, co.body.data.paymentId);
    const after = (await getTenantTier(sc.tenantId)).renewsAt!;
    expect((after.getTime() - before.getTime()) / 86400000).toBeGreaterThan(27);
  });

  it("a failed payment changes nothing", async () => {
    const co = await request(app).post(`${B}/subscription/checkout`).set(auth(sc.principal)).send({ tier: "PREMIUM" }).expect(201);
    const res = await pay(sc.principal, co.body.data.paymentId, { success: false });
    expect(res.body.data.status).toBe("FAILED");
    expect((await getTenantTier(sc.tenantId)).tier).toBe("STANDARD");
    expect((await pay(sc.principal, co.body.data.paymentId)).status).toBe(409);
  });

  it("cancel keeps the plan until the period ends, then the institution is FREE again", async () => {
    const res = await request(app).post(`${B}/subscription/cancel`).set(auth(sc.admin)).expect(200);
    expect(res.body.data).toMatchObject({ tier: "STANDARD", cancelAtPeriodEnd: true });
    expect(res.body.data.endsAt).toBeTruthy();
    expect(await hasFeature(sc.tenantId, "AI_TEACHER")).toBe(true);
    const sub = await request(app).get(`${B}/subscription`).set(auth(sc.principal)).expect(200);
    expect(sub.body.data.cancelAtPeriodEnd).toBe(true);
    const audit = await prisma.auditLog.findFirst({ where: { tenantId: sc.tenantId, entityType: "SchoolSubscription", userId: sc.admin.id }, orderBy: { createdAt: "desc" } });
    expect((audit!.newValues as any).cancelAtPeriodEnd).toBe(true);

    // period over → the daily job expires it
    await prisma.schoolSubscription.updateMany({ where: { tenantId: sc.tenantId, status: "ACTIVE" }, data: { endDate: new Date(Date.now() - 1000) } });
    await expireDueSubscriptions();
    expect((await getTenantTier(sc.tenantId)).tier).toBe("FREE");
    expect(await hasFeature(sc.tenantId, "AI_TEACHER")).toBe(false);
    const after = await request(app).get(`${B}/subscription`).set(auth(sc.principal)).expect(200);
    expect(after.body.data).toMatchObject({ tier: "FREE", status: "EXPIRED" });
  });

  it("production without a real gateway answers 501 GATEWAY_NOT_CONFIGURED", async () => {
    const prev = { env: process.env.NODE_ENV, allow: process.env.ALLOW_MOCK_PAYMENTS };
    setPaymentGateway(null);
    process.env.NODE_ENV = "production";
    delete process.env.ALLOW_MOCK_PAYMENTS;
    try {
      const res = await request(app).post(`${B}/subscription/checkout`).set(auth(sc.principal)).send({ tier: "BASIC" });
      expect(res.status).toBe(501);
      expect(res.body.error.code).toBe("GATEWAY_NOT_CONFIGURED");
      const st = await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.s1)).send({});
      expect(st.status).toBe(501);
    } finally {
      process.env.NODE_ENV = prev.env;
      if (prev.allow !== undefined) process.env.ALLOW_MOCK_PAYMENTS = prev.allow;
      setPaymentGateway(null);
    }
  });
});

describe("student AI plan", () => {
  it("a student sees and buys the plan for self; staff cannot", async () => {
    const st = await request(app).get(`${B}/student-ai`).set(auth(sc.s1)).expect(200);
    expect(st.body.data).toMatchObject({ active: false, remaining: 0, renewsAt: null, priceMonthly: 199, usedToday: 0, dailyLimit: 20, fallbackAfterLimit: true });
    expect(st.body.data).not.toHaveProperty("monthlyVerifications");
    await request(app).get(`${B}/student-ai`).query({ studentId: sc.s2.id }).set(auth(sc.s1)).expect(403);
    await request(app).get(`${B}/student-ai`).set(auth(sc.mathTeacher)).expect(403);
    await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.principal)).send({}).expect(403);

    const co = await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.s1)).send({}).expect(201);
    expect(co.body.data).toMatchObject({ amount: 199, currency: "PKR" });
    expect((await pay(sc.s2, co.body.data.paymentId)).status).toBe(403);
    expect((await pay(sc.s1, co.body.data.paymentId)).body.data).toMatchObject({ status: "COMPLETED", kind: "STUDENT_AI" });
    const after = await request(app).get(`${B}/student-ai`).set(auth(sc.s1)).expect(200);
    expect(after.body.data).toMatchObject({ active: true, usedToday: 0, dailyLimit: 20, onFallbackModel: false, remaining: 20 });
    expect(new Date(after.body.data.renewsAt).getTime()).toBeGreaterThan(Date.now() + 27 * 86400000);
    const ent = await request(app).get(`${B}/entitlements`).set(auth(sc.s1)).expect(200);
    expect(ent.body.data.studentAi).toMatchObject({ active: true, usedToday: 0, dailyLimit: 20, remaining: 20 });
    // works although the institution itself is on FREE
    expect(ent.body.data.tier).toBe("FREE");
    expect(await prisma.auditLog.count({ where: { tenantId: sc.tenantId, entityType: "StudentAiSubscription" } })).toBe(1);
  });

  it("a parent buys for an own child only", async () => {
    await request(app).get(`${B}/student-ai`).set(auth(sc.parent2)).expect(400);
    await request(app).get(`${B}/student-ai`).query({ studentId: sc.s1.id }).set(auth(sc.parent2)).expect(403);
    await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.parent2)).send({ studentId: sc.s1.id }).expect(403);
    await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.parent2)).send({ studentId: other.s1.id }).expect(404);
    const co = await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.parent2)).send({ studentId: sc.s2.id }).expect(201);
    expect((await pay(sc.parent2, co.body.data.paymentId)).status).toBe(200);
    const st = await request(app).get(`${B}/student-ai`).query({ studentId: sc.s2.id }).set(auth(sc.parent2)).expect(200);
    expect(st.body.data).toMatchObject({ active: true, usedToday: 0, dailyLimit: 20, studentId: sc.s2.id });
    const notes = await notificationsFor(sc.s2.id);
    expect(notes.some((n) => (n.data as any)?.kind === "STUDENT_AI_ACTIVE")).toBe(true);
  });

  it("the super admin can switch student AI off platform-wide", async () => {
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ student: { enabled: false } }).expect(200);
    const res = await request(app).post(`${B}/student-ai/checkout`).set(auth(sc.s5)).send({});
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe("FEATURE_NOT_IN_PLAN");
    expect((await request(app).get(`${B}/entitlements`).set(auth(sc.s5))).body.data.features.AI_STUDENT_VERIFY).toBe(false);
    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ student: { enabled: true } }).expect(200);
  });
});

describe("SMS is a premium feature — but login codes always go out", () => {
  it("skips the SMS channel silently for a FREE institution, sends it for a paid one", async () => {
    const spy = jest.spyOn(smsService, "sendSmsMessage").mockResolvedValue({ success: true } as never);
    try {
      const free = await notify({ tenantId: sc.tenantId, userIds: [sc.parent1.id], title: "Fee due", body: "Please pay", type: "FEE_DUE", channels: ["inApp", "push", "sms"] });
      expect(free.count).toBe(1); // in-app still delivered
      expect(free.sms).toEqual({ sent: 0, failed: 0 });
      expect(spy).not.toHaveBeenCalled();

      await prisma.tenant.update({ where: { id: other.tenantId }, data: { subscriptionPlan: "BASIC", subscriptionExpiry: new Date(Date.now() + 86400000) } });
      const paid = await notify({ tenantId: other.tenantId, userIds: [other.parent1.id], title: "Fee due", body: "Please pay", type: "FEE_DUE", channels: ["inApp", "sms"] });
      expect(paid.sms.sent).toBe(1);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
      await prisma.tenant.update({ where: { id: other.tenantId }, data: { subscriptionPlan: "FREE", subscriptionExpiry: null } });
    }
  });

  it("a FREE institution's user still receives the password-reset code by SMS", async () => {
    const before = testOutbox.length;
    const res = await request(app).post("/api/v1/auth/forgot-password").send({ identifier: sc.s1.uniqueId, channel: "sms" });
    expect(res.status).toBe(200);
    const sent = testOutbox.slice(before).filter((m) => m.channel === "sms");
    expect(sent.length).toBe(1);
    expect(sent[0].body).toMatch(/\d{4,8}/);
  });
});

describe("super admin — AI settings and usage", () => {
  it("needs SUBSCRIPTIONS_MANAGE; school users are refused", async () => {
    const analyst = await makeSuperAdmin(["ANALYTICS_VIEW"]);
    await request(app).get(`${SA}/ai/settings`).set(pauth(analyst)).expect(403);
    await request(app).put(`${SA}/ai/settings`).set(pauth(analyst)).send({ maxOutputTokens: 900 }).expect(403);
    await request(app).get(`${SA}/ai/usage`).set(pauth(analyst)).expect(403);
    await request(app).get(`${SA}/ai/settings`).set(auth(sc.principal)).expect(403);
    await request(app).get(`${SA}/ai/settings`).expect(401);
  });

  it("shows providers, tier models, quotas, student plan and the premium list — never a key", async () => {
    process.env.AI_PROVIDER_DEEPSEEK_API_KEY = "sk-super-secret-value-987";
    try {
      const subs = await makeSuperAdmin(["SUBSCRIPTIONS_MANAGE"]);
      const res = await request(app).get(`${SA}/ai/settings`).set(pauth(subs)).expect(200);
      const d = res.body.data;
      expect(d.mode).toBe("mock");
      expect(d.premiumFeatures).toEqual(["AI_TEACHER", "AI_STUDENT_VERIFY", "SMS", "ONLINE_CLASSES"]);
      expect(d.tiers.BASIC).toMatchObject({ provider: "DEEPSEEK", model: "deepseek-chat", label: "Basic AI" });
      expect(d.tiers.PREMIUM.monthlyRequests).toBeGreaterThan(0);
      expect(d.student).toMatchObject({ priceMonthly: 199, dailySoftLimit: 20, dailyHardCap: 200, fallbackProvider: "DEEPSEEK", fallbackModel: "deepseek-chat", enabled: true });
      expect(d.student).not.toHaveProperty("monthlyVerifications");
      expect(d.providers.find((p: any) => p.id === "DEEPSEEK")).toMatchObject({ configured: true, enabled: true, keyEnv: "AI_PROVIDER_DEEPSEEK_API_KEY" });
      expect(d.providers.find((p: any) => p.id === "OPENAI").configured).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain("sk-super-secret-value-987");
    } finally {
      delete process.env.AI_PROVIDER_DEEPSEEK_API_KEY;
    }
  });

  it("updates part of the settings, validates input, and audits the change", async () => {
    const bad = [{ tiers: { BASIC: { provider: "SKYNET" } } }, { tiers: { BASIC: { apiKey: "sk-x" } } }, { student: { priceMonthly: -5 } }, { student: { monthlyVerifications: 100 } }, { student: { dailySoftLimit: 0 } }, { student: { dailyHardCap: 5 } }, { student: { fallbackProvider: "SKYNET" } }, { premiumFeatures: ["FREE_LUNCH"] }, { apiKeys: { DEEPSEEK: "sk-x" } }, { tiers: { BASIC: { model: "bad model; rm -rf" } } }];
    for (const body of bad) await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send(body).expect(400);

    const res = await request(app)
      .put(`${SA}/ai/settings`)
      .set(pauth(owner))
      .send({ tiers: { STANDARD: { provider: "OPENAI", model: "gpt-mid-1", monthlyRequests: 1234 } }, student: { priceMonthly: 249, dailySoftLimit: 30 }, premiumFeatures: ["AI_TEACHER", "AI_STUDENT_VERIFY", "ONLINE_CLASSES"] })
      .expect(200);
    expect(res.body.data.tiers.STANDARD).toMatchObject({ provider: "OPENAI", model: "gpt-mid-1", monthlyRequests: 1234, label: "Standard AI" });
    expect(res.body.data.tiers.BASIC.model).toBe("deepseek-chat"); // untouched
    const plans = await request(app).get(`${B}/plans`).set(auth(sc.s1)).expect(200);
    expect(plans.body.data.student).toMatchObject({ priceMonthly: 249, dailyLimit: 30 });
    expect(plans.body.data.institution[2].ai.monthlyRequests).toBe(1234);
    // SMS is no longer premium → free for everyone, also on FREE
    expect(await hasFeature(sc.tenantId, "SMS")).toBe(true);
    expect(plans.body.data.institution[1].features).not.toContain("SMS");

    const audit = await prisma.auditLog.findFirst({ where: { entityType: "AiSettings" }, orderBy: { createdAt: "desc" } });
    expect(audit).toMatchObject({ action: "UPDATE", severity: "HIGH", userId: owner.id });

    await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ tiers: { STANDARD: { provider: "ANTHROPIC", model: "claude-sonnet-5-6", monthlyRequests: 1000 } }, student: { priceMonthly: 199, dailySoftLimit: 20 }, premiumFeatures: ["AI_TEACHER", "AI_STUDENT_VERIFY", "SMS", "ONLINE_CLASSES"] }).expect(200);
    expect(await hasFeature(sc.tenantId, "SMS")).toBe(false);
  });

  it("reports usage per school and per tier with a cost estimate", async () => {
    const month = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 7) /* the month in Pakistan */;
    await prisma.aiUsage.create({ data: { tenantId: other.tenantId, month, scope: "TEACHER", requests: 12, inputTokens: 4000, outputTokens: 6000, costMicroUsd: BigInt(2_500_000) } });
    await prisma.aiUsage.create({ data: { tenantId: other.tenantId, month, scope: "STUDENT", requests: 3, inputTokens: 900, outputTokens: 600, costMicroUsd: BigInt(500_000) } });
    const res = await request(app).get(`${SA}/ai/usage`).set(pauth(owner)).expect(200);
    const row = res.body.data.schools.find((s: any) => s.tenantId === other.tenantId);
    expect(row).toMatchObject({ code: other.code, tier: "FREE", teacher: { requests: 12, tokens: 10000 }, student: { requests: 3, tokens: 1500 }, costUsd: 3 });
    expect(row.costPkr).toBe(840);
    expect(res.body.data.totals.requests).toBeGreaterThanOrEqual(15);
    expect(res.body.data.byTier.FREE.schools).toBeGreaterThanOrEqual(1);
    expect(res.body.meta).toMatchObject({ page: 1, total: expect.any(Number) });
    const empty = await request(app).get(`${SA}/ai/usage`).query({ month: "2020-01" }).set(pauth(owner)).expect(200);
    expect(empty.body.data.schools).toEqual([]);
    await request(app).get(`${SA}/ai/usage`).query({ month: "2020-13" }).set(pauth(owner)).expect(400);
  });

  it("onboards every institution type", async () => {
    for (const type of ["SCHOOL", "COLLEGE", "UNIVERSITY", "INSTITUTE", "ACADEMY"]) {
      const r = Math.random().toString(36).slice(2, 8);
      const res = await request(app)
        .post(`${SA}/schools`)
        .set(pauth(owner))
        .send({ name: `Test ${type} ${r}`, type, city: "Lahore", province: "Punjab", address: "1 Canal Road, Lahore", phone: "042-1234567", email: `i-${r}@inst.test`, contactPerson: "Registrar", plan: "FREE", admin: { role: "PRINCIPAL", firstName: "Head", lastName: "Person", email: `h-${r}@inst.test`, phone: "03001112223" } });
      expect([type, res.status]).toEqual([type, 201]);
      expect(res.body.data.school.type).toBe(type);
      expect((await getTenantTier(res.body.data.school.id)).tier).toBe("FREE");
    }
    await request(app).post(`${SA}/schools`).set(pauth(owner)).send({ name: "X School", type: "NURSERY", city: "Lahore", address: "1 Canal Road", phone: "042-1234567", email: "x@x.test", admin: { role: "PRINCIPAL", firstName: "A", lastName: "B", email: "a@b.test", phone: "03001112223" } }).expect(400);
  });
});
