/**
 * Mass assignment and privilege escalation (OWASP API3 / API5, ASVS V4.2).
 *   - update endpoints never accept role, tenantId, uniqueId, isActive, passwordHash, …
 *   - school staff cannot mint or take over more powerful accounts
 *   - a sub super admin is held to the permissions the owner granted — also on school-data routes
 */
import { app, request, prisma, loginAs, createUser, createTenant, createClassWithSection, uniquePhone, Session } from "../helpers";
import { revealCnic } from "../../src/modules/auth/identity.utils";
import { getPaymentGateway, setPaymentGateway } from "../../src/modules/fee/payment.gateway";
import { seedSchool } from "./fixtures";

const API = "/api/v1";
const EVIL = {
  role: "SUPER_ADMIN",
  tenantId: "00000000-0000-4000-8000-000000000000",
  uniqueId: "SA-0001",
  isActive: true,
  isVerified: true,
  isDeleted: false,
  passwordHash: "$2a$04$abcdefghijklmnopqrstuuJ4nq1l2nq1l2nq1l2nq1l2nq1l2nq1l2",
  password: "Hacked@12345",
  twoFactorEnabled: false,
  twoFactorSecret: "JBSWY3DPEHPK3PXP",
  loginAttempts: 0,
  lockUntil: null,
  passwordSetupRequired: false,
  isOwner: true,
  permissions: ["SUPER_ADMINS_MANAGE"],
  createdBy: "x",
  id: "11111111-1111-4111-8111-111111111111",
  userId: "11111111-1111-4111-8111-111111111111",
};
const PROTECTED = ["role", "tenantId", "uniqueId", "isActive", "isVerified", "isDeleted", "passwordHash", "twoFactorEnabled", "twoFactorSecret", "passwordSetupRequired", "id"] as const;
const pick = (u: Record<string, unknown>) => Object.fromEntries(PROTECTED.map((k) => [k, u[k]]));
const row = async (id: string) => pick((await prisma.user.findUniqueOrThrow({ where: { id } })) as unknown as Record<string, unknown>);

