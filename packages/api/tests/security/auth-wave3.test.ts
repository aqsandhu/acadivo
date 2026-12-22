/**
 * Wave 3 authentication hardening:
 *   - lockout abuse: a stranger cannot lock a known account (progressive, per-network delays;
 *     protected mode for distributed guessing), brute force is still stopped
 *   - uniform answers (login, first-login) — no account enumeration
 *   - temporary passwords must be replaced at first sign-in
 *   - TOTP replay, and attempt counters on re-authentication prompts
 */
import bcrypt from "bcryptjs";
import { app, request, prisma, createUser, createTenant, loginAs, loginViaApi, bearer, uniquePhone, TEST_PASSWORD } from "../helpers";
import * as auth from "../../src/modules/auth/auth.service";
import * as attempts from "../../src/modules/auth/attempts.service";
import * as twoFA from "../../src/modules/auth/2fa.service";
import { redis } from "../../src/config/redis";
import { testOutbox } from "../../src/modules/auth/auth.messaging";
import { ApiError } from "../../src/utils/ApiError";

const API = "/api/v1";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const speakeasy = require("speakeasy");
const totpAt = (secret: string, offsetSteps = 0) => speakeasy.totp({ secret, encoding: "base32", time: Math.floor(Date.now() / 1000) + offsetSteps * 30 }) as string;
const local = (e164: string) => e164.replace("+92", "0");
const smsCount = (phone: string) => testOutbox.filter((m) => m.channel === "sms" && (m.to === phone || local(m.to) === local(phone))).length;
const otpFor = (phone: string): string | null => {
  for (let i = testOutbox.length - 1; i >= 0; i--) {
    const m = testOutbox[i];
    if (m.channel === "sms" && (m.to === phone || local(m.to) === local(phone))) return /\b(\d{6})\b/.exec(m.body)?.[1] ?? null;
  }
  return null;
};
const attempt = async (identifier: string, password: string, ip: string) => {
  try {
    await auth.login({ identifier, password }, { ipAddress: ip, userAgent: "jest" });
    return "ok";
  } catch (e) {
    return e instanceof ApiError ? `${e.statusCode}:${e.code}` : `threw:${(e as Error).message}`;
  }
};
/** Simulate the pause running out without waiting. */
const endPauses = async () => {
  const keys = await redis.keys("la:b:*");
  if (keys.length) await redis.del(...keys);
};

