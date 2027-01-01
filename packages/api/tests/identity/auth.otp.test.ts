import request from "supertest";
import {
  buildApp,
  createSchool,
  createUser,
  disconnect,
  lastOtpFor,
  lastResetTokenFor,
  prisma,
  testOutbox,
  TSchool,
} from "./fixtures";

const app = buildApp();
let school: TSchool;

beforeAll(async () => {
  school = await createSchool();
});
afterAll(disconnect);

const post = (path: string, body: Record<string, unknown>) => request(app).post(`/api/v1/auth${path}`).send(body);
const age = (userId: string, ms: number) =>
  prisma.otpCode.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - ms) } });

describe("first login: set password with SMS OTP to the stored phone", () => {
  it("sends an OTP, sets the password and logs the parent in", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    const req1 = await post("/first-login/request-otp", { identifier: parent.uniqueId });
    expect(req1.status).toBe(200);
    // No part of the phone number is shown before the code proves who is asking (wave 3, item 6).
    expect(req1.body.data.maskedPhone).toBeNull();
    expect(JSON.stringify(req1.body)).not.toContain(parent.phone.slice(-2) + '"');
    expect(req1.body.data.expiresInSeconds).toBeGreaterThan(250);

    const code = lastOtpFor(parent.phone);
    expect(code).toMatch(/^\d{6}$/);
    // Stored hashed, never in plain text
    const row = await prisma.otpCode.findFirst({ where: { userId: parent.id }, orderBy: { createdAt: "desc" } });
    expect(row?.codeHash).not.toContain(code as string);
    expect(row?.codeHash).toHaveLength(64);

    const res = await post("/first-login/set-password", { identifier: parent.uniqueId, code, newPassword: "MeraPass123" });
    expect(res.status).toBe(200);
    expect(res.body.data.user.uniqueId).toBe(parent.uniqueId);
    expect(res.body.data.tokens.accessToken).toBeTruthy();

    const u = await prisma.user.findUnique({ where: { id: parent.id } });
    expect(u?.passwordSetupRequired).toBe(false);
    expect(u?.isVerified).toBe(true);
    // The code is single use, and the account now logs in normally
    expect((await post("/first-login/set-password", { identifier: parent.uniqueId, code, newPassword: "Another123" })).status).toBe(400);
    expect((await post("/login", { identifier: parent.uniqueId, password: "MeraPass123" })).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityId: parent.id, newValues: { path: ["event"], equals: "PASSWORD_SET_FIRST_LOGIN" } } })).toBe(1);
  });

  it("supports the legacy parent endpoints (parentId / otp field names)", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    expect((await post("/parent/initiate-password-setup", { parentId: parent.uniqueId })).status).toBe(200);
    const res = await post("/parent/verify-otp-set-password", { parentId: parent.uniqueId, otp: lastOtpFor(parent.phone), newPassword: "Legacy1234" });
    expect(res.status).toBe(200);
  });

  it("does not reveal whether an ID exists or already has a password", async () => {
    const withPw = await createUser(school, "TEACHER");
    const a = await post("/first-login/request-otp", { identifier: `PRT-${school.code}-9998` });
    const b = await post("/first-login/request-otp", { identifier: withPw.uniqueId });
    const pending = await createUser(school, "PARENT", { password: null });
    const c = await post("/first-login/request-otp", { identifier: pending.uniqueId });
    // One answer for unknown, already-set-up and pending IDs.
    expect(a.status).toBe(200);
    expect(b.body).toEqual(a.body);
    expect(c.body).toEqual(a.body);
    expect(lastOtpFor(withPw.phone)).toBeNull();
  });

  it("enforces wrong-code attempts, expiry and resend cooldown", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    expect((await post("/first-login/request-otp", { identifier: parent.uniqueId })).status).toBe(200);
    const code = lastOtpFor(parent.phone) as string;
    const wrong = code === "000000" ? "111111" : "000000";

    // Resend too soon → the same generic answer (a 429 would reveal that the ID exists), but no new code
    const again = await post("/first-login/request-otp", { identifier: parent.uniqueId });
    expect(again.status).toBe(200);
    expect(again.body.data.resendAfterSeconds).toBeGreaterThan(0);
    expect(await prisma.otpCode.count({ where: { userId: parent.id } })).toBe(1);
    expect(lastOtpFor(parent.phone)).toBe(code);

    for (let i = 0; i < 4; i++) {
      const r = await post("/first-login/set-password", { identifier: parent.uniqueId, code: wrong, newPassword: "Passw0rd99" });
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe("OTP_INVALID");
    }
    const fifth = await post("/first-login/set-password", { identifier: parent.uniqueId, code: wrong, newPassword: "Passw0rd99" });
    expect(fifth.body.error.code).toBe("OTP_ATTEMPTS_EXCEEDED");
    // Even the right code is burned now
    expect((await post("/first-login/set-password", { identifier: parent.uniqueId, code, newPassword: "Passw0rd99" })).status).toBe(400);

    // New code after cooldown; expired codes are rejected
    await age(parent.id, 2 * 60 * 1000);
    expect((await post("/first-login/request-otp", { identifier: parent.uniqueId })).status).toBe(200);
    const fresh = lastOtpFor(parent.phone) as string;
    await prisma.otpCode.updateMany({ where: { userId: parent.id, consumedAt: null }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await post("/first-login/set-password", { identifier: parent.uniqueId, code: fresh, newPassword: "Passw0rd99" })).status).toBe(400);
  });

  it("limits OTP sends to 5 per hour", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    for (let i = 0; i < 5; i++) {
      await age(parent.id, 2 * 60 * 1000);
      expect((await post("/first-login/request-otp", { identifier: parent.uniqueId })).status).toBe(200);
    }
    await age(parent.id, 2 * 60 * 1000);
    // Sixth request: same generic answer, but nothing is sent.
    expect((await post("/first-login/request-otp", { identifier: parent.uniqueId })).status).toBe(200);
    expect(await prisma.otpCode.count({ where: { userId: parent.id } })).toBe(5);
  });

  it("rejects weak passwords", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    await post("/first-login/request-otp", { identifier: parent.uniqueId });
    const res = await post("/first-login/set-password", { identifier: parent.uniqueId, code: lastOtpFor(parent.phone), newPassword: "12345678" });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("VALIDATION_ERROR");
  });
});

