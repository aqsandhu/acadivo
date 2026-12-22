import express from "express";
import { z } from "zod";
import Joi from "joi";
import { body } from "express-validator";
import { app, request, prisma, loginAs, createUser } from "../helpers";
import { encrypt, decrypt, isEncrypted, encryptNullable, decryptNullable, blindIndex, maskSensitive } from "../../src/utils/crypto";
import { sanitizeString, sanitizeValue } from "../../src/middleware/sanitize";
import { validate, validateBody, validateRequest } from "../../src/middleware/validate";
import * as legacyA from "../../src/middleware/validateRequest";
import * as legacyB from "../../src/middleware/requestValidator";
import { globalErrorHandler, normalizeError } from "../../src/middleware/errorHandler";
import { ApiError } from "../../src/utils/ApiError";
import { ApiResponse } from "../../src/utils/ApiResponse";
import { redis, redisHealth } from "../../src/config/redis";
import { corsOptions } from "../../src/app";
import { prisma as client, SOFT_DELETE_MODELS } from "../../src/lib/prisma";

describe("field encryption (AES-256-GCM)", () => {
  it("round-trips, uses a fresh IV each time and detects tampering", () => {
    const a = encrypt("35202-1234567-1");
    const b = encrypt("35202-1234567-1");
    expect(a).not.toBe(b);
    expect(a.startsWith("enc:v1:")).toBe(true);
    expect(a).not.toContain("35202");
    expect(decrypt(a)).toBe("35202-1234567-1");
    expect(decrypt(b)).toBe("35202-1234567-1");
    expect(isEncrypted(a)).toBe(true);

    const parts = a.split(":");
    const data = Buffer.from(parts[4], "base64");
    data[0] ^= 0xff;
    parts[4] = data.toString("base64");
    expect(() => decrypt(parts.join(":"))).toThrow();
  });

  it("handles Urdu text, legacy plaintext and optional values", () => {
    expect(decrypt(encrypt("محمد علی"))).toBe("محمد علی");
    expect(decrypt("plain-legacy-value")).toBe("plain-legacy-value");
    const once = encrypt("x");
    expect(encrypt(once)).toBe(once); // never double-encrypts
    expect(encryptNullable("")).toBeNull();
    expect(encryptNullable(null)).toBeNull();
    expect(decryptNullable(encryptNullable("secret"))).toBe("secret");
    expect(decryptNullable("enc:v1:broken")).toBeNull();
    expect(blindIndex(" ABC ")).toBe(blindIndex("abc"));
    expect(blindIndex("abc")).not.toBe(blindIndex("abd"));
    expect(maskSensitive("35202-1234567-1")).toBe("***********67-1");
  });
});

describe("sanitize", () => {
  it("removes markup and script URLs but keeps ordinary text", () => {
    expect(sanitizeString('<script>alert(1)</script>Hello <b>World</b>')).toBe("Hello World");
    expect(sanitizeString('<img src=x onerror=alert(1)>')).toBe("");
    expect(sanitizeString("javascript:alert(1)")).toBe("alert(1)");
    expect(sanitizeString("Marks: 5 < 10 and 10 > 5; data: ok")).toBe("Marks: 5 < 10 and 10 > 5; data: ok");
    expect(sanitizeString("اردو متن — Fee Rs. 5,000")).toBe("اردو متن — Fee Rs. 5,000");
  });

  it("leaves passwords untouched and drops prototype-pollution keys", () => {
    const out = sanitizeValue(JSON.parse('{"password":"<P@ss>w0rd","name":"<i>Ali</i>","__proto__":{"admin":true},"list":["<b>x</b>",2]}')) as any;
    expect(out.password).toBe("<P@ss>w0rd");
    expect(out.name).toBe("Ali");
    expect(out.list).toEqual(["x", 2]);
    expect(({} as any).admin).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(out, "__proto__")).toBe(false);
  });
});