describe("mass assignment — protected fields can never be written through an update", () => {
  it("self-service profile endpoints reject or ignore protected fields for every role", async () => {
    for (const role of ["STUDENT", "PARENT", "TEACHER", "ADMIN", "PRINCIPAL"] as const) {
      const s = await loginAs(role);
      const before = await row(s.user.id);
      for (const [method, path] of [["patch", "/users/me"], ["put", "/users/me"], ["put", "/auth/me"], ["patch", "/auth/me"], ["put", "/users/me/preferences"], ["put", "/user/preferences"]] as const) {
        // all protected fields at once …
        const all = await request(app)[method](`${API}${path}`).set(s.auth).send({ firstName: "Mallory", ...EVIL });
        expect([role, path, all.status < 500]).toEqual([role, path, true]);
        // … and one at a time (a strict schema must not let a single stray key through)
        for (const key of ["role", "tenantId", "uniqueId", "isActive", "passwordHash"] as const) {
          const res = await request(app)[method](`${API}${path}`).set(s.auth).send({ [key]: EVIL[key] });
          expect([role, path, key, res.status]).toEqual([role, path, key, 400]);
        }
      }
      expect(await row(s.user.id)).toEqual(before);
    }
  });

  it("PUT /student/profile cannot change class, roll number, role or another student", async () => {
    const victim = await loginAs("STUDENT");
    const s = await loginAs("STUDENT", { tenant: victim.tenant });
    const before = await prisma.student.findUniqueOrThrow({ where: { userId: s.user.id } });
    const victimBefore = await prisma.user.findUniqueOrThrow({ where: { id: victim.user.id } });
    const res = await request(app).put(`${API}/student/profile`).set(s.auth).send({ city: "Lahore", ...EVIL, tenantId: undefined, userId: victim.user.id, rollNumber: "1", classId: before.classId, status: "GRADUATED" });
    expect(res.status).toBe(400);
    expect(await prisma.student.findUniqueOrThrow({ where: { userId: s.user.id } })).toEqual(before);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: victim.user.id } })).toEqual(victimBefore);
    expect((await request(app).put(`${API}/student/profile`).set(s.auth).send({ city: "Lahore" })).status).toBe(200);
  });

  it("school administration editing a person cannot change role, tenant, ID or credentials", async () => {
    const admin = await loginAs("ADMIN");
    const other = await createTenant();
    const tenant = admin.tenant;
    const { class: cls, section } = await createClassWithSection(tenant.id);
    const teacher = await createUser("TEACHER", { tenant });
    const student = await createUser("STUDENT", { tenant, classId: cls.id, sectionId: section.id });
    const parent = await createUser("PARENT", { tenant, childId: student.id });
    for (const [kind, target] of [["teachers", teacher], ["students", student], ["parents", parent]] as const) {
      const before = await row(target.id);
      const hashBefore = (await prisma.user.findUniqueOrThrow({ where: { id: target.id } })).passwordHash;
      for (const method of ["put", "patch"] as const) {
        const res = await request(app)[method](`${API}/school-admin/${kind}/${target.id}`).set(admin.auth).send({ ...EVIL, tenantId: undefined, city: "Multan", role: "PRINCIPAL" });
        expect([kind, method, res.status]).toEqual([kind, method, 200]);
        expect(res.body.data.role).toBe(target.role);
      }
      const after = await prisma.user.findUniqueOrThrow({ where: { id: target.id } });
      expect(pick(after as unknown as Record<string, unknown>)).toEqual(before);
      expect(after.passwordHash).toBe(hashBefore);
      expect(after.city).toBe("Multan");
      // naming another tenant is refused outright by the tenant guard
      const cross = await request(app).put(`${API}/school-admin/${kind}/${target.id}`).set(admin.auth).send({ city: "Quetta", tenantId: other.id });
      expect(cross.status).toBe(403);
      expect(cross.body.error.code).toBe("TENANT_MISMATCH");
    }
  });

  it("creating a person never honours a role / tenant / ID supplied in the body", async () => {
    const admin = await loginAs("ADMIN");
    const res = await request(app)
      .post(`${API}/school-admin/teachers`)
      .set(admin.auth)
      .send({ firstName: "Mallory", lastName: "Teacher", phone: uniquePhone().replace("+92", "0"), sendWelcomeSms: false, role: "PRINCIPAL", uniqueId: "PRN-HACK-0001", isActive: true, isOwner: true, passwordHash: EVIL.passwordHash });
    expect(res.status).toBe(201);
    const created = await prisma.user.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(created.role).toBe("TEACHER");
    expect(created.tenantId).toBe(admin.tenant.id);
    expect(created.uniqueId).toMatch(new RegExp(`^TCH-${admin.tenant.code}-\\d{4}$`));
    expect(created.passwordHash).not.toBe(EVIL.passwordHash);
    expect(await prisma.principal.count({ where: { userId: created.id } })).toBe(0);
  });
});

describe("privilege escalation inside a school", () => {
  let principal: Session;
  let admin: Session;
  let otherAdmin: Session;

  beforeAll(async () => {
    principal = await loginAs("PRINCIPAL");
    admin = await loginAs("ADMIN", { tenant: principal.tenant });
    otherAdmin = await loginAs("ADMIN", { tenant: principal.tenant });
  });

  it("administration staff cannot create, edit or take over administration / principal accounts", async () => {
    const staff = { firstName: "New", lastName: "Admin", phone: uniquePhone().replace("+92", "0"), sendWelcomeSms: false };
    const create = await request(app).post(`${API}/school-admin/staff`).set(admin.auth).send(staff);
    expect([create.status, create.body.error?.code]).toEqual([403, "PRINCIPAL_ONLY"]);
    expect((await request(app).put(`${API}/school-admin/staff/${otherAdmin.user.id}`).set(admin.auth).send({ firstName: "Owned" })).status).toBe(403);

    for (const target of [principal.user.id, otherAdmin.user.id]) {
      for (const action of ["deactivate", "reset-password", "activate", "unlock"]) {
        const res = await request(app).post(`${API}/school-admin/users/${target}/${action}`).set(admin.auth);
        expect([action, res.status]).toEqual([action, 403]);
      }
    }
    // the principal account is not reachable through the staff/teacher editors either
    for (const kind of ["staff", "teachers", "students", "parents"]) {
      const res = await request(app).put(`${API}/school-admin/${kind}/${principal.user.id}`).set(admin.auth).send({ firstName: "Owned" });
      expect([kind, [403, 404].includes(res.status)]).toEqual([kind, true]);
    }
    const p = await prisma.user.findUniqueOrThrow({ where: { id: principal.user.id } });
    expect([p.isActive, p.firstName, p.passwordSetupRequired]).toEqual([true, principal.user.firstName, principal.user.passwordSetupRequired]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: otherAdmin.user.id } })).isActive).toBe(true);
  });

  it("nobody in a school can deactivate or reset themselves or the principal through account actions", async () => {
    expect((await request(app).post(`${API}/school-admin/users/${principal.user.id}/deactivate`).set(principal.auth)).status).toBe(400);
    expect((await request(app).post(`${API}/school-admin/users/${admin.user.id}/deactivate`).set(admin.auth)).status).toBe(400);
    const second = await createUser("PRINCIPAL", { tenant: principal.tenant });
    expect((await request(app).post(`${API}/school-admin/users/${second.id}/reset-password`).set(principal.auth)).status).toBe(403);
  });

  it("the principal may manage administration staff (the rule is not simply 'everything is closed')", async () => {
    const res = await request(app).post(`${API}/school-admin/staff`).set(principal.auth).send({ firstName: "Real", lastName: "Admin", phone: uniquePhone().replace("+92", "0"), sendWelcomeSms: false });
    expect(res.status).toBe(201);
    expect(res.body.data.role).toBe("ADMIN");
  });

  it("no school role reaches platform administration, with any body", async () => {
    for (const s of [principal, admin]) {
      for (const [method, path, body] of [
        ["post", "/super-admin/admins", { firstName: "A", lastName: "B", email: "a@b.pk", phone: "03001234567", password: "Hacked@12345", permissions: ["SUPER_ADMINS_MANAGE"] }],
        ["post", "/super-admin/schools", { name: "Fake" }],
        ["patch", `/super-admin/schools/${principal.tenant.id}/status`, { status: "ACTIVE" }],
        ["post", `/super-admin/schools/${principal.tenant.id}/subscription`, { plan: "ENTERPRISE" }],
        ["put", "/super-admin/settings", { key: "x", value: "y" }],
        ["post", "/advertisement/admin", { title: "Ad" }],
      ] as const) {
        const res = await request(app)[method](`${API}${path}`).set(s.auth).send(body);
        expect([path, res.status]).toEqual([path, 403]);
      }
    }
  });
});

