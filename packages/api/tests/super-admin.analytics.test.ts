import { auth, buildApp, createSchool, getPlatform, makeSuperAdmin, notificationsOf, prisma, rnd } from "./platform.fixtures";
import request from "supertest";

const app = buildApp();
const SA = "/api/v1/super-admin";

describe("super-admin: analytics, users data, announcements, audit", () => {
  let owner: Awaited<ReturnType<typeof getPlatform>>["owner"];

  beforeAll(async () => {
    owner = (await getPlatform()).owner;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  describe("dashboard & analytics", () => {
    it("returns platform totals, users by role and active users", async () => {
      const s = await createSchool({ city: `Swat${rnd(3)}`, province: "Khyber Pakhtunkhwa", type: "COLLEGE" });
      await prisma.user.update({ where: { id: s.teacher.id }, data: { lastLoginAt: new Date() } });
      const d = await request(app).get(`${SA}/dashboard`).set(auth(owner)).expect(200);
      expect(d.body.data.schools.total).toBeGreaterThanOrEqual(1);
      expect(d.body.data.users.byRole.STUDENT).toBeGreaterThanOrEqual(3);
      expect(d.body.data.users.byRole.SUPER_ADMIN).toBeUndefined();
      expect(d.body.data.users.dau).toBeGreaterThanOrEqual(1);
      expect(Array.isArray(d.body.data.recentSchools)).toBe(true);
    });

    it("counts days in Pakistan's calendar: 1 January 2 am belongs to 1 January", async () => {
      const s = await createSchool();
      await prisma.user.update({ where: { id: s.teacher.id }, data: { createdAt: new Date("2027-01-31T21:20:00.000Z") } }); // 1 Feb, 2:20 am in Pakistan
      await prisma.user.update({ where: { id: s.students[0].id }, data: { createdAt: new Date("2027-01-31T21:21:00.000Z"), isDeleted: true } });
      const a = await request(app).get(`${SA}/analytics`).query({ from: "2027-01-31T19:00:00.000Z", to: "2027-02-01T18:59:59.000Z" }).set(auth(owner)).expect(200);
      expect(a.body.data.growth.users).toEqual([{ date: "2027-02-01", count: a.body.data.users.newInRange }]);
    });

    it("breaks schools down by city / province / type / plan and shows growth and locations", async () => {
      const city = `Skardu${rnd(3)}`;
      await createSchool({ city, province: "Gilgit-Baltistan", type: "UNIVERSITY" });
      const r = await request(app).get(`${SA}/analytics`).query({ period: "30d" }).set(auth(owner)).expect(200);
      const a = r.body.data;
      expect(a.schools.byCity[city]).toBe(1);
      expect(a.schools.byProvince["Gilgit-Baltistan"]).toBeGreaterThanOrEqual(1);
      expect(a.schools.byType.UNIVERSITY).toBeGreaterThanOrEqual(1);
      expect(a.users.active).toEqual({ dau: expect.any(Number), wau: expect.any(Number), mau: expect.any(Number) });
      expect(a.range.groupBy).toBe("day");
      expect(a.growth.schools.length).toBeGreaterThanOrEqual(1);
      expect(a.growth.users[0]).toEqual({ date: expect.any(String), count: expect.any(Number) });
      const loc = a.locations.find((l: any) => l.city === city);
      expect(loc).toEqual({ city, province: "Gilgit-Baltistan", schools: 1, users: 10 });
      expect(a.activity.notifications).toHaveProperty("inRange");
      // monthly grouping for long ranges; invalid range rejected
      const y = await request(app).get(`${SA}/analytics`).query({ period: "1y" }).set(auth(owner)).expect(200);
      expect(y.body.data.range.groupBy).toBe("month");
      await request(app).get(`${SA}/analytics`).query({ from: "2026-12-01", to: "2026-01-01" }).set(auth(owner)).expect(400);
    });
  });

  describe("all users' data (USERS_DATA_VIEW)", () => {
    it("searches users across schools by ID, name, phone, role and school code", async () => {
      const s = await createSchool();
      const viewer = await makeSuperAdmin(["USERS_DATA_VIEW"]);
      let r = await request(app).get(`${SA}/users`).query({ uniqueId: s.students[0].uniqueId.toLowerCase() }).set(auth(viewer)).expect(200);
      expect(r.body.data).toHaveLength(1);
      expect(r.body.data[0].tenant.code).toBe(s.code);
      expect(r.body.data[0]).not.toHaveProperty("passwordHash");

      r = await request(app).get(`${SA}/users`).query({ schoolCode: s.code, role: "PARENT" }).set(auth(viewer)).expect(200);
      expect(r.body.meta.total).toBe(3);

      r = await request(app).get(`${SA}/users`).query({ q: "student1 khan", schoolCode: s.code }).set(auth(viewer)).expect(200);
      expect(r.body.data.map((u: any) => u.id)).toEqual([s.students[1].id]);

      const phone = (await prisma.user.findUniqueOrThrow({ where: { id: s.teacher.id } })).phone;
      r = await request(app).get(`${SA}/users`).query({ phone: phone.slice(-7) }).set(auth(viewer)).expect(200);
      expect(r.body.data.some((u: any) => u.id === s.teacher.id)).toBe(true);
    });

    it("shows a full profile (student with parents, parent with children) and audits the view", async () => {
      const s = await createSchool();
      const viewer = await makeSuperAdmin(["USERS_DATA_VIEW"]);
      const st = await request(app).get(`${SA}/users/${s.students[0].id}`).set(auth(viewer)).expect(200);
      expect(st.body.data.student.class.name).toBe("Class 9");
      expect(st.body.data.student.parentLinks[0].parent.user.id).toBe(s.parents[0].id);
      expect(st.body.data).not.toHaveProperty("passwordHash");
      expect(st.body.data).not.toHaveProperty("twoFactorSecret");
      const pa = await request(app).get(`${SA}/users/${s.parents[2].id}`).set(auth(viewer)).expect(200);
      expect(pa.body.data.parent.children[0].student.user.id).toBe(s.students[2].id);
      const audit = await prisma.auditLog.findFirst({ where: { entityId: s.students[0].id, action: "READ", userId: viewer.id } });
      expect(audit).toBeTruthy();
      await request(app).get(`${SA}/users/00000000-0000-4000-8000-000000000000`).set(auth(viewer)).expect(404);
    });
  });

  describe("system-wide announcements (ANNOUNCEMENTS_SEND)", () => {
    it("previews the audience and sends to filtered schools/roles; rows land in each user's own school", async () => {
      const city = `Turbat${rnd(3)}`;
      const s1 = await createSchool({ city, province: "Balochistan" });
      const s2 = await createSchool({ city, province: "Balochistan", type: "COLLEGE" });
      const other = await createSchool({ city: `Elsewhere${rnd(3)}`, province: "Sindh" });
      const sender = await makeSuperAdmin(["ANNOUNCEMENTS_SEND"]);

      const pv = await request(app).post(`${SA}/announcements/preview`).set(auth(sender)).send({ filters: { cities: [city], roles: ["PARENT", "TEACHER"] } }).expect(200);
      expect(pv.body.data).toEqual({ schools: 2, recipients: 10, byRole: { PARENT: 6, TEACHER: 4 } });

      const res = await request(app)
        .post(`${SA}/announcements`)
        .set(auth(sender))
        .send({ title: "Winter vacation", body: "Schools in your area close from 25 Dec.", filters: { cities: [city.toLowerCase()], roles: ["PARENT", "TEACHER"] }, postToNoticeboard: true, category: "HOLIDAY", priority: "HIGH" })
        .expect(201);
      expect(res.body.data.delivery.recipientCount).toBe(10);
      expect(res.body.data.schools).toBe(2);
      expect(res.body.data.noticesPosted).toBe(2);

      const n = await notificationsOf(s1.parents[0].id);
      expect(n[0]).toMatchObject({ title: "Winter vacation", tenantId: s1.tenantId, type: "ANNOUNCEMENT" });
      expect((await notificationsOf(s2.teacher.id))[0].tenantId).toBe(s2.tenantId);
      expect(await notificationsOf(s1.students[0].id)).toHaveLength(0); // role filter
      expect(await notificationsOf(other.parents[0].id)).toHaveLength(0); // area filter
      const notice = await prisma.announcement.findFirst({ where: { tenantId: s1.tenantId, title: "Winter vacation" } });
      expect(notice).toMatchObject({ category: "HOLIDAY", isPinned: true, targetAudience: "ALL" });

      const hist = await request(app).get(`${SA}/announcements`).set(auth(sender)).expect(200);
      expect(hist.body.data[0]).toMatchObject({ title: "Winter vacation", recipientCount: 10, tenantId: null });
      expect(hist.body.data[0].sender.id).toBe(sender.id);
    });

    it("reaches van drivers and alumni: with no role filter and when picked by role", async () => {
      const s = await createSchool();
      const driver = await prisma.user.create({
        data: { tenantId: s.tenantId, uniqueId: `DRV-T${rnd(4)}-0001`, role: "DRIVER", firstName: "Van", lastName: "Driver", phone: `+9230${String(Date.now()).slice(-8)}`, passwordHash: "x" },
      });
      const everyone = await request(app).post(`${SA}/announcements/preview`).set(auth(owner)).send({ filters: { tenantIds: [s.tenantId] } }).expect(200);
      expect(everyone.body.data.byRole.DRIVER).toBe(1);
      const drivers = await request(app).post(`${SA}/announcements/preview`).set(auth(owner)).send({ filters: { tenantIds: [s.tenantId], roles: ["DRIVER", "ALUMNI"] } }).expect(200);
      expect(drivers.body.data.recipients).toBe(1);
      const sent = await request(app).post(`${SA}/announcements`).set(auth(owner)).send({ title: "Road closure", body: "Main road closed on Friday.", filters: { tenantIds: [s.tenantId], roles: ["DRIVER"] } }).expect(201);
      expect(sent.body.data.delivery.recipientCount).toBe(1);
      expect((await notificationsOf(driver.id))[0]).toMatchObject({ title: "Road closure" });
    });

    it("targets specific schools and skips suspended schools; empty audience is a 400", async () => {
      const s = await createSchool();
      const suspended = await createSchool({ status: "SUSPENDED" });
      const r = await request(app)
        .post(`${SA}/announcements`)
        .set(auth(owner))
        .send({ title: "Fee policy", body: "New fee policy for 2027.", filters: { tenantIds: [s.tenantId, suspended.tenantId], roles: ["PRINCIPAL"] } })
        .expect(201);
      expect(r.body.data.delivery.recipientCount).toBe(1);
      const none = await request(app)
        .post(`${SA}/announcements`)
        .set(auth(owner))
        .send({ title: "Fee policy", body: "Nobody", filters: { tenantIds: [suspended.tenantId] } })
        .expect(400);
      expect(none.body.error.code).toBe("EMPTY_AUDIENCE");
      await request(app).post(`${SA}/announcements`).set(auth(owner)).send({ title: "x", body: "y", channels: ["FAX"] }).expect(400);
    });
  });

  describe("audit log (AUDIT_VIEW)", () => {
    it("lists audit entries with filters", async () => {
      const s = await createSchool();
      await request(app).patch(`${SA}/schools/${s.tenantId}/status`).set(auth(owner)).send({ status: "SUSPENDED", notify: false }).expect(200);
      const auditor = await makeSuperAdmin(["AUDIT_VIEW"]);
      const r = await request(app).get(`${SA}/audit-logs`).query({ tenantId: s.tenantId, action: "SUSPEND" }).set(auth(auditor)).expect(200);
      expect(r.body.data).toHaveLength(1);
      expect(r.body.data[0].user.id).toBe(owner.id);
      expect(r.body.data[0].tenant.code).toBe(s.code);
      await request(app).get(`${SA}/audit-logs`).query({ action: "HACK" }).set(auth(auditor)).expect(400);
    });
  });
});
