import request from "supertest";
import jwt from "jsonwebtoken";
import { buildApp, createSchool, createUser, disconnect, prisma, randomPhone, TSchool } from "./fixtures";

const app = buildApp();
let school: TSchool;

beforeAll(async () => {
  school = await createSchool();
});
afterAll(disconnect);

const login = (body: Record<string, unknown>, ua = "jest-web") =>
  request(app).post("/api/v1/auth/login").set("User-Agent", ua).send(body);

describe("POST /auth/login", () => {
  it("logs in with ID + password and returns the contract shape", async () => {
    const t = await createUser(school, "TEACHER", { email: `t.${Date.now()}@school.pk` });
    const res = await login({ identifier: t.uniqueId.toLowerCase(), password: t.password });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    const { user, tokens } = res.body.data;
    expect(user).toMatchObject({ id: t.id, uniqueId: t.uniqueId, role: "TEACHER", tenantId: school.id, firstName: "Teacher" });
    expect(user.school).toMatchObject({ id: school.id, code: school.code });
    expect(user.passwordHash).toBeUndefined();
    expect(typeof tokens.accessToken).toBe("string");
    expect(typeof tokens.refreshToken).toBe("string");
    // Access token works on a protected route
    const me = await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${tokens.accessToken}`);
    expect(me.status).toBe(200);
    expect(me.body.data.uniqueId).toBe(t.uniqueId);
    // Login history + audit written
    expect(await prisma.loginHistory.count({ where: { userId: t.id, status: "SUCCESS" } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { entityId: t.id, action: "LOGIN" } })).toBeGreaterThanOrEqual(1);
    const u = await prisma.user.findUnique({ where: { id: t.id } });
    expect(u?.lastLoginAt).not.toBeNull();
  });

  it("accepts the legacy uniqueId field, email and phone (when unambiguous)", async () => {
    const email = `p.${Date.now()}@school.pk`;
    const phone = randomPhone();
    const p = await createUser(school, "PRINCIPAL", { email, phone });
    expect((await login({ uniqueId: p.uniqueId, password: p.password })).status).toBe(200);
    expect((await login({ email: email.toUpperCase(), password: p.password })).status).toBe(200);
    expect((await login({ identifier: phone, password: p.password })).status).toBe(200);
    expect((await login({ identifier: `+92${phone.slice(1)}`, password: p.password })).status).toBe(200);
  });

  it("chooses the right account when a parent and child share a phone", async () => {
    const phone = randomPhone();
    const parent = await createUser(school, "PARENT", { phone, password: "ParentPass1" });
    await createUser(school, "STUDENT", { phone, password: "ChildPass1" });
    const res = await login({ identifier: phone, password: "ParentPass1" });
    expect(res.status).toBe(200);
    expect(res.body.data.user.id).toBe(parent.id);
  });

  it("returns a generic error for unknown IDs and wrong passwords", async () => {
    const t = await createUser(school, "TEACHER");
    const a = await login({ identifier: `TCH-${school.code}-9999`, password: "whatever1" });
    const b = await login({ identifier: t.uniqueId, password: "wrong-pass-1" });
    expect(a.status).toBe(401);
    expect(b.status).toBe(401);
    expect(a.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(b.body.message).toBe(a.body.message);
    expect(await prisma.loginHistory.count({ where: { userId: t.id, status: "FAILED" } })).toBe(1);
  });

  it("validates the body", async () => {
    const res = await login({ password: "" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });

  it("pauses the guessing network after 5 failed attempts, even for the right password — the account itself is never locked", async () => {
    const t = await createUser(school, "TEACHER");
    for (let i = 0; i < 4; i++) expect((await login({ identifier: t.uniqueId, password: "bad-pass-1" })).status).toBe(401);
    const fifth = await login({ identifier: t.uniqueId, password: "bad-pass-1" });
    expect(fifth.status).toBe(429);
    expect(fifth.body.error.code).toBe("TOO_MANY_ATTEMPTS");
    expect(fifth.body.error.details.retryAfterSeconds).toBe(60);
    const right = await login({ identifier: t.uniqueId, password: t.password });
    expect(right.status).toBe(429);
    expect(await prisma.auditLog.count({ where: { entityId: t.id, newValues: { path: ["event"], equals: "LOGIN_THROTTLED" } } })).toBe(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: t.id } })).lockUntil).toBeNull();
    // The pause runs out (see tests/security/auth-wave3.test.ts for the full policy)
    const { redis } = await import("../../src/config/redis");
    const keys = await redis.keys("la:b:*");
    if (keys.length) await redis.del(...keys);
    expect((await login({ identifier: t.uniqueId, password: t.password })).status).toBe(200);
  });

  it("blocks deactivated users and suspended schools", async () => {
    const inactive = await createUser(school, "TEACHER", { isActive: false });
    const r1 = await login({ identifier: inactive.uniqueId, password: inactive.password });
    expect(r1.status).toBe(403);
    expect(r1.body.error.code).toBe("ACCOUNT_DISABLED");

    const suspended = await createSchool({ status: "SUSPENDED" });
    const u = await createUser(suspended, "TEACHER");
    const r2 = await login({ identifier: u.uniqueId, password: u.password });
    expect(r2.status).toBe(403);
    expect(r2.body.error.code).toBe("TENANT_SUSPENDED");

    for (const status of ["INACTIVE", "PENDING"] as const) {
      const s = await createSchool({ status });
      const su = await createUser(s, "TEACHER");
      const r = await login({ identifier: su.uniqueId, password: su.password });
      expect(r.status).toBe(403);
      expect(r.body.error.code).toBe(`TENANT_${status}`);
    }

    const removed = await createSchool();
    const ru = await createUser(removed, "STUDENT");
    await prisma.tenant.update({ where: { id: removed.id }, data: { isDeleted: true } });
    const r3 = await login({ identifier: ru.uniqueId, password: ru.password });
    expect(r3.status).toBe(403);
    expect(r3.body.error.code).toBe("TENANT_DELETED");
    // A wrong password still reads as bad credentials (school status is not revealed before the password matches)
    const r4 = await login({ identifier: ru.uniqueId, password: "wrong-pass-1" });
    expect(r4.status).toBe(401);
  });

  it("answers an ID without a password like any wrong login (no enumeration) and points to first-login in the message", async () => {
    const p = await createUser(school, "PARENT", { password: null });
    const res = await login({ identifier: p.uniqueId, password: "anything1" });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("INVALID_CREDENTIALS");
    expect(res.body.message).toMatch(/First login/);
  });
});

describe("refresh tokens", () => {
  it("rotates refresh tokens and detects reuse (revoking the whole session)", async () => {
    const t = await createUser(school, "TEACHER");
    const first = (await login({ identifier: t.uniqueId, password: t.password })).body.data.tokens;

    const r1 = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: first.refreshToken });
    expect(r1.status).toBe(200);
    const second = r1.body.data.tokens;
    expect(second.refreshToken).not.toBe(first.refreshToken);
    expect((await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${second.accessToken}`)).status).toBe(200);

    // Re-using the old token = theft signal → 401 and the new token is revoked too
    const reuse = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: first.refreshToken });
    expect(reuse.status).toBe(401);
    expect(reuse.body.error.code).toBe("REFRESH_TOKEN_REUSED");
    const after = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: second.refreshToken });
    expect(after.status).toBe(401);
  });

  it("rejects access tokens and garbage as refresh tokens", async () => {
    const t = await createUser(school, "TEACHER");
    const tokens = (await login({ identifier: t.uniqueId, password: t.password })).body.data.tokens;
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: tokens.accessToken })).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: "x".repeat(40) })).status).toBe(401);
  });

  it("stops refreshing for deactivated users", async () => {
    const t = await createUser(school, "TEACHER");
    const tokens = (await login({ identifier: t.uniqueId, password: t.password })).body.data.tokens;
    await prisma.user.update({ where: { id: t.id }, data: { isActive: false } });
    const res = await request(app).post("/api/v1/auth/refresh").send({ refreshToken: tokens.refreshToken });
    expect(res.status).toBe(401);
  });
});