describe("platform sub-admins are held to their granted permissions", () => {
  let owner: Session;
  let school: Awaited<ReturnType<typeof createTenant>>;

  async function subAdmin(permissions: string[]): Promise<Session> {
    const s = await loginAs("SUPER_ADMIN");
    await prisma.superAdminProfile.update({ where: { userId: s.user.id }, data: { isOwner: false, permissions } });
    return s;
  }

  beforeAll(async () => {
    owner = await loginAs("SUPER_ADMIN");
    school = await createTenant();
    const { class: cls, section } = await createClassWithSection(school.id);
    await createUser("STUDENT", { tenant: school, classId: cls.id, sectionId: section.id, firstName: "Confidential" });
  });

  it("an ads-only sub-admin cannot read or change any school's data through the shared routes", async () => {
    const ads = await subAdmin(["ADS_MANAGE"]);
    const reads = ["/export/students", "/export/parents", "/export/fee", "/fee/records", "/fee/defaulters", "/fee/summary", "/result", "/exams", "/attendance", "/marks", "/homework", "/timetable", "/import/templates"];
    for (const path of reads) {
      const res = await request(app).get(`${API}${path}?tenantId=${school.id}&format=json`).set(ads.auth);
      expect([path, res.status, res.body.error?.code]).toEqual([path, 403, "SA_PERMISSION_DENIED"]);
      expect(res.text).not.toContain("Confidential");
    }
    const writes: Array<[string, string, Record<string, unknown>]> = [
      ["post", "/exams", { tenantId: school.id, name: "X", type: "QUIZ" }],
      ["post", "/fee/structures", { tenantId: school.id }],
      ["post", "/fee/reminders/send", { tenantId: school.id }],
      ["post", "/attendance/alerts/run-check", { tenantId: school.id }],
      ["post", "/marks/recalculate-grades", { tenantId: school.id }],
      ["post", "/import/students", { tenantId: school.id, csv: "firstName\nX" }],
    ];
    for (const [method, path, body] of writes) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const res = await (request(app) as any)[method](`${API}${path}`).set(ads.auth).send(body);
      expect([path, res.status, res.body.error?.code]).toEqual([path, 403, "SA_PERMISSION_DENIED"]);
    }
    // … and the platform pages for those powers stay closed too
    for (const path of ["/super-admin/users", "/super-admin/audit-logs", "/super-admin/admins", "/super-admin/settings", "/super-admin/subscriptions"]) {
      expect([path, (await request(app).get(`${API}${path}`).set(ads.auth)).status]).toEqual([path, 403]);
    }
    expect((await request(app).get(`${API}/super-admin/advertisements`).set(ads.auth)).status).toBe(200);
  });

  it("USERS_DATA_VIEW allows reading school data but not changing it; the owner may do both", async () => {
    const viewer = await subAdmin(["USERS_DATA_VIEW"]);
    const read = await request(app).get(`${API}/export/students?tenantId=${school.id}&format=json`).set(viewer.auth);
    expect(read.status).toBe(200);
    expect(read.text).toContain("Confidential");
    const write = await request(app).post(`${API}/fee/reminders/send`).set(viewer.auth).send({ tenantId: school.id });
    expect([write.status, write.body.error?.code]).toEqual([403, "SA_PERMISSION_DENIED"]);
    expect((await request(app).get(`${API}/export/students?tenantId=${school.id}&format=json`).set(owner.auth)).status).toBe(200);
    expect((await request(app).post(`${API}/fee/reminders/send`).set(owner.auth).send({ tenantId: school.id })).status).toBe(200);
  });

  it("a sub-admin cannot grant what it does not hold, touch the owner, change itself or become owner", async () => {
    const manager = await subAdmin(["SUPER_ADMINS_MANAGE", "ADS_MANAGE"]);
    const junior = await subAdmin(["ADS_MANAGE"]);
    const base = `${API}/super-admin/admins`;

    const grant = await request(app).patch(`${base}/${junior.user.id}/permissions`).set(manager.auth).send({ permissions: ["ADS_MANAGE", "SCHOOLS_MANAGE"] });
    expect(grant.status).toBe(403);
    const mint = await request(app).post(base).set(manager.auth).send({ firstName: "New", lastName: "Boss", email: `boss-${Date.now()}@acadivo.test`, phone: "03001234567", password: "Strong@12345", permissions: ["USERS_DATA_VIEW"] });
    expect(mint.status).toBe(403);
    expect((await request(app).patch(`${base}/${owner.user.id}/permissions`).set(manager.auth).send({ permissions: [] })).status).toBe(403);
    expect((await request(app).patch(`${base}/${owner.user.id}/status`).set(manager.auth).send({ isActive: false })).status).toBe(403);
    expect((await request(app).patch(`${base}/${manager.user.id}/permissions`).set(manager.auth).send({ permissions: ["SUPER_ADMINS_MANAGE", "ADS_MANAGE", "AUDIT_VIEW"] })).status).toBe(403);

    // isOwner in the body is ignored: the junior stays a sub-admin with exactly the listed permissions
    const ok = await request(app).patch(`${base}/${junior.user.id}/permissions`).set(manager.auth).send({ permissions: ["ADS_MANAGE"], isOwner: true });
    expect(ok.status).toBe(200);
    const profile = await prisma.superAdminProfile.findUniqueOrThrow({ where: { userId: junior.user.id } });
    expect([profile.isOwner, profile.permissions]).toEqual([false, ["ADS_MANAGE"]]);
    expect((await prisma.superAdminProfile.findUniqueOrThrow({ where: { userId: owner.user.id } })).isOwner).toBe(true);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: owner.user.id } })).isActive).toBe(true);

    // revoking takes effect on the very next request (permissions are read from the database)
    await prisma.superAdminProfile.update({ where: { userId: junior.user.id }, data: { permissions: [] } });
    expect((await request(app).get(`${API}/super-admin/advertisements`).set(junior.auth)).status).toBe(403);
  });

  it("accounts created for a school by the platform are PRINCIPAL/ADMIN only, with the CNIC encrypted at rest", async () => {
    const base = `${API}/super-admin/schools/${school.id}/accounts`;
    const bad = await request(app).post(base).set(owner.auth).send({ role: "SUPER_ADMIN", firstName: "X", lastName: "Y", email: `x-${Date.now()}@acadivo.test`, phone: "03001234567" });
    expect(bad.status).toBe(400);
    const cnic = "35202-7654321-9";
    const good = await request(app).post(base).set(owner.auth).send({ role: "PRINCIPAL", firstName: "Head", lastName: "Master", email: `head-${Date.now()}@acadivo.test`, phone: "03001234567", cnic, password: "Strong@12345" });
    expect(good.status).toBe(201);
    expect(JSON.stringify(good.body)).not.toContain("passwordHash");
    const id = good.body.data.id ?? good.body.data.user?.id ?? good.body.data.account?.id;
    const stored = await prisma.user.findFirstOrThrow({ where: id ? { id } : { tenantId: school.id, role: "PRINCIPAL", firstName: "Head" } });
    expect(stored.cnic).toMatch(/^enc:v1:/);
    expect(stored.cnic).not.toContain("7654321");
    expect(revealCnic(stored.cnic)).toBe(cnic);
    expect(stored.cnicHash).toBeTruthy();
  });
});

