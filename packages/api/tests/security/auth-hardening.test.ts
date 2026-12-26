/**
 * Authentication hardening (OWASP ASVS V2 / V3, API2 Broken Authentication) — through the real app.
 */
import crypto from "crypto";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { app, request, prisma, createUser, loginViaApi, tokenFor, bearer, TEST_PASSWORD } from "../helpers";
import { signToken, JWT_ALGORITHM } from "../../src/utils/jwt";
import { signTwoFactorToken } from "../../src/modules/auth/token.service";
import { hashPassword } from "../../src/utils/password";
import { testOutbox, isDevLike } from "../../src/modules/auth/auth.messaging";
import { OTP_MAX_ATTEMPTS } from "../../src/modules/auth/otp.service";
import { MAX_FAILED_LOGINS } from "../../src/modules/auth/auth.service";
import { configProblems } from "../../src/config/productionChecks";
import { MockSmsProvider } from "../../src/services/providers/sms.provider";
import { logger } from "../../src/utils/logger";

const API = "/api/v1";
const ME = `${API}/users/me`;
const access = process.env.JWT_ACCESS_SECRET as string;
const local = (e164: string) => e164.replace("+92", "0");
const otpFor = (phone: string): string | null => {
  for (let i = testOutbox.length - 1; i >= 0; i--) {
    const m = testOutbox[i];
    if (m.channel === "sms" && (m.to === phone || local(m.to) === local(phone))) return /\b(\d{6})\b/.exec(m.body)?.[1] ?? null;
  }
  return null;
};

