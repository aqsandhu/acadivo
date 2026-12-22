import express from "express";
import jwt from "jsonwebtoken";
import { request, prisma, createUser, tokenFor } from "../helpers";
import { authMiddleware, authorize, tokenBlacklistKey } from "../../src/middleware/auth";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import { signToken } from "../../src/utils/jwt";
import { redis } from "../../src/config/redis";

function buildApp() {
  const app = express();
  app.get("/me", authMiddleware, (req, res) => res.json({ user: req.user }));
  app.get("/staff", authMiddleware, authorize("ADMIN", "PRINCIPAL"), (_req, res) => res.json({ ok: true }));
  app.get("/list", authMiddleware, authorize(["TEACHER"]), (_req, res) => res.json({ ok: true }));
  app.use(globalErrorHandler);
  return app;
}

describe("authMiddleware", () => {
  const app = buildApp();

  it("rejects a missing or malformed Authorization header", async () => {
    for (const header of [undefined, "Token abc", "Bearer "]) {
      const req = request(app).get("/me");
      if (header) req.set("Authorization", header);
      const res = await req;
      expect(res.status).toBe(401);
      expect(res.body.error.code).toBe("AUTH_NO_TOKEN");
    }
  });

  it("sets req.user = { id, userId, role, tenantId, uniqueId } with id === userId", async () => {
    const user = await createUser("TEACHER");
    const res = await request(app).get("/me").set("Authorization", `Bearer ${tokenFor(user)}`);
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: user.id, userId: user.id, role: "TEACHER", tenantId: user.tenantId, uniqueId: user.uniqueId });
  });

  it("rejects tampered, expired and wrong-secret tokens", async () => {
    const user = await createUser("TEACHER");
    const good = tokenFor(user);
    const tampered = good.slice(0, -3) + (good.endsWith("aaa") ? "bbb" : "aaa");
    expect((await request(app).get("/me").set("Authorization", `Bearer ${tampered}`)).body.error.code).toBe("INVALID_TOKEN");

    const expired = signToken({ userId: user.id, role: user.role, tenantId: user.tenantId, uniqueId: user.uniqueId, type: "access" }, { expiresIn: -10 });
    expect((await request(app).get("/me").set("Authorization", `Bearer ${expired}`)).body.error.code).toBe("TOKEN_EXPIRED");

    const forged = jwt.sign({ userId: user.id, role: "SUPER_ADMIN", type: "access" }, "another-secret");
    expect((await request(app).get("/me").set("Authorization", `Bearer ${forged}`)).status).toBe(401);
  });

  it("refresh, reset and 2FA-pending tokens can never be used as access tokens", async () => {
    const user = await createUser("TEACHER");
    const base = { userId: user.id, role: user.role, tenantId: user.tenantId, uniqueId: user.uniqueId };
    for (const token of [
      signToken({ ...base, type: "refresh" }),
      signToken({ ...base, type: "reset" }),
      jwt.sign({ ...base, type: "2fa" }, process.env.JWT_ACCESS_SECRET!),
      jwt.sign({ ...base, type: "access", twoFactorPending: true }, process.env.JWT_ACCESS_SECRET!),
      jwt.sign({ ...base, type: "access", purpose: "2fa" }, process.env.JWT_ACCESS_SECRET!),
    ]) {
      const res = await request(app).get("/me").set("Authorization", `Bearer ${token}`);
      expect(res.status).toBe(401);
    }
  });

  it("rejects deleted users, revoked tokens and tokens issued before a password change", async () => {
    const user = await createUser("TEACHER");
    const token = tokenFor(user);

    await redis.setex(tokenBlacklistKey(token), 60, "1");
    expect((await request(app).get("/me").set("Authorization", `Bearer ${token}`)).body.error.code).toBe("AUTH_TOKEN_REVOKED");
    await redis.del(tokenBlacklistKey(token));

    await prisma.user.update({ where: { id: user.id }, data: { passwordChangedAt: new Date(Date.now() + 60000) } });
    expect((await request(app).get("/me").set("Authorization", `Bearer ${token}`)).body.error.code).toBe("AUTH_PASSWORD_CHANGED");
    await prisma.user.update({ where: { id: user.id }, data: { passwordChangedAt: null } });
    expect((await request(app).get("/me").set("Authorization", `Bearer ${token}`)).status).toBe(200);

    await prisma.user.delete({ where: { id: user.id } }); // soft delete
    expect((await request(app).get("/me").set("Authorization", `Bearer ${token}`)).body.error.code).toBe("AUTH_USER_INVALID");
  });

  it("uses the role stored in the database even if the token claims another", async () => {
    const student = await createUser("STUDENT");
    const lying = signToken({ userId: student.id, role: "ADMIN", tenantId: student.tenantId, uniqueId: student.uniqueId, type: "access" });
    const res = await request(app).get("/staff").set("Authorization", `Bearer ${lying}`);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("RBAC_FORBIDDEN");
  });
});

describe("authorize", () => {
  const app = buildApp();

  it("allows listed roles (varargs or array) and forbids the rest", async () => {
    const admin = await createUser("ADMIN");
    const teacher = await createUser("TEACHER");
    expect((await request(app).get("/staff").set("Authorization", `Bearer ${tokenFor(admin)}`)).status).toBe(200);
    expect((await request(app).get("/staff").set("Authorization", `Bearer ${tokenFor(teacher)}`)).status).toBe(403);
    expect((await request(app).get("/list").set("Authorization", `Bearer ${tokenFor(teacher)}`)).status).toBe(200);
    expect((await request(app).get("/list").set("Authorization", `Bearer ${tokenFor(admin)}`)).status).toBe(403);
  });

  it("answers 401 when used without authentication", async () => {
    const bare = express();
    bare.get("/x", authorize("ADMIN"), (_req, res) => res.json({ ok: true }));
    bare.use(globalErrorHandler);
    const res = await request(bare).get("/x");
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("AUTH_REQUIRED");
  });
});
