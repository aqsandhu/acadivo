import express from "express";
import { request, createUser, createTenant, tokenFor } from "../helpers";
import { authMiddleware } from "../../src/middleware/auth";
import { requireRole, requireAdmin, requireSuperAdmin } from "../../src/middleware/rbac";
import { tenantGuard } from "../../src/middleware/tenantGuard";
import { globalErrorHandler } from "../../src/middleware/errorHandler";

const app = express();
app.use(express.json());
app.get("/teachers-only", authMiddleware, requireRole("TEACHER"), (_req, res) => res.json({ ok: true }));
app.get("/admin", authMiddleware, requireAdmin, (_req, res) => res.json({ ok: true }));
app.get("/platform", authMiddleware, requireSuperAdmin, (_req, res) => res.json({ ok: true }));
app.all("/tenant/:tenantId?", authMiddleware, tenantGuard(), (req, res) => res.json({ tenantId: req.resolvedTenantId }));
app.use(globalErrorHandler);

const as = (u: any) => ({ Authorization: `Bearer ${tokenFor(u)}` });

describe("rbac guards", () => {
  it("requireRole / requireAdmin / requireSuperAdmin", async () => {
    const teacher = await createUser("TEACHER");
    const admin = await createUser("ADMIN");
    const sa = await createUser("SUPER_ADMIN");

    expect((await request(app).get("/teachers-only").set(as(teacher))).status).toBe(200);
    const denied = await request(app).get("/teachers-only").set(as(admin));
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("RBAC_FORBIDDEN");

    expect((await request(app).get("/admin").set(as(admin))).status).toBe(200);
    expect((await request(app).get("/admin").set(as(sa))).status).toBe(200);
    expect((await request(app).get("/admin").set(as(teacher))).status).toBe(403);

    expect((await request(app).get("/platform").set(as(sa))).status).toBe(200);
    expect((await request(app).get("/platform").set(as(admin))).status).toBe(403);
  });
});

describe("tenantGuard", () => {
  it("resolves the caller's own tenant and blocks every way of naming another tenant", async () => {
    const admin = await createUser("ADMIN");
    const other = await createTenant();

    const own = await request(app).get("/tenant").set(as(admin));
    expect(own.body.tenantId).toBe(admin.tenantId);
    expect((await request(app).get(`/tenant/${admin.tenantId}`).set(as(admin))).status).toBe(200);

    const attempts = [
      request(app).get(`/tenant/${other.id}`).set(as(admin)),
      request(app).get(`/tenant?tenantId=${other.id}`).set(as(admin)),
      request(app).get("/tenant").set(as(admin)).set("x-tenant-id", other.id),
      request(app).post("/tenant").set(as(admin)).send({ tenantId: other.id }),
    ];
    for (const attempt of attempts) {
      const res = await attempt;
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("TENANT_MISMATCH");
    }
  });

  it("lets a super admin work in any tenant", async () => {
    const sa = await createUser("SUPER_ADMIN");
    const school = await createTenant();
    const res = await request(app).get(`/tenant?tenantId=${school.id}`).set(as(sa));
    expect(res.status).toBe(200);
    expect(res.body.tenantId).toBe(school.id);
    expect((await request(app).get("/tenant").set(as(sa))).body.tenantId).toBe(sa.tenantId);
  });
});