describe("validation — one implementation for Zod, Joi and express-validator", () => {
  const api = express();
  api.use(express.json());
  const ok = (req: express.Request, res: express.Response) => res.json({ body: req.body });
  api.post("/zod", validate(z.object({ name: z.string().min(2), age: z.coerce.number().int().min(3) })), ok);
  api.post("/joi", validate(Joi.object({ name: Joi.string().min(2).required(), age: Joi.number().min(3).required() })), ok);
  api.post("/chain", validate([body("name").isLength({ min: 2 }).withMessage("Name too short"), body("age").isInt({ min: 3 }).withMessage("Too young")]), ok);
  api.post("/legacy", body("name").isLength({ min: 2 }).withMessage("Name too short"), validateRequest, ok);
  api.use(globalErrorHandler);

  it.each(["/zod", "/joi", "/chain"])("%s → 400 with per-field details", async (path) => {
    const res = await request(api).post(path).send({ name: "A", age: 1 });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.message).toBe("Validation failed");
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
    expect(Object.keys(res.body.error.details).sort()).toEqual(["age", "name"]);
    expect((await request(api).post(path).send({ name: "Ali", age: 7 })).status).toBe(200);
  });

  it("legacy `chains, validateRequest` pattern reports details too", async () => {
    const res = await request(api).post("/legacy").send({ name: "A" });
    expect(res.status).toBe(400);
    expect(res.body.error.details).toEqual({ name: ["Name too short"] });
  });

  it("the old validator modules re-export the same functions", () => {
    expect(legacyA.validateBody).toBe(validateBody);
    expect(legacyA.validateRequest).toBe(validateRequest);
    expect(legacyB.validateBodyZod).toBe(validateBody);
    expect(legacyA.validate).toBe(validate);
  });
});

describe("error handler", () => {
  const api = express();
  api.get("/api-error", () => { throw new ApiError("Nope", 409, true, "CONFLICT", { field: ["taken"] }); });
  api.get("/boom", () => { throw new Error("secret internal detail at /srv/app/db.ts:42"); });
  api.get("/async", async (_req, _res, next) => next(ApiError.notFound("Missing")));
  api.get("/helper", (_req, res) => ApiResponse.error(res, "Bad thing", 422, { a: 1 }));
  api.use(globalErrorHandler);

  it("returns { success:false, message, error:{ code, details } }", async () => {
    const res = await request(api).get("/api-error");
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ success: false, message: "Nope", error: { code: "CONFLICT", details: { field: ["taken"] } } });
    expect((await request(api).get("/async")).body).toEqual({ success: false, message: "Missing", error: { code: "NOT_FOUND" } });
    expect((await request(api).get("/helper")).body).toEqual({ success: false, message: "Bad thing", error: { code: "UNPROCESSABLE", details: { a: 1 } } });
  });

  it("never leaks internals or stack traces for unexpected errors", async () => {
    const res = await request(api).get("/boom");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, message: "Internal Server Error", error: { code: "INTERNAL_ERROR" } });
    const prev = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const prod = await request(api).get("/boom");
    process.env.NODE_ENV = prev;
    expect(JSON.stringify(prod.body)).not.toMatch(/secret|stack|db\.ts/);
  });

  it("translates database and parser errors", async () => {
    const user = await createUser("TEACHER");
    const dup = await prisma.user.create({ data: { uniqueId: user.uniqueId, tenantId: user.tenantId, role: "TEACHER", firstName: "x", lastName: "y", phone: "1", passwordHash: "h" } }).catch((e) => e);
    expect(normalizeError(dup)).toMatchObject({ status: 409, code: "DUPLICATE" });
    const missing = await prisma.user.update({ where: { id: "00000000-0000-0000-0000-000000000000" }, data: { city: "x" } }).catch((e) => e);
    expect(normalizeError(missing)).toMatchObject({ status: 404, code: "NOT_FOUND" });
    expect(normalizeError(z.object({ a: z.string() }).safeParse({}).error)).toMatchObject({ status: 400, code: "VALIDATION_ERROR", details: { a: ["Required"] } });

    const badJson = await request(app).post("/api/v1/auth/login").set("Content-Type", "application/json").send("{oops");
    expect(badJson.status).toBe(400);
    expect(badJson.body.error.code).toBe("INVALID_JSON");
    const huge = await request(app).post("/api/v1/auth/login").send({ blob: "x".repeat(1100000) });
    expect(huge.status).toBe(413);
  });
});

