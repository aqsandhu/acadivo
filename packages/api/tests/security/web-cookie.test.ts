/**
 * Web refresh cookie (contract used by apps/web):
 *   acadivo_rt = refresh token; HttpOnly; Secure in production; SameSite=Lax; Path=/api/v1/auth;
 *   Max-Age = refresh lifetime. Refresh accepts the body token (mobile) or the cookie (web); the
 *   cookie path needs `X-Requested-With: acadivo-web` AND an allowed Origin (CSRF defence).
 */
import { app, request, prisma, createUser, loginAs, loginViaApi, bearer, uniquePhone, TEST_PASSWORD } from "../helpers";
import { env } from "../../src/config/env";
import { corsOptions } from "../../src/app";
import { REFRESH_COOKIE, isAllowedOrigin, setRefreshCookie, clearRefreshCookie } from "../../src/modules/auth/auth.cookies";
import { REFRESH_TTL_SECONDS } from "../../src/modules/auth/token.service";
import { testOutbox } from "../../src/modules/auth/auth.messaging";

const API = "/api/v1";
const WEB = env.WEB_URL.replace(/\/$/, "");
const EVIL = "https://evil.example";
// eslint-disable-next-line @typescript-eslint/no-var-requires
const speakeasy = require("speakeasy");

function cookieOf(res: { headers: Record<string, unknown> }): { raw: string; value: string; attrs: string[] } | null {
  const list = (res.headers["set-cookie"] as string[] | undefined) ?? [];
  const raw = list.find((c) => c.startsWith(`${REFRESH_COOKIE}=`));
  if (!raw) return null;
  const [pair, ...attrs] = raw.split(";").map((s) => s.trim());
  return { raw, value: decodeURIComponent(pair.slice(REFRESH_COOKIE.length + 1)), attrs };
}
const asCookie = (value: string) => `${REFRESH_COOKIE}=${value}`;
const refresh = () => request(app).post(`${API}/auth/refresh`);
const webRefresh = (cookie: string, origin: string = WEB) => refresh().set("Cookie", asCookie(cookie)).set("X-Requested-With", "acadivo-web").set("Origin", origin).send({});

describe("the refresh cookie is set on every response that issues tokens", () => {
  it("login: HttpOnly, SameSite=Lax, Path=/api/v1/auth, Max-Age = refresh lifetime, value = the refresh token", async () => {
    const u = await createUser("TEACHER");
    const { res } = await loginViaApi(u.uniqueId);
    const c = cookieOf(res)!;
    expect(c.value).toBe(res.body.data.tokens.refreshToken);
    expect(c.attrs).toEqual(expect.arrayContaining(["HttpOnly", "SameSite=Lax", "Path=/api/v1/auth", `Max-Age=${REFRESH_TTL_SECONDS}`]));
    expect(c.attrs).not.toContain("Secure"); // test environment is plain http
    // body tokens stay for mobile
    expect(res.body.data.tokens.accessToken).toBeTruthy();
    // a failed login sets nothing
    expect(cookieOf((await loginViaApi(u.uniqueId, "Wrong#Pass999")).res)).toBeNull();
    // login CSRF: a hostile page posting credentials from the victim's browser gets no cookie planted
    const crossSite = await request(app).post(`${API}/auth/login`).set("Origin", EVIL).type("form").send({ identifier: u.uniqueId, password: TEST_PASSWORD });
    expect(crossSite.status).toBe(200);
    expect(cookieOf(crossSite)).toBeNull();
    expect(cookieOf(await request(app).post(`${API}/auth/login`).set("Origin", WEB).send({ identifier: u.uniqueId, password: TEST_PASSWORD }))).not.toBeNull();
  });

  it("is Secure in production", () => {
    const captured: Array<{ name: string; opts: Record<string, unknown> }> = [];
    const res = { cookie: (name: string, _v: string, opts: Record<string, unknown>) => captured.push({ name, opts }), clearCookie: (name: string, opts: Record<string, unknown>) => captured.push({ name, opts }) };
    const before = env.NODE_ENV;
    try {
      (env as { NODE_ENV: string }).NODE_ENV = "production";
      setRefreshCookie(res as never, "x".repeat(40));
      clearRefreshCookie(res as never);
    } finally {
      (env as { NODE_ENV: string }).NODE_ENV = before;
    }
    expect(captured).toHaveLength(2);
    for (const c of captured) expect(c.opts).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/api/v1/auth" });
    expect(captured[0].opts.maxAge).toBe(REFRESH_TTL_SECONDS * 1000);
  });

  it("2FA verify, first-login set-password and change-password set it too; the 2FA challenge itself does not", async () => {
    // 2FA
    const s = await loginAs("PRINCIPAL");
    const setup = await request(app).post(`${API}/auth/2fa/setup`).set(s.auth);
    const secret = setup.body.data.secret;
    const now = Math.floor(Date.now() / 1000);
    await request(app).post(`${API}/auth/2fa/enable`).set(s.auth).send({ code: speakeasy.totp({ secret, encoding: "base32", time: now }) });
    const step1 = await loginViaApi(s.user.uniqueId);
    expect(step1.res.body.data.requires2FA).toBe(true);
    expect(cookieOf(step1.res)).toBeNull();
    const step2 = await request(app).post(`${API}/auth/2fa/verify`).send({ twoFactorToken: step1.res.body.data.twoFactorToken, code: speakeasy.totp({ secret, encoding: "base32", time: now + 30 }) });
    expect(step2.status).toBe(200);
    expect(cookieOf(step2)!.value).toBe(step2.body.data.tokens.refreshToken);

    // first login
    const p = await createUser("PARENT", { passwordSetupRequired: true, phone: uniquePhone() });
    await request(app).post(`${API}/auth/first-login/request-otp`).send({ identifier: p.uniqueId });
    const sms = [...testOutbox].reverse().find((m) => m.channel === "sms" && m.to.slice(-7) === p.phone.slice(-7))!;
    const set = await request(app).post(`${API}/auth/first-login/set-password`).send({ identifier: p.uniqueId, code: /\b(\d{6})\b/.exec(sms.body)![1], newPassword: "Parent#Own2027" });
    expect(set.status).toBe(200);
    expect(cookieOf(set)!.value).toBe(set.body.data.tokens.refreshToken);

    // change password: all sessions are revoked, the new one replaces the cookie
    const t = await createUser("TEACHER");
    const login = await loginViaApi(t.uniqueId);
    const changed = await request(app).post(`${API}/auth/change-password`).set(bearer(login.token!)).send({ currentPassword: TEST_PASSWORD, newPassword: "Brand#New12345" });
    expect(changed.status).toBe(200);
    expect(cookieOf(changed)!.value).toBe(changed.body.data.tokens.refreshToken);
    expect((await webRefresh(cookieOf(login.res)!.value)).status).toBe(401);
    expect((await webRefresh(cookieOf(changed)!.value)).status).toBe(200);
  });
});