describe("logout and sessions", () => {
  it("logout revokes the session's refresh token", async () => {
    const t = await createUser(school, "TEACHER");
    const tokens = (await login({ identifier: t.uniqueId, password: t.password })).body.data.tokens;
    const out = await request(app).post("/api/v1/auth/logout").set("Authorization", `Bearer ${tokens.accessToken}`).send({ refreshToken: tokens.refreshToken });
    expect(out.status).toBe(200);
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: tokens.refreshToken })).status).toBe(401);
    expect(await prisma.auditLog.count({ where: { entityId: t.id, action: "LOGOUT" } })).toBe(1);
  });

  it("lists sessions, revokes one, and logout-all ends every session", async () => {
    const t = await createUser(school, "TEACHER");
    const web = (await login({ identifier: t.uniqueId, password: t.password }, "Mozilla/5.0 Chrome")).body.data.tokens;
    const app2 = (await login({ identifier: t.uniqueId, password: t.password }, "Dart/3.4 (dart:io)")).body.data.tokens;
    const auth = { Authorization: `Bearer ${web.accessToken}` };
    const list = await request(app).get("/api/v1/auth/sessions").set(auth);
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(2);
    // The browser's cookie says which row is the device in the person's hand.
    const own = await request(app).get("/api/v1/auth/sessions").set(auth).set("Cookie", `acadivo_rt=${web.refreshToken}`);
    expect(own.body.data.filter((s: { current: boolean }) => s.current).map((s: { userAgent: string }) => s.userAgent)).toEqual(["Mozilla/5.0 Chrome"]);
    const appSession = list.body.data.find((s: { userAgent: string }) => s.userAgent.startsWith("Dart"));
    expect((await request(app).delete(`/api/v1/auth/sessions/${appSession.id}`).set(auth)).status).toBe(200);
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: app2.refreshToken })).status).toBe(401);
    expect((await request(app).delete(`/api/v1/auth/sessions/${appSession.id}`).set(auth)).status).toBe(404);

    expect((await request(app).post("/api/v1/auth/logout-all").set(auth)).status).toBe(200);
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: web.refreshToken })).status).toBe(401);
  });

  it("requires authentication for protected routes", async () => {
    expect((await request(app).get("/api/v1/auth/me")).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/logout").send({})).status).toBe(401);
  });
});

