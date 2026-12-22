/**
 * Defense in depth for tenant isolation: the Prisma tenant guard (lib/prisma + lib/requestContext).
 */
import express from "express";
import { app, request, prisma, createUser, loginAs } from "../helpers";
import { authMiddleware } from "../../src/middleware/auth";
import { TenantGuardError, TENANT_SCOPED_MODELS, tenantGuardMode, whereIsScoped } from "../../src/lib/prisma";
import { getRequestContext, requestContextMiddleware, runWithRequestContext, withoutTenantGuard } from "../../src/lib/requestContext";

// Prisma promises are lazy: await INSIDE the context, as a request handler does.
const as = <T>(user: { id: string; role: string; tenantId: string } | null, fn: () => PromiseLike<T>) => runWithRequestContext({ user }, async () => await fn());

describe("whereIsScoped", () => {
  it.each([
    [{ tenantId: "t" }, true],
    [{ AND: [{ isActive: true }, { tenantId: "t" }] }, true],
    [{ student: { tenantId: "t" } }, true],
    [{ members: { some: { userId: "u" } } }, true],
    [{ userId: "u", isRead: false }, true],
    [{ id: { in: ["a", "b"] } }, true],
    [{ conversationId: "c" }, true],
    [{ OR: [{ tenantId: "t" }, { userId: "u" }] }, true],
    [{}, false],
    [undefined, false],
    [{ isActive: true }, false],
    [{ status: { in: ["PENDING"] } }, false],
    [{ createdAt: { gte: new Date() } }, false],
    [{ tenantId: undefined, role: "TEACHER" }, false],
    [{ OR: [{ tenantId: "t" }, { isActive: true }] }, false],
    [{ NOT: { tenantId: "t" } }, false],
    [{ userId: { not: "u" } }, false],
    [{ email: { contains: "a" } }, false],
  ])("%j → %s", (where, expected) => {
    expect(whereIsScoped(where)).toBe(expected);
  });
});

