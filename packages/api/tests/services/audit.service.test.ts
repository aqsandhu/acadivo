import { app, request, prisma, loginAs, createTenant } from "../helpers";
import { trailSkips } from "../../src/middleware/auditLog";
import { createAuditLog, getAuditLogs, normalizeAuditAction, recordAudit, redactForAudit } from "../../src/services/audit.service";

const settle = () => new Promise((r) => setTimeout(r, 150));

describe("audit service", () => {
  it("maps free-form action labels onto the AuditAction enum", () => {
    expect(normalizeAuditAction("CREATE_TEACHER")).toBe("CREATE");
    expect(normalizeAuditAction("user deactivated")).toBe("SUSPEND");
    expect(normalizeAuditAction("DELETE")).toBe("DELETE");
    expect(normalizeAuditAction("LOGIN_FAILED")).toBe("LOGIN");
    expect(normalizeAuditAction("export-students")).toBe("EXPORT");
    expect(normalizeAuditAction("whatever")).toBe("UPDATE");
  });

  it("redacts secrets and truncates long values", () => {
    const out = redactForAudit({ name: "Ali", password: "p@ss", nested: { refreshToken: "abc", cnic: "35202-1234567-1", note: "x".repeat(600) } }) as any;
    expect(out).toMatchObject({ name: "Ali", password: "[redacted]", nested: { refreshToken: "[redacted]", cnic: "[redacted]" } });
    expect(out.nested.note.length).toBe(501);
  });

  it("stores entries (legacy signature) and keeps the original label", async () => {
    const tenant = await createTenant();
    const row = await createAuditLog(prisma, { tenantId: tenant.id, action: "CREATE_STUDENT", entityType: "Student", entityId: "s1", newValues: { rollNumber: "12", password: "secret" } });
    expect(row).toMatchObject({ action: "CREATE", entityType: "Student", entityId: "s1", severity: "MEDIUM" });
    expect(row.newValues).toEqual({ rollNumber: "12", password: "[redacted]", _action: "CREATE_STUDENT" });

    await recordAudit({ tenantId: tenant.id, action: "DELETE", entityType: "Class" });
    await recordAudit({ tenantId: "does-not-exist", action: "DELETE", entityType: "Class" }); // must not throw

    const { logs, total } = await getAuditLogs(prisma, tenant.id, { limit: 10 });
    expect(total).toBe(2);
    expect(logs.find((l) => l.action === "DELETE")).toMatchObject({ severity: "HIGH", entityId: "-" });
    expect((await getAuditLogs(prisma, tenant.id, { action: "CREATE" })).total).toBe(1);
  });
});

describe("audit trail middleware", () => {
  it("records successful state-changing requests with a redacted body, not reads or failures", async () => {
    const s = await loginAs("TEACHER");
    await request(app).get("/api/v1/users/me").set(s.auth);
    await request(app).patch("/api/v1/users/me").set(s.auth).send({ role: "ADMIN" }); // 400
    await request(app).patch("/api/v1/users/me").set(s.auth).send({ city: "Multan" }); // 200
    await settle();

    const logs = await prisma.auditLog.findMany({ where: { userId: s.user.id } });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ tenantId: s.tenant.id, action: "UPDATE", entityType: "users/me" });
    expect(logs[0].newValues).toMatchObject({ method: "PATCH", path: "/api/v1/users/me", statusCode: 200, body: { city: "Multan" } });
  });

  it("skips chatty notification endpoints", async () => {
    const s = await loginAs("PARENT");
    await request(app).patch("/api/v1/notifications/read-all").set(s.auth);
    await settle();
    expect(await prisma.auditLog.count({ where: { userId: s.user.id } })).toBe(0);
  });

  it("writes one row for one deed: no echo of a change the service recorded itself, nothing for previews and ad views", async () => {
    const owner = await loginAs("SUPER_ADMIN");
    const school = await createTenant();
    const sa = "/api/v1/super-admin";
    expect((await request(app).post(`${sa}/announcements/preview`).set(owner.auth).send({ filters: {} })).status).toBe(200);
    expect((await request(app).patch(`${sa}/schools/${school.id}/status`).set(owner.auth).send({ status: "SUSPENDED", reason: "test", notify: false })).status).toBe(200);
    await settle();

    const logs = await prisma.auditLog.findMany({ where: { userId: owner.user.id } });
    expect(logs.map((l) => [l.action, l.entityType])).toEqual([["SUSPEND", "Tenant"]]);
    expect(logs[0]).toMatchObject({ tenantId: school.id, severity: "HIGH", newValues: { status: "SUSPENDED" } });

    expect(["/api/v1/advertisement/abc/impression", "/api/v1/super-admin/advertisements/audience-preview", "/api/v1/advertisement/abc/click", "/api/v1/users/me/preferences"].map(trailSkips)).toEqual([true, true, true, true]);
    expect(["/api/v1/super-admin/schools", "/api/v1/super-admin/advertisements", "/api/v1/users/me"].map(trailSkips)).toEqual([false, false, false]);
  });
});