describe("profile and password change", () => {
  it("GET/PUT /me updates own profile only with allowed fields", async () => {
    const t = await createUser(school, "TEACHER");
    const auth = { Authorization: `Bearer ${t.token}` };
    const res = await request(app).put("/api/v1/auth/me").set(auth).send({ firstName: "عائشہ", language: "ur", darkMode: true, soundEnabled: false });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ firstName: "عائشہ", language: "ur", darkMode: true, soundEnabled: false });
    expect((await request(app).put("/api/v1/auth/me").set(auth).send({ role: "ADMIN" })).status).toBe(400);
  });

  it("change-password verifies the current one, revokes other sessions and returns new tokens", async () => {
    const t = await createUser(school, "TEACHER");
    const old = (await login({ identifier: t.uniqueId, password: t.password })).body.data.tokens;
    const auth = { Authorization: `Bearer ${old.accessToken}` };
    const wrong = await request(app).post("/api/v1/auth/change-password").set(auth).send({ currentPassword: "nope", newPassword: "NewPassw0rd" });
    expect(wrong.status).toBe(400);
    const weak = await request(app).post("/api/v1/auth/change-password").set(auth).send({ currentPassword: t.password, newPassword: "short" });
    expect(weak.status).toBe(400);
    const ok = await request(app).post("/api/v1/auth/change-password").set(auth).send({ currentPassword: t.password, newPassword: "NewPassw0rd" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.tokens.accessToken).toBeTruthy();
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: old.refreshToken })).status).toBe(401);
    expect((await login({ identifier: t.uniqueId, password: t.password })).status).toBe(401);
    expect((await login({ identifier: t.uniqueId, password: "NewPassw0rd" })).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityId: t.id, newValues: { path: ["event"], equals: "PASSWORD_CHANGED" } } })).toBe(1);
  });

  it("access tokens carry userId/role/tenantId/uniqueId and type=access", async () => {
    const t = await createUser(school, "STUDENT");
    const tokens = (await login({ identifier: t.uniqueId, password: t.password })).body.data.tokens;
    const decoded = jwt.decode(tokens.accessToken) as Record<string, unknown>;
    expect(decoded).toMatchObject({ userId: t.id, role: "STUDENT", tenantId: school.id, uniqueId: t.uniqueId, type: "access" });
  });
});