describe("lockout abuse — a stranger cannot lock somebody else's account", () => {
  it("pauses only the guessing network: the owner still signs in from elsewhere, and the account row is never locked", async () => {
    const u = await createUser("TEACHER");
    const attacker = "203.0.113.50";
    for (let i = 0; i < attempts.PAIR_FREE_FAILURES - 1; i++) expect(await attempt(u.uniqueId, `Wrong#Pass${i}9`, attacker)).toBe("401:INVALID_CREDENTIALS");
    expect(await attempt(u.uniqueId, "Wrong#PassLast9", attacker)).toBe("429:TOO_MANY_ATTEMPTS");
    // the paused network cannot even use the right password …
    expect(await attempt(u.uniqueId, TEST_PASSWORD, attacker)).toBe("429:TOO_MANY_ATTEMPTS");
    // … but the owner, on another network, is not affected at all
    expect(await attempt(u.uniqueId, TEST_PASSWORD, "198.51.100.7")).toBe("ok");
    const row = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
    expect(row.lockUntil).toBeNull();
  });

  it("delays grow with every further failure (1 → 2 → 4 → 8 → 15 minutes) and a success clears them", async () => {
    const u = await createUser("TEACHER");
    const ip = "203.0.113.51";
    const seen: number[] = [];
    for (let i = 0; i < attempts.PAIR_FREE_FAILURES + 5; i++) {
      await endPauses();
      try {
        await auth.login({ identifier: u.uniqueId, password: `Wrong#${i}xx9` }, { ipAddress: ip });
      } catch (e) {
        const d = (e as ApiError).details as { retryAfterSeconds?: number } | undefined;
        if ((e as ApiError).code === "TOO_MANY_ATTEMPTS") seen.push(d!.retryAfterSeconds!);
      }
    }
    expect(seen).toEqual([60, 120, 240, 480, 900, 900]);
    await endPauses();
    expect(await attempt(u.uniqueId, TEST_PASSWORD, ip)).toBe("ok");
    // counter is gone: four more wrong guesses are plain 401s again
    for (let i = 0; i < 4; i++) expect(await attempt(u.uniqueId, `Again#${i}xx9`, ip)).toBe("401:INVALID_CREDENTIALS");
  });

  it("over HTTP the pause is a 429 with Retry-After information and no data", async () => {
    const u = await createUser("PARENT");
    for (let i = 0; i < attempts.PAIR_FREE_FAILURES - 1; i++) expect((await loginViaApi(u.uniqueId, `Wrong#Pass${i}9`)).res.status).toBe(401);
    const res = (await loginViaApi(u.uniqueId, "Wrong#PassLast9")).res;
    expect([res.status, res.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(res.body.error.details.retryAfterSeconds).toBe(60);
    expect(res.body.data).toBeUndefined();
    expect(res.headers["set-cookie"]).toBeUndefined();
    await endPauses();
    await attempts.clearAllFailures([u.uniqueId]);
  });

  it("distributed guessing puts the account in protected mode: known networks still get in, new ones wait; a password reset ends it", async () => {
    const u = await createUser("TEACHER");
    const home = "198.51.100.20";
    expect(await attempt(u.uniqueId, TEST_PASSWORD, home)).toBe("ok"); // the owner's usual network
    for (let i = 0; i < attempts.ACCOUNT_PROTECT_THRESHOLD; i++) {
      expect(await attempt(u.uniqueId, `Spray#${i}xx9`, `203.0.113.${100 + i}`)).toBe("401:INVALID_CREDENTIALS");
    }
    // a network that never signed in is refused even with the right password …
    expect(await attempt(u.uniqueId, TEST_PASSWORD, "203.0.113.200")).toBe("429:TOO_MANY_ATTEMPTS");
    // … the owner at home is not
    expect(await attempt(u.uniqueId, TEST_PASSWORD, home)).toBe("ok");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).lockUntil).toBeNull();
    const audit = await prisma.auditLog.findMany({ where: { userId: u.id, severity: "HIGH" } });
    expect(audit.map((a) => (a.newValues as { event: string }).event)).toContain("ACCOUNT_PROTECTED_MODE");

    // the owner on a NEW network uses "Forgot password" (SMS code) — that ends protected mode
    await request(app).post(`${API}/auth/forgot-password`).send({ identifier: u.uniqueId });
    const code = otpFor(u.phone)!;
    const reset = await request(app).post(`${API}/auth/reset-password`).send({ identifier: u.uniqueId, code, newPassword: "Fresh#Start2027" });
    expect(reset.status).toBe(200);
    expect(await attempt(u.uniqueId, "Fresh#Start2027", "203.0.113.201")).toBe("ok");
  });

  it("brute force is still stopped: 200 guesses from one network test at most a handful of passwords", async () => {
    const u = await createUser("TEACHER");
    let checked = 0;
    for (let i = 0; i < 200; i++) if ((await attempt(u.uniqueId, `Guess#${i}xx9`, "203.0.113.60")) === "401:INVALID_CREDENTIALS") checked++;
    expect(checked).toBe(attempts.PAIR_FREE_FAILURES - 1);
  });

  it("tells the owner in the app after repeated failures (once), and audits failures with network and device", async () => {
    const u = await createUser("PARENT");
    for (let i = 0; i < 7; i++) {
      await endPauses();
      await attempt(u.uniqueId, `Wrong#Pass${i}9`, "203.0.113.70");
    }
    const notes = await prisma.notification.findMany({ where: { userId: u.id } });
    expect(notes).toHaveLength(1);
    expect((notes[0].data as { kind: string }).kind).toBe("SECURITY_ALERT");
    const logs = await prisma.auditLog.findMany({ where: { userId: u.id } });
    const events = logs.map((l) => (l.newValues as { event: string }).event);
    expect(events.filter((e) => e === "LOGIN_FAILED")).toHaveLength(7);
    expect(events).toEqual(expect.arrayContaining(["LOGIN_THROTTLED", "LOGIN_FAILURES_REPEATED"]));
    for (const l of logs) expect([l.tenantId, l.ipAddress, l.userAgent]).toEqual([u.tenantId, "203.0.113.70", "jest"]);
    expect(JSON.stringify(logs)).not.toMatch(/Wrong#Pass/);
  });

  it("administration can clear a paused account (unlock)", async () => {
    const admin = await loginAs("ADMIN");
    const t = await createUser("TEACHER", { tenant: admin.tenant });
    for (let i = 0; i < attempts.PAIR_FREE_FAILURES; i++) await loginViaApi(t.uniqueId, `Wrong#Pass${i}9`);
    expect((await loginViaApi(t.uniqueId)).res.status).toBe(429);
    const unlock = await request(app).post(`${API}/school-admin/users/${t.id}/unlock`).set(admin.auth);
    expect(unlock.status).toBe(200);
    expect((await loginViaApi(t.uniqueId)).res.status).toBe(200);
  });
});

describe("no account enumeration", () => {
  const shape = (r: { status: number; body: { message: string; error?: { code: string } } }) => [r.status, r.body.error?.code, r.body.message];

  it("login answers the same for an unknown ID, a wrong password and an ID that has no password yet — throttling included", async () => {
    const real = await createUser("TEACHER");
    const pending = await createUser("PARENT", { passwordSetupRequired: true });
    await prisma.user.update({ where: { id: pending.id }, data: { passwordHash: "!" } });
    const ghost = `${real.uniqueId.slice(0, -4)}9876`;
    const rows: Record<string, unknown[]> = { real: [], pending: [], ghost: [] };
    for (let i = 0; i < attempts.PAIR_FREE_FAILURES + 1; i++) {
      rows.real.push(shape((await loginViaApi(real.uniqueId, `Wrong#Pass${i}9`)).res));
      rows.pending.push(shape((await loginViaApi(pending.uniqueId, `Wrong#Pass${i}9`)).res));
      rows.ghost.push(shape((await loginViaApi(ghost, `Wrong#Pass${i}9`)).res));
    }
    expect(rows.pending).toEqual(rows.real);
    expect(rows.ghost).toEqual(rows.real);
    expect(rows.real[0]).toEqual([401, "INVALID_CREDENTIALS", expect.stringContaining("First login")]);
    expect((rows.real[attempts.PAIR_FREE_FAILURES] as unknown[])[0]).toBe(429);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: pending.id } })).lockUntil).toBeNull();
  });

  it("first-login code request: one answer for every ID, no phone digits — and the flow still works", async () => {
    const pending = await createUser("PARENT", { passwordSetupRequired: true, phone: uniquePhone() });
    const done = await createUser("TEACHER", { phone: uniquePhone() });
    const ghost = `${pending.uniqueId.slice(0, -4)}9875`;
    const ask = (identifier: string) => request(app).post(`${API}/auth/first-login/request-otp`).send({ identifier });

    const a = await ask(pending.uniqueId);
    const b = await ask(done.uniqueId);
    const c = await ask(ghost);
    const again = await ask(pending.uniqueId); // inside the resend cooldown
    for (const r of [a, b, c, again]) {
      expect(r.status).toBe(200);
      expect(r.body).toEqual(a.body);
      expect(r.body.data.maskedPhone).toBeNull();
      expect(JSON.stringify(r.body)).not.toMatch(/\d{3,}\*|\*\d{2,}/);
    }
    expect(smsCount(pending.phone)).toBe(1); // only the real, pending account got a code (and only once)
    expect(smsCount(done.phone)).toBe(0);

    const set = await request(app).post(`${API}/auth/first-login/set-password`).send({ identifier: pending.uniqueId, code: otpFor(pending.phone), newPassword: "Parent#Own2027" });
    expect(set.status).toBe(200);
    expect(set.body.data.tokens.accessToken).toBeTruthy();
    // wrong code for unknown / already-set IDs: the same "invalid code" answer
    const w1 = await request(app).post(`${API}/auth/first-login/set-password`).send({ identifier: ghost, code: "123456", newPassword: "Parent#Own2027" });
    const w2 = await request(app).post(`${API}/auth/first-login/set-password`).send({ identifier: done.uniqueId, code: "123456", newPassword: "Parent#Own2027" });
    expect(shape(w1)).toEqual(shape(w2));
    expect(w1.body.error.code).toBe("OTP_INVALID");
  });
});

