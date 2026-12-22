import http from "http";
import net from "net";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { loadRealtime, RealtimeModule, startStandalone, StandaloneHandle } from "../src";
import { signToken } from "../../api/src/utils/jwt";

type ApiRealtime = typeof import("../../api/src/realtime");

const T1 = "socket-test-tenant";
const teacher = {
  id: "sock-t1",
  role: "TEACHER",
  tenantId: T1,
  uniqueId: "TCH-SOCK-0001",
  firstName: "Test",
  lastName: "Teacher",
  isActive: true,
  isDeleted: false,
  passwordChangedAt: null,
  tenantStatus: "ACTIVE",
};

const directory = {
  async loadAuthUser(id: string) {
    return id === teacher.id ? teacher : null;
  },
  async lookupUsers() {
    return new Map();
  },
  async markMessagesRead() {
    return [];
  },
  async persistLastSeen() {},
  async loadLastSeen(ids: string[]) {
    return new Map(ids.map((id) => [id, null]));
  },
};

const token = () =>
  signToken({ userId: teacher.id, role: teacher.role, tenantId: T1, uniqueId: teacher.uniqueId, type: "access" });

function isolatedRealtime(): ApiRealtime {
  let mod!: ApiRealtime;
  jest.isolateModules(() => {
    // Same module id the launcher uses (mapped to the API source in jest.config.js).
    mod = require("@acadivo/api/dist/realtime");
  });
  return mod;
}

function connect(url: string): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(url, { transports: ["websocket"], reconnection: false, forceNew: true, auth: { token: token() } });
    s.once("session:ready", () => resolve(s));
    s.once("connect_error", (e) => {
      s.close();
      reject(e);
    });
  });
}

function waitFor<T = unknown>(s: ClientSocket, event: string, ms = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout: ${event}`)), ms);
    s.once(event, (p: T) => {
      clearTimeout(t);
      resolve(p);
    });
  });
}

function get(url: string): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let data = "";
        res.on("data", (c) => (data += c));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }));
      })
      .on("error", reject);
  });
}

function redisReachable(): Promise<boolean> {
  return new Promise((resolve) => {
    const sock = net.connect(6379, "127.0.0.1");
    sock.setTimeout(500);
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
    sock.once("timeout", () => {
      sock.destroy();
      resolve(false);
    });
  });
}

describe("@acadivo/socket standalone launcher", () => {
  it("loads the API's realtime module (single implementation)", () => {
    const mod = loadRealtime();
    expect(typeof mod.initRealtime).toBe("function");
    expect(typeof mod.closeRealtime).toBe("function");
    expect(typeof mod.getIO).toBe("function");
  });

  it("refuses to start without Redis unless explicitly allowed", async () => {
    // Load first: the API env loader may read REDIS_URL from packages/api/.env.
    const realtime = isolatedRealtime() as unknown as RealtimeModule;
    const saved = process.env.REDIS_URL;
    delete process.env.REDIS_URL;
    try {
      await expect(startStandalone({ port: 0, realtime })).rejects.toThrow(/REDIS_URL/);
      expect(realtime.getIO()).toBeNull();
    } finally {
      if (saved !== undefined) process.env.REDIS_URL = saved;
    }
  });

  describe("single node", () => {
    let node: StandaloneHandle;
    let realtime: ApiRealtime;

    beforeAll(async () => {
      realtime = isolatedRealtime();
      node = await startStandalone({
        port: 0,
        host: "127.0.0.1",
        requireRedis: false,
        realtime: realtime as unknown as RealtimeModule,
        realtimeOptions: { redisUrl: null, corsOrigins: "*", directory },
      });
    });

    afterAll(async () => {
      await node.close();
    });

    it("serves /health and 404s other paths", async () => {
      const health = await get(`${node.url}/health`);
      expect(health.status).toBe(200);
      expect(health.body).toMatchObject({ status: "ok", service: "acadivo-socket" });
      const other = await get(`${node.url}/nope`);
      expect(other.status).toBe(404);
    });

    it("authenticates sockets and delivers emits through the shared implementation", async () => {
      const s = await connect(node.url);
      const got = waitFor(s, "notification:new");
      realtime.emitToUser(teacher.id, "notification:new", { id: "n1" });
      await expect(got).resolves.toEqual({ id: "n1" });
      s.close();
    });

    it("rejects connections without a token", async () => {
      const err = await new Promise<any>((resolve) => {
        const s = ioClient(node.url, { transports: ["websocket"], reconnection: false, forceNew: true });
        s.once("connect_error", (e) => {
          s.close();
          resolve(e);
        });
      });
      expect(err.data).toEqual({ code: "AUTH_NO_TOKEN" });
    });
  });

  describe("scaling next to the API (shared Redis)", () => {
    it("an emit made by the API process reaches a socket connected to the standalone node", async () => {
      if (!(await redisReachable())) {
        process.stdout.write("[socket test] Redis not reachable, skipping scaling test\n");
        return;
      }
      const redisUrl = process.env.REDIS_URL || "redis://127.0.0.1:6379";
      const api = isolatedRealtime();
      const apiServer = http.createServer();
      api.initRealtime(apiServer, { redisUrl, directory, corsOrigins: "*" });

      const node = await startStandalone({
        port: 0,
        host: "127.0.0.1",
        realtime: isolatedRealtime() as unknown as RealtimeModule,
        realtimeOptions: { redisUrl, directory, corsOrigins: "*" },
      });
      try {
        await new Promise((r) => setTimeout(r, 300));
        const s = await connect(node.url);
        const got = waitFor(s, "message:new");
        api.emitToUser(teacher.id, "message:new", { id: "from-api" });
        await expect(got).resolves.toEqual({ id: "from-api" });
        s.close();
      } finally {
        await node.close();
        await api.closeRealtime();
      }
    });
  });
});
