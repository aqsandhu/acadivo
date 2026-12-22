import { accessToken, closeServer, connect, emitAck, fakeDirectory, fakeUser, listen, sleep, waitFor } from "./realtime.helpers";
import http from "http";
import jwt from "jsonwebtoken";
import { signToken } from "../src/utils/jwt";
import { closeRealtime, getIO, initRealtime, emitToUser } from "../src/realtime";
import { rolesMayInteract } from "../src/realtime/policy";

const T1 = "tenant-1";
const teacher = fakeUser("t1", "TEACHER", T1);
const inactive = fakeUser("x1", "STUDENT", T1, { isActive: false });
const deleted = fakeUser("x2", "STUDENT", T1, { isDeleted: true });
const suspended = fakeUser("z1", "PRINCIPAL", "tenant-z", { tenantStatus: "SUSPENDED" });
const pending = fakeUser("z2", "TEACHER", "tenant-p", { tenantStatus: "PENDING" });
const removed = fakeUser("z3", "STUDENT", "tenant-r", { tenantStatus: "DELETED" });
const pwChanged = fakeUser("p1", "PARENT", T1, { passwordChangedAt: new Date(Date.now() + 60_000) });

describe("realtime handshake auth", () => {
  let server: http.Server;
  let url: string;

  beforeEach(async () => {
    server = http.createServer();
    initRealtime(server, {
      redisUrl: null,
      corsOrigins: "*",
      directory: fakeDirectory([teacher, inactive, deleted, suspended, pending, removed, pwChanged]),
      canInteract: (a, b) => rolesMayInteract(a, b),
      authGraceMs: 500,
    });
    url = await listen(server);
  });

  afterEach(async () => {
    await closeRealtime();
    await closeServer(server);
  });

  const codeOf = async (p: Promise<unknown>) => {
    try {
      await p;
      return "CONNECTED";
    } catch (err) {
      return (err as { data?: { code?: string } }).data?.code ?? (err as Error).message;
    }
  };

  it("rejects a connection without a token", async () => {
    expect(await codeOf(connect(url))).toBe("AUTH_NO_TOKEN");
  });

  it("rejects a malformed or wrongly signed token", async () => {
    expect(await codeOf(connect(url, { token: "not-a-jwt" }))).toBe("AUTH_INVALID_TOKEN");
    const forged = jwt.sign({ userId: teacher.id, role: "TEACHER", tenantId: T1, type: "access" }, "wrong-secret");
    expect(await codeOf(connect(url, { token: forged }))).toBe("AUTH_INVALID_TOKEN");
  });

  it("rejects refresh tokens and 2FA temporary (verify) tokens", async () => {
    const base = { userId: teacher.id, role: teacher.role, tenantId: T1, uniqueId: teacher.uniqueId };
    expect(await codeOf(connect(url, { token: signToken({ ...base, type: "refresh" }) }))).toBe("AUTH_INVALID_TOKEN");
    expect(await codeOf(connect(url, { token: signToken({ ...base, type: "verify" }, { expiresIn: "5m" }) }))).toBe(
      "AUTH_INVALID_TOKEN"
    );
  });

  it("rejects an expired token", async () => {
    const token = jwt.sign(
      { userId: teacher.id, role: "TEACHER", tenantId: T1, uniqueId: teacher.uniqueId, type: "access", exp: Math.floor(Date.now() / 1000) - 10 },
      process.env.JWT_ACCESS_SECRET as string
    );
    expect(await codeOf(connect(url, { token }))).toBe("AUTH_TOKEN_EXPIRED");
  });

  it("rejects inactive, deleted and unknown users", async () => {
    expect(await codeOf(connect(url, { token: accessToken(inactive) }))).toBe("AUTH_USER_INVALID");
    expect(await codeOf(connect(url, { token: accessToken(deleted) }))).toBe("AUTH_USER_INVALID");
    expect(await codeOf(connect(url, { token: accessToken(fakeUser("ghost", "TEACHER", T1)) }))).toBe("AUTH_USER_INVALID");
  });

  it("rejects users of a suspended school", async () => {
    expect(await codeOf(connect(url, { token: accessToken(suspended) }))).toBe("AUTH_TENANT_INACTIVE");
    expect(await codeOf(connect(url, { token: accessToken(pending) }))).toBe("AUTH_TENANT_INACTIVE");
    expect(await codeOf(connect(url, { token: accessToken(removed) }))).toBe("AUTH_TENANT_INACTIVE");
  });

  it("rejects tokens issued before the last password change", async () => {
    expect(await codeOf(connect(url, { token: accessToken(pwChanged) }))).toBe("AUTH_INVALID_TOKEN");
  });

  it("accepts a valid access token and takes role/school from the database, not the token", async () => {
    const tampered = signToken({ userId: teacher.id, role: "SUPER_ADMIN", tenantId: "other-school", uniqueId: "x", type: "access" });
    const s = await new Promise<any>((resolve, reject) => {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const c = require("socket.io-client").io(url, { transports: ["websocket"], reconnection: false, forceNew: true, auth: { token: tampered } });
      c.once("session:ready", (p: unknown) => resolve({ c, p }));
      c.once("connect_error", reject);
    });
    expect(s.p).toMatchObject({ userId: teacher.id, tenantId: T1, role: "TEACHER", uniqueId: teacher.uniqueId, recovered: false });
    expect(typeof s.p.expiresAt).toBe("string");
    s.c.close();
  });

  it("accepts the token from an Authorization: Bearer header and a 'Bearer ' prefixed auth.token", async () => {
    const a = await connect(url, { headers: { Authorization: `Bearer ${accessToken(teacher)}` } });
    const b = await connect(url, { token: `Bearer ${accessToken(teacher)}` });
    expect(a.connected && b.connected).toBe(true);
    a.close();
    b.close();
  });

  it("sends auth:expired when the access token expires and disconnects after the grace period", async () => {
    const s = await connect(url, { token: accessToken(teacher, 2) });
    const expired = waitFor<any>(s, "auth:expired", 4000);
    const disconnected = waitFor<string>(s, "disconnect", 5000);
    const e = await expired;
    expect(typeof e.expiredAt).toBe("string");
    expect(e.graceSeconds).toBe(1);
    expect(s.connected).toBe(true); // still inside the grace period
    await expect(disconnected).resolves.toBe("io server disconnect");
  });

  it("keeps the socket when auth:refresh arrives during the grace period", async () => {
    const s = await connect(url, { token: accessToken(teacher, 2) });
    await waitFor(s, "auth:expired", 4000);
    const ack = await emitAck(s, "auth:refresh", { token: accessToken(teacher, "15m") });
    expect(ack.ok).toBe(true);
    await sleep(800);
    expect(s.connected).toBe(true);
    s.close();
  });

  it("auth:refresh extends a live socket and refuses another user's token", async () => {
    const s = await connect(url, { token: accessToken(teacher, 2) });
    const ack = await emitAck(s, "auth:refresh", { token: accessToken(teacher, "15m") });
    expect(ack.ok).toBe(true);
    expect(new Date(ack.expiresAt).getTime()).toBeGreaterThan(Date.now() + 60_000);

    const other = await emitAck(s, "auth:refresh", { token: accessToken(pwChanged) });
    expect(other).toEqual({ ok: false, error: "AUTH_INVALID_TOKEN" });
    const bad = await emitAck(s, "auth:refresh", {});
    expect(bad).toEqual({ ok: false, error: "INVALID_PAYLOAD" });

    await sleep(2500); // past the original 2s expiry
    expect(s.connected).toBe(true);
    s.close();
  });
});

describe("realtime when not initialized", () => {
  it("emit helpers are no-ops and getIO() is null", () => {
    expect(getIO()).toBeNull();
    expect(() => emitToUser("anyone", "notification:new", { id: 1 })).not.toThrow();
  });
});