describe("POST /auth/refresh with the cookie", () => {
  it("needs X-Requested-With: acadivo-web AND an allowed Origin; then rotates token and cookie", async () => {
    const u = await createUser("TEACHER");
    const login = await loginViaApi(u.uniqueId);
    const rt = cookieOf(login.res)!.value;

    // what a cross-site form post or <img> can send: cookie only
    const bare = await refresh().set("Cookie", asCookie(rt)).send({});
    expect([bare.status, bare.body.error.code]).toEqual([403, "CSRF_CHECK_FAILED"]);
    // header but no Origin / a foreign Origin / wrong header value
    expect((await refresh().set("Cookie", asCookie(rt)).set("X-Requested-With", "acadivo-web").send({})).status).toBe(403);
    expect((await webRefresh(rt, EVIL)).status).toBe(403);
    expect((await refresh().set("Cookie", asCookie(rt)).set("X-Requested-With", "XMLHttpRequest").set("Origin", WEB).send({})).status).toBe(403);
    // none of those attempts consumed or revoked the token
    const ok = await webRefresh(rt);
    expect(ok.status).toBe(200);
    expect(ok.body.data.tokens.accessToken).toBeTruthy();
    const rotated = cookieOf(ok)!;
    expect(rotated.value).toBe(ok.body.data.tokens.refreshToken);
    expect(rotated.value).not.toBe(rt);
    expect(rotated.attrs).toEqual(expect.arrayContaining(["HttpOnly", "SameSite=Lax", "Path=/api/v1/auth"]));
    expect((await request(app).get(`${API}/users/me`).set(bearer(ok.body.data.tokens.accessToken))).status).toBe(200);

    // replaying the old cookie = reuse → 401, session family revoked, cookie cleared
    const replay = await webRefresh(rt);
    expect([replay.status, replay.body.error.code]).toEqual([401, "REFRESH_TOKEN_REUSED"]);
    expect(cookieOf(replay)!.raw).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await webRefresh(rotated.value)).status).toBe(401);
  });

  it("the body token wins over the cookie and needs no CSRF header (mobile); nothing at all is a 401", async () => {
    const u = await createUser("STUDENT");
    const a = await loginViaApi(u.uniqueId);
    const viaBody = await refresh().set("Cookie", asCookie("garbage-cookie-value-that-is-not-a-token")).send({ refreshToken: a.res.body.data.tokens.refreshToken });
    expect(viaBody.status).toBe(200);
    expect(cookieOf(viaBody)!.value).toBe(viaBody.body.data.tokens.refreshToken);
    const none = await refresh().send({});
    expect([none.status, none.body.error.code]).toEqual([401, "INVALID_REFRESH_TOKEN"]);
    // a cookie under another name is ignored
    expect((await refresh().set("Cookie", `other=${viaBody.body.data.tokens.refreshToken}`).set("X-Requested-With", "acadivo-web").set("Origin", WEB).send({})).status).toBe(401);
  });

  it("the cookie authenticates nothing else", async () => {
    const u = await createUser("TEACHER");
    const login = await loginViaApi(u.uniqueId);
    const res = await request(app).get(`${API}/users/me`).set("Cookie", asCookie(cookieOf(login.res)!.value)).set("X-Requested-With", "acadivo-web").set("Origin", WEB);
    expect(res.status).toBe(401);
  });
});