describe("password storage and policy", () => {
  it("hashes with bcrypt at cost ≥ 12 and never stores or returns the password", async () => {
    const hash = await hashPassword("Correct#Horse9");
    expect(hash).toMatch(/^\$2[aby]\$/);
    expect(bcrypt.getRounds(hash)).toBeGreaterThanOrEqual(12);
    expect(await bcrypt.compare("Correct#Horse9", hash)).toBe(true);

    // set through the API (change-password) → the stored hash has the production cost too
    const u = await createUser("TEACHER");
    const { token } = await loginViaApi(u.uniqueId);
    const res = await request(app).post(`${API}/auth/change-password`).set(bearer(token!)).send({ currentPassword: TEST_PASSWORD, newPassword: "Brand#New12345" });
    expect(res.status).toBe(200);
    const stored = (await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).passwordHash;
    expect(bcrypt.getRounds(stored)).toBeGreaterThanOrEqual(12);
    expect(stored).not.toContain("Brand#New12345");
    expect(JSON.stringify(res.body)).not.toMatch(/passwordHash|Brand#New12345/);
  });

  it("rejects weak, short, over-long and unchanged passwords", async () => {
    const u = await createUser("TEACHER");
    const { token } = await loginViaApi(u.uniqueId);
    for (const bad of ["short1", "12345678", "abcdefgh", "password", "x".repeat(129) + "1"]) {
      const res = await request(app).post(`${API}/auth/change-password`).set(bearer(token!)).send({ currentPassword: TEST_PASSWORD, newPassword: bad });
      expect([bad.slice(0, 12), res.status]).toEqual([bad.slice(0, 12), 400]);
    }
    const same = await request(app).post(`${API}/auth/change-password`).set(bearer(token!)).send({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD });
    expect(same.status).toBe(400);
    const wrong = await request(app).post(`${API}/auth/change-password`).set(bearer(token!)).send({ currentPassword: "Not-the-password1", newPassword: "Brand#New12345" });
    expect(wrong.status).toBe(400);
    expect((await loginViaApi(u.uniqueId)).res.status).toBe(200); // still the old password
  });
});

describe("JWT handling", () => {
  it("pins HS256: unsigned, other-HMAC and asymmetric-confusion tokens are rejected", async () => {
    const u = await createUser("PRINCIPAL");
    const claims = { userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" };
    expect(JWT_ALGORITHM).toBe("HS256");
    expect((jwt.decode(tokenFor(u), { complete: true }) as jwt.Jwt).header.alg).toBe("HS256");
    expect((await request(app).get(ME).set(bearer(tokenFor(u)))).status).toBe(200);

    const b64 = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const now = Math.floor(Date.now() / 1000);
    const body = b64({ ...claims, iat: now, exp: now + 600 });
    const hs = (alg: string, hash: string) => {
      const head = b64({ alg, typ: "JWT" });
      return `${head}.${body}.${crypto.createHmac(hash, access).update(`${head}.${body}`).digest("base64url")}`;
    };
    const forged: Record<string, string> = {
      "alg none": `${b64({ alg: "none", typ: "JWT" })}.${body}.`,
      "alg None (case trick)": `${b64({ alg: "None", typ: "JWT" })}.${body}.`,
      "alg none + junk signature": `${b64({ alg: "none", typ: "JWT" })}.${body}.AAAA`,
      "HS384 with the real secret": hs("HS384", "sha384"),
      "HS512 with the real secret": hs("HS512", "sha512"),
      "header says RS256, HMAC signature": `${b64({ alg: "RS256", typ: "JWT" })}.${body}.${crypto.createHmac("sha256", access).update(`${b64({ alg: "RS256", typ: "JWT" })}.${body}`).digest("base64url")}`,
      "signature stripped": hs("HS256", "sha256").split(".").slice(0, 2).join(".") + ".",
      "payload swapped (role → SUPER_ADMIN)": (() => {
        const [h, , s] = tokenFor(u).split(".");
        return `${h}.${b64({ ...claims, role: "SUPER_ADMIN", iat: now, exp: now + 600 })}.${s}`;
      })(),
      expired: jwt.sign(claims, access, { algorithm: "HS256", expiresIn: -10 }),
    };
    for (const [label, token] of Object.entries(forged)) {
      const res = await request(app).get(ME).set(bearer(token));
      expect([label, res.status]).toEqual([label, 401]);
    }
  });

  it("token type confusion: refresh, reset, verify and 2FA tokens never work as access tokens (and vice versa)", async () => {
    const u = await createUser("ADMIN");
    const base = { userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId };
    const login = await loginViaApi(u.uniqueId);
    const refreshToken = login.res.body.data.tokens.refreshToken as string;
    const impostors: Record<string, string> = {
      "real refresh token": refreshToken,
      "refresh-typed": signToken({ ...base, type: "refresh" }),
      "reset-typed": signToken({ ...base, type: "reset" }),
      "verify-typed (access secret)": signToken({ ...base, type: "verify" }),
      "2fa-typed (access secret)": signToken({ ...base, type: "2fa" }),
      "2fa challenge": signTwoFactorToken(u.id),
      "access secret, type refresh": jwt.sign({ ...base, type: "refresh" }, access, { expiresIn: "5m" }),
      "access secret, no userId": jwt.sign({ role: "SUPER_ADMIN", type: "access" }, access, { expiresIn: "5m" }),
      "access secret, twoFactorPending": jwt.sign({ ...base, type: "access", twoFactorPending: true }, access, { expiresIn: "5m" }),
    };
    for (const [label, token] of Object.entries(impostors)) {
      const res = await request(app).get(ME).set(bearer(token));
      expect([label, res.status]).toEqual([label, 401]);
    }
    // an access token is not a refresh token, nor a 2FA challenge
    expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: login.token })).status).toBe(401);
    expect((await request(app).post(`${API}/auth/2fa/verify`).send({ twoFactorToken: login.token, code: "123456" })).status).toBe(401);
    // a refresh token signed with the right key but unknown to the database is refused
    const orphan = jwt.sign({ ...base, type: "refresh", fam: crypto.randomUUID() }, process.env.JWT_REFRESH_SECRET as string, { jwtid: crypto.randomUUID(), expiresIn: "5m" });
    expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: orphan })).status).toBe(401);
  });

  it("the role and tenant in a token are never trusted over the database", async () => {
    const u = await createUser("STUDENT");
    const lying = signToken({ userId: u.id, role: "SUPER_ADMIN", tenantId: u.tenantId, uniqueId: "SA-0001", type: "access" });
    expect((await request(app).get(`${API}/super-admin/schools`).set(bearer(lying))).status).toBe(403);
    const me = await request(app).get(ME).set(bearer(lying));
    expect(me.body.data.role).toBe("STUDENT");
    await prisma.user.update({ where: { id: u.id }, data: { isActive: false } });
    expect((await request(app).get(ME).set(bearer(tokenFor(u)))).status).toBe(401);
  });

  it("production refuses to boot with weak, placeholder, reused or missing secrets", () => {
    const strong = (c: string) => crypto.createHash("sha256").update(c).digest("base64");
    const ok = { NODE_ENV: "production", JWT_ACCESS_SECRET: strong("a"), JWT_REFRESH_SECRET: strong("b"), JWT_RESET_SECRET: strong("c"), ENCRYPTION_KEY: crypto.randomBytes(32).toString("hex"), WEB_URL: "https://app.acadivo.pk", API_URL: "https://api.acadivo.pk" };
    expect(configProblems(ok)).toEqual([]);
    expect(configProblems({ ...ok, JWT_ACCESS_SECRET: "short" }).length).toBeGreaterThan(0);
    expect(configProblems({ ...ok, JWT_ACCESS_SECRET: "change_me_change_me_change_me_change_me" }).length).toBeGreaterThan(0);
    expect(configProblems({ ...ok, JWT_REFRESH_SECRET: ok.JWT_ACCESS_SECRET }).length).toBeGreaterThan(0);
    expect(configProblems({ ...ok, ENCRYPTION_KEY: undefined }).length).toBeGreaterThan(0);
    expect(configProblems({ ...ok, ENCRYPTION_KEY: ok.JWT_ACCESS_SECRET }).length).toBeGreaterThan(0);
    expect(configProblems({ ...ok, CORS_ORIGINS: "*" }).length).toBeGreaterThan(0);
    expect(configProblems({ ...ok, WEB_URL: "http://app.acadivo.pk" }).length).toBeGreaterThan(0);
  });
});

