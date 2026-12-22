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

describe("credential rate limits (per account + IP)", () => {
  const { credentialIdentifier, credentialLimiters, otpLimiters, loginLimiter, otpLimiter, generalLimiter: general } = jest.requireActual("../../src/middleware/rateLimiter");

  it("counts failures per account + IP, so one shared carrier IP does not lock out other accounts", async () => {
    const app = express();
    app.use(express.json());
    app.post(
      "/login",
      createLimiter({ max: 2, windowMs: 60000, keyBy: "ip+identifier", code: "LOGIN_RATE_LIMITED", message: "Too many.", skipSuccessfulRequests: true, enabledInTest: true }),
      (_req, res) => res.status(401).json({ ok: false })
    );
    const attempt = (identifier: string) => request(app).post("/login").send({ identifier, password: "x" });
    expect((await attempt("STD-LHR001-0001")).status).toBe(401);
    expect((await attempt("std-lhr001-0001 ")).status).toBe(401); // same account, normalised
    expect((await attempt("STD-LHR001-0001")).status).toBe(429);
    // Same IP, another account → its own budget
    expect((await attempt("STD-LHR001-0002")).status).toBe(401);
  });

  it("normalises identifiers (case, spaces, phone formats) and hashes them", () => {
    const id = (body: object) => credentialIdentifier({ body } as any);
    expect(id({ identifier: "STD-LHR001-0001" })).toBe(id({ uniqueId: " std-lhr001-0001" }));
    expect(id({ phone: "+92 300 1234567" })).toBe(id({ identifier: "0300-1234567" }));
    expect(id({ identifier: "923001234567" })).toBe(id({ phone: "03001234567" }));
    expect(id({ identifier: "a@b.pk" })).not.toBe(id({ identifier: "c@b.pk" }));
    expect(id({ identifier: "a@b.pk" })).toMatch(/^[0-9a-f]{32}$/);
    expect(id({})).toBe("");
  });

  it("strict limiters sit only on credential routes; /me, /refresh and /sessions use the general limiter", () => {
    const authRouter = jest.requireActual("../../src/modules/auth/auth.routes").default;
    const handlersOf = (method: string, path: string) => {
      const layer = authRouter.stack.find((l: any) => l.route?.path === path && l.route.methods[method]);
      if (!layer) throw new Error(`no route ${method} ${path}`);
      return layer.route.stack.map((s: any) => s.handle);
    };
    for (const p of ["/login", "/2fa/verify", "/first-login/set-password", "/reset-password"]) {
      const hs = handlersOf("post", p);
      for (const l of credentialLimiters) expect(hs).toContain(l);
      expect(hs).toContain(loginLimiter);
    }
    for (const p of ["/first-login/request-otp", "/forgot-password"]) {
      const hs = handlersOf("post", p);
      for (const l of otpLimiters) expect(hs).toContain(l);
      expect(hs).toContain(otpLimiter);
    }
    for (const [m, p] of [["get", "/me"], ["post", "/refresh"], ["get", "/sessions"], ["post", "/logout"]]) {
      const hs = handlersOf(m, p);
      for (const l of [...credentialLimiters, ...otpLimiters]) expect(hs).not.toContain(l);
    }
    expect(general).toBeDefined();
  });
});