describe("CORS from env", () => {
  const check = (origin: string | undefined) =>
    new Promise<boolean>((resolve) => (corsOptions().origin as Function)(origin, (_e: unknown, allowed: boolean) => resolve(allowed)));

  it("allows WEB_URL, extra CORS_ORIGINS and origin-less clients; refuses unknown sites in production", async () => {
    expect(await check(undefined)).toBe(true); // mobile app / curl
    expect(await check(process.env.WEB_URL || "http://localhost:3000")).toBe(true);
    const res = await request(app).options("/api/v1/health").set("Origin", "https://evil.example").set("Access-Control-Request-Method", "GET");
    expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    const good = await request(app).get("/api/v1/health").set("Origin", process.env.WEB_URL || "http://localhost:3000");
    expect(good.headers["access-control-allow-origin"]).toBe(process.env.WEB_URL || "http://localhost:3000");
    expect(good.headers["access-control-allow-credentials"]).toBe("true");
  });
});

describe("redis facade (optional Redis)", () => {
  it("works on the in-memory fallback when Redis is not available", async () => {
    expect((await redisHealth()).status).toBe("disabled");
    const key = `t:${Date.now()}`;
    expect(await redis.set(key, "1", "EX", 60, "NX")).toBe("OK");
    expect(await redis.set(key, "2", "EX", 60, "NX")).toBeNull();
    expect(await redis.get(key)).toBe("1");
    expect(await redis.incr(`${key}:n`)).toBe(1);
    expect(await redis.incr(`${key}:n`)).toBe(2);
    expect(await redis.ttl(key)).toBeGreaterThan(50);
    await redis.setex(`${key}:short`, 1, "x");
    expect(await redis.exists(key, `${key}:short`, "missing")).toBe(2);
    expect(await redis.keys(`${key}*`)).toHaveLength(3);
    expect(await redis.del(key, `${key}:n`)).toBe(2);
    expect(await redis.get(key)).toBeNull();
    expect(await redis.ping()).toBe("PONG");
    await new Promise((r) => setTimeout(r, 1100));
    expect(await redis.get(`${key}:short`)).toBeNull(); // expired
  });
});

describe("soft delete", () => {
  it("delete() hides the row from reads but keeps it in the database", async () => {
    expect(SOFT_DELETE_MODELS.has("User")).toBe(true);
    const user = await createUser("TEACHER");
    await client.user.delete({ where: { id: user.id } });
    expect(await client.user.findUnique({ where: { id: user.id } })).toBeNull();
    expect(await client.user.count({ where: { id: user.id } })).toBe(0);
    const raw = await client.user.findFirst({ where: { id: user.id, isDeleted: true } });
    expect(raw).toMatchObject({ isDeleted: true, isActive: false });
    expect(raw!.deletedAt).toBeInstanceOf(Date);
  });

  it("inactive (not deleted) rows stay visible; non-soft models are really deleted", async () => {
    const user = await createUser("TEACHER", { isActive: false });
    expect(await client.user.findUnique({ where: { id: user.id } })).not.toBeNull();
    const n = await client.notification.create({ data: { tenantId: user.tenantId, userId: user.id, title: "t", body: "b", type: "MESSAGE" } });
    await client.notification.delete({ where: { id: n.id } });
    expect(await client.$queryRaw`SELECT id FROM "Notification" WHERE id = ${n.id}`).toEqual([]);
  });
});

describe("students cannot reach administration areas", () => {
  it("a student is refused by /school-admin and /principal (the old security hole)", async () => {
    const student = await loginAs("STUDENT");
    for (const path of ["/api/v1/school-admin/teachers", "/api/v1/school-admin/students", "/api/v1/principal/dashboard", "/api/v1/super-admin/schools"]) {
      const res = await request(app).get(path).set(student.auth);
      expect([path, res.status]).toEqual([path, 403]);
      expect(res.body.error.code).toBe("RBAC_FORBIDDEN");
    }
    const post = await request(app).post("/api/v1/school-admin/teachers").set(student.auth).send({ firstName: "Hacker" });
    expect(post.status).toBe(403);
  });
});
