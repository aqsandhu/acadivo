import { app, request } from "../helpers";

describe("health", () => {
  it("GET /api/v1/health → 200 with database and redis status", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data.service).toBe("acadivo-api");
    expect(res.body.data.checks.database.status).toBe("up");
    expect(typeof res.body.data.checks.database.latencyMs).toBe("number");
    // Redis is optional: disabled in tests, the API stays healthy on the in-memory fallback.
    expect(["up", "down", "disabled"]).toContain(res.body.data.checks.redis.status);
    expect(["ok", "degraded"]).toContain(res.body.status);
  });

  it("GET /api/v1/health/live, /db and /redis respond", async () => {
    expect((await request(app).get("/api/v1/health/live")).status).toBe(200);
    const db = await request(app).get("/api/v1/health/db");
    expect(db.status).toBe(200);
    expect(db.body.data.connected).toBe(true);
    const redis = await request(app).get("/api/v1/health/redis");
    expect(redis.status).toBe(200);
    expect(redis.body.data.service).toBe("redis");
  });

  it("GET /api/v1/health/deep (and ?deep=true) adds migrations, storage and providers", async () => {
    const res = await request(app).get("/api/v1/health/deep");
    expect(res.status).toBe(200);
    expect(res.body.data.checks.database.status).toBe("up");
    expect(["up", "unknown"]).toContain(res.body.data.checks.migrations.status);
    expect(res.body.data.checks.storage).toMatchObject({ driver: "local", uploads: "up", reports: "up" });
    expect(res.body.data.providers).toMatchObject({ sms: expect.any(String), email: expect.any(String), push: expect.any(String), storage: "local" });
    expect(res.body.data.jobs.timezone).toBe("Asia/Karachi");
    const alias = await request(app).get("/api/v1/health?deep=true");
    expect(alias.body.data.checks.storage).toBeDefined();
    // The shallow readiness check stays small
    const shallow = await request(app).get("/api/v1/health");
    expect(shallow.body.data.checks.storage).toBeUndefined();
    expect(shallow.body.data.providers).toBeUndefined();
  });

  it("GET /health (legacy liveness) and / respond without auth", async () => {
    expect((await request(app).get("/health")).body.status).toBe("ok");
    expect((await request(app).get("/")).body.success).toBe(true);
  });

  it("unknown endpoints return the standard error envelope", async () => {
    const res = await request(app).get("/api/v1/does-not-exist");
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, message: expect.stringContaining("Endpoint not found"), error: { code: "ENDPOINT_NOT_FOUND" } });
  });

  it("sets security headers and hides the framework", async () => {
    const res = await request(app).get("/api/v1/health");
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
  });
});
