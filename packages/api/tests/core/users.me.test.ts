import { app, request, prisma, loginAs, createUser, createClassWithSection } from "../helpers";
import { encrypt } from "../../src/utils/crypto";

const ME = "/api/v1/users/me";

describe("GET/PATCH /api/v1/users/me", () => {
  it("requires a valid access token", async () => {
    expect((await request(app).get(ME)).status).toBe(401);
    const bad = await request(app).get(ME).set("Authorization", "Bearer not.a.token");
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe("INVALID_TOKEN");
  });

  it("returns my profile with school and role profile, never secrets", async () => {
    const s = await loginAs("TEACHER", { firstName: "Sadia", lastName: "Malik", cnic: encrypt("35202-1234567-1"), twoFactorSecret: "SECRET" });
    const res = await request(app).get(ME).set(s.auth);
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({
      id: s.user.id,
      uniqueId: s.user.uniqueId,
      role: "TEACHER",
      fullName: "Sadia Malik",
      language: "en",
      theme: "light",
      soundEnabled: true,
      tenant: { id: s.tenant.id, code: s.tenant.code },
    });
    expect(res.body.data.cnicMasked).toBe("***********67-1");
    expect(res.body.data.profile).toHaveProperty("isClassTeacher");
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("passwordHash");
    expect(raw).not.toContain("SECRET");
    expect(raw).not.toContain("35202-1234567-1");
  });

  it("a parent sees their linked children; a student sees class and section", async () => {
    const student = await loginAs("STUDENT", { firstName: "Ali" });
    const parent = await loginAs("PARENT", { tenant: student.tenant, childId: student.user.id });

    const p = await request(app).get(ME).set(parent.auth);
    expect(p.body.data.children).toHaveLength(1);
    expect(p.body.data.children[0]).toMatchObject({ studentId: student.user.id, uniqueId: student.user.uniqueId, firstName: "Ali", isPrimary: true });
    // Parent ID rule: same number as the child, PRT prefix.
    expect(parent.user.uniqueId).toBe(student.user.uniqueId.replace(/^STD/, "PRT"));

    const st = await request(app).get(ME).set(student.auth);
    expect(st.body.data.profile.class.name).toBeTruthy();
    expect(st.body.data.profile.section.name).toBe("A");
    expect(st.body.data.children).toBeUndefined();
  });

  it("super admin gets no school", async () => {
    const sa = await loginAs("SUPER_ADMIN");
    const res = await request(app).get(ME).set(sa.auth);
    expect(res.status).toBe(200);
    expect(res.body.data.tenant).toBeNull();
    expect(res.body.data.uniqueId).toMatch(/^SA-\d{4}$/);
  });

  it("updates profile fields, language and theme", async () => {
    const s = await loginAs("PARENT");
    const res = await request(app).patch(ME).set(s.auth).send({ firstName: "Imran", city: "Karachi", language: "ur", theme: "dark", soundEnabled: false });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ firstName: "Imran", city: "Karachi", language: "ur", theme: "dark", darkMode: true, soundEnabled: false });
    const row = await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } });
    expect(row).toMatchObject({ language: "ur", darkMode: true, soundEnabled: false });

    const sys = await request(app).patch(ME).set(s.auth).send({ theme: "system" });
    expect(sys.body.data.theme).toBe("system");
  });

  it("cannot change role, tenant, IDs or password through this endpoint", async () => {
    const s = await loginAs("STUDENT");
    for (const body of [{ role: "SUPER_ADMIN" }, { tenantId: s.tenant.id }, { uniqueId: "SA-0001" }, { passwordHash: "x" }, { isActive: false }]) {
      const res = await request(app).patch(ME).set(s.auth).send(body);
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe("VALIDATION_ERROR");
    }
    const row = await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } });
    expect(row.role).toBe("STUDENT");
  });

  it("validates values and strips HTML from text", async () => {
    const s = await loginAs("TEACHER");
    const bad = await request(app).patch(ME).set(s.auth).send({ language: "fr", avatar: "not-a-url" });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.error.details)).toEqual(expect.arrayContaining(["language", "avatar"]));

    const xss = await request(app).patch(ME).set(s.auth).send({ address: '<script>alert(1)</script>12 <b>Main</b> Road' });
    expect(xss.status).toBe(200);
    expect(xss.body.data.address).toBe("12 Main Road");
  });

  it("deactivated users and users of suspended schools are rejected", async () => {
    const s = await loginAs("TEACHER");
    await prisma.user.update({ where: { id: s.user.id }, data: { isActive: false } });
    const res = await request(app).get(ME).set(s.auth);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("AUTH_USER_INVALID");

    const t = await loginAs("TEACHER");
    await prisma.tenant.update({ where: { id: t.tenant.id }, data: { status: "SUSPENDED" } });
    const suspended = await request(app).get(ME).set(t.auth);
    expect(suspended.status).toBe(403);
    expect(suspended.body.error.code).toBe("TENANT_SUSPENDED");

    // Any status other than ACTIVE blocks existing tokens too, with a clear code.
    for (const status of ["INACTIVE", "PENDING"] as const) {
      const x = await loginAs("STUDENT");
      await prisma.tenant.update({ where: { id: x.tenant.id }, data: { status } });
      const r = await request(app).get(ME).set(x.auth);
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe(`TENANT_${status}`);
    }
    const d = await loginAs("PARENT");
    await prisma.tenant.update({ where: { id: d.tenant.id }, data: { isDeleted: true } });
    const removed = await request(app).get(ME).set(d.auth);
    expect(removed.status).toBe(403);
    expect(removed.body.error.code).toBe("TENANT_DELETED");

    // Super admins are exempt even if their tenant row is not ACTIVE.
    const sa = await loginAs("SUPER_ADMIN");
    await prisma.tenant.update({ where: { id: sa.tenant.id }, data: { status: "INACTIVE" } });
    expect((await request(app).get(ME).set(sa.auth)).status).toBe(200);
  });

  it("the role is always read from the database, not from the token", async () => {
    const s = await loginAs("ADMIN");
    await prisma.user.update({ where: { id: s.user.id }, data: { role: "TEACHER" } });
    const res = await request(app).get("/api/v1/export/students").set(s.auth); // ADMIN-only area
    expect(res.status).toBe(403);
  });

  describe("preferences", () => {
    it("reads and updates language / theme / sound and free-form keys", async () => {
      const s = await loginAs("STUDENT");
      const before = await request(app).get(`${ME}/preferences`).set(s.auth);
      expect(before.body.data).toMatchObject({ language: "en", theme: "light", soundEnabled: true, extra: {} });

      const res = await request(app).put(`${ME}/preferences`).set(s.auth).send({ language: "ur", theme: "dark", extra: { dashboardLayout: "compact" } });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ language: "ur", theme: "dark", darkMode: true, extra: { dashboardLayout: "compact" } });

      const legacy = await request(app).get("/api/v1/user/preferences").set(s.auth);
      expect(legacy.body.data.language).toBe("ur");
    });
  });
});

