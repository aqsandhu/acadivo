import "../setup/env";
import express from "express";
import request from "supertest";
import { createLimiter, generalLimiter } from "../../src/middleware/rateLimiter";

describe("rate limiters", () => {
  it("answers 429 in the standard error envelope once the limit is exceeded", async () => {
    const app = express();
    app.use(createLimiter({ max: 3, windowMs: 60000, code: "RATE_LIMITED", message: "Too many requests.", enabledInTest: true }));
    app.get("/", (_req, res) => res.json({ ok: true }));

    for (let i = 0; i < 3; i++) expect((await request(app).get("/")).status).toBe(200);
    const res = await request(app).get("/");
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ success: false, message: "Too many requests.", error: { code: "RATE_LIMITED", details: { limit: 3, windowSeconds: 60 } } });
    expect(res.headers["ratelimit-limit"]).toBe("3");
    expect(res.headers["retry-after"]).toBeDefined();
  });

  it("can ignore successful requests (login limiter behaviour)", async () => {
    const app = express();
    app.use(createLimiter({ max: 2, windowMs: 60000, code: "LOGIN_RATE_LIMITED", message: "Too many failed logins.", skipSuccessfulRequests: true, enabledInTest: true }));
    app.get("/ok", (_req, res) => res.json({ ok: true }));
    app.get("/fail", (_req, res) => res.status(401).json({ ok: false }));

    for (let i = 0; i < 5; i++) expect((await request(app).get("/ok")).status).toBe(200);
    expect((await request(app).get("/fail")).status).toBe(401);
    expect((await request(app).get("/fail")).status).toBe(401);
    expect((await request(app).get("/fail")).status).toBe(429);
  });

  it("the built-in limiters are inactive under NODE_ENV=test", async () => {
    const app = express();
    app.use(generalLimiter);
    app.get("/", (_req, res) => res.json({ ok: true }));
    const results = await Promise.all(Array.from({ length: 30 }, () => request(app).get("/")));
    expect(results.every((r) => r.status === 200)).toBe(true);
  });
});