describe("logout clears the cookie and ends the cookie's session", () => {
  it("POST /auth/logout without a body token revokes the session from the cookie", async () => {
    const u = await createUser("TEACHER");
    const login = await loginViaApi(u.uniqueId);
    const rt = cookieOf(login.res)!.value;
    const out = await request(app).post(`${API}/auth/logout`).set(bearer(login.token!)).set("Cookie", asCookie(rt)).send({});
    expect(out.status).toBe(200);
    const cleared = cookieOf(out)!;
    expect(cleared.value).toBe("");
    expect(cleared.raw).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect(cleared.attrs).toContain("Path=/api/v1/auth");
    expect((await webRefresh(rt)).status).toBe(401);
    expect(await prisma.refreshToken.count({ where: { userId: u.id, revokedAt: null } })).toBe(0);
  });

  it("POST /auth/logout-all clears it and ends every session", async () => {
    const u = await createUser("TEACHER");
    const a = await loginViaApi(u.uniqueId);
    const b = await loginViaApi(u.uniqueId);
    const out = await request(app).post(`${API}/auth/logout-all`).set(bearer(a.token!)).set("Cookie", asCookie(cookieOf(a.res)!.value));
    expect(out.status).toBe(200);
    expect(cookieOf(out)!.raw).toMatch(/Expires=Thu, 01 Jan 1970/);
    expect((await webRefresh(cookieOf(a.res)!.value)).status).toBe(401);
    expect((await webRefresh(cookieOf(b.res)!.value)).status).toBe(401);
  });
});

describe("CORS: credentials with explicit origins only", () => {
  it("an allowed origin is echoed exactly with Allow-Credentials; the CSRF header is allowed in preflight", async () => {
    const pre = await request(app).options(`${API}/auth/refresh`).set("Origin", WEB).set("Access-Control-Request-Method", "POST").set("Access-Control-Request-Headers", "content-type,x-requested-with");
    expect(pre.headers["access-control-allow-origin"]).toBe(WEB);
    expect(pre.headers["access-control-allow-credentials"]).toBe("true");
    expect(String(pre.headers["access-control-allow-headers"]).toLowerCase()).toContain("x-requested-with");
    const get = await request(app).get("/health").set("Origin", WEB);
    expect(get.headers["access-control-allow-origin"]).toBe(WEB);
  });

  it("a foreign origin gets no CORS grant, and '*' is never sent — even if someone configures CORS_ORIGINS=*", async () => {
    const pre = await request(app).options(`${API}/auth/refresh`).set("Origin", EVIL).set("Access-Control-Request-Method", "POST").set("Access-Control-Request-Headers", "x-requested-with");
    expect(pre.headers["access-control-allow-origin"]).toBeUndefined();
    const get = await request(app).get("/health").set("Origin", EVIL);
    expect(get.headers["access-control-allow-origin"]).toBeUndefined();

    const before = env.CORS_ORIGINS;
    try {
      (env as { CORS_ORIGINS?: string }).CORS_ORIGINS = "*";
      expect(isAllowedOrigin(EVIL)).toBe(false);
      expect(isAllowedOrigin(WEB)).toBe(true);
      const decide = (origin: string) => new Promise<unknown>((resolve) => (corsOptions().origin as (o: string, cb: (e: Error | null, ok?: unknown) => void) => void)(origin, (_e, ok) => resolve(ok)));
      expect(await decide(EVIL)).toBe(false);
      expect(await decide(WEB)).toBe(true);
      expect(corsOptions().credentials).toBe(true);
    } finally {
      (env as { CORS_ORIGINS?: string }).CORS_ORIGINS = before;
    }
  });
});
