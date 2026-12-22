/**
 * @acadivo/socket — optional standalone realtime node.
 *
 * Realtime runs INSIDE the API process (packages/api/src/realtime): one
 * deployable that shares the API's port, JWT auth and database. This package
 * does not contain a second implementation. It only launches extra
 * socket-only nodes that reuse the API's realtime module, for horizontal
 * scaling. Such nodes must share Redis (REDIS_URL) with the API so that
 * `emitToUser()` calls made by the API reach sockets connected here.
 *
 * Runtime requirements: the API must be built (`npm run build -w @acadivo/api`)
 * and the node needs the API's environment (DATABASE_URL, JWT_* secrets, REDIS_URL).
 */
import http from "http";
import type { AddressInfo } from "net";

/** The subset of the API realtime module used here (packages/api/src/realtime/index.ts). */
export interface RealtimeModule {
  initRealtime(server: http.Server, options?: Record<string, unknown>): unknown;
  closeRealtime(): Promise<void>;
  getIO(): unknown;
}

/** Module id of the API realtime build; overridable for custom layouts. */
export const REALTIME_MODULE_ID = process.env.ACADIVO_REALTIME_MODULE || "@acadivo/api/dist/realtime";

/** Load the API's realtime module (the single implementation). */
export function loadRealtime(moduleId: string = REALTIME_MODULE_ID): RealtimeModule {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const mod = require(moduleId) as Partial<RealtimeModule>;
  if (!mod || typeof mod.initRealtime !== "function" || typeof mod.closeRealtime !== "function") {
    throw new Error(`${moduleId} does not export initRealtime/closeRealtime; build @acadivo/api first`);
  }
  return mod as RealtimeModule;
}

export interface StandaloneOptions {
  port?: number;
  host?: string;
  /** Defaults to loadRealtime(). */
  realtime?: RealtimeModule;
  /** Passed through to initRealtime (e.g. redisUrl, corsOrigins). */
  realtimeOptions?: Record<string, unknown>;
  /** Refuse to start without Redis (default true): a node without Redis never sees API emits. */
  requireRedis?: boolean;
}

export interface StandaloneHandle {
  server: http.Server;
  url: string;
  close(): Promise<void>;
}

/** Start a socket-only node with a `/health` endpoint. */
export async function startStandalone(options: StandaloneOptions = {}): Promise<StandaloneHandle> {
  const redisUrl = (options.realtimeOptions?.redisUrl as string | null | undefined) ?? process.env.REDIS_URL;
  if (options.requireRedis !== false && !redisUrl) {
    throw new Error("REDIS_URL is required for a standalone realtime node (it must share Redis with the API)");
  }
  const realtime = options.realtime ?? loadRealtime();
  const startedAt = Date.now();

  const server = http.createServer((req, res) => {
    if (req.method === "GET" && (req.url === "/health" || req.url === "/health/")) {
      const body = JSON.stringify({
        status: realtime.getIO() ? "ok" : "starting",
        service: "acadivo-socket",
        uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
        timestamp: new Date().toISOString(),
      });
      res.writeHead(realtime.getIO() ? 200 : 503, { "Content-Type": "application/json" });
      res.end(body);
      return;
    }
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ success: false, message: "Not found" }));
  });

  realtime.initRealtime(server, options.realtimeOptions ?? {});

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port ?? 5001, options.host ?? "0.0.0.0", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const { port, address } = server.address() as AddressInfo;
  const host = address === "::" || address === "0.0.0.0" ? "127.0.0.1" : address;

  return {
    server,
    url: `http://${host}:${port}`,
    async close() {
      await realtime.closeRealtime();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