describe("forgot / reset password", () => {
  it("returns the same generic response for unknown and known IDs", async () => {
    const t = await createUser(school, "TEACHER");
    const before = testOutbox.length;
    const unknown = await post("/forgot-password", { identifier: `TCH-${school.code}-8888` });
    expect(testOutbox.length).toBe(before);
    const known = await post("/forgot-password", { identifier: t.uniqueId });
    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(known.body).toEqual(unknown.body);
    expect(lastOtpFor(t.phone)).toMatch(/^\d{6}$/);
    // Cooldown is silent too
    expect((await post("/forgot-password", { identifier: t.uniqueId })).body).toEqual(unknown.body);
  });

  it("resets with the SMS code, revokes sessions and unlocks the account", async () => {
    const t = await createUser(school, "TEACHER");
    const session = (await post("/login", { identifier: t.uniqueId, password: t.password })).body.data.tokens;
    await prisma.user.update({ where: { id: t.id }, data: { lockUntil: new Date(Date.now() + 600000) } });
    await post("/forgot-password", { identifier: t.uniqueId });
    const code = lastOtpFor(t.phone);
    const bad = await post("/reset-password", { identifier: t.uniqueId, code: "123", newPassword: "Reset12345" });
    expect(bad.status).toBe(400);
    const res = await post("/reset-password", { identifier: t.uniqueId, code, newPassword: "Reset12345" });
    expect(res.status).toBe(200);
    expect((await post("/refresh", { refreshToken: session.refreshToken })).status).toBe(401);
    expect((await post("/login", { identifier: t.uniqueId, password: "Reset12345" })).status).toBe(200);
    expect(await prisma.auditLog.count({ where: { entityId: t.id, newValues: { path: ["event"], equals: "PASSWORD_RESET" } } })).toBe(1);
  });

  it("sends an email link when asked and the account has an email", async () => {
    const email = `reset.${Date.now()}@school.pk`;
    const t = await createUser(school, "TEACHER", { email });
    await post("/forgot-password", { identifier: email, channel: "email" });
    const token = lastResetTokenFor(email);
    expect(token).toBeTruthy();
    // The reset page checks the link on load (without using it up).
    expect((await post("/reset-password/check", { token })).body.data).toEqual({ valid: true });
    expect((await post("/reset-password/check", { token: "not-a-real-token-0000000000" })).body.data).toEqual({ valid: false });
    expect((await post("/reset-password/check", {})).status).toBe(400);
    const res = await post("/reset-password", { token, newPassword: "ByEmail123" });
    expect(res.status).toBe(200);
    expect((await post("/reset-password/check", { token })).body.data).toEqual({ valid: false });
    expect((await post("/reset-password", { token, newPassword: "ByEmail456" })).status).toBe(400);
    expect((await post("/login", { identifier: t.uniqueId, password: "ByEmail123" })).status).toBe(200);
  });

  it("lets a user who never set a password complete setup through forgot-password", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    await post("/forgot-password", { identifier: parent.uniqueId });
    const res = await post("/reset-password", { identifier: parent.uniqueId, code: lastOtpFor(parent.phone), newPassword: "Forgot1234" });
    expect(res.status).toBe(200);
    expect((await post("/login", { identifier: parent.uniqueId, password: "Forgot1234" })).status).toBe(200);
  });
});