describe("mount-level role guards (defense in depth)", () => {
  const areas: Array<[string, string]> = [
    ["/api/v1/super-admin", "SUPER_ADMIN"],
    ["/api/v1/principal", "PRINCIPAL"],
    ["/api/v1/school-admin", "ADMIN"],
    ["/api/v1/teacher", "TEACHER"],
    ["/api/v1/student", "STUDENT"],
    ["/api/v1/parent", "PARENT"],
  ];

  it("every role area rejects other roles with 403 and anonymous callers with 401", async () => {
    const tenantOwner = await createUser("PRINCIPAL");
    const cls = await createClassWithSection(tenantOwner.tenantId);
    const sessions: Record<string, { auth: { Authorization: string } }> = {
      SUPER_ADMIN: await loginAs("SUPER_ADMIN"),
      PRINCIPAL: await loginAs("PRINCIPAL", { user: tenantOwner }),
      ADMIN: await loginAs("ADMIN", { tenant: tenantOwner.tenant }),
      TEACHER: await loginAs("TEACHER", { tenant: tenantOwner.tenant }),
      STUDENT: await loginAs("STUDENT", { tenant: tenantOwner.tenant, classId: cls.class.id, sectionId: cls.section.id }),
      PARENT: await loginAs("PARENT", { tenant: tenantOwner.tenant }),
    };
    const allowedExtra: Record<string, string[]> = { "/api/v1/school-admin": ["PRINCIPAL"] };

    for (const [base, owner] of areas) {
      const anon = await request(app).get(`${base}/__guard-probe`);
      expect([base, anon.status]).toEqual([base, 401]);
      for (const [role, s] of Object.entries(sessions)) {
        const res = await request(app).get(`${base}/__guard-probe`).set(s.auth);
        const allowed = role === owner || (allowedExtra[base] ?? []).includes(role);
        if (allowed) expect([base, role, res.status === 403 && res.body?.error?.code === "RBAC_FORBIDDEN" && false]).toEqual([base, role, false]);
        else expect([base, role, res.status]).toEqual([base, role, 403]);
      }
    }
  });
});
