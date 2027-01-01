/**
 * Audit trail coverage: every security-relevant event is recorded with actor, school, network
 * address and device — and can be found again through GET /super-admin/audit-logs filters.
 */
import { app, request, prisma, createUser, createTenant, loginAs, loginViaApi, bearer, uniquePhone, TEST_PASSWORD } from "../helpers";

const API = "/api/v1";
const UA = "AcadivoAuditTest/1.0";
const IP = /127\.0\.0\.1|::1/;
// eslint-disable-next-line @typescript-eslint/no-var-requires
const speakeasy = require("speakeasy");

type Row = { action: string; entityType: string; entityId: string; userId: string | null; tenantId: string; ipAddress: string | null; userAgent: string | null; severity: string; newValues: Record<string, unknown> | null; oldValues: Record<string, unknown> | null };
const eventOf = (r: Row) => String(r.newValues?.event ?? r.newValues?._action ?? "");
/** Audit rows are written after the response in some places: poll briefly. */
async function rows(where: Record<string, unknown>, want: (list: Row[]) => boolean): Promise<Row[]> {
  let list: Row[] = [];
  for (let i = 0; i < 30; i++) {
    list = (await prisma.auditLog.findMany({ where, orderBy: { createdAt: "asc" } })) as unknown as Row[];
    if (want(list)) break;
    await new Promise((r) => setTimeout(r, 50));
  }
  return list;
}
const has = (event: string) => (list: Row[]) => list.some((r) => eventOf(r) === event);
function expectWho(r: Row, userId: string, tenantId: string) {
  expect([r.userId, r.tenantId]).toEqual([userId, tenantId]);
  expect(r.ipAddress).toMatch(IP);
  expect(r.userAgent).toBe(UA);
}