describe("a server with no SMS company tells the truth and still lets people in", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const sms = require("../../src/services/providers/sms.provider");
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const mail = require("../../src/services/providers/email.provider");
  let smsSpy: jest.SpyInstance;
  let mailSpy: jest.SpyInstance;
  beforeEach(() => {
    smsSpy = jest.spyOn(sms, "smsDeliveryAvailable").mockReturnValue(false);
    mailSpy = jest.spyOn(mail, "emailDeliveryAvailable").mockReturnValue(false);
  });
  afterEach(() => {
    smsSpy.mockRestore();
    mailSpy.mockRestore();
  });

  it("first login and forgot password say that no code can be sent, the same for every ID, and send none", async () => {
    const parent = await createUser(school, "PARENT", { password: null });
    for (const identifier of [parent.uniqueId, "PRT-NOPE01-9999"]) {
      const first = await post("/first-login/request-otp", { identifier });
      expect(first.status).toBe(200);
      expect(first.body.data.smsAvailable).toBe(false);
      expect(first.body.data.message).toMatch(/cannot send SMS/i);
      const forgot = await post("/forgot-password", { identifier });
      expect(forgot.body.data).toMatchObject({ smsAvailable: false, emailAvailable: false });
    }
    expect(await prisma.otpCode.count({ where: { userId: parent.id } })).toBe(0);
  });

  it("the office's Reset password hands out a temporary password that forces an own password", async () => {
    const admin = await createUser(school, "ADMIN");
    const teacher = await createUser(school, "TEACHER", { password: null });
    const res = await request(app).post(`/api/v1/school-admin/users/${teacher.id}/reset-password`).set({ Authorization: `Bearer ${admin.token}` });
    expect(res.status).toBe(200);
    const temp = res.body.data.temporaryPassword as string;
    // The audit log must say whose password it was, and never the password itself.
    const log = await prisma.auditLog.findFirst({ where: { entityId: teacher.id, newValues: { path: ["event"], equals: "PASSWORD_RESET_BY_ADMIN" } } });
    expect(log?.newValues).toMatchObject({ uniqueId: teacher.uniqueId });
    expect(JSON.stringify(log?.newValues)).not.toContain(temp);
    expect(temp).toMatch(/^(?=.*[A-Za-z])(?=.*\d).{8,}$/);
    const login = await post("/login", { identifier: teacher.uniqueId, password: temp });
    expect(login.status).toBe(403);
    expect(login.body.error.code).toBe("PASSWORD_SETUP_REQUIRED");
    const setupToken = login.body.error.details.setupToken;
    const done = await post("/first-login/set-password", { identifier: teacher.uniqueId, setupToken, newPassword: "ApnaPass123" });
    expect(done.status).toBe(200);
    expect((await post("/login", { identifier: teacher.uniqueId, password: "ApnaPass123" })).status).toBe(200);
  });

  it("with an SMS company the answers are unchanged", async () => {
    smsSpy.mockReturnValue(true);
    const parent = await createUser(school, "PARENT", { password: null });
    const first = await post("/first-login/request-otp", { identifier: parent.uniqueId });
    expect(first.body.data.smsAvailable).toBe(true);
    expect(lastOtpFor(parent.phone)).toMatch(/^\d{6}$/);
  });
});
