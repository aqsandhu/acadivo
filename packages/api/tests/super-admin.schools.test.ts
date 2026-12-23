import { auth, buildApp, createSchool, getPlatform, makeSuperAdmin, prisma, rnd } from "./platform.fixtures";
import request from "supertest";
import { ABUSE_MAX_STUDENTS } from "../src/modules/super-admin/platform.constants";
import { assertWithinPlanLimits, getTenantLimits, isTenantActive, recordUsage, suggestSchoolCode, cityPrefix } from "../src/modules/super-admin/platform.helpers";
import { expireDueSubscriptions } from "../src/modules/super-admin/subscriptions.service";

const app = buildApp();
const SA = "/api/v1/super-admin";

const onboardBody = (over: Record<string, unknown> = {}) => ({
  name: "Al-Farooq Model School",
  type: "SCHOOL",
  city: "Multan",
  province: "Punjab",
  address: "Gulgasht Colony, Multan",
  phone: "061-1234567",
  email: `info-${rnd()}@alfarooq.test`,
  contactPerson: "Mr. Farooq",
  plan: "BASIC",
  admin: { role: "PRINCIPAL", firstName: "Imran", lastName: "Qureshi", email: `imran-${rnd()}@alfarooq.test`, phone: "03001112223" },
  ...over,
});

