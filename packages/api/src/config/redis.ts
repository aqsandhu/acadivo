/**
 * @file src/config/redis.ts
 * @description Redis client (ioredis) that is OPTIONAL at runtime.
 *
 * `redis` is a facade: while a real Redis connection is ready, commands go to Redis.
 * When REDIS_URL is not set or Redis is unreachable, the same commands run against a
 * small in-process store (with TTL support), so OTPs, token blacklists, locks and
 * counters keep working on a single instance and nothing crashes.
 */

import Redis, { RedisOptions } from "ioredis";
import { env } from "./env";
import { logger } from "../utils/logger";

// ── In-memory fallback ───────────────────────────
type Entry = { value: string; expiresAt: number | null };

class MemoryStore {
  private store = new Map<string, Entry>();

  private live(key: string): Entry | undefined {
    const e = this.store.get(key);
    if (!e) return undefined;
    if (e.expiresAt !== null && e.expiresAt <= Date.now()) {
      this.store.delete(key);
      return undefined;
    }
    return e;
  }

  async get(key: string): Promise<string | null> {
    return this.live(key)?.value ?? null;
  }

  /** Supports `set(k, v)`, `set(k, v, "EX", s)`, `set(k, v, "PX", ms)`, plus "NX". */
  async set(key: string, value: string | number, ...args: Array<string | number>): Promise<"OK" | null> {
    let ttlMs: number | null = null;
    let nx = false;
    for (let i = 0; i < args.length; i++) {
      const a = String(args[i]).toUpperCase();
      if (a === "EX") ttlMs = Number(args[++i]) * 1000;
      else if (a === "PX") ttlMs = Number(args[++i]);
      else if (a === "NX") nx = true;
    }
    if (nx && this.live(key)) return null;
    this.store.set(key, { value: String(value), expiresAt: ttlMs !== null ? Date.now() + ttlMs : null });
    return "OK";
  }

  async setex(key: string, seconds: number, value: string | number): Promise<"OK"> {
    this.store.set(key, { value: String(value), expiresAt: Date.now() + seconds * 1000 });
    return "OK";
  }

  async del(...keys: Array<string | string[]>): Promise<number> {
    let n = 0;
    for (const k of keys.flat()) if (this.store.delete(k)) n++;
    return n;
  }

  async exists(...keys: string[]): Promise<number> {
    return keys.filter((k) => this.live(k)).length;
  }

  async incr(key: string): Promise<number> {
    const e = this.live(key);
    const next = (e ? parseInt(e.value, 10) || 0 : 0) + 1;
    this.store.set(key, { value: String(next), expiresAt: e?.expiresAt ?? null });
    return next;
  }

  async decr(key: string): Promise<number> {
    const e = this.live(key);
    const next = (e ? parseInt(e.value, 10) || 0 : 0) - 1;
    this.store.set(key, { value: String(next), expiresAt: e?.expiresAt ?? null });
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    const e = this.live(key);
    if (!e) return 0;
    e.expiresAt = Date.now() + seconds * 1000;
    return 1;
  }

  async ttl(key: string): Promise<number> {
    const e = this.live(key);
    if (!e) return -2;
    if (e.expiresAt === null) return -1;
    return Math.max(0, Math.ceil((e.expiresAt - Date.now()) / 1000));
  }

  async keys(pattern: string): Promise<string[]> {
    const re = new RegExp("^" + pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
    return [...this.store.keys()].filter((k) => this.live(k) && re.test(k));
  }

  async ping(): Promise<string> {
    return "PONG";
  }

  async flushall(): Promise<"OK"> {
    this.store.clear();
    return "OK";
  }
}

const memory = new MemoryStore();

// ── Real client (only when configured) ───────────
const redisEnabled = env.NODE_ENV !== "test" && Boolean(env.REDIS_URL || process.env.REDIS_HOST);

const options: RedisOptions = {
  lazyConnect: true,
  maxRetriesPerRequest: 1,
  enableOfflineQueue: false,
  connectTimeout: 3000,
  retryStrategy: (times: number) => Math.min(times * 500, 15000),
};

let client: Redis | null = null;
let warned = false;

if (redisEnabled) {
  client = env.REDIS_URL
    ? new Redis(env.REDIS_URL, options)
    : new Redis({ ...options, host: env.REDIS_HOST, port: env.REDIS_PORT, password: env.REDIS_PASSWORD });

  client.on("ready", () => {
    warned = false;
    logger.info("Redis connected");
  });
  client.on("error", (err) => {
    if (!warned) {
      warned = true;
      logger.warn(`Redis unavailable (${err.message}) — using in-memory fallback until it returns`);
    }
  });
  client.connect().catch(() => undefined);
}

/** True when a live Redis connection is serving commands. */
export function isRedisReady(): boolean {
  return client !== null && client.status === "ready";
}

/** Health probe: "up" | "down" (configured but unreachable) | "disabled" (not configured). */
export async function redisHealth(): Promise<{ status: "up" | "down" | "disabled"; latencyMs?: number }> {
  if (!client) return { status: "disabled" };
  if (client.status !== "ready") return { status: "down" };
  const start = Date.now();
  try {
    await client.ping();
    return { status: "up", latencyMs: Date.now() - start };
  } catch {
    return { status: "down" };
  }
}

const passthrough = new Set(["on", "once", "off", "status", "duplicate"]);

/**
 * Redis facade. Typed as ioredis so existing call sites compile; every command falls back
 * to the in-memory store when Redis is not ready or the command fails on the wire.
 */
export const redis: Redis = new Proxy({} as Redis, {
  get(_target, prop: string | symbol) {
    if (typeof prop === "symbol") return undefined;
    if (prop === "status") return client ? client.status : "memory";
    if (prop === "on" || prop === "once" || prop === "off") {
      return (...args: unknown[]) => {
        if (client) (client as any)[prop](...args);
        return redis;
      };
    }
    if (prop === "connect") return async () => undefined;
    if (prop === "quit" || prop === "disconnect") {
      return async () => {
        if (client && client.status !== "end") {
          try {
            await client.quit();
          } catch {
            client.disconnect();
          }
        }
        return "OK";
      };
    }
    if (passthrough.has(prop) && client) return (client as any)[prop];
    return async (...args: unknown[]) => {
      const mem = (memory as any)[prop];
      if (isRedisReady()) {
        try {
          return await (client as any)[prop](...args);
        } catch (err: any) {
          if (typeof mem !== "function") throw err;
          logger.warn(`Redis command ${prop} failed (${err.message}) — using in-memory fallback`);
        }
      }
      if (typeof mem === "function") return mem.apply(memory, args);
      throw new Error(`Redis is unavailable and "${prop}" has no in-memory fallback`);
    };
  },
});

/** Gracefully close the Redis connection (no-op when Redis is disabled). */
export async function closeRedis(): Promise<void> {
  await (redis as any).quit();
}

export default redis;