describe("temporary passwords must be replaced at first sign-in", () => {
  it("a platform-created principal: the temporary password opens only the set-password step", async () => {
    const sa = await loginAs("SUPER_ADMIN");
    const school = await createTenant();
    const email = `p${Date.now()}@school.test`;
    const created = await request(app).post(`${API}/super-admin/schools/${school.id}/accounts`).set(sa.auth).send({ role: "PRINCIPAL", firstName: "Temp", lastName: "Head", email, phone: uniquePhone() });
    expect(created.status).toBe(201);
    const { uniqueId, temporaryPassword, id } = created.body.data;
    expect(temporaryPassword).toBeTruthy();
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).mustChangePassword).toBe(true);

    // wrong password: nothing special is revealed
    const wrong = await loginViaApi(uniqueId, "Not#TheTemp99");
    expect([wrong.res.status, wrong.res.body.error.code]).toEqual([401, "INVALID_CREDENTIALS"]);

    const res = (await loginViaApi(uniqueId, temporaryPassword)).res;
    expect([res.status, res.body.error.code]).toEqual([403, "PASSWORD_SETUP_REQUIRED"]);
    expect(res.body.error.details.reason).toBe("TEMPORARY_PASSWORD");
    expect(res.body.data).toBeUndefined();
    expect(res.headers["set-cookie"]).toBeUndefined();
    const setupToken: string = res.body.error.details.setupToken;
    // the setup token is not a session
    expect((await request(app).get(`${API}/users/me`).set(bearer(setupToken))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: setupToken })).status).toBe(401);

    const setPw = (body: Record<string, unknown>) => request(app).post(`${API}/auth/first-login/set-password`).send({ identifier: uniqueId, ...body });
    expect((await setPw({ setupToken, newPassword: temporaryPassword })).body.error.code).toBe("PASSWORD_REUSED");
    expect((await setPw({ setupToken: `${setupToken}x`, newPassword: "Head#Own2027" })).status).toBe(401);
    // somebody else's token does not work for this ID
    const other = await createUser("TEACHER", { mustChangePassword: true });
    const otherToken = (await loginViaApi(other.uniqueId)).res.body.error.details.setupToken;
    expect((await setPw({ setupToken: otherToken, newPassword: "Head#Own2027" })).status).toBe(401);

    const ok = await setPw({ setupToken, newPassword: "Head#Own2027" });
    expect(ok.status).toBe(200);
    expect(ok.body.data.user.uniqueId).toBe(uniqueId);
    expect(ok.body.data.tokens.accessToken).toBeTruthy();
    expect((await prisma.user.findUniqueOrThrow({ where: { id } })).mustChangePassword).toBe(false);
    // the token is spent, the temporary password is dead, the new one works
    expect((await setPw({ setupToken, newPassword: "Another#One2027" })).status).toBe(401);
    expect((await loginViaApi(uniqueId, temporaryPassword)).res.status).toBe(401);
    expect((await loginViaApi(uniqueId, "Head#Own2027")).res.status).toBe(200);
  });

  it("the SMS-code route works for a temporary-password account too (clients that only know the OTP flow)", async () => {
    const u = await createUser("ADMIN", { mustChangePassword: true, phone: uniquePhone() });
    expect((await loginViaApi(u.uniqueId)).res.body.error.code).toBe("PASSWORD_SETUP_REQUIRED");
    await request(app).post(`${API}/auth/first-login/request-otp`).send({ identifier: u.uniqueId });
    const set = await request(app).post(`${API}/auth/first-login/set-password`).send({ identifier: u.uniqueId, code: otpFor(u.phone), newPassword: "Admin#Own2027" });
    expect(set.status).toBe(200);
    expect((await loginViaApi(u.uniqueId, "Admin#Own2027")).res.status).toBe(200);
  });

  it("passwords chosen by the school (teacher creation) and by another super admin are temporary as well", async () => {
    const admin = await loginAs("ADMIN");
    const t = await request(app).post(`${API}/school-admin/teachers`).set(admin.auth).send({ firstName: "Given", lastName: "Password", phone: uniquePhone(), password: "School#Given2027" });
    expect(t.status).toBe(201);
    const row = await prisma.user.findFirstOrThrow({ where: { uniqueId: t.body.data.uniqueId } });
    expect([row.mustChangePassword, row.passwordSetupRequired]).toEqual([true, false]);
    expect(await bcrypt.compare("School#Given2027", row.passwordHash)).toBe(true);
    expect((await loginViaApi(row.uniqueId, "School#Given2027")).res.body.error.code).toBe("PASSWORD_SETUP_REQUIRED");
    // an administrator's reset goes back to the SMS-code state (no temporary password at all)
    const reset = await request(app).post(`${API}/school-admin/users/${row.id}/reset-password`).set(admin.auth);
    expect(reset.status).toBe(200);
    const after = await prisma.user.findUniqueOrThrow({ where: { id: row.id } });
    expect([after.passwordSetupRequired, after.mustChangePassword]).toEqual([true, false]);
  });
});