describe("super-admin: schools, plans and subscriptions", () => {
  let owner: Awaited<ReturnType<typeof getPlatform>>["owner"];

  beforeAll(async () => {
    owner = (await getPlatform()).owner;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("school codes", () => {
    it("maps Pakistani cities to 3-letter prefixes", () => {
      expect(cityPrefix("Lahore")).toBe("LHR");
      expect(cityPrefix(" karachi ")).toBe("KHI");
      expect(cityPrefix("Rahim Yar Khan")).toBe("RYK");
      expect(cityPrefix("Zhob")).toHaveLength(3);
    });

    it("suggests the next free code for a city", async () => {
      const city = `Qcity${rnd(3)}`;
      const first = await suggestSchoolCode(city);
      expect(first).toMatch(/^[A-Z]{3}001$/);
      const res = await request(app).get(`${SA}/schools/suggest-code`).query({ city }).set(auth(owner)).expect(200);
      expect(res.body.data.code).toBe(first);
    });
  });

  describe("onboarding", () => {
    it("onboards a school with an auto code, a plan subscription and a principal account (PRN- ID, temp password)", async () => {
      const res = await request(app).post(`${SA}/schools`).set(auth(owner)).send(onboardBody()).expect(201);
      const { school, subscription, account } = res.body.data;
      expect(school.code).toMatch(/^MUX\d{3}$/);
      expect(school.province).toBe("Punjab");
      expect(school.status).toBe("ACTIVE");
      expect(school.subscriptionPlan).toBe("BASIC");
      expect(subscription.status).toBe("ACTIVE");
      expect(subscription.plan.tier).toBe("BASIC");
      expect(account.uniqueId).toBe(`PRN-${school.code}-0001`);
      expect(account.temporaryPassword).toMatch(/^(?=.*[A-Z])(?=.*[a-z])(?=.*\d).{10}$/);
      expect(account).not.toHaveProperty("passwordHash");
      const principal = await prisma.principal.findUnique({ where: { userId: account.id } });
      expect(principal?.tenantId).toBe(school.id);
      expect(await isTenantActive(school.id)).toBe(true);
      // limits copied from the plan
      const limits = await getTenantLimits(school.id);
      // students / teachers are free on every tier: the plan only carries a high abuse ceiling
      expect(limits.limits.students).toBe(ABUSE_MAX_STUDENTS);
      expect(limits.plan).toBe("BASIC");
    });

    it("onboards a college with an ADMIN account, explicit code and a trial", async () => {
      const code = `KHI${rnd(3)}`.replace(/[^A-Z0-9]/g, "X");
      const res = await request(app)
        .post(`${SA}/schools`)
        .set(auth(owner))
        .send(onboardBody({ code, type: "COLLEGE", city: "Karachi", province: "Sindh", plan: "STANDARD", trialDays: 14, admin: { role: "ADMIN", firstName: "Sadia", lastName: "Memon", email: `s-${rnd()}@c.test`, phone: "03211234567", password: "Admin1234" } }))
        .expect(201);
      expect(res.body.data.school.code).toBe(code);
      expect(res.body.data.account.uniqueId).toBe(`ADM-${code}-0001`);
      expect(res.body.data.account.temporaryPassword).toBeUndefined();
      expect(res.body.data.subscription.status).toBe("TRIAL");
      const days = (new Date(res.body.data.subscription.endDate).getTime() - Date.now()) / 86400000;
      expect(Math.round(days)).toBe(14);
      // duplicate code
      const dup = await request(app).post(`${SA}/schools`).set(auth(owner)).send(onboardBody({ code })).expect(409);
      expect(dup.body.error.code).toBe("SCHOOL_CODE_EXISTS");
    });

    it("validates onboarding input", async () => {
      const r = await request(app)
        .post(`${SA}/schools`)
        .set(auth(owner))
        .send(onboardBody({ type: "MADRASSA", province: "Atlantis", email: "nope", admin: { firstName: "", email: "x" } }))
        .expect(400);
      expect(Object.keys(r.body.error.details)).toEqual(expect.arrayContaining(["type", "province", "email"]));
    });

    it("adds another admin account to a school and lists accounts", async () => {
      const s = await createSchool();
      const res = await request(app)
        .post(`${SA}/schools/${s.tenantId}/accounts`)
        .set(auth(owner))
        .send({ role: "ADMIN", firstName: "Bilal", lastName: "Admin", email: `b-${rnd()}@s.test`, phone: "03331234567" })
        .expect(201);
      expect(res.body.data.uniqueId).toMatch(new RegExp(`^ADM-${s.code}-\\d{4}$`));
      expect(res.body.data.temporaryPassword).toBeTruthy();
      const list = await request(app).get(`${SA}/schools/${s.tenantId}/accounts`).set(auth(owner)).expect(200);
      expect(list.body.data.length).toBe(3);
    });
  });

  describe("listing, detail, edit", () => {
    it("lists schools with filters and pagination, never the platform tenant", async () => {
      const city = `Gwadar${rnd(3)}`;
      const a = await createSchool({ city, province: "Balochistan", type: "COLLEGE" });
      await createSchool({ city, province: "Balochistan", type: "SCHOOL" });
      const res = await request(app).get(`${SA}/schools`).query({ city, type: "COLLEGE", limit: 5 }).set(auth(owner)).expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].id).toBe(a.tenantId);
      expect(res.body.data[0]._count.students).toBe(3);
      expect(res.body.meta).toMatchObject({ page: 1, limit: 5, total: 1, totalPages: 1 });
      const all = await request(app).get(`${SA}/schools`).query({ search: "Acadivo Platform" }).set(auth(owner)).expect(200);
      expect(all.body.data.find((t: any) => t.code === "SYSTEM")).toBeUndefined();
      await request(app).get(`${SA}/schools`).query({ limit: 1000 }).set(auth(owner)).expect(400);
    });

    it("returns school detail with accounts, subscriptions and usage; 404 for platform/unknown", async () => {
      const s = await createSchool();
      const res = await request(app).get(`${SA}/schools/${s.tenantId}`).set(auth(owner)).expect(200);
      expect(res.body.data.accounts.map((a: any) => a.role).sort()).toEqual(["ADMIN", "PRINCIPAL"]);
      expect(res.body.data.limits.usage.students).toBe(3);
      expect(res.body.data.limits.usage.teachers).toBe(2);
      const p = await getPlatform();
      await request(app).get(`${SA}/schools/${p.tenantId}`).set(auth(owner)).expect(404);
      const usage = await request(app).get(`${SA}/schools/${s.tenantId}/usage`).set(auth(owner)).expect(200);
      expect(usage.body.data.limits.students).toBe(300);
    });

    it("updates a school", async () => {
      const s = await createSchool();
      const res = await request(app).patch(`${SA}/schools/${s.tenantId}`).set(auth(owner)).send({ name: "Renamed School", maxStudents: 999, logoUrl: "https://cdn.test/logo.png" }).expect(200);
      expect(res.body.data.name).toBe("Renamed School");
      expect(res.body.data.maxStudents).toBe(999);
      expect(res.body.data.logo).toBe("https://cdn.test/logo.png");
      await request(app).patch(`${SA}/schools/${s.tenantId}`).set(auth(owner)).send({}).expect(400);
    });
  });

  describe("status lifecycle", () => {
    it("suspends, deactivates and re-activates; admins are notified; users keep their own state", async () => {
      const s = await createSchool();
      let r = await request(app).patch(`${SA}/schools/${s.tenantId}/status`).set(auth(owner)).send({ status: "SUSPENDED", reason: "Unpaid invoice" }).expect(200);
      expect(r.body.data.status).toBe("SUSPENDED");
      expect(r.body.data.statusReason).toBe("Unpaid invoice");
      expect(await isTenantActive(s.tenantId)).toBe(false);
      const n = await prisma.notification.findFirst({ where: { userId: s.principal.id, title: { contains: "suspended" } } });
      expect(n?.body).toContain("Unpaid invoice");
      // users are not mass-deactivated
      expect((await prisma.user.findFirstOrThrow({ where: { id: s.teacher.id } })).isActive).toBe(true);
      // principal routes are blocked for a suspended school
      await request(app).get(`/api/v1/principal/dashboard`).set(auth(s.principal)).expect(403);

      r = await request(app).patch(`${SA}/schools/${s.tenantId}/status`).set(auth(owner)).send({ status: "INACTIVE" }).expect(200);
      expect(await isTenantActive(s.tenantId)).toBe(false);
      const blocked = await request(app).get(`/api/v1/principal/dashboard`).set(auth(s.principal)).expect(403);
      expect(blocked.body.error.code).toBe("TENANT_INACTIVE");

      await request(app).patch(`${SA}/schools/${s.tenantId}/status`).set(auth(owner)).send({ status: "ACTIVE" }).expect(200);
      expect(await isTenantActive(s.tenantId)).toBe(true);
      await request(app).get(`/api/v1/principal/dashboard`).set(auth(s.principal)).expect(200);

      await request(app).patch(`${SA}/schools/${s.tenantId}/status`).set(auth(owner)).send({ status: "PENDING" }).expect(400);
      const audit = await prisma.auditLog.findMany({ where: { tenantId: s.tenantId, entityType: "Tenant" } });
      expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(["SUSPEND", "ACTIVATE"]));
    });

    it("soft-deletes and restores a school", async () => {
      const s = await createSchool();
      const r = await request(app).delete(`${SA}/schools/${s.tenantId}`).set(auth(owner)).send({ reason: "Closed" }).expect(200);
      expect(r.body.data.deletedAt).toBeTruthy();
      expect(await isTenantActive(s.tenantId)).toBe(false);
      const row = await prisma.tenant.findFirst({ where: { id: s.tenantId, isDeleted: {} } });
      expect(row?.isDeleted).toBe(true); // data kept
      await request(app).delete(`${SA}/schools/${s.tenantId}`).set(auth(owner)).expect(409);
      const listed = await request(app).get(`${SA}/schools`).query({ search: s.code }).set(auth(owner)).expect(200);
      expect(listed.body.data).toHaveLength(0);
      const withDeleted = await request(app).get(`${SA}/schools`).query({ search: s.code, includeDeleted: "true" }).set(auth(owner)).expect(200);
      expect(withDeleted.body.data).toHaveLength(1);
      // Its subscription leaves the subscriptions list too (renewing it would be a 404).
      const subs = await request(app).get(`${SA}/subscriptions`).query({ tenantId: s.tenantId }).set(auth(owner)).expect(200);
      expect(subs.body.data).toHaveLength(0);
      await request(app).patch(`${SA}/schools/${s.tenantId}/status`).set(auth(owner)).send({ status: "ACTIVE" }).expect(400);
      await request(app).post(`${SA}/schools/${s.tenantId}/restore`).set(auth(owner)).expect(200);
      expect(await isTenantActive(s.tenantId)).toBe(true);
      await request(app).post(`${SA}/schools/${s.tenantId}/restore`).set(auth(owner)).expect(409);
    });
  });

  describe("plans and subscriptions", () => {
    it("lists the four built-in plans (Free/Basic/Standard/Premium)", async () => {
      const r = await request(app).get(`${SA}/plans`).set(auth(owner)).expect(200);
      const tiers = r.body.data.map((p: any) => p.tier);
      expect(tiers).toEqual(expect.arrayContaining(["FREE", "BASIC", "STANDARD", "PREMIUM"]));
      const premium = r.body.data.find((p: any) => p.tier === "PREMIUM");
      expect(premium).toMatchObject({ maxStudents: expect.any(Number), maxTeachers: expect.any(Number), maxStorageMb: expect.any(Number), smsQuotaMonthly: expect.any(Number) });
      expect(typeof premium.priceMonthly).toBe("number");
    });

    it("creates, updates and deactivates a custom plan (SUBSCRIPTIONS_MANAGE)", async () => {
      const subs = await makeSuperAdmin(["SUBSCRIPTIONS_MANAGE"]);
      const name = `Madrassa Saver ${rnd(4)}`;
      const body = { name, tier: "BASIC", priceMonthly: 1500, priceYearly: 15000, maxStudents: 150, maxTeachers: 12, maxStorageMb: 2048, smsQuotaMonthly: 200, features: ["attendance"] };
      const c = await request(app).post(`${SA}/plans`).set(auth(subs)).send(body).expect(201);
      expect(c.body.data.name).toBe(name);
      await request(app).post(`${SA}/plans`).set(auth(subs)).send(body).expect(409);
      const u = await request(app).patch(`${SA}/plans/${c.body.data.id}`).set(auth(subs)).send({ maxStudents: 200 }).expect(200);
      expect(u.body.data.maxStudents).toBe(200);
      await request(app).delete(`${SA}/plans/${c.body.data.id}`).set(auth(subs)).expect(200);
      const list = await request(app).get(`${SA}/plans`).set(auth(subs)).expect(200);
      expect(list.body.data.find((p: any) => p.id === c.body.data.id)).toBeUndefined();
      const all = await request(app).get(`${SA}/plans`).query({ includeInactive: "true" }).set(auth(subs)).expect(200);
      expect(all.body.data.find((p: any) => p.id === c.body.data.id)?.isActive).toBe(false);
      await request(app).post(`${SA}/plans`).set(auth(subs)).send({ ...body, name: "x", priceMonthly: -1 }).expect(400);
    });

    it("counts the schools on each plan by their current subscription, not past ones", async () => {
      const plansBefore = (await request(app).get(`${SA}/plans`).set(auth(owner)).expect(200)).body.data;
      const count = (list: any[], tier: string) => list.filter((p: any) => p.tier === tier).reduce((n: number, p: any) => n + p._count.subscriptions, 0);
      const s = await createSchool();
      await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ plan: "PREMIUM", billingCycle: "MONTHLY" }).expect(201);
      await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ plan: "STANDARD", billingCycle: "MONTHLY" }).expect(201);
      const plansAfter = (await request(app).get(`${SA}/plans`).set(auth(owner)).expect(200)).body.data;
      // the cancelled Premium row is history: only the current Standard subscription counts
      expect(count(plansAfter, "STANDARD") - count(plansBefore, "STANDARD")).toBe(1);
      expect(count(plansAfter, "PREMIUM") - count(plansBefore, "PREMIUM")).toBe(0);
      for (const p of plansAfter) expect(p.schoolCount).toBe(p._count.subscriptions);
    });

    it("upgrades and downgrades a school; blocks a downgrade below usage unless forced", async () => {
      const s = await createSchool();
      const up = await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ plan: "PREMIUM", billingCycle: "MONTHLY", amountPaid: 14999, paymentMethod: "JAZZCASH" }).expect(201);
      expect(up.body.data.change).toBe("UPGRADE");
      expect(up.body.data.subscription.amountPaid).toBe(14999);
      const t = await prisma.tenant.findUniqueOrThrow({ where: { id: s.tenantId } });
      expect(t.subscriptionPlan).toBe("PREMIUM");
      expect(t.maxStudents).toBeGreaterThanOrEqual(1000);
      // principal is told
      const n = await prisma.notification.findFirst({ where: { userId: s.principal.id, title: "Subscription updated" } });
      expect(n).toBeTruthy();

      // make a tiny plan and try to downgrade (school has 3 students)
      const tiny = await prisma.platformPlan.create({
        data: { name: `Tiny ${rnd()}`, tier: "FREE", priceMonthly: 0, priceYearly: 0, maxStudents: 2, maxTeachers: 1, maxStorageMb: 10, smsQuotaMonthly: 0, features: [] },
      });
      const blocked = await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ planId: tiny.id }).expect(409);
      expect(blocked.body.error.code).toBe("PLAN_DOWNGRADE_BLOCKED");
      const forced = await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({ planId: tiny.id, force: true }).expect(201);
      expect(forced.body.data.change).toBe("DOWNGRADE");
      expect(forced.body.data.warnings.length).toBe(2);

      // old subscriptions cancelled, one current
      const subs = await prisma.schoolSubscription.findMany({ where: { tenantId: s.tenantId } });
      expect(subs.filter((x) => x.status === "ACTIVE")).toHaveLength(1);
      expect(subs.filter((x) => x.status === "CANCELLED").length).toBeGreaterThanOrEqual(1);

      // plan limits now block a new student
      await expect(assertWithinPlanLimits(s.tenantId, "STUDENT")).rejects.toMatchObject({ statusCode: 403, code: "PLAN_LIMIT_REACHED" });
      await request(app).post(`${SA}/schools/${s.tenantId}/subscription`).set(auth(owner)).send({}).expect(400);
    });

    it("lists subscriptions (expiring soon), edits one, and expires due ones", async () => {
      const s = await createSchool();
      const a = await request(app)
        .post(`${SA}/schools/${s.tenantId}/subscription`)
        .set(auth(owner))
        .send({ plan: "STANDARD", startDate: new Date(Date.now() - 20 * 86400000).toISOString(), endDate: new Date(Date.now() + 3 * 86400000).toISOString() })
        .expect(201);
      const subId = a.body.data.subscription.id;
      const exp = await request(app).get(`${SA}/subscriptions`).query({ expiringWithinDays: 7, tenantId: s.tenantId }).set(auth(owner)).expect(200);
      expect(exp.body.data).toHaveLength(1);
      expect(exp.body.data[0].daysLeft).toBeLessThanOrEqual(3);

      const newEnd = new Date(Date.now() + 365 * 86400000);
      const upd = await request(app).patch(`${SA}/subscriptions/${subId}`).set(auth(owner)).send({ endDate: newEnd.toISOString(), autoRenew: true }).expect(200);
      expect(upd.body.data.autoRenew).toBe(true);
      expect((await prisma.tenant.findUniqueOrThrow({ where: { id: s.tenantId } })).subscriptionExpiry?.toISOString().slice(0, 10)).toBe(newEnd.toISOString().slice(0, 10));

      // move end into the past → expire job flags it, limits fall back to Free
      await prisma.schoolSubscription.update({ where: { id: subId }, data: { endDate: new Date(Date.now() - 86400000) } });
      const res = await expireDueSubscriptions();
      expect(res.expired).toBeGreaterThanOrEqual(1);
      expect((await prisma.schoolSubscription.findUniqueOrThrow({ where: { id: subId } })).status).toBe("EXPIRED");
      const limits = await getTenantLimits(s.tenantId);
      expect(limits.expired).toBe(true);
      // an expired plan loses what it paid for (SMS) but never the free student capacity
      expect(limits.limits.students).toBeGreaterThanOrEqual(ABUSE_MAX_STUDENTS);
      expect(limits.limits.smsPerMonth).toBe(0);
      await request(app).post(`${SA}/subscriptions/expire-due`).set(auth(owner)).expect(200);
    });
  });

  describe("plan limit helpers", () => {
    it("enforces teacher / SMS / storage limits and records usage", async () => {
      const s = await createSchool();
      await prisma.tenant.update({ where: { id: s.tenantId }, data: { maxTeachers: 2, smsQuotaMonthly: 10, maxStorageMb: 100 } });
      await expect(assertWithinPlanLimits(s.tenantId, "TEACHER")).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
      await expect(assertWithinPlanLimits(s.tenantId, "SMS", 10)).resolves.toBeUndefined();
      await recordUsage(s.tenantId, "SMS", 8);
      await expect(assertWithinPlanLimits(s.tenantId, "SMS", 3)).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
      await recordUsage(s.tenantId, "STORAGE", 99.5);
      await expect(assertWithinPlanLimits(s.tenantId, "STORAGE", 1)).rejects.toMatchObject({ code: "PLAN_LIMIT_REACHED" });
      expect((await getTenantLimits(s.tenantId)).usage.smsThisMonth).toBe(8);
    });
  });
});
