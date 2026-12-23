/**
 * scripts/bootstrap-owner.ts — the production-safe way to create the first owner (SA-0001) —
 * and the demo seed's production guard (prisma/seed.ts → assertSeedAllowed).
 *
 * Other suites share the test database and may already have an owner: this suite demotes any
 * existing owner for its duration and restores it afterwards.
 */
import { buildApp, disconnect, lastOtpFor, prisma } from "../identity/fixtures";
import request from "supertest";
import bcrypt from "bcryptjs";
import { bootstrapOwner, BootstrapError, generateTemporaryPassword, parseArgs } from "../../scripts/bootstrap-owner";
import { assertSeedAllowed } from "../../prisma/seed";

const app = buildApp();
const phoneN = () => `03${String(Math.floor(100000000 + Math.random() * 899999999))}`;

describe("bootstrap-owner", () => {
  let demoted: string[] = [];
  const created: string[] = [];

  beforeAll(async () => {
    const owners = await prisma.superAdminProfile.findMany({ where: { isOwner: true }, select: { userId: true } });
    demoted = owners.map((o) => o.userId);
    if (demoted.length) await prisma.superAdminProfile.updateMany({ where: { userId: { in: demoted } }, data: { isOwner: false } });
  });

  afterAll(async () => {
    if (created.length) {
      await prisma.superAdminProfile.deleteMany({ where: { userId: { in: created } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: created } } });
      await prisma.otpCode.deleteMany({ where: { userId: { in: created } } }).catch(() => undefined);
      await prisma.tenant.updateMany({ where: { createdBy: { in: created } }, data: { createdBy: null } });
      await prisma.user.deleteMany({ where: { id: { in: created } } });
    }
    if (demoted.length) await prisma.superAdminProfile.updateMany({ where: { userId: { in: demoted } }, data: { isOwner: true } });
    await disconnect();
  });

  const removeOwner = async (userId: string) => {
    await prisma.superAdminProfile.update({ where: { userId }, data: { isOwner: false } });
  };

  it("validates input and changes nothing on a dry run", async () => {
    await expect(bootstrapOwner(prisma, { firstName: "", lastName: "Qadir", phone: phoneN() })).rejects.toBeInstanceOf(BootstrapError);
    await expect(bootstrapOwner(prisma, { firstName: "Abdul", lastName: "Qadir", phone: "12345" })).rejects.toThrow(/Pakistani mobile/);
    await expect(bootstrapOwner(prisma, { firstName: "Abdul", lastName: "Qadir", phone: phoneN(), email: "not-an-email" })).rejects.toThrow(/email/);
    const before = await prisma.user.count({ where: { role: "SUPER_ADMIN" } });
    const dry = await bootstrapOwner(prisma, { firstName: "Abdul", lastName: "Qadir", phone: phoneN(), dryRun: true });
    expect(dry.status).toBe("dry-run");
    expect(await prisma.user.count({ where: { role: "SUPER_ADMIN" } })).toBe(before);
  });

  it("SMS mode: creates the owner with no password; the website's first login sets it", async () => {
    const phone = phoneN();
    const res = await bootstrapOwner(prisma, { firstName: "Abdul", lastName: "Qadir", phone, email: `owner.${Date.now()}@acadivo.test` });
    expect(res.status).toBe("created");
    if (res.status !== "created") return;
    created.push(res.userId!);
    expect(res.uniqueId).toMatch(/^SA-\d{4,}$/);
    expect(res.temporaryPassword).toBeNull();
    expect(res.mode).toBe("SMS_FIRST_LOGIN");

    const u = await prisma.user.findUniqueOrThrow({ where: { id: res.userId! }, include: { superAdminProfile: true, tenant: true } });
    expect(u).toMatchObject({ role: "SUPER_ADMIN", passwordHash: "!", passwordSetupRequired: true, mustChangePassword: false, isActive: true, phone: `+92${phone.slice(1)}` });
    expect(u.superAdminProfile?.isOwner).toBe(true);
    expect(u.tenant.code).toBe("SYSTEM");
    const audit = await prisma.auditLog.findFirst({ where: { entityId: u.id, entityType: "SuperAdmin" } });
    expect(audit?.severity).toBe("CRITICAL");
    expect((audit?.newValues as any).via).toBe("BOOTSTRAP_OWNER");

    // a password login is impossible; the first-login SMS flow works
    expect((await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: "Anything123" })).status).toBe(401);
    expect((await request(app).post("/api/v1/auth/first-login/request-otp").send({ identifier: u.uniqueId })).status).toBe(200);
    const code = lastOtpFor(u.phone);
    expect(code).toMatch(/^\d{6}$/);
    const set = await request(app).post("/api/v1/auth/first-login/set-password").send({ identifier: u.uniqueId, code, newPassword: "OwnerPass2026" });
    expect(set.status).toBe(200);
    expect(set.body.data.user.role).toBe("SUPER_ADMIN");

    // running it again is safe: same owner → "exists"; a different person → refused
    const again = await bootstrapOwner(prisma, { firstName: "Abdul", lastName: "Qadir", phone });
    expect(again).toMatchObject({ status: "exists", uniqueId: u.uniqueId, sameOwner: true });
    const other = await bootstrapOwner(prisma, { firstName: "Someone", lastName: "Else", phone: phoneN(), tempPassword: true });
    expect(other).toMatchObject({ status: "exists", sameOwner: false });
    expect(await prisma.superAdminProfile.count({ where: { isOwner: true } })).toBe(1);
    await removeOwner(u.id);
  });

  it("temporary-password mode: prints a strong one-time password that must be changed at first sign-in", async () => {
    const systemBefore = await prisma.tenant.count({ where: { code: "SYSTEM" } });
    const res = await bootstrapOwner(prisma, { firstName: "Abdul", lastName: "Qadir", phone: phoneN(), tempPassword: true });
    expect(res.status).toBe("created");
    if (res.status !== "created") return;
    created.push(res.userId!);
    expect(res.tenantCreated).toBe(false); // the SYSTEM tenant is reused, never duplicated
    expect(await prisma.tenant.count({ where: { code: "SYSTEM" } })).toBe(systemBefore);
    expect(res.temporaryPassword).toMatch(/^[A-Za-z0-9]{5}-[A-Za-z0-9]{5}-[A-Za-z0-9]{5}-[A-Za-z0-9]{5}$/);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: res.userId! } });
    expect(u.mustChangePassword).toBe(true);
    expect(u.passwordSetupRequired).toBe(false);
    expect(u.passwordHash).not.toContain(res.temporaryPassword!);
    expect(await bcrypt.compare(res.temporaryPassword!, u.passwordHash)).toBe(true);

    // the temporary password only opens the "choose your own password" step, never a session
    const login = await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: res.temporaryPassword });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe("PASSWORD_SETUP_REQUIRED");
    expect(login.body.error.details.setupToken).toBeTruthy();
    expect(login.body.data?.tokens).toBeUndefined();
    await removeOwner(u.id);
  });

  it("generates distinct, policy-compliant temporary passwords and parses CLI flags / env", () => {
    const set = new Set(Array.from({ length: 50 }, generateTemporaryPassword));
    expect(set.size).toBe(50);
    for (const p of set) expect(/[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p) && p.length === 23).toBe(true);
    const a = parseArgs(["--first-name", "Abdul", "--last-name=Qadir", "--phone", "03001234567", "--temp-password"], {});
    expect(a).toMatchObject({ firstName: "Abdul", lastName: "Qadir", phone: "03001234567", tempPassword: true, dryRun: false, email: null });
    const b = parseArgs([], { OWNER_FIRST_NAME: "A", OWNER_LAST_NAME: "B", OWNER_PHONE: "03001234567", OWNER_TEMP_PASSWORD: "true", OWNER_EMAIL: "o@x.pk" });
    expect(b).toMatchObject({ firstName: "A", lastName: "B", tempPassword: true, email: "o@x.pk" });
  });
});

describe("demo seed: production guard", () => {
  const fakeDb = (codes: string[]) => ({ tenant: { findMany: async () => codes.map((code) => ({ code })) } }) as any;

  it("runs freely outside production", async () => {
    await expect(assertSeedAllowed(fakeDb(["REAL01"]), ["node", "seed"], { NODE_ENV: "development" })).resolves.toBeUndefined();
  });

  it("refuses NODE_ENV=production without --force-demo, even with the old SEED_ALLOW_PRODUCTION", async () => {
    await expect(assertSeedAllowed(fakeDb([]), ["node", "seed"], { NODE_ENV: "production", SEED_ALLOW_PRODUCTION: "true" })).rejects.toThrow(/--force-demo/);
  });

  it("with --force-demo, still refuses a database that holds a real institution", async () => {
    await expect(assertSeedAllowed(fakeDb(["REAL01"]), ["node", "seed", "--force-demo"], { NODE_ENV: "production" })).rejects.toThrow(/REAL01/);
    await expect(assertSeedAllowed(fakeDb([]), ["node", "seed", "--force-demo"], { NODE_ENV: "production" })).resolves.toBeUndefined();
  });
});
