import { auth, buildApp, createSchool, getPlatform, makeSuperAdmin, prisma, tokenFor } from "./platform.fixtures";
import request from "supertest";

const app = buildApp();
const SA = "/api/v1/super-admin";

describe("super-admin: roles, granular permissions and super-admin accounts", () => {
  let owner: Awaited<ReturnType<typeof getPlatform>>["owner"];

  beforeAll(async () => {
    owner = (await getPlatform()).owner;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("rejects unauthenticated and non super-admin callers", async () => {
    await request(app).get(`${SA}/me`).expect(401);
    const school = await createSchool();
    const res = await request(app).get(`${SA}/me`).set(auth(school.principal)).expect(403);
    expect(res.body.success).toBe(false);
  });

  it("owner has every permission; /me and /permissions describe access", async () => {
    const me = await request(app).get(`${SA}/me`).set(auth(owner)).expect(200);
    expect(me.body.data.isOwner).toBe(true);
    expect(me.body.data.permissions).toEqual(expect.arrayContaining(["SCHOOLS_MANAGE", "ADS_MANAGE", "AUDIT_VIEW", "SUPER_ADMINS_MANAGE"]));
    const cat = await request(app).get(`${SA}/permissions`).set(auth(owner)).expect(200);
    expect(cat.body.data).toHaveLength(8);
    expect(cat.body.data[0]).toHaveProperty("labelUr");
  });

  it("a super admin can only do what its permissions allow", async () => {
    const adsOnly = await makeSuperAdmin(["ADS_MANAGE"]);
    await request(app).get(`${SA}/dashboard`).set(auth(adsOnly)).expect(403);
    await request(app).get(`${SA}/analytics`).set(auth(adsOnly)).expect(403);
    await request(app).get(`${SA}/users`).set(auth(adsOnly)).expect(403);
    await request(app).get(`${SA}/admins`).set(auth(adsOnly)).expect(403);
    await request(app).get(`${SA}/audit-logs`).set(auth(adsOnly)).expect(403);
    await request(app).post(`${SA}/announcements`).set(auth(adsOnly)).send({ title: "Hi", body: "Hello all" }).expect(403);
    await request(app).get(`${SA}/subscriptions`).set(auth(adsOnly)).expect(403);
    const denied = await request(app).post(`${SA}/plans`).set(auth(adsOnly)).send({}).expect(403);
    expect(denied.body.error.code).toBe("SA_PERMISSION_DENIED");
    // allowed: ads (both mounts) and the school picker
    await request(app).get(`${SA}/advertisements`).set(auth(adsOnly)).expect(200);
    await request(app).get(`/api/v1/advertisement/admin`).set(auth(adsOnly)).expect(200);
    await request(app).get(`${SA}/schools`).set(auth(adsOnly)).expect(200);
    // but not school management
    await request(app).get(`${SA}/schools/suggest-code?city=Lahore`).set(auth(adsOnly)).expect(403);

    const analyst = await makeSuperAdmin(["ANALYTICS_VIEW"]);
    await request(app).get(`${SA}/dashboard`).set(auth(analyst)).expect(200);
    await request(app).get(`/api/v1/advertisement/admin`).set(auth(analyst)).expect(403);
  });

  it("revoking a permission takes effect immediately (no re-login)", async () => {
    const sa = await makeSuperAdmin(["AUDIT_VIEW"]);
    await request(app).get(`${SA}/audit-logs`).set(auth(sa)).expect(200);
    await prisma.superAdminProfile.update({ where: { userId: sa.id }, data: { permissions: [] } });
    await request(app).get(`${SA}/audit-logs`).set(auth(sa)).expect(403);
  });

  describe("managing super admins", () => {
    it("owner creates a super admin with permissions; IDs use SA-NNNN", async () => {
      const email = `new-sa-${Date.now()}@acadivo.test`;
      const res = await request(app)
        .post(`${SA}/admins`)
        .set(auth(owner))
        .send({ firstName: "Sana", lastName: "Ali", email, phone: "03001234567", password: "Strong123", permissions: ["ADS_MANAGE", "ANALYTICS_VIEW"] })
        .expect(201);
      expect(res.body.data.uniqueId).toMatch(/^SA-\d{4,}$/);
      expect(res.body.data.permissions).toEqual(["ADS_MANAGE", "ANALYTICS_VIEW"]);
      expect(res.body.data.isOwner).toBe(false);
      expect(res.body.data).not.toHaveProperty("passwordHash");

      // the new account works with exactly those permissions
      const created = await prisma.user.findUniqueOrThrow({ where: { id: res.body.data.id } });
      const token = tokenFor(created);
      await request(app).get(`${SA}/dashboard`).set({ Authorization: `Bearer ${token}` }).expect(200);
      await request(app).get(`${SA}/users`).set({ Authorization: `Bearer ${token}` }).expect(403);

      // duplicate email → 409
      await request(app)
        .post(`${SA}/admins`)
        .set(auth(owner))
        .send({ firstName: "Sana", lastName: "Ali", email, phone: "03001234567", password: "Strong123", permissions: ["ADS_MANAGE"] })
        .expect(409);

      const list = await request(app).get(`${SA}/admins`).set(auth(owner)).expect(200);
      expect(list.body.data.some((a: any) => a.id === res.body.data.id)).toBe(true);
    });

    it("validates input (weak password, unknown permission, empty permissions)", async () => {
      const base = { firstName: "A", lastName: "B", email: `v-${Date.now()}@a.test`, phone: "03001234567" };
      let r = await request(app).post(`${SA}/admins`).set(auth(owner)).send({ ...base, password: "weak", permissions: ["ADS_MANAGE"] }).expect(400);
      expect(r.body.error.code).toBe("VALIDATION_ERROR");
      r = await request(app).post(`${SA}/admins`).set(auth(owner)).send({ ...base, password: "Strong123", permissions: ["ROOT"] }).expect(400);
      r = await request(app).post(`${SA}/admins`).set(auth(owner)).send({ ...base, password: "Strong123", permissions: [] }).expect(400);
      expect(r.body.error.details).toBeDefined();
    });

    it("a manager cannot grant permissions it lacks, nor SUPER_ADMINS_MANAGE, nor touch the owner or itself", async () => {
      const manager = await makeSuperAdmin(["SUPER_ADMINS_MANAGE", "ADS_MANAGE"]);
      const body = (perms: string[]) => ({ firstName: "X", lastName: "Y", email: `m-${Math.random()}@a.test`, phone: "03001234567", password: "Strong123", permissions: perms });
      let r = await request(app).post(`${SA}/admins`).set(auth(manager)).send(body(["USERS_DATA_VIEW"])).expect(403);
      expect(r.body.error.code).toBe("SA_GRANT_DENIED");
      await request(app).post(`${SA}/admins`).set(auth(manager)).send(body(["SUPER_ADMINS_MANAGE"])).expect(403);
      const ok = await request(app).post(`${SA}/admins`).set(auth(manager)).send(body(["ADS_MANAGE"])).expect(201);

      // owner protected
      r = await request(app).patch(`${SA}/admins/${owner.id}/permissions`).set(auth(manager)).send({ permissions: [] }).expect(403);
      expect(r.body.error.code).toBe("SA_OWNER_PROTECTED");
      // self protected
      r = await request(app).patch(`${SA}/admins/${manager.id}/permissions`).set(auth(manager)).send({ permissions: ["AUDIT_VIEW"] }).expect(403);
      expect(r.body.error.code).toBe("SA_SELF_CHANGE");
      // manager can't add a permission it doesn't hold to someone else
      await request(app).patch(`${SA}/admins/${ok.body.data.id}/permissions`).set(auth(manager)).send({ permissions: ["ADS_MANAGE", "AUDIT_VIEW"] }).expect(403);
    });

    it("owner updates permissions and deactivates / reactivates a super admin", async () => {
      const sa = await makeSuperAdmin(["ADS_MANAGE"]);
      const r = await request(app).patch(`${SA}/admins/${sa.id}/permissions`).set(auth(owner)).send({ permissions: ["AUDIT_VIEW", "AUDIT_VIEW"] }).expect(200);
      expect(r.body.data.permissions).toEqual(["AUDIT_VIEW"]);
      await request(app).get(`${SA}/audit-logs`).set(auth(sa)).expect(200);
      await request(app).get(`${SA}/advertisements`).set(auth(sa)).expect(403);

      await request(app).patch(`${SA}/admins/${sa.id}/status`).set(auth(owner)).send({ isActive: false }).expect(200);
      expect((await prisma.user.findFirstOrThrow({ where: { id: sa.id } })).isActive).toBe(false);
      await request(app).patch(`${SA}/admins/${sa.id}/status`).set(auth(owner)).send({ isActive: true }).expect(200);

      await request(app).patch(`${SA}/admins/not-a-uuid/status`).set(auth(owner)).send({ isActive: true }).expect(400);
      await request(app).patch(`${SA}/admins/${"0".repeat(8)}-0000-4000-8000-000000000000/status`).set(auth(owner)).send({ isActive: true }).expect(404);

      const logs = await prisma.auditLog.findMany({ where: { entityType: "SuperAdmin", entityId: sa.id } });
      expect(logs.length).toBeGreaterThanOrEqual(3);
    });
  });

  it("platform settings are owner-only", async () => {
    const sa = await makeSuperAdmin(["SCHOOLS_MANAGE", "SUPER_ADMINS_MANAGE"]);
    await request(app).get(`${SA}/settings`).set(auth(sa)).expect(403);
    await request(app).put(`${SA}/settings`).set(auth(owner)).send({ key: "support.phone", value: "+92-51-1234567", category: "GENERAL" }).expect(200);
    const list = await request(app).get(`${SA}/settings`).set(auth(owner)).expect(200);
    expect(list.body.data.some((s: any) => s.key === "support.phone")).toBe(true);
    await request(app).delete(`${SA}/settings/support.phone`).set(auth(owner)).expect(200);
    await request(app).delete(`${SA}/settings/support.phone`).set(auth(owner)).expect(404);
    await request(app).put(`${SA}/settings`).set(auth(owner)).send({ key: "bad key!", value: "x" }).expect(400);
  });
});
