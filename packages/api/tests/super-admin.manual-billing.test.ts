/**
 * Manual grants before a payment gateway exists (docs/AI_AND_BILLING_CONTRACT.md → "Manual grants"):
 * institution plan + Student AI plan granted by a super admin with an offline payment reference.
 */
import { auth, buildApp, createSchool, getPlatform, makeSuperAdmin, notificationsOf, prisma } from "./platform.fixtures";
import request from "supertest";
import { authMiddleware } from "../src/middleware/auth";
import billingRoutes from "../src/modules/billing/billing.routes";
import { globalErrorHandler } from "../src/middleware/errorHandler";
import { schoolDateKey } from "../src/modules/academic-common/dates";

const app = buildApp();
// The school's own view of its payments (GET /billing/subscription).
const billingApp = (() => {
  const express = require("express");
  const a = express();
  a.use(express.json());
  a.use("/api/v1/billing", authMiddleware, billingRoutes);
  a.use(globalErrorHandler);
  return a;
})();
const SA = "/api/v1/super-admin";
const ref = () => `TID${Math.floor(Math.random() * 1e12)}`;

describe("super-admin: manual grants + offline payments", () => {
  let owner: Awaited<ReturnType<typeof getPlatform>>["owner"];
  let school: Awaited<ReturnType<typeof createSchool>>;

  beforeAll(async () => {
    owner = (await getPlatform()).owner;
    school = await createSchool();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("permissions", () => {
    it("needs SUBSCRIPTIONS_MANAGE for every manual-billing endpoint", async () => {
      const ads = await makeSuperAdmin(["ADS_MANAGE"]);
      await request(app).get(`${SA}/payments`).set(auth(ads)).expect(403);
      await request(app).get(`${SA}/student-ai`).set(auth(ads)).expect(403);
      await request(app).get(`${SA}/student-ai/lookup?student=${school.students[0].uniqueId}`).set(auth(ads)).expect(403);
      await request(app).post(`${SA}/student-ai/grants`).set(auth(ads)).send({ student: school.students[0].uniqueId }).expect(403);
      await request(app).post(`${SA}/student-ai/${school.students[0].id}/revoke`).set(auth(ads)).send({ reason: "test" }).expect(403);
      await request(app).post(`${SA}/schools/${school.tenantId}/subscription`).set(auth(ads)).send({ plan: "BASIC" }).expect(403);
      // school roles never reach it
      await request(app).get(`${SA}/payments`).set(auth(school.principal)).expect(403);
      await request(app).post(`${SA}/student-ai/grants`).set(auth(school.students[0])).send({ student: school.students[0].uniqueId }).expect(403);
      await request(app).get(`${SA}/payments`).expect(401);
    });
  });

  describe("institution plan", () => {
    it("grants a tier with an offline payment, records it, notifies the school and shows it to the school", async () => {
      const sales = await makeSuperAdmin(["SUBSCRIPTIONS_MANAGE"]);
      const reference = ref();
      const res = await request(app)
        .post(`${SA}/schools/${school.tenantId}/subscription`)
        .set(auth(sales))
        .send({ plan: "STANDARD", billingCycle: "MONTHLY", payment: { method: "BANK_TRANSFER", reference, amount: 6999, note: "HBL transfer" } })
        .expect(201);
      const d = res.body.data;
      expect(d.change).toBe("UPGRADE");
      expect(d.subscription.paymentReference).toBe(reference);
      expect(d.subscription.amountPaid).toBe(6999);
      expect(d.subscription.paymentMethod).toBe("BANK_TRANSFER");
      expect(d.payment).toMatchObject({ kind: "INSTITUTION", gateway: "OFFLINE", method: "BANK_TRANSFER", reference, amount: 6999, status: "COMPLETED", tier: "STANDARD" });
      expect(d.payment.recordedBy.id).toBe(sales.id);

      const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: school.tenantId } });
      expect(tenant.subscriptionPlan).toBe("STANDARD");

      const audit = await prisma.auditLog.findFirst({ where: { tenantId: school.tenantId, entityType: "SchoolSubscription", entityId: d.subscription.id } });
      expect(audit?.severity).toBe("HIGH");
      expect((audit?.newValues as any).reference).toBe(reference);
      expect((await notificationsOf(school.principal.id)).some((n) => (n.data as any)?.kind === "subscription")).toBe(true);

      // a typo in the reference can be corrected on the subscription
      const fixed = await request(app).patch(`${SA}/subscriptions/${d.subscription.id}`).set(auth(sales)).send({ paymentReference: `${reference}-A` }).expect(200);
      expect(fixed.body.data.paymentReference).toBe(`${reference}-A`);

      // the school sees the payment with its reference
      const mine = await request(billingApp).get("/api/v1/billing/subscription").set(auth(school.principal)).expect(200);
      expect(mine.body.data.tier).toBe("STANDARD");
      expect(mine.body.data.payments[0]).toMatchObject({ gateway: "OFFLINE", method: "BANK_TRANSFER", reference, amount: 6999 });
    });

    it("refuses the same reference twice unless allowDuplicateReference", async () => {
      const reference = ref();
      const body = { plan: "BASIC", billingCycle: "MONTHLY", payment: { method: "JAZZCASH", reference, amount: 2999 } };
      const other = await createSchool();
      await request(app).post(`${SA}/schools/${other.tenantId}/subscription`).set(auth(owner)).send(body).expect(201);
      const dup = await request(app).post(`${SA}/schools/${other.tenantId}/subscription`).set(auth(owner)).send({ ...body, payment: { ...body.payment, reference: reference.toLowerCase() } }).expect(409);
      expect(dup.body.error.code).toBe("DUPLICATE_PAYMENT_REFERENCE");
      expect(dup.body.error.details.paymentId).toBeTruthy();
      await request(app).post(`${SA}/schools/${other.tenantId}/subscription`).set(auth(owner)).send({ ...body, allowDuplicateReference: true }).expect(201);
      // a different method may carry the same number
      await request(app).post(`${SA}/schools/${other.tenantId}/subscription`).set(auth(owner)).send({ ...body, payment: { ...body.payment, method: "EASYPAISA" } }).expect(201);
    });

    it("extend=true on the same running tier keeps the days already paid", async () => {
      const s = await createSchool();
      const first = await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ plan: "PREMIUM", billingCycle: "MONTHLY" }).expect(201);
      const end1 = new Date(first.body.data.subscription.endDate);
      const second = await request(app)
        .post(`${SA}/schools/${s.tenantId}/subscription`)
        .set(auth(owner))
        .send({ plan: "PREMIUM", billingCycle: "MONTHLY", durationMonths: 2, extend: true, payment: { method: "CASH", reference: ref(), amount: 29998 } })
        .expect(201);
      expect(second.body.data.extended).toBe(true);
      const end2 = new Date(second.body.data.subscription.endDate);
      // two calendar months after the first period's end (≥ 59 days)
      expect((end2.getTime() - end1.getTime()) / 86400000).toBeGreaterThanOrEqual(59);
      // without extend, a renewal starts from today
      const third = await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ plan: "PREMIUM", billingCycle: "MONTHLY" }).expect(201);
      expect(third.body.data.extended).toBe(false);
      expect(new Date(third.body.data.subscription.endDate).getTime()).toBeLessThan(end2.getTime());
    });

    it("validates the payment object", async () => {
      const r1 = await request(app).post(`${SA}/schools/${school.tenantId}/subscription`).set(auth(owner)).send({ plan: "BASIC", payment: { method: "BITCOIN", reference: "x1", amount: 1 } }).expect(400);
      expect(r1.body.success).toBe(false);
      // every method but cash needs its bank / wallet / cheque number
      await request(app).post(`${SA}/schools/${school.tenantId}/subscription`).set(auth(owner)).send({ plan: "BASIC", payment: { method: "BANK_TRANSFER", amount: 1 } }).expect(400);
      // cash has no number of its own: the receipt number (ACD-YYMMDD-NNNN) stands in for it
      const other = await createSchool();
      const cash = await request(app).post(`${SA}/schools/${other.tenantId}/subscription`).set(auth(owner)).send({ plan: "BASIC", payment: { method: "CASH", amount: 2999 } }).expect(201);
      expect(cash.body.data.payment.receiptNumber).toMatch(/^ACD-\d{6}-\d{4,}$/);
      expect(cash.body.data.payment.reference).toBe(cash.body.data.payment.receiptNumber);
      await request(app).post(`${SA}/schools/${school.tenantId}/subscription`).set(auth(owner)).send({ plan: "BASIC", payment: { method: "CASH", reference: "R1", amount: -5 } }).expect(400);
      const future = new Date(Date.now() + 3 * 86400000).toISOString();
      await request(app).post(`${SA}/schools/${school.tenantId}/subscription`).set(auth(owner)).send({ plan: "BASIC", payment: { method: "CASH", reference: "R1", amount: 5, paidAt: future } }).expect(400);
    });

    it("filters the ledger by the day the money was paid, not the day it was typed in", async () => {
      const other = await createSchool();
      const reference = ref();
      const paidAt = new Date(Date.now() - 10 * 86400000);
      await request(app)
        .post(`${SA}/schools/${other.tenantId}/subscription`)
        .set(auth(owner))
        .send({ plan: "BASIC", billingCycle: "MONTHLY", payment: { method: "CHEQUE", reference, amount: 2999, paidAt: paidAt.toISOString() } })
        .expect(201);
      const day = (d: Date) => d.toISOString();
      const around = await request(app)
        .get(`${SA}/payments?q=${reference}&from=${day(new Date(paidAt.getTime() - 86400000))}&to=${day(new Date(paidAt.getTime() + 86400000))}`)
        .set(auth(owner))
        .expect(200);
      expect(around.body.data).toHaveLength(1);
      const today = await request(app)
        .get(`${SA}/payments?q=${reference}&from=${day(new Date(Date.now() - 3600000))}&to=${day(new Date(Date.now() + 3600000))}`)
        .set(auth(owner))
        .expect(200);
      expect(today.body.data).toHaveLength(0);
    });

    it("keeps a tier's own plan when a super admin adds an extra plan in the same tier", async () => {
      const { pickTierPlan } = await import("../src/modules/super-admin/subscriptions.service");
      const plans = [
        { tier: "STANDARD", name: "Extra offer", createdAt: new Date("2026-12-31"), priceMonthly: 5000 },
        { tier: "STANDARD", name: "Standard", createdAt: new Date("2026-12-01"), priceMonthly: 6999 },
        { tier: "BASIC", name: "Starter", createdAt: new Date("2026-12-01"), priceMonthly: 2999 },
        { tier: "BASIC", name: "Cheap", createdAt: new Date("2026-12-20"), priceMonthly: 100 },
      ];
      expect(pickTierPlan(plans, "STANDARD")?.priceMonthly).toBe(6999);
      expect(pickTierPlan(plans, "BASIC")?.name).toBe("Starter");
      expect(pickTierPlan(plans, "PREMIUM")).toBeUndefined();
    });
  });

  describe("student AI plan", () => {
    it("looks a student up by student ID with parents and the plan price", async () => {
      const r = await request(app).get(`${SA}/student-ai/lookup?student=${school.students[0].uniqueId.toLowerCase()}`).set(auth(owner)).expect(200);
      expect(r.body.data.student).toMatchObject({ id: school.students[0].id, uniqueId: school.students[0].uniqueId, isCurrent: true, className: "Class 9" });
      expect(r.body.data.school.id).toBe(school.tenantId);
      expect(r.body.data.parents.map((p: any) => p.id)).toEqual([school.parents[0].id]);
      expect(r.body.data.subscription).toBeNull();
      expect(r.body.data.plan).toHaveProperty("priceMonthly");
      const nf = await request(app).get(`${SA}/student-ai/lookup?student=STD-NOPE-0000`).set(auth(owner)).expect(404);
      expect(nf.body.error.code).toBe("STUDENT_NOT_FOUND");
      // a teacher's ID is not a student
      await request(app).get(`${SA}/student-ai/lookup?student=${school.teacher.uniqueId}`).set(auth(owner)).expect(404);
    });

    it("grants a plan with a JazzCash receipt, notifies student + parent, audit-logs, then extends it", async () => {
      const sales = await makeSuperAdmin(["SUBSCRIPTIONS_MANAGE"]);
      const st = school.students[1];
      const reference = ref();
      const g = await request(app)
        .post(`${SA}/student-ai/grants`)
        .set(auth(sales))
        .send({ student: st.uniqueId, months: 1, verifications: 50, payment: { method: "JAZZCASH", reference, amount: 199 } })
        .expect(201);
      expect(g.body.data.extended).toBe(false);
      expect(g.body.data.subscription).toMatchObject({ studentId: st.id, status: "ACTIVE", active: true, usedToday: 0, dailyLimit: 20, onFallbackModel: false, remaining: 20 });
      expect(g.body.data.subscription).not.toHaveProperty("quota");
      // "verifications" is obsolete (daily limit since 2026-12-23): accepted, ignored, with a warning
      expect(g.body.data.warnings.some((w: string) => /verifications.*no longer used/i.test(w))).toBe(true);
      expect(g.body.data.payment).toMatchObject({ kind: "STUDENT_AI", gateway: "OFFLINE", method: "JAZZCASH", reference, amount: 199, studentId: st.id });

      const row = await prisma.studentAiSubscription.findUniqueOrThrow({ where: { studentId: st.id } });
      expect(row.tenantId).toBe(school.tenantId);
      expect(row.purchasedBy).toBe(sales.id);
      const audit = await prisma.auditLog.findFirst({ where: { tenantId: school.tenantId, entityType: "StudentAiSubscription", entityId: row.id } });
      expect(audit?.severity).toBe("HIGH");
      expect((audit?.newValues as any).via).toBe("MANUAL_GRANT");
      expect((await notificationsOf(st.id)).some((n) => (n.data as any)?.kind === "STUDENT_AI_ACTIVE")).toBe(true);
      expect((await notificationsOf(school.parents[1].id)).some((n) => (n.data as any)?.kind === "STUDENT_AI_ACTIVE")).toBe(true);

      // 10 checks today, then extend: period +1 month, today's count is unchanged (no monthly count)
      await prisma.studentAiDailyUsage.create({ data: { tenantId: school.tenantId, studentId: st.id, day: schoolDateKey(), checks: 10 } });
      const ext = await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.id, months: 1 }).expect(201);
      expect(ext.body.data.extended).toBe(true);
      expect(ext.body.data.payment).toBeNull();
      expect(ext.body.data.subscription).toMatchObject({ usedToday: 10, dailyLimit: 20, remaining: 10 });
      expect(ext.body.data.warnings).toEqual([]);
      expect(new Date(ext.body.data.subscription.periodEnd).getTime()).toBeGreaterThan(row.periodEnd.getTime() + 27 * 86400000);

      // the duplicate reference rule applies to student plans too
      const dup = await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.uniqueId, payment: { method: "JAZZCASH", reference, amount: 199 } }).expect(409);
      expect(dup.body.error.code).toBe("DUPLICATE_PAYMENT_REFERENCE");

      // list + payments ledger
      const list = await request(app).get(`${SA}/student-ai?q=${encodeURIComponent(st.uniqueId)}&status=ACTIVE`).set(auth(owner)).expect(200);
      expect(list.body.data.map((x: any) => x.studentId)).toContain(st.id);
      expect(list.body.meta).toMatchObject({ page: 1 });
      const pays = await request(app).get(`${SA}/payments?kind=STUDENT_AI&q=${reference}`).set(auth(owner)).expect(200);
      expect(pays.body.data).toHaveLength(1);
      expect(pays.body.data[0]).toMatchObject({ reference, student: { id: st.id }, school: { id: school.tenantId } });
      const offline = await request(app).get(`${SA}/payments?gateway=OFFLINE&tenantId=${school.tenantId}`).set(auth(owner)).expect(200);
      expect(offline.body.data.every((p: any) => p.gateway === "OFFLINE" && p.tenantId === school.tenantId)).toBe(true);
    });

    it("refuses a student who is not current, and validates input", async () => {
      const st = school.students[2];
      await prisma.student.update({ where: { userId: st.id }, data: { status: "GRADUATED" as any } });
      const r = await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.uniqueId }).expect(400);
      expect(r.body.error.code).toBe("STUDENT_NOT_ACTIVE");
      await prisma.student.update({ where: { userId: st.id }, data: { status: "ACTIVE" } });
      await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.uniqueId, months: 0 }).expect(400);
      await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.uniqueId, months: 25 }).expect(400);
      await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.uniqueId, extra: 1 }).expect(400);
      await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: school.principal.uniqueId }).expect(404);
    });

    it("revokes a plan (audit + notification) and 404s when there is none", async () => {
      const st = school.students[0];
      await request(app).post(`${SA}/student-ai/grants`).set(auth(owner)).send({ student: st.uniqueId }).expect(201);
      const r = await request(app).post(`${SA}/student-ai/${st.id}/revoke`).set(auth(owner)).send({ reason: "Granted to the wrong student" }).expect(200);
      expect(r.body.data).toMatchObject({ status: "CANCELLED", active: false, remaining: 0 });
      expect((await notificationsOf(st.id)).some((n) => (n.data as any)?.kind === "STUDENT_AI_ENDED")).toBe(true);
      const again = await request(app).post(`${SA}/student-ai/${st.id}/revoke`).set(auth(owner)).send({ reason: "again" }).expect(404);
      expect(again.body.error.code).toBe("SUBSCRIPTION_NOT_FOUND");
      await request(app).post(`${SA}/student-ai/${st.id}/revoke`).set(auth(owner)).send({}).expect(400);
      const audit = await prisma.auditLog.findFirst({ where: { tenantId: school.tenantId, entityType: "StudentAiSubscription", newValues: { path: ["via"], equals: "MANUAL_REVOKE" } } });
      expect(audit).toBeTruthy();
    });
  });
});