describe("tenant guard", () => {
  it("covers every model that has a tenantId column, and throws by default outside production", () => {
    for (const m of ["User", "Student", "Teacher", "Parent", "FeeRecord", "Result", "Message", "Attendance", "Homework", "Notification", "AuditLog"]) {
      expect(TENANT_SCOPED_MODELS.has(m)).toBe(true);
    }
    expect(TENANT_SCOPED_MODELS.has("Tenant")).toBe(false);
    const before = { g: process.env.TENANT_GUARD, n: process.env.NODE_ENV };
    try {
      delete process.env.TENANT_GUARD;
      expect(tenantGuardMode()).toBe("throw");
      process.env.NODE_ENV = "development";
      expect(tenantGuardMode()).toBe("throw");
      process.env.NODE_ENV = "production";
      expect(tenantGuardMode()).toBe("log");
    } finally {
      process.env.NODE_ENV = before.n;
      if (before.g === undefined) delete process.env.TENANT_GUARD;
      else process.env.TENANT_GUARD = before.g;
    }
  });

  it("a school user's unscoped findMany / updateMany / deleteMany throws before it reaches the database", async () => {
    const teacher = await createUser("TEACHER");
    const other = await createUser("TEACHER"); // another school
    const me = { id: teacher.id, role: "TEACHER", tenantId: teacher.tenantId };

    await expect(as(me, () => prisma.user.findMany({ where: { isActive: true } }))).rejects.toBeInstanceOf(TenantGuardError);
    await expect(as(me, () => prisma.user.findMany())).rejects.toThrow(/User\.findMany without a tenant scope/);
    await expect(as(me, () => prisma.user.updateMany({ where: { role: "TEACHER" }, data: { city: "PWNED" } }))).rejects.toBeInstanceOf(TenantGuardError);
    await expect(as(me, () => prisma.notification.deleteMany({}))).rejects.toBeInstanceOf(TenantGuardError);
    await expect(as(me, () => prisma.user.deleteMany({ where: { isActive: true } }))).rejects.toBeInstanceOf(TenantGuardError);
    // nothing happened to the other school
    const row = await prisma.user.findUniqueOrThrow({ where: { id: other.id } });
    expect([row.city, row.isDeleted]).toEqual([other.city, false]);

    // scoped queries pass
    const mine = await as(me, () => prisma.user.findMany({ where: { tenantId: me.tenantId } }));
    expect(mine.map((u) => u.id)).toEqual([teacher.id]);
    await expect(as(me, () => prisma.notification.findMany({ where: { userId: me.id } }))).resolves.toEqual([]);
    await expect(as(me, () => prisma.user.updateMany({ where: { tenantId: me.tenantId, id: me.id }, data: { city: "Lahore" } }))).resolves.toEqual({ count: 1 });
  });

  it("does not apply to platform staff, to background work, or inside a reviewed withoutTenantGuard block", async () => {
    const teacher = await createUser("TEACHER");
    const me = { id: teacher.id, role: "TEACHER", tenantId: teacher.tenantId };
    await expect(as({ id: "sa", role: "SUPER_ADMIN", tenantId: "sys" }, () => prisma.user.findMany({ where: { isActive: true }, take: 1 }))).resolves.toBeDefined();
    await expect(prisma.user.findMany({ where: { isActive: true }, take: 1 })).resolves.toBeDefined(); // no request context (cron, scripts)
    await expect(as(null, () => prisma.user.findMany({ where: { isActive: true }, take: 1 }))).resolves.toBeDefined(); // unauthenticated request (login)
    await expect(as(me, () => withoutTenantGuard(() => prisma.user.findMany({ where: { isActive: true }, take: 1 })))).resolves.toBeDefined();
    // … and the guard is back on afterwards
    await expect(as(me, () => prisma.user.findMany({ where: { isActive: true }, take: 1 }))).rejects.toBeInstanceOf(TenantGuardError);
  });

  it("production mode logs the violation (once per call site) and lets the query run", async () => {
    const teacher = await createUser("TEACHER");
    const me = { id: teacher.id, role: "TEACHER", tenantId: teacher.tenantId };
    const before = process.env.TENANT_GUARD;
    const spy = jest.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      process.env.TENANT_GUARD = "log";
      for (let i = 0; i < 3; i++) await expect(as(me, () => prisma.user.findMany({ where: { isVerified: true }, take: 1 }))).resolves.toBeDefined();
      const lines = spy.mock.calls.map((c) => String(c[0])).filter((l) => l.includes("TENANT_GUARD_VIOLATION"));
      expect(lines).toHaveLength(1);
      expect(JSON.parse(lines[0])).toMatchObject({ model: "User", action: "findMany", whereKeys: ["isVerified"] });
      process.env.TENANT_GUARD = "off";
      await expect(as(me, () => prisma.user.findMany({ where: { isVerified: true }, take: 1 }))).resolves.toBeDefined();
    } finally {
      spy.mockRestore();
      if (before === undefined) delete process.env.TENANT_GUARD;
      else process.env.TENANT_GUARD = before;
    }
  });

  it("is active inside real requests: after authMiddleware the caller is in the request context (GET, and POST with a body)", async () => {
    const s = await loginAs("TEACHER");
    const mini = express();
    mini.use(requestContextMiddleware);
    mini.use(express.json());
    mini.use(authMiddleware);
    mini.all("/who", async (_req, res) => {
      await prisma.tenant.findFirst({ select: { id: true } }); // cross an async boundary like a real handler
      res.json({ user: getRequestContext()?.user ?? null });
    });
    mini.all("/leak", async (_req, res, next) => {
      try {
        res.json(await prisma.user.findMany({ where: { isActive: true }, take: 1 }));
      } catch (e) {
        next(e);
      }
    });
    mini.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => res.status(500).json({ name: err.name }));
    const want = { id: s.user.id, role: "TEACHER", tenantId: s.user.tenantId };
    expect((await request(mini).get("/who").set(s.auth)).body.user).toEqual(want);
    expect((await request(mini).post("/who").set(s.auth).send({ some: "body", list: [1, 2, 3] })).body.user).toEqual(want);
    expect((await request(mini).post("/leak").set(s.auth).send({ a: 1 })).body).toEqual({ name: "TenantGuardError" });
    // and the real app mounts the same pieces: an ordinary school request works under the guard
    expect((await request(app).get("/api/v1/users/me").set(s.auth)).status).toBe(200);
  });
});
