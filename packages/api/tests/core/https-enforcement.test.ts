import express from "express";
import request from "supertest";
import { env } from "../../src/config/env";
import { enforceHTTPS } from "../../src/middleware/httpsEnforcement";

describe("HTTPS enforcement in production", () => {
  const before = env.NODE_ENV;
  beforeAll(() => void ((env as { NODE_ENV: string }).NODE_ENV = "production"));
  afterAll(() => void ((env as { NODE_ENV: string }).NODE_ENV = before));

  const app = express();
  app.use(enforceHTTPS);
  app.use((_req, res) => void res.json({ ok: true }));

  it("answers requests that came to the proxy over HTTPS, with HSTS", async () => {
    const r = await request(app).post("/api/v1/auth/login").set("X-Forwarded-Proto", "https");
    expect(r.status).toBe(200);
    expect(r.headers["strict-transport-security"]).toMatch(/max-age=/);
  });

  it("refuses writes and redirects reads over plain HTTP", async () => {
    const post = await request(app).post("/api/v1/auth/login");
    expect([post.status, post.body.error.code]).toEqual([403, "HTTPS_REQUIRED"]);
    const get = await request(app).get("/api/v1/users/me").set("Host", "acadivo.pk");
    expect([get.status, get.headers.location]).toEqual([301, "https://acadivo.pk/api/v1/users/me"]);
  });

  it("lets health probes and Prometheus in over plain HTTP, and nothing that only looks like them", async () => {
    for (const path of ["/health", "/api/v1/health/live", "/api/v1/metrics"]) expect((await request(app).get(path)).status).toBe(200);
    expect((await request(app).get("/api/v1/metricsx").set("Host", "acadivo.pk")).status).toBe(301);
  });
});