describe("two-factor: replay and attempt limits", () => {
  async function with2FA(role: "TEACHER" | "PRINCIPAL" = "TEACHER") {
    const s = await loginAs(role);
    const setup = await request(app).post(`${API}/auth/2fa/setup`).set(s.auth);
    const secret: string = setup.body.data.secret;
    const enableCode = totpAt(secret);
    const en = await request(app).post(`${API}/auth/2fa/enable`).set(s.auth).send({ code: enableCode });
    expect(en.status).toBe(200);
    return { ...s, secret, enableCode, backupCodes: en.body.data.backupCodes as string[] };
  }
  const challenge = async (uniqueId: string) => (await loginViaApi(uniqueId)).res.body.data.twoFactorToken as string;
  const verify = (twoFactorToken: string, code: string) => request(app).post(`${API}/auth/2fa/verify`).send({ twoFactorToken, code });

  it("a code works once: the enabling code, and any code already used to sign in, are refused afterwards", async () => {
    const s = await with2FA();
    // the code that confirmed setup cannot be replayed for a sign-in
    expect((await verify(await challenge(s.user.uniqueId), s.enableCode)).status).toBe(401);
    const next = totpAt(s.secret, 1); // next 30-second step (accepted: ±1 step tolerance)
    expect((await verify(await challenge(s.user.uniqueId), next)).status).toBe(200);
    // an eavesdropper replays it inside its validity window
    expect((await verify(await challenge(s.user.uniqueId), next)).status).toBe(401);
    // older steps are dead too
    expect((await verify(await challenge(s.user.uniqueId), totpAt(s.secret, 0))).status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } })).twoFactorLastStep).toBe(Math.floor(Date.now() / 30000) + 1);
  });

  it("ten simultaneous requests with one valid code: exactly one wins", async () => {
    const s = await with2FA();
    const code = totpAt(s.secret, 1);
    const results = await Promise.all(Array.from({ length: 10 }, () => twoFA.consumeTotp(s.user.id, s.secret, code)));
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("a recovery code is single use, even in parallel", async () => {
    const s = await with2FA();
    const results = await Promise.all(Array.from({ length: 6 }, () => twoFA.checkCode(s.user.id, s.backupCodes[0])));
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect((await twoFA.checkCode(s.user.id, s.backupCodes[0])).ok).toBe(false);
  });

  it("the 2FA step of sign-in pauses after 5 wrong codes — even the right code waits", async () => {
    const s = await with2FA();
    const t = await challenge(s.user.uniqueId);
    for (let i = 0; i < attempts.REAUTH_MAX_FAILURES - 1; i++) expect((await verify(t, "000000")).status).toBe(401);
    const fifth = await verify(t, "000000");
    expect([fifth.status, fifth.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect((await verify(t, totpAt(s.secret, 1))).status).toBe(429);
    const events = (await prisma.auditLog.findMany({ where: { userId: s.user.id } })).map((a) => (a.newValues as { event: string }).event);
    expect(events).toContain("2FA_LOGIN_PAUSED");
    expect((await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } })).lockUntil).toBeNull();
  });

  it("change-password counts wrong current passwords and pauses after 5", async () => {
    const s = await loginAs("TEACHER");
    const change = (currentPassword: string) => request(app).post(`${API}/auth/change-password`).set(s.auth).send({ currentPassword, newPassword: "Brand#New12345" });
    for (let i = 0; i < attempts.REAUTH_MAX_FAILURES - 1; i++) expect((await change(`nope${i}`)).body.error.code).toBe("WRONG_PASSWORD");
    expect((await change("nope-last")).status).toBe(429);
    const blocked = await change(TEST_PASSWORD);
    expect([blocked.status, blocked.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(await bcrypt.compare(TEST_PASSWORD, (await prisma.user.findUniqueOrThrow({ where: { id: s.user.id } })).passwordHash)).toBe(true);
    // the session itself keeps working — only the sensitive prompt is paused
    expect((await request(app).get(`${API}/users/me`).set(s.auth)).status).toBe(200);
  });

  it("2FA enable, disable and recovery-code regeneration share the same limit", async () => {
    // enable
    const a = await loginAs("TEACHER");
    await request(app).post(`${API}/auth/2fa/setup`).set(a.auth);
    for (let i = 0; i < attempts.REAUTH_MAX_FAILURES - 1; i++) expect((await request(app).post(`${API}/auth/2fa/enable`).set(a.auth).send({ code: "000000" })).status).toBe(400);
    expect((await request(app).post(`${API}/auth/2fa/enable`).set(a.auth).send({ code: "000000" })).status).toBe(429);
    // disable (wrong code with the right password, wrong password with any code)
    const b = await with2FA();
    const disable = (password: string, code: string) => request(app).post(`${API}/auth/2fa/disable`).set(b.auth).send({ password, code });
    expect((await disable(TEST_PASSWORD, "000000")).body.error.code).toBe("2FA_INVALID_CODE");
    expect((await disable("wrong-password", totpAt(b.secret, 1))).body.error.code).toBe("WRONG_PASSWORD");
    expect((await disable(TEST_PASSWORD, "000000")).status).toBe(400);
    expect((await disable(TEST_PASSWORD, "000000")).status).toBe(400);
    expect((await disable(TEST_PASSWORD, "000000")).status).toBe(429);
    expect((await disable(TEST_PASSWORD, totpAt(b.secret, 1))).status).toBe(429);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: b.user.id } })).twoFactorEnabled).toBe(true);
    // recovery codes
    const c = await with2FA();
    const regen = (code: string) => request(app).post(`${API}/auth/2fa/backup-codes`).set(c.auth).send({ code });
    expect((await regen(c.enableCode)).status).toBe(400); // replay of the enabling code
    const good = totpAt(c.secret, 1);
    expect((await regen(good)).status).toBe(200);
    expect((await regen(good)).status).toBe(400); // replay (failure 1 — the success above reset the counter)
    for (let i = 0; i < 3; i++) expect((await regen("000000")).status).toBe(400);
    expect((await regen("000000")).status).toBe(429);
  });
});