describe("sessions", () => {
  it("refresh tokens rotate; replaying an old one kills the whole session family", async () => {
    const u = await createUser("TEACHER");
    const first = (await loginViaApi(u.uniqueId)).res.body.data.tokens.refreshToken as string;
    const r1 = await request(app).post(`${API}/auth/refresh`).send({ refreshToken: first });
    expect(r1.status).toBe(200);
    const second = r1.body.data.tokens.refreshToken as string;
    expect(second).not.toBe(first);
    const replay = await request(app).post(`${API}/auth/refresh`).send({ refreshToken: first });
    expect([replay.status, replay.body.error.code]).toEqual([401, "REFRESH_TOKEN_REUSED"]);
    // the thief's AND the victim's newest token are now dead
    expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: second })).status).toBe(401);
    // refresh tokens are stored hashed, never in clear
    const rows = await prisma.refreshToken.findMany({ where: { userId: u.id } });
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) expect([first, second]).not.toContain(r.tokenHash);
  });

  it("two parallel refreshes of the same token cannot both win", async () => {
    const u = await createUser("TEACHER");
    const token = (await loginViaApi(u.uniqueId)).res.body.data.tokens.refreshToken as string;
    const results = await Promise.all(Array.from({ length: 6 }, () => request(app).post(`${API}/auth/refresh`).send({ refreshToken: token })));
    expect(results.filter((r) => r.status === 200).length).toBeLessThanOrEqual(1);
  });

  it("two sign-ins at the same moment get their own tokens: logging out on one device leaves the other signed in", async () => {
    const u = await createUser("PARENT");
    const [phone, laptop] = await Promise.all([loginViaApi(u.uniqueId), loginViaApi(u.uniqueId)]);
    expect(phone.token).not.toBe(laptop.token);
    const refreshToken = phone.res.body.data.tokens.refreshToken;
    expect((await request(app).post(`${API}/auth/logout`).set(bearer(phone.token!)).send({ refreshToken })).status).toBe(200);
    expect((await request(app).get(ME).set(bearer(phone.token!))).status).toBe(401);
    expect((await request(app).get(ME).set(bearer(laptop.token!))).status).toBe(200);
  });

  it("changing the password revokes every existing access and refresh token", async () => {
    const u = await createUser("PARENT");
    const a = await loginViaApi(u.uniqueId);
    const b = await loginViaApi(u.uniqueId);
    await new Promise((r) => setTimeout(r, 2100)); // tokens are compared at 1-second resolution
    const changed = await request(app).post(`${API}/auth/change-password`).set(bearer(a.token!)).send({ currentPassword: TEST_PASSWORD, newPassword: "Brand#New12345" });
    expect(changed.status).toBe(200);
    for (const old of [a, b]) {
      const res = await request(app).get(ME).set(bearer(old.token!));
      expect([res.status, res.body.error.code]).toEqual([401, "AUTH_PASSWORD_CHANGED"]);
      expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: old.res.body.data.tokens.refreshToken })).status).toBe(401);
    }
    expect((await request(app).get(ME).set(bearer(changed.body.data.tokens.accessToken))).status).toBe(200);
    expect((await loginViaApi(u.uniqueId)).res.status).toBe(401);
    expect((await loginViaApi(u.uniqueId, "Brand#New12345")).res.status).toBe(200);
  });

  it("an administrator's password reset and deactivation end the user's sessions at once", async () => {
    const principal = await createUser("PRINCIPAL");
    const teacher = await createUser("TEACHER", { tenant: principal.tenant });
    const s = await loginViaApi(teacher.uniqueId);
    await new Promise((r) => setTimeout(r, 2100));
    expect((await request(app).post(`${API}/school-admin/users/${teacher.id}/reset-password`).set(bearer(tokenFor(principal)))).status).toBe(200);
    expect((await request(app).get(ME).set(bearer(s.token!))).status).toBe(401);
    expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: s.res.body.data.tokens.refreshToken })).status).toBe(401);
    // the old password is dead (generic answer); the account waits for a new password by SMS code
    expect((await loginViaApi(teacher.uniqueId)).res.status).toBe(401);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: teacher.id } })).passwordSetupRequired).toBe(true);
  });

  it("logout kills the access token that was used, not only the refresh token", async () => {
    const u = await createUser("STUDENT");
    const s = await loginViaApi(u.uniqueId);
    expect((await request(app).get(ME).set(bearer(s.token!))).status).toBe(200);
    expect((await request(app).post(`${API}/auth/logout`).set(bearer(s.token!)).send({ refreshToken: s.res.body.data.tokens.refreshToken })).status).toBe(200);
    const after = await request(app).get(ME).set(bearer(s.token!));
    expect([after.status, after.body.error.code]).toEqual([401, "AUTH_TOKEN_REVOKED"]);
    expect((await request(app).post(`${API}/auth/refresh`).send({ refreshToken: s.res.body.data.tokens.refreshToken })).status).toBe(401);
  });
});

