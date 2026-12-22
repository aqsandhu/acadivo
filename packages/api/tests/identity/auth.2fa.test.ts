import request from "supertest";
import jwt from "jsonwebtoken";
import { buildApp, createSchool, createUser, disconnect, prisma, TSchool, TUser } from "./fixtures";
import { currentTotp } from "../../src/modules/auth/2fa.service";
import { authMiddleware } from "../../src/middleware/auth";
import { globalErrorHandler } from "../../src/middleware/errorHandler";
import express from "express";

const app = buildApp();
let school: TSchool;

beforeAll(async () => {
  school = await createSchool();
});
afterAll(disconnect);

/** A used code is never accepted again (replay protection); tests "wait for the next code" this way. */
const nextCodeWindow = (userId: string) => prisma.user.update({ where: { id: userId }, data: { twoFactorLastStep: null } });

async function enable2FA(u: TUser) {
  const auth = { Authorization: `Bearer ${u.token}` };
  const setup = await request(app).post("/api/v1/auth/2fa/setup").set(auth);
  expect(setup.status).toBe(200);
  expect(setup.body.data.qrCodeDataUrl).toMatch(/^data:image\/png;base64,/);
  expect(setup.body.data.otpauthUrl).toContain("otpauth://totp/");
  const secret: string = setup.body.data.secret;
  const en = await request(app).post("/api/v1/auth/2fa/enable").set(auth).send({ code: currentTotp(secret) });
  expect(en.status).toBe(200);
  expect(en.body.data.backupCodes).toHaveLength(8);
  await nextCodeWindow(u.id);
  return { secret, backupCodes: en.body.data.backupCodes as string[] };
}

describe("two-factor authentication (TOTP)", () => {
  it("setup requires a valid code to enable, and stores the secret encrypted", async () => {
    const u = await createUser(school, "PRINCIPAL");
    const auth = { Authorization: `Bearer ${u.token}` };
    const setup = await request(app).post("/api/v1/auth/2fa/setup").set(auth);
    const bad = await request(app).post("/api/v1/auth/2fa/enable").set(auth).send({ code: "000000" });
    expect(bad.status).toBe(400);
    const ok = await request(app).post("/api/v1/auth/2fa/enable").set(auth).send({ code: currentTotp(setup.body.data.secret) });
    expect(ok.status).toBe(200);
    const row = await prisma.user.findUnique({ where: { id: u.id } });
    expect(row?.twoFactorEnabled).toBe(true);
    expect(row?.twoFactorSecret).toMatch(/^enc:v1:/);
    expect(row?.twoFactorSecret).not.toContain(setup.body.data.secret);
    expect(row?.twoFactorTempSecret).toBeNull();
    const status = await request(app).get("/api/v1/auth/2fa/status").set(auth);
    expect(status.body.data).toEqual({ enabled: true, backupCodesRemaining: 8 });
    expect((await request(app).post("/api/v1/auth/2fa/setup").set(auth)).status).toBe(409);
  });

  it("login returns a 2FA challenge token that cannot be used as an access token", async () => {
    const u = await createUser(school, "ADMIN");
    const { secret } = await enable2FA(u);
    const res = await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: u.password });
    expect(res.status).toBe(200);
    expect(res.body.data.requires2FA).toBe(true);
    expect(res.body.data.tokens).toBeUndefined();
    const challenge: string = res.body.data.twoFactorToken;
    expect((jwt.decode(challenge) as { type: string }).type).toBe("2fa");

    // Rejected by the auth middleware (any protected route)
    const probe = express();
    probe.get("/x", authMiddleware, (_req, r) => r.json({ ok: true }));
    probe.use(globalErrorHandler);
    expect((await request(probe).get("/x").set("Authorization", `Bearer ${challenge}`)).status).toBe(401);
    expect((await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${challenge}`)).status).toBe(401);
    // Nor as a refresh token
    expect((await request(app).post("/api/v1/auth/refresh").send({ refreshToken: challenge })).status).toBe(401);

    const wrong = await request(app).post("/api/v1/auth/2fa/verify").send({ twoFactorToken: challenge, code: "000000" });
    expect(wrong.status).toBe(401);
    const ok = await request(app).post("/api/v1/auth/2fa/verify").send({ twoFactorToken: challenge, code: currentTotp(secret) });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.id).toBe(u.id);
    expect((await request(app).get("/api/v1/auth/me").set("Authorization", `Bearer ${ok.body.data.tokens.accessToken}`)).status).toBe(200);
  });

  it("accepts each recovery code once (also via the legacy /2fa/login alias)", async () => {
    const u = await createUser(school, "TEACHER");
    const { backupCodes } = await enable2FA(u);
    const challenge = async () =>
      (await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: u.password })).body.data.twoFactorToken;
    const first = await request(app).post("/api/v1/auth/2fa/login").send({ tempToken: await challenge(), code: backupCodes[0].toLowerCase() });
    expect(first.status).toBe(200);
    expect(first.body.data.usedBackupCode).toBe(true);
    const reused = await request(app).post("/api/v1/auth/2fa/verify").send({ twoFactorToken: await challenge(), code: backupCodes[0] });
    expect(reused.status).toBe(401);
    const status = await request(app).get("/api/v1/auth/2fa/status").set("Authorization", `Bearer ${u.token}`);
    expect(status.body.data.backupCodesRemaining).toBe(7);
  });

  it("rejects forged or expired challenge tokens", async () => {
    const u = await createUser(school, "TEACHER");
    await enable2FA(u);
    const forged = jwt.sign({ userId: u.id, type: "2fa" }, "not-the-secret", { expiresIn: "5m" });
    expect((await request(app).post("/api/v1/auth/2fa/verify").send({ twoFactorToken: forged, code: "123456" })).status).toBe(401);
    // An access token is not a challenge token
    expect((await request(app).post("/api/v1/auth/2fa/verify").send({ twoFactorToken: u.token, code: "123456" })).status).toBe(401);
  });

  it("disable needs the password and a current code; recovery codes can be regenerated", async () => {
    const u = await createUser(school, "TEACHER");
    const { secret } = await enable2FA(u);
    const auth = { Authorization: `Bearer ${u.token}` };
    const regen = await request(app).post("/api/v1/auth/2fa/backup-codes").set(auth).send({ code: currentTotp(secret) });
    expect(regen.status).toBe(200);
    expect(regen.body.data.backupCodes).toHaveLength(8);
    await nextCodeWindow(u.id);
    expect((await request(app).post("/api/v1/auth/2fa/disable").set(auth).send({ password: "wrong", code: currentTotp(secret) })).status).toBe(400);
    expect((await request(app).post("/api/v1/auth/2fa/disable").set(auth).send({ password: u.password, code: "000000" })).status).toBe(400);
    const off = await request(app).post("/api/v1/auth/2fa/disable").set(auth).send({ password: u.password, code: currentTotp(secret) });
    expect(off.status).toBe(200);
    const login = await request(app).post("/api/v1/auth/login").send({ identifier: u.uniqueId, password: u.password });
    expect(login.body.data.requires2FA).toBe(false);
    expect(login.body.data.tokens.accessToken).toBeTruthy();
    expect(await prisma.auditLog.count({ where: { entityId: u.id, newValues: { path: ["event"], equals: "2FA_DISABLED" } } })).toBe(1);
  });
});
