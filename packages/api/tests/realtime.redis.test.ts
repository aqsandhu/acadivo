/**
 * Multi-node realtime: two API processes (two copies of the realtime module)
 * sharing Redis. Skipped automatically when Redis is not reachable.
 */
import { accessToken, closeServer, connect, emitAck, fakeDirectory, fakeUser, listen, sleep, waitFor } from "./realtime.helpers";
import http from "http";
import Redis from "ioredis";
import type { Socket as ClientSocket } from "socket.io-client";
import { rolesMayInteract } from "../src/realtime/policy";
import { RedisPresenceStore } from "../src/realtime/presence";

type RealtimeModule = typeof import("../src/realtime");

const REDIS_URL = process.env.REDIS_URL || "redis://localhost:6379";
const run = Date.now().toString(36);
const T1 = `rt-tenant-${run}`;
const teacher = fakeUser(`rt-t-${run}`, "TEACHER", T1);
const student = fakeUser(`rt-s-${run}`, "STUDENT", T1);

function loadIsolated(): RealtimeModule {
  let mod!: RealtimeModule;
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    mod = require("../src/realtime");
  });
  return mod;
}

describe("realtime across two nodes (Redis adapter + shared presence)", () => {
  let redisUp = false;
  let probe: Redis;
  let nodeA: RealtimeModule;
  let nodeB: RealtimeModule;
  let serverA: http.Server;
  let serverB: http.Server;
  let urlA: string;
  let urlB: string;
  const open: ClientSocket[] = [];

  beforeAll(async () => {
    probe = new Redis(REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, retryStrategy: () => null });
    probe.on("error", () => undefined);
    try {
      await probe.connect();
      redisUp = (await probe.ping()) === "PONG";
    } catch {
      redisUp = false;
    }
    if (!redisUp) {
      // eslint-disable-next-line no-console
      process.stdout.write("[realtime.redis.test] Redis not reachable, skipping multi-node tests\n");
      return;
    }
    const opts = () => ({
      redisUrl: REDIS_URL,
      corsOrigins: "*" as const,
      directory: fakeDirectory([teacher, student]),
      canInteract: (a: any, b: any) => rolesMayInteract(a, b),
      presenceHeartbeatMs: 1000,
    });
    nodeA = loadIsolated();
    nodeB = loadIsolated();
    serverA = http.createServer();
    serverB = http.createServer();
    nodeA.initRealtime(serverA, opts());
    nodeB.initRealtime(serverB, opts());
    urlA = await listen(serverA);
    urlB = await listen(serverB);
    await sleep(300); // let both adapters subscribe
  });

  afterAll(async () => {
    open.splice(0).forEach((s) => s.close());
    if (redisUp) {
      await nodeA.closeRealtime();
      await nodeB.closeRealtime();
      await closeServer(serverA);
      await closeServer(serverB);
      const keys = await probe.keys(`acadivo:presence:*${run}*`);
      if (keys.length) await probe.del(...keys);
    }
    probe.disconnect();
  });

  const join = async (url: string, u: typeof teacher) => {
    const s = await connect(url, { token: accessToken(u) });
    open.push(s);
    return s;
  };

  it("emitToUser on node A reaches a socket connected to node B", async () => {
    if (!redisUp) return;
    const s = await join(urlB, student);
    const got = waitFor(s, "notification:new");
    nodeA.emitToUser(student.id, "notification:new", { id: "cross-node" });
    await expect(got).resolves.toEqual({ id: "cross-node" });
    const tenantGot = waitFor(s, "announcement:new");
    nodeA.emitToTenant(T1, "announcement:new", { id: "a" });
    await expect(tenantGot).resolves.toEqual({ id: "a" });
    s.close();
    await sleep(200);
  });

  it("presence and typing work across nodes", async () => {
    if (!redisUp) return;
    const t = await join(urlA, teacher);
    const s = await join(urlB, student);
    await sleep(100);

    const snap = await emitAck(t, "presence:subscribe", { userIds: [student.id] });
    expect(snap).toEqual({ ok: true, presence: [{ userId: student.id, online: true, lastSeen: null }] });
    expect(await nodeA.isUserOnline(student.id)).toBe(true);

    const typing = waitFor(s, "typing");
    expect(await emitAck(t, "typing", { to: student.id, isTyping: true })).toEqual({ ok: true });
    await expect(typing).resolves.toEqual({ from: teacher.id, isTyping: true });

    const offline = waitFor(t, "presence");
    s.close();
    await expect(offline).resolves.toMatchObject({ userId: student.id, online: false });
    const [p] = await nodeA.getPresence([student.id]);
    expect(p.online).toBe(false);
    expect(typeof p.lastSeen).toBe("string");
  });

  it("RedisPresenceStore counts devices and expires connections of a crashed node", async () => {
    if (!redisUp) return;
    const store = new RedisPresenceStore(probe, 1000);
    const uid = `rt-store-${run}`;
    expect(await store.connect(uid, "sock-1")).toBe(true);
    expect(await store.connect(uid, "sock-2")).toBe(false);
    expect((await store.disconnect(uid, "sock-1", new Date())).offline).toBe(false);
    expect((await store.snapshot([uid])).get(uid)?.online).toBe(true);
    // sock-2's node "crashes": no heartbeat, entry goes stale.
    await sleep(1200);
    expect((await store.snapshot([uid])).get(uid)?.online).toBe(false);
    expect(await store.connect(uid, "sock-3")).toBe(true);
    await store.heartbeat([{ userId: uid, socketId: "sock-3" }]);
    const off = await store.disconnect(uid, "sock-3", new Date("2026-12-22T00:00:00.000Z"));
    expect(off.offline).toBe(true);
    expect((await store.snapshot([uid])).get(uid)).toEqual({ online: false, lastSeen: new Date("2026-12-22T00:00:00.000Z") });
  });
});