describe("identity events", () => {
  it("sign-in success and failure, pause, sign-out, session revocation", async () => {
    const u = await createUser("TEACHER");
    const login = (password = TEST_PASSWORD) => request(app).post(`${API}/auth/login`).set("User-Agent", UA).send({ identifier: u.uniqueId, password });
    for (let i = 0; i < 5; i++) await login(`Wrong#Pass${i}9`);
    const { redis } = await import("../../src/config/redis");
    const keys = await redis.keys("la:*");
    if (keys.length) await redis.del(...keys);
    const ok = await login();
    const second = await login();
    const token = ok.body.data.tokens.accessToken;
    const sessions = await request(app).get(`${API}/auth/sessions`).set(bearer(token)).set("User-Agent", UA);
    const otherSession = sessions.body.data.find((s: { id: string }) => s.id) as { id: string };
    expect((await request(app).delete(`${API}/auth/sessions/${otherSession.id}`).set(bearer(token)).set("User-Agent", UA)).status).toBe(200);
    await request(app).post(`${API}/auth/logout`).set(bearer(second.body.data.tokens.accessToken)).set("User-Agent", UA).send({});

    const list = await rows({ entityId: u.id }, has("LOGOUT"));
    const events = list.map(eventOf);
    expect(events.filter((e) => e === "LOGIN_FAILED")).toHaveLength(5);
    expect(events).toEqual(expect.arrayContaining(["LOGIN_THROTTLED", "LOGIN_FAILURES_REPEATED", "LOGIN_SUCCESS", "SESSION_REVOKED", "LOGOUT"]));
    for (const r of list) expectWho(r, u.id, u.tenantId);
    expect(list.find((r) => eventOf(r) === "LOGIN_FAILED")!.action).toBe("LOGIN");
    expect(list.find((r) => eventOf(r) === "LOGIN_THROTTLED")!.severity).toBe("HIGH");
    // login history has both outcomes too
    expect(await prisma.loginHistory.count({ where: { userId: u.id, status: "FAILED" } })).toBe(5);
    expect(await prisma.loginHistory.count({ where: { userId: u.id, status: "SUCCESS" } })).toBe(2);
    // nothing secret is ever written
    expect(JSON.stringify(list)).not.toMatch(/Wrong#Pass|Test@12345|eyJ/);
  });

  it("password and two-factor changes, including failed re-authentication", async () => {
    const s = await loginAs("PRINCIPAL");
    const call = (path: string, body: Record<string, unknown> = {}) => request(app).post(`${API}/auth${path}`).set(s.auth).set("User-Agent", UA).send(body);
    const secret = (await call("/2fa/setup")).body.data.secret;
    const now = Math.floor(Date.now() / 1000);
    const code = (steps: number) => speakeasy.totp({ secret, encoding: "base32", time: now + steps * 30 });
    expect((await call("/2fa/enable", { code: "000000" })).status).toBe(400);
    expect((await call("/2fa/enable", { code: code(-1) })).status).toBe(200);
    expect((await call("/2fa/backup-codes", { code: code(0) })).status).toBe(200);
    expect((await call("/2fa/disable", { password: TEST_PASSWORD, code: code(1) })).status).toBe(200);
    expect((await call("/change-password", { currentPassword: "nope", newPassword: "Brand#New12345" })).status).toBe(400);
    expect((await call("/change-password", { currentPassword: TEST_PASSWORD, newPassword: "Brand#New12345" })).status).toBe(200);

    const list = await rows({ entityId: s.user.id }, has("PASSWORD_CHANGED"));
    const events = list.map(eventOf);
    expect(events).toEqual(expect.arrayContaining(["REAUTH_FAILED", "2FA_ENABLED", "2FA_BACKUP_CODES_REGENERATED", "2FA_DISABLED", "PASSWORD_CHANGED"]));
    expect(events.filter((e) => e === "REAUTH_FAILED")).toHaveLength(2);
    for (const r of list) expectWho(r, s.user.id, s.user.tenantId);
    expect(list.find((r) => eventOf(r) === "2FA_DISABLED")!.severity).toBe("HIGH");
  });

  it("administration: account creation, password reset, unlock and deactivation name the acting administrator", async () => {
    const admin = await loginAs("ADMIN");
    const t = await createUser("TEACHER", { tenant: admin.tenant });
    const base = `${API}/school-admin/users/${t.id}`;
    for (const step of ["reset-password", "unlock", "deactivate", "activate"]) {
      expect([step, (await request(app).post(`${base}/${step}`).set(admin.auth).set("User-Agent", UA)).status]).toEqual([step, 200]);
    }
    const list = await rows({ entityId: t.id, userId: admin.user.id }, has("USER_ACTIVATED"));
    const events = list.map(eventOf);
    expect(events).toEqual(expect.arrayContaining(["PASSWORD_RESET_BY_ADMIN", "ACCOUNT_UNLOCKED", "USER_DEACTIVATED", "USER_ACTIVATED"]));
    for (const r of list.filter((x) => ["PASSWORD_RESET_BY_ADMIN", "ACCOUNT_UNLOCKED", "USER_DEACTIVATED", "USER_ACTIVATED"].includes(eventOf(x)))) expectWho(r, admin.user.id, admin.tenant.id);
  });

  it("one deed is one row: the service's own entry, no automatic twin beside it (S19)", async () => {
    const admin = await loginAs("ADMIN");
    const res = await request(app).post(`${API}/school-admin/teachers`).set(admin.auth).send({ firstName: "Once", phone: uniquePhone() });
    expect(res.status).toBe(201);
    // Something without an entry of its own is still recorded by the automatic trail.
    expect((await request(app).post(`${API}/school-admin/subjects`).set(admin.auth).send({ name: "Art", code: "ART1" })).status).toBe(201);
    const list = await rows({ userId: admin.user.id, action: "CREATE" }, (l) => l.length >= 2);
    expect(list.map((r) => r.entityType).sort()).toEqual(["Teacher", "school-admin/subjects"]);
    // A look-up is not a deed.
    await request(app).post(`${API}/school-admin/people-check`).set(admin.auth).send({ kind: "TEACHER", phone: uniquePhone() });
    await new Promise((r) => setTimeout(r, 200));
    expect(await prisma.auditLog.count({ where: { userId: admin.user.id, action: "CREATE" } })).toBe(2);
  });
});

describe("data access and platform administration", () => {
  it("exports are recorded with who, which school, how many rows", async () => {
    const admin = await loginAs("ADMIN");
    await createUser("STUDENT", { tenant: admin.tenant });
    const res = await request(app).get(`${API}/export/students?format=csv`).set(admin.auth).set("User-Agent", UA);
    expect(res.status).toBe(200);
    const list = await rows({ tenantId: admin.tenant.id, action: "EXPORT" }, (l) => l.length > 0);
    expect(list).toHaveLength(1);
    expectWho(list[0], admin.user.id, admin.tenant.id);
    expect(list[0].newValues).toMatchObject({ rows: 1, format: "csv" });
  });

  it("platform staff looking at people's data, school status changes and permission changes", async () => {
    const owner = await loginAs("SUPER_ADMIN");
    const school = await createTenant();
    const pupil = await createUser("STUDENT", { tenant: school, firstName: "Zainab" });
    const sa = (method: "get" | "post" | "patch", path: string) => request(app)[method](`${API}/super-admin${path}`).set(owner.auth).set("User-Agent", UA);

    // views of user data
    expect((await sa("get", `/users?tenantId=${school.id}&q=Zainab`)).status).toBe(200);
    expect((await sa("get", `/users/${pupil.id}`)).status).toBe(200);
    expect((await sa("get", `/schools/${school.id}/accounts`)).status).toBe(200);
    const views = await rows({ tenantId: school.id, action: "READ" }, (l) => l.length >= 3);
    expect(views.map((r) => r.entityType).sort()).toEqual(["SchoolAccounts", "User", "UserSearch"]);
    for (const r of views) expectWho(r, owner.user.id, school.id);
    const search = views.find((r) => r.entityType === "UserSearch")!;
    expect(search.newValues).toMatchObject({ event: "USER_SEARCH", results: 1 });
    expect(JSON.stringify(search.newValues)).not.toContain("Zainab"); // the search text itself is not stored
    expect(views.find((r) => r.entityType === "User")!.entityId).toBe(pupil.id);

    // school status
    expect((await sa("patch", `/schools/${school.id}/status`).send({ status: "SUSPENDED", reason: "fees overdue", notify: false })).status).toBe(200);
    expect((await sa("patch", `/schools/${school.id}/status`).send({ status: "ACTIVE", notify: false })).status).toBe(200);
    const status = await rows({ tenantId: school.id, entityType: "Tenant" }, (l) => l.length >= 2);
    expect(status.map((r) => r.action)).toEqual(["SUSPEND", "ACTIVATE"]);
    expect(status[0]).toMatchObject({ severity: "HIGH", oldValues: { status: "ACTIVE" }, newValues: { status: "SUSPENDED", reason: "fees overdue" } });
    for (const r of status) expectWho(r, owner.user.id, school.id);

    // platform roles / permissions
    const created = await sa("post", "/admins").send({ firstName: "Sub", lastName: "Admin", email: `sub${Date.now()}@acadivo.test`, phone: uniquePhone(), password: "Sub#Admin2027", permissions: ["ADS_MANAGE"] });
    expect(created.status).toBe(201);
    const subId = created.body.data.id;
    expect((await sa("patch", `/admins/${subId}/permissions`).send({ permissions: ["ADS_MANAGE", "AUDIT_VIEW"] })).status).toBe(200);
    expect((await sa("patch", `/admins/${subId}/status`).send({ isActive: false })).status).toBe(200);
    const perms = await rows({ entityType: "SuperAdmin", entityId: subId }, (l) => l.length >= 3);
    expect(perms.map((r) => r.action)).toEqual(["CREATE", "UPDATE", "SUSPEND"]);
    expect(perms[1]).toMatchObject({ severity: "CRITICAL", oldValues: { permissions: ["ADS_MANAGE"] }, newValues: { permissions: ["ADS_MANAGE", "AUDIT_VIEW"] } });
    for (const r of perms) expectWho(r, owner.user.id, owner.user.tenantId);
  });

  it("GET /super-admin/audit-logs filters by event, user, entity, network address, severity and time", async () => {
    const owner = await loginAs("SUPER_ADMIN");
    const u = await createUser("PARENT");
    await request(app).post(`${API}/auth/login`).set("User-Agent", UA).send({ identifier: u.uniqueId, password: "Wrong#Pass999" });
    const ok = await loginViaApi(u.uniqueId);
    expect(ok.res.status).toBe(200);
    const get = (query: string) => request(app).get(`${API}/super-admin/audit-logs?${query}`).set(owner.auth);

    const failed = await get(`userId=${u.id}&event=LOGIN_FAILED`);
    expect(failed.status).toBe(200);
    expect(failed.body.meta.total).toBe(1);
    expect(failed.body.data[0]).toMatchObject({ action: "LOGIN", entityId: u.id, userAgent: UA, user: { uniqueId: u.uniqueId }, tenant: { id: u.tenantId } });
    expect(failed.body.data[0].ipAddress).toMatch(IP);

    expect((await get(`entityId=${u.id}&event=LOGIN_SUCCESS`)).body.meta.total).toBe(1);
    expect((await get(`entityId=${u.id}&action=LOGIN`)).body.meta.total).toBe(2);
    expect((await get(`entityId=${u.id}&event=PASSWORD_CHANGED`)).body.meta.total).toBe(0);
    expect((await get(`entityId=${u.id}&ipAddress=203.0.113.99`)).body.meta.total).toBe(0);
    expect((await get(`entityId=${u.id}&ipAddress=${encodeURIComponent(failed.body.data[0].ipAddress)}`)).body.meta.total).toBe(2);
    expect((await get(`entityId=${u.id}&severity=HIGH`)).body.meta.total).toBe(0);
    expect((await get(`tenantId=${u.tenantId}&from=${new Date(Date.now() - 60000).toISOString()}&to=${new Date(Date.now() + 60000).toISOString()}`)).body.meta.total).toBe(2);
    expect((await get(`tenantId=${u.tenantId}&to=${new Date(Date.now() - 60000).toISOString()}`)).body.meta.total).toBe(0);
    expect((await get("event=%27%3B%20DROP%20TABLE")).status).toBe(400);

    // a sub-admin without AUDIT_VIEW cannot read the trail; school users never can
    const teacher = await loginAs("TEACHER");
    expect((await request(app).get(`${API}/super-admin/audit-logs`).set(teacher.auth)).status).toBe(403);
  });
});
