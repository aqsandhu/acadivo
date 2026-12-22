/**
 * Realtime connections follow the session that opened them:
 *   - a token ended by logout (blacklist) cannot open or refresh a socket
 *   - logout closes that session's live sockets; logout-all and a password change close all of the user's
 */
import http from "http";
import { io as ioClient, Socket } from "socket.io-client";
import { AddressInfo } from "net";
import { getApp, request, createUser, loginViaApi, bearer, TEST_PASSWORD } from "../helpers";
import { closeRealtime, initRealtime, SOCKET_EVENTS } from "../../src/realtime";

const API = "/api/v1";
let server: http.Server;
let url: string;

beforeAll(async () => {
  server = http.createServer(getApp());
  initRealtime(server, { redisUrl: null });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await closeRealtime();
  await new Promise<void>((r) => server.close(() => r()));
});

const open: Socket[] = [];
afterEach(() => {
  for (const s of open.splice(0)) s.disconnect();
});

function connect(token: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(url, { path: "/socket.io", auth: { token }, transports: ["websocket"], reconnection: false, forceNew: true });
    open.push(s);
    s.once("connect", () => resolve(s));
    s.once("connect_error", (err) => reject(err));
  });
}
const rejection = (token: string) => connect(token).then(() => "connected", (e: Error & { data?: { code?: string } }) => e.data?.code ?? e.message);
function closed(s: Socket, ms = 4000): Promise<{ reason: string; revoked: unknown }> {
  return new Promise((resolve, reject) => {
    let revoked: unknown = null;
    s.once(SOCKET_EVENTS.SESSION_REVOKED, (p: unknown) => (revoked = p));
    const t = setTimeout(() => reject(new Error("socket stayed open")), ms);
    s.once("disconnect", (reason) => {
      clearTimeout(t);
      resolve({ reason, revoked });
    });
  });
}
const stillOpen = async (s: Socket, ms = 400) => {
  await new Promise((r) => setTimeout(r, ms));
  return s.connected;
};

describe("sockets and session revocation", () => {
  it("logout closes that session's sockets and the dead token cannot open or refresh one; other sessions stay", async () => {
    const u = await createUser("TEACHER");
    const a = await loginViaApi(u.uniqueId);
    await new Promise((r) => setTimeout(r, 1100)); // a different iat → a different access token
    const b = await loginViaApi(u.uniqueId);
    expect(a.token).not.toBe(b.token);
    const sa1 = await connect(a.token!);
    const sa2 = await connect(a.token!);
    const sb = await connect(b.token!);

    const gone = Promise.all([closed(sa1), closed(sa2)]);
    const out = await request(getApp()).post(`${API}/auth/logout`).set(bearer(a.token!)).send({ refreshToken: a.res.body.data.tokens.refreshToken });
    expect(out.status).toBe(200);
    const results = await gone;
    for (const r of results) {
      expect(r.reason).toBe("io server disconnect");
      expect(r.revoked).toEqual({ reason: "logout" });
    }
    expect(await stillOpen(sb)).toBe(true); // the other device is untouched

    // the revoked token is refused at the handshake …
    expect(await rejection(a.token!)).toBe("AUTH_INVALID_TOKEN");
    // … and cannot be used to "refresh" a live socket either
    const ack = await new Promise<{ ok: boolean; error?: string }>((resolve) => sb.emit(SOCKET_EVENTS.AUTH_REFRESH, { token: a.token }, resolve));
    expect(ack).toMatchObject({ ok: false, error: "AUTH_INVALID_TOKEN" });
    expect(await stillOpen(sb, 100)).toBe(true);
  });

  it("logout-all closes every socket of the user (and nobody else's)", async () => {
    const u = await createUser("PARENT");
    const other = await createUser("PARENT");
    const a = await loginViaApi(u.uniqueId);
    await new Promise((r) => setTimeout(r, 1100));
    const b = await loginViaApi(u.uniqueId);
    const o = await loginViaApi(other.uniqueId);
    const s1 = await connect(a.token!);
    const s2 = await connect(b.token!);
    const so = await connect(o.token!);
    const gone = Promise.all([closed(s1), closed(s2)]);
    expect((await request(getApp()).post(`${API}/auth/logout-all`).set(bearer(a.token!))).status).toBe(200);
    for (const r of await gone) expect(r.revoked).toEqual({ reason: "logout_all" });
    expect(await stillOpen(so)).toBe(true);
    expect(await rejection(a.token!)).toBe("AUTH_INVALID_TOKEN"); // blacklisted
  });

  it("a password change closes every socket; old tokens are refused, the new one connects", async () => {
    const u = await createUser("STUDENT");
    const a = await loginViaApi(u.uniqueId);
    const s1 = await connect(a.token!);
    const s2 = await connect(a.token!);
    const gone = Promise.all([closed(s1), closed(s2)]);
    await new Promise((r) => setTimeout(r, 2100)); // tokens issued before the change are invalid (1 s resolution)
    const changed = await request(getApp()).post(`${API}/auth/change-password`).set(bearer(a.token!)).send({ currentPassword: TEST_PASSWORD, newPassword: "Brand#New12345" });
    expect(changed.status).toBe(200);
    for (const r of await gone) expect(r.revoked).toEqual({ reason: "password_changed" });
    expect(await rejection(a.token!)).toBe("AUTH_INVALID_TOKEN");
    const fresh = await connect(changed.body.data.tokens.accessToken);
    expect(fresh.connected).toBe(true);
  });

  it("deactivating a user closes their sockets", async () => {
    const admin = await createUser("ADMIN");
    const t = await createUser("TEACHER", { tenant: admin.tenant });
    const login = await loginViaApi(t.uniqueId);
    const adminLogin = await loginViaApi(admin.uniqueId);
    const s = await connect(login.token!);
    const gone = closed(s);
    const res = await request(getApp()).post(`${API}/school-admin/users/${t.id}/deactivate`).set(bearer(adminLogin.token!));
    expect(res.status).toBe(200);
    expect((await gone).revoked).toEqual({ reason: "deactivated" });
    expect(await rejection(login.token!)).toBe("AUTH_USER_INVALID");
  });
});