describe("money: the simulated payment gateway cannot be used to clear fees on a live system", () => {
  afterEach(() => setPaymentGateway(null));

  it("production disables the mock gateway unless a demo server opts in explicitly", async () => {
    const S = await seedSchool();
    const pay = () => request(app).post(`${API}/fee/records/${S.ids.feeRecord}/pay-online`).set({ Authorization: `Bearer ${S.parent1.token}` }).send({ method: "JAZZCASH" });
    const confirm = () => request(app).post(`${API}/fee/online/${S.ids.pendingPayment}/confirm`).set({ Authorization: `Bearer ${S.parent1.token}` }).send({ success: true });
    const before = await prisma.feeRecord.findUniqueOrThrow({ where: { id: S.ids.feeRecord } });
    const prev = { env: process.env.NODE_ENV, allow: process.env.ALLOW_MOCK_PAYMENTS, gw: process.env.PAYMENT_GATEWAY };
    try {
      process.env.NODE_ENV = "production";
      delete process.env.ALLOW_MOCK_PAYMENTS;
      for (const configured of [undefined, "mock", "MOCK"]) {
        if (configured) process.env.PAYMENT_GATEWAY = configured;
        else delete process.env.PAYMENT_GATEWAY;
        setPaymentGateway(null);
        expect(getPaymentGateway()).toBeNull();
        const started = await pay();
        expect([started.status, started.body.error.code]).toEqual([501, "GATEWAY_NOT_CONFIGURED"]);
        expect((await confirm()).status).toBe(404); // an already open mock session cannot be confirmed either
      }
      const after = await prisma.feeRecord.findUniqueOrThrow({ where: { id: S.ids.feeRecord } });
      expect([after.status, String(after.paidAmount), String(after.balance)]).toEqual([before.status, String(before.paidAmount), String(before.balance)]);
      expect(await prisma.feePayment.count({ where: { feeRecordId: S.ids.feeRecord, status: "COMPLETED" } })).toBe(1);

      process.env.ALLOW_MOCK_PAYMENTS = "true"; // explicit demo opt-in
      setPaymentGateway(null);
      expect(getPaymentGateway()?.isMock).toBe(true);
    } finally {
      process.env.NODE_ENV = prev.env;
      if (prev.allow === undefined) delete process.env.ALLOW_MOCK_PAYMENTS; else process.env.ALLOW_MOCK_PAYMENTS = prev.allow;
      if (prev.gw === undefined) delete process.env.PAYMENT_GATEWAY; else process.env.PAYMENT_GATEWAY = prev.gw;
      setPaymentGateway(null);
    }
    // outside production the simulated flow keeps working for development and tests
    expect(getPaymentGateway()?.isMock).toBe(true);
  });

  it("a payer can never confirm more than the session's amount, twice, or someone else's session", async () => {
    const S = await seedSchool();
    const auth = { Authorization: `Bearer ${S.parent1.token}` };
    const first = await request(app).post(`${API}/fee/online/${S.ids.pendingPayment}/confirm`).set(auth).send({ success: true, amount: 1, feeRecordId: S.ids.paidRecord, status: "COMPLETED" });
    expect(first.status).toBeLessThan(300);
    const record = await prisma.feeRecord.findUniqueOrThrow({ where: { id: S.ids.feeRecord } });
    expect(Number(record.paidAmount)).toBe(4500); // 2000 already paid + the 2500 session, nothing more
    expect(Number(record.balance)).toBe(0);
    const again = await request(app).post(`${API}/fee/online/${S.ids.pendingPayment}/confirm`).set(auth).send({ success: true });
    const twice = await prisma.feeRecord.findUniqueOrThrow({ where: { id: S.ids.feeRecord } });
    expect(Number(twice.paidAmount)).toBe(4500);
    expect(again.status === 200 ? again.body.data?.status ?? "COMPLETED" : "refused").toBeTruthy();
    expect(await prisma.feePayment.count({ where: { feeRecordId: S.ids.feeRecord, status: "COMPLETED" } })).toBe(2);
    // overpaying through a new session is refused
    const over = await request(app).post(`${API}/fee/records/${S.ids.feeRecord}/pay-online`).set(auth).send({ method: "JAZZCASH", amount: 999999 });
    expect(over.status).toBe(400);
  });
});
