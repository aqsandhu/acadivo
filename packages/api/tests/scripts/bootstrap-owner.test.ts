/**
 * scripts/bootstrap-owner.ts — the production-safe way to create the first owner (SA-0001) —
 * and the demo seed's production guard (prisma/seed.ts → assertSeedAllowed).
 *
 * Other suites share the test database and may already have an owner: this suite demotes any
 * existing owner for its duration and restores it afterwards.
 */
import { buildApp, disconnect, lastOtpFor, prisma, rnd } from "../identity/fixtures";
import request from "supertest";
import bcrypt from "bcryptjs";
import { randomBytes } from "crypto";
import { bootstrapOwner, BootstrapError, ensureOwnerFromEnv, generateTemporaryPassword, parseArgs } from "../../scripts/bootstrap-owner";
import { assertSeedAllowed } from "../../prisma/seed";
import { ensureOwnerLoginNameFromEnv } from "../../src/modules/super-admin/ownerBootstrap";
import { currentTotp } from "../../src/modules/auth/2fa.service";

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

  it("initial-password mode (OWNER_INITIAL_PASSWORD): the given value is the one-time password, is never handed back, and must be changed", async () => {
    const initial = randomBytes(32).toString("base64"); // what a host's "generate value" makes: 44 characters with + / =
    expect(initial).toHaveLength(44);
    for (const bad of ["short-password-19ch", " " + initial, "x".repeat(129)]) {
      await expect(bootstrapOwner(prisma, { firstName: "Test", lastName: "Owner", phone: phoneN(), initialPassword: bad })).rejects.toThrow(/OWNER_INITIAL_PASSWORD/);
    }
    const res = await bootstrapOwner(prisma, { firstName: "Test", lastName: "Owner", phone: phoneN(), initialPassword: initial, tempPassword: true });
    expect(res.status).toBe("created");
    if (res.status !== "created") return;
    created.push(res.userId!);
    expect(res.mode).toBe("INITIAL_PASSWORD");
    expect(res.temporaryPassword).toBeNull(); // nothing a caller could print
    expect(JSON.stringify(res)).not.toContain(initial);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: res.userId! } });
    expect(u).toMatchObject({ mustChangePassword: true, passwordSetupRequired: false });
    expect(await bcrypt.compare(initial, u.passwordHash)).toBe(true);
    const audit = await prisma.auditLog.findFirst({ where: { entityId: u.id, entityType: "SuperAdmin" } });
    expect(JSON.stringify(audit)).not.toContain(initial);

    // the login route takes the 44-character base64 value as it is — and opens only the "choose your own password" step
    const login = await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: initial });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe("PASSWORD_SETUP_REQUIRED");
    expect(login.body.data?.tokens).toBeUndefined();
    const set = await request(app).post("/api/v1/auth/first-login/set-password").send({ identifier: u.uniqueId, setupToken: login.body.error.details.setupToken, newPassword: "OwnerPass2026" });
    expect(set.status).toBe(200);
    expect(set.body.data.user.role).toBe("SUPER_ADMIN");
    // afterwards the initial value is worthless
    expect((await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: initial })).status).toBe(401);
    await removeOwner(u.id);
  });

  it("at API start (ensureOwnerFromEnv): runs only with OWNER_PHONE + OWNER_INITIAL_PASSWORD, never throws, never logs personal data", async () => {
    const initial = randomBytes(32).toString("base64");
    const phone = phoneN();
    const base = { OWNER_FIRST_NAME: "Samplefirst", OWNER_LAST_NAME: "Samplelast", OWNER_EMAIL: `env.owner.${Date.now()}@acadivo.test` };
    const before = await prisma.user.count({ where: { role: "SUPER_ADMIN" } });

    // not asked for → nothing happens, nothing is logged
    expect(await ensureOwnerFromEnv({ ...base })).toBeNull();
    expect(await ensureOwnerFromEnv({ ...base, OWNER_PHONE: phone })).toBeNull();
    expect(await ensureOwnerFromEnv({ ...base, OWNER_INITIAL_PASSWORD: initial })).toBeNull();

    // wrong values → one clear error line, no account, no exception, no personal data in the line
    const secretsAndPeople = (line: { message: string }) => [initial, phone, "12345", "Samplefirst", "Samplelast", base.OWNER_EMAIL, "not-an-email"].filter((v) => line.message.includes(v));
    const badPhone = (await ensureOwnerFromEnv({ ...base, OWNER_PHONE: "12345", OWNER_INITIAL_PASSWORD: initial }))!;
    expect(badPhone.level).toBe("error");
    expect(badPhone.message).toMatch(/NOT created.*OWNER_PHONE is not a Pakistani mobile number/);
    expect(secretsAndPeople(badPhone)).toEqual([]);
    const badPassword = (await ensureOwnerFromEnv({ ...base, OWNER_PHONE: phone, OWNER_INITIAL_PASSWORD: "too-short" }))!;
    expect(badPassword).toMatchObject({ level: "error" });
    expect(badPassword.message).toMatch(/OWNER_INITIAL_PASSWORD must be 20/);
    expect(badPassword.message).not.toContain("too-short");
    const noName = (await ensureOwnerFromEnv({ OWNER_PHONE: phone, OWNER_INITIAL_PASSWORD: initial }))!;
    expect(noName.message).toMatch(/OWNER_FIRST_NAME and OWNER_LAST_NAME are required/);
    const badEmail = (await ensureOwnerFromEnv({ ...base, OWNER_EMAIL: "not-an-email", OWNER_PHONE: phone, OWNER_INITIAL_PASSWORD: initial }))!;
    expect(badEmail.message).toMatch(/OWNER_EMAIL is not a valid email/);
    expect(secretsAndPeople(badEmail)).toEqual([]);
    expect(await prisma.user.count({ where: { role: "SUPER_ADMIN" } })).toBe(before);

    // a database error is reported by kind only
    const brokenDb = { superAdminProfile: { findFirst: async () => { throw Object.assign(new Error(`connection to ${phone} failed`), { code: "P1001" }); } } } as any;
    const broken = (await ensureOwnerFromEnv({ ...base, OWNER_PHONE: phone, OWNER_INITIAL_PASSWORD: initial }, brokenDb))!;
    expect(broken).toMatchObject({ level: "error" });
    expect(broken.message).toContain("P1001");
    expect(secretsAndPeople(broken)).toEqual([]);

    // good values → created once; every later start says "already exists" (also for other values)
    const made = (await ensureOwnerFromEnv({ ...base, OWNER_PHONE: phone, OWNER_INITIAL_PASSWORD: initial }))!;
    expect(made.level).toBe("info");
    expect(made.message).toMatch(/Owner account created: SA-\d{4,}/);
    expect(secretsAndPeople(made)).toEqual([]);
    const owner = await prisma.user.findFirstOrThrow({ where: { phone: `+92${phone.slice(1)}`, role: "SUPER_ADMIN" }, include: { superAdminProfile: true } });
    created.push(owner.id);
    expect(owner).toMatchObject({ mustChangePassword: true, firstName: "Samplefirst", email: base.OWNER_EMAIL });
    expect(owner.superAdminProfile?.isOwner).toBe(true);
    expect(await bcrypt.compare(initial, owner.passwordHash)).toBe(true);

    const again = (await ensureOwnerFromEnv({ ...base, OWNER_PHONE: phone, OWNER_INITIAL_PASSWORD: initial }))!;
    expect(again).toMatchObject({ level: "info" });
    expect(again.message).toMatch(/already exists \(SA-\d{4,}\)\. Nothing changed/);
    const other = (await ensureOwnerFromEnv({ ...base, OWNER_PHONE: phoneN(), OWNER_INITIAL_PASSWORD: randomBytes(32).toString("base64") }))!;
    expect(other.level).toBe("info");
    expect(other.message).toMatch(/already exists/);
    expect(await prisma.superAdminProfile.count({ where: { isOwner: true } })).toBe(1);
    expect(await bcrypt.compare(initial, (await prisma.user.findUniqueOrThrow({ where: { id: owner.id } })).passwordHash)).toBe(true); // untouched
    await removeOwner(owner.id);
  });

  describe("a login name for the owner (OWNER_LOGIN_NAME)", () => {
    const PW = "Passw0rd!";
    const post = (path: string, body: object) => request(app).post(`/api/v1/auth${path}`).send(body);
    const makeOwner = async () => {
      const made = await bootstrapOwner(prisma, { firstName: "Test", lastName: "Owner", phone: phoneN(), tempPassword: true });
      if (made.status !== "created") throw new Error("no owner was created");
      created.push(made.userId!);
      await prisma.user.update({ where: { id: made.userId! }, data: { passwordHash: await bcrypt.hash(PW, 4), mustChangePassword: false } });
      return { id: made.userId!, oldId: made.uniqueId, phone: made.phone };
    };
    const newName = () => `AQSandhu${rnd(5)}`;

    it("replaces the ID: signs in in any letter case, shows as typed, the old ID stops; password, 2FA, sessions stay", async () => {
      const o = await makeOwner();
      const name = newName();
      // two-step verification switched on BEFORE the change
      const before = await post("/login", { identifier: o.oldId, password: PW });
      const auth = { Authorization: `Bearer ${before.body.data.tokens.accessToken}` };
      const setup = await request(app).post("/api/v1/auth/2fa/setup").set(auth);
      const secret: string = setup.body.data.secret;
      const enabled = await request(app).post("/api/v1/auth/2fa/enable").set(auth).send({ code: currentTotp(secret) });
      expect(enabled.status).toBe(200);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: o.id } });

      const line = (await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: ` ${name} ` }))!;
      expect(line).toMatchObject({ level: "info" });
      expect(line.message).toContain(name);
      expect(await prisma.user.findUniqueOrThrow({ where: { id: o.id } })).toEqual({ ...row, uniqueId: name, updatedAt: expect.any(Date) });

      // the open session goes on and shows the new name; the menu gets every permission
      const me = await request(app).get("/api/v1/auth/me").set(auth);
      expect(me.status).toBe(200);
      expect(me.body.data).toMatchObject({ uniqueId: name, isOwner: true });
      expect(me.body.data.permissions).toEqual(expect.arrayContaining(["SCHOOLS_MANAGE", "SUPER_ADMINS_MANAGE"]));

      // website and app send { identifier } / { uniqueId }, often in capitals
      for (const body of [{ identifier: name }, { identifier: name.toLowerCase() }, { uniqueId: name.toUpperCase() }, { identifier: ` ${name} ` }]) {
        const r = await post("/login", { ...body, password: PW });
        expect(r.status).toBe(200);
        expect(r.body.data.requires2FA).toBe(true);
        await prisma.user.update({ where: { id: o.id }, data: { twoFactorLastStep: null } });
        const done = await post("/2fa/verify", { twoFactorToken: r.body.data.twoFactorToken, code: currentTotp(secret) });
        expect(done.status).toBe(200);
        expect(done.body.data.user.uniqueId).toBe(name);
      }
      const backup = await post("/login", { identifier: name.toLowerCase(), password: PW });
      expect((await post("/2fa/verify", { twoFactorToken: backup.body.data.twoFactorToken, code: enabled.body.data.backupCodes[0] })).status).toBe(200);
      expect((await post("/login", { identifier: name, password: PW.toLowerCase() })).status).toBe(401); // the password keeps its case
      expect((await post("/login", { identifier: o.oldId, password: PW })).status).toBe(401);
      expect((await post("/login", { identifier: o.phone, password: PW })).status).toBe(200); // the phone number still works

      const log = await prisma.auditLog.findFirstOrThrow({ where: { userId: o.id, entityType: "SuperAdmin", action: "UPDATE" } });
      expect(log).toMatchObject({ severity: "CRITICAL", oldValues: { uniqueId: o.oldId }, newValues: { uniqueId: name, via: "OWNER_LOGIN_NAME" } });

      // later starts: nothing to do; a removed variable keeps the name; the owner is not created again
      expect(await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: name })).toBeNull();
      expect(await ensureOwnerLoginNameFromEnv({})).toBeNull();
      expect((await bootstrapOwner(prisma, { firstName: "Test", lastName: "Owner", phone: o.phone })).status).toBe("exists");
      expect(await prisma.auditLog.count({ where: { userId: o.id, entityType: "SuperAdmin", action: "UPDATE" } })).toBe(1);
      await removeOwner(o.id);
    });

    it("wrong passwords pause the name whatever its letter case; forgot password and first login accept it", async () => {
      const o = await makeOwner();
      const name = newName();
      await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: name });
      for (const typed of [name, name.toLowerCase(), name.toUpperCase(), name]) {
        expect((await post("/login", { identifier: typed, password: "wrong-1" })).status).toBe(401);
      }
      expect((await post("/login", { identifier: name.toLowerCase(), password: "wrong-1" })).status).toBe(429);
      expect((await post("/login", { identifier: name, password: PW })).status).toBe(429);

      expect((await post("/forgot-password", { identifier: name.toUpperCase(), channel: "sms" })).status).toBe(200);
      const reset = await post("/reset-password", { identifier: name.toLowerCase(), code: lastOtpFor(o.phone), newPassword: "NewPassw0rd1" });
      expect(reset.status).toBe(200);
      expect((await post("/login", { identifier: name.toLowerCase(), password: "NewPassw0rd1" })).status).toBe(200); // the pause ended too

      await prisma.user.update({ where: { id: o.id }, data: { mustChangePassword: true } });
      const temp = await post("/login", { identifier: name, password: "NewPassw0rd1" });
      expect(temp.body.error).toMatchObject({ code: "PASSWORD_SETUP_REQUIRED", details: { uniqueId: name } });
      const set = await post("/first-login/set-password", { identifier: name.toUpperCase(), setupToken: temp.body.error.details.setupToken, newPassword: "Another1pass" });
      expect(set.status).toBe(200);
      await removeOwner(o.id);
    });

    it("refuses a bad or taken name without changing anything, and the database refuses a twin in other capitals", async () => {
      expect((await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: "AQSandhu" }))!.message).toMatch(/no owner account/);
      const other = await makeOwner();
      const name = newName();
      await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: name });
      await removeOwner(other.id);

      const o = await makeOwner();
      for (const bad of ["SA-0002", "owner@acadivo.pk", "03001234567", "abc"]) {
        expect(await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: bad })).toMatchObject({ level: "error", message: expect.stringMatching(/NOT changed: OWNER_LOGIN_NAME must be/) });
      }
      expect(await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: name.toLowerCase() })).toMatchObject({ level: "error", message: expect.stringMatching(/already uses/) });
      await expect(prisma.user.update({ where: { id: o.id }, data: { uniqueId: name.toLowerCase() } })).rejects.toThrow();
      expect((await prisma.user.findUniqueOrThrow({ where: { id: o.id } })).uniqueId).toBe(o.oldId);
      const brokenDb = { $transaction: async () => { throw Object.assign(new Error("secret host failed"), { code: "P1001" }); } } as any;
      expect(await ensureOwnerLoginNameFromEnv({ OWNER_LOGIN_NAME: newName() }, brokenDb)).toEqual({ level: "error", message: expect.stringContaining("P1001") });
      await removeOwner(o.id);
    });
  });

  it("generates distinct, policy-compliant temporary passwords and parses CLI flags / env", () => {
    const set = new Set(Array.from({ length: 50 }, generateTemporaryPassword));
    expect(set.size).toBe(50);
    for (const p of set) expect(/[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p) && p.length === 23).toBe(true);
    const a = parseArgs(["--first-name", "Abdul", "--last-name=Qadir", "--phone", "03001234567", "--temp-password"], {});
    expect(a).toMatchObject({ firstName: "Abdul", lastName: "Qadir", phone: "03001234567", tempPassword: true, dryRun: false, email: null });
    const b = parseArgs([], { OWNER_FIRST_NAME: "A", OWNER_LAST_NAME: "B", OWNER_PHONE: "03001234567", OWNER_TEMP_PASSWORD: "true", OWNER_EMAIL: "o@x.pk" });
    expect(b).toMatchObject({ firstName: "A", lastName: "B", tempPassword: true, email: "o@x.pk" });
    expect(b.initialPassword).toBeUndefined();
    // the one-time password can only come from the environment, never from a flag (process list, shell history)
    const c = parseArgs(["--initial-password", "from-a-flag-is-ignored-123"], { OWNER_INITIAL_PASSWORD: "from-the-environment-456" });
    expect(c.initialPassword).toBe("from-the-environment-456");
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