describe("brute force and enumeration", () => {
  it(`pauses the guessing network after ${MAX_FAILED_LOGINS} wrong passwords — the right password does not get in while paused (policy: auth-wave3.test.ts)`, async () => {
    const u = await createUser("TEACHER");
    for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) expect((await loginViaApi(u.uniqueId, `Wrong#Pass${i}9`)).res.status).toBe(401);
    expect((await loginViaApi(u.uniqueId, "Wrong#PassLast9")).res.status).toBe(429);
    const paused = await loginViaApi(u.uniqueId);
    expect([paused.res.status, paused.res.body.error.code]).toEqual([429, "TOO_MANY_ATTEMPTS"]);
    expect(paused.res.body.data).toBeUndefined();
  });

  it("login gives the same answer for an unknown ID and a wrong password, in comparable time", async () => {
    const u = await createUser("TEACHER");
    // test fixtures hash cheaply; give this account a production-cost hash like real users have
    await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword("Real#Password12") } });
    const timed = async (id: string) => {
      const t = process.hrtime.bigint();
      const r = await loginViaApi(id, "Wrong#Password12");
      return { ms: Number(process.hrtime.bigint() - t) / 1e6, status: r.res.status, body: JSON.stringify(r.res.body) };
    };
    await timed("TCH-NOPE01-0001"); // warm the dummy hash
    const unknown = await timed("TCH-NOPE01-9999");
    const wrong = await timed(u.uniqueId);
    expect(unknown.status).toBe(401);
    expect(unknown.body).toBe(wrong.body);
    // both paths run one bcrypt comparison: neither may be an order of magnitude faster
    expect(unknown.ms).toBeGreaterThan(wrong.ms / 6);
    expect(wrong.ms).toBeGreaterThan(unknown.ms / 6);
  });

  it("forgot-password answers identically for known and unknown accounts", async () => {
    const u = await createUser("PARENT");
    const known = await request(app).post(`${API}/auth/forgot-password`).send({ identifier: u.uniqueId });
    const unknown = await request(app).post(`${API}/auth/forgot-password`).send({ identifier: "PRT-NOPE01-0001" });
    const unknownPhone = await request(app).post(`${API}/auth/forgot-password`).send({ identifier: "03009999999" });
    expect(known.status).toBe(200);
    expect(JSON.stringify(unknown.body)).toBe(JSON.stringify(known.body));
    expect(JSON.stringify(unknownPhone.body)).toBe(JSON.stringify(known.body));
    expect(JSON.stringify(known.body)).not.toMatch(/\d{6}|\+92|0300/); // no code, no phone in the response
    // a second request inside the cooldown is not distinguishable either
    const again = await request(app).post(`${API}/auth/forgot-password`).send({ identifier: u.uniqueId });
    expect(JSON.stringify(again.body)).toBe(JSON.stringify(known.body));
  });

  it(`an OTP dies after ${OTP_MAX_ATTEMPTS} wrong guesses — also when the guesses arrive in parallel`, async () => {
    // sequential
    const a = await createUser("PARENT");
    await request(app).post(`${API}/auth/forgot-password`).send({ identifier: a.uniqueId });
    const codeA = otpFor(a.phone)!;
    expect(codeA).toMatch(/^\d{6}$/);
    const wrongCode = codeA === "000000" ? "000001" : "000000";
    for (let i = 0; i < OTP_MAX_ATTEMPTS; i++) {
      const r = await request(app).post(`${API}/auth/reset-password`).send({ identifier: a.uniqueId, code: wrongCode, newPassword: "Brand#New12345" });
      expect(r.status).toBe(400);
    }
    const burned = await request(app).post(`${API}/auth/reset-password`).send({ identifier: a.uniqueId, code: codeA, newPassword: "Brand#New12345" });
    expect(burned.status).toBe(400); // even the correct code is useless now
    expect((await loginViaApi(a.uniqueId)).res.status).toBe(200);

    // parallel: 40 simultaneous guesses must not get more than the allowed attempts compared
    const b = await createUser("PARENT");
    await request(app).post(`${API}/auth/forgot-password`).send({ identifier: b.uniqueId });
    const codeB = otpFor(b.phone)!;
    const guesses = Array.from({ length: 40 }, (_, i) => String(100000 + i)).filter((g) => g !== codeB);
    const results = await Promise.all(guesses.map((g) => request(app).post(`${API}/auth/reset-password`).send({ identifier: b.uniqueId, code: g, newPassword: "Brand#New12345" })));
    expect(results.every((r) => r.status === 400)).toBe(true);
    const row = await prisma.otpCode.findFirstOrThrow({ where: { userId: b.id }, orderBy: { createdAt: "desc" } });
    expect(row.attempts).toBeLessThanOrEqual(OTP_MAX_ATTEMPTS);
    expect(row.consumedAt).not.toBeNull();
    expect((await request(app).post(`${API}/auth/reset-password`).send({ identifier: b.uniqueId, code: codeB, newPassword: "Brand#New12345" })).status).toBe(400);
  });

  it("OTPs are stored as keyed hashes, are single-use, and sends are throttled per account", async () => {
    const u = await createUser("PARENT");
    await request(app).post(`${API}/auth/forgot-password`).send({ identifier: u.uniqueId });
    const code = otpFor(u.phone)!;
    const row = await prisma.otpCode.findFirstOrThrow({ where: { userId: u.id }, orderBy: { createdAt: "desc" } });
    expect(row.codeHash).not.toContain(code);
    expect(row.codeHash.length).toBeGreaterThanOrEqual(40);
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(5 * 60 * 1000 + 1000);

    const before = testOutbox.length;
    await request(app).post(`${API}/auth/forgot-password`).send({ identifier: u.uniqueId }); // inside the 60 s cooldown
    expect(testOutbox.length).toBe(before); // nothing was sent

    expect((await request(app).post(`${API}/auth/reset-password`).send({ identifier: u.uniqueId, code, newPassword: "Brand#New12345" })).status).toBe(200);
    expect((await request(app).post(`${API}/auth/reset-password`).send({ identifier: u.uniqueId, code, newPassword: "Other#New12345" })).status).toBe(400);
    expect((await loginViaApi(u.uniqueId, "Brand#New12345")).res.status).toBe(200);
  });
});

describe("secrets never reach the logs outside development", () => {
  it("OTP / reset-token logging is tied to NODE_ENV=development exactly", () => {
    const prev = process.env.NODE_ENV;
    try {
      for (const [envName, expected] of [["production", false], ["staging", false], ["", false], ["test", false], ["development", true]] as const) {
        process.env.NODE_ENV = envName;
        expect([envName, isDevLike()]).toEqual([envName, expected]);
      }
    } finally {
      process.env.NODE_ENV = prev;
    }
  });

  it("the mock SMS provider masks codes in its log line unless NODE_ENV=development", async () => {
    const spy = jest.spyOn(logger, "info").mockImplementation(() => logger);
    const prev = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      await new MockSmsProvider().send("+923001234567", "Acadivo: 483920 is your code to reset your password.");
      const line = spy.mock.calls.map((c) => String(c[0])).join("\n");
      expect(line).toContain("[SMS:mock]");
      expect(line).not.toContain("483920");
    } finally {
      process.env.NODE_ENV = prev;
      spy.mockRestore();
    }
  });
});
