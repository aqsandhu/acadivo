/**
 * Presence tracking (online / offline / last seen), multi-device aware.
 *
 * A user is online while at least one of their sockets is connected.
 * - MemoryPresenceStore: single API process.
 * - RedisPresenceStore: several API processes behind a load balancer. Each
 *   connection is a member of a sorted set scored by its last heartbeat, so a
 *   crashed node's sockets expire instead of keeping users "online" forever.
 */
import type Redis from "ioredis";

export interface PresenceStore {
  /** Register a connection. Resolves true when the user just came online. */
  connect(userId: string, socketId: string): Promise<boolean>;
  /** Remove a connection. `offline` is true when it was the user's last one. */
  disconnect(userId: string, socketId: string, at: Date): Promise<{ offline: boolean }>;
  /** Keep connections alive (no-op for memory). */
  heartbeat(entries: Array<{ userId: string; socketId: string }>): Promise<void>;
  /** Online flag and last-seen time (if known) per user. */
  snapshot(userIds: string[]): Promise<Map<string, { online: boolean; lastSeen: Date | null }>>;
  close(): Promise<void>;
}

export class MemoryPresenceStore implements PresenceStore {
  private sockets = new Map<string, Set<string>>();
  private lastSeen = new Map<string, Date>();

  async connect(userId: string, socketId: string): Promise<boolean> {
    let set = this.sockets.get(userId);
    const wasOffline = !set || set.size === 0;
    if (!set) {
      set = new Set();
      this.sockets.set(userId, set);
    }
    set.add(socketId);
    return wasOffline;
  }

  async disconnect(userId: string, socketId: string, at: Date): Promise<{ offline: boolean }> {
    const set = this.sockets.get(userId);
    if (!set || !set.delete(socketId)) return { offline: false };
    if (set.size > 0) return { offline: false };
    this.sockets.delete(userId);
    this.lastSeen.set(userId, at);
    return { offline: true };
  }

  async heartbeat(): Promise<void> {
    /* nothing to refresh in memory */
  }

  async snapshot(userIds: string[]): Promise<Map<string, { online: boolean; lastSeen: Date | null }>> {
    const out = new Map<string, { online: boolean; lastSeen: Date | null }>();
    for (const id of userIds) {
      const online = (this.sockets.get(id)?.size ?? 0) > 0;
      out.set(id, { online, lastSeen: online ? null : this.lastSeen.get(id) ?? null });
    }
    return out;
  }

  async close(): Promise<void> {
    this.sockets.clear();
    this.lastSeen.clear();
  }
}

const KEY_PREFIX = "acadivo:presence";
const LAST_SEEN_TTL_S = 60 * 60 * 24 * 30;

export class RedisPresenceStore implements PresenceStore {
  constructor(
    private readonly redis: Redis,
    /** Connection entries older than this are considered dead. */
    private readonly staleAfterMs: number
  ) {}

  private socketsKey(userId: string) {
    return `${KEY_PREFIX}:sockets:${userId}`;
  }

  private lastSeenKey(userId: string) {
    return `${KEY_PREFIX}:lastseen:${userId}`;
  }

  async connect(userId: string, socketId: string): Promise<boolean> {
    const now = Date.now();
    const key = this.socketsKey(userId);
    const res = await this.redis
      .multi()
      .zremrangebyscore(key, "-inf", now - this.staleAfterMs)
      .zcard(key)
      .zadd(key, now, socketId)
      .pexpire(key, this.staleAfterMs * 2)
      .exec();
    const before = Number(res?.[1]?.[1] ?? 0);
    return before === 0;
  }

  async disconnect(userId: string, socketId: string, at: Date): Promise<{ offline: boolean }> {
    const key = this.socketsKey(userId);
    const res = await this.redis
      .multi()
      .zrem(key, socketId)
      .zremrangebyscore(key, "-inf", Date.now() - this.staleAfterMs)
      .zcard(key)
      .exec();
    const removed = Number(res?.[0]?.[1] ?? 0);
    const remaining = Number(res?.[2]?.[1] ?? 0);
    if (removed === 0 || remaining > 0) return { offline: false };
    await this.redis.set(this.lastSeenKey(userId), at.toISOString(), "EX", LAST_SEEN_TTL_S);
    return { offline: true };
  }

  async heartbeat(entries: Array<{ userId: string; socketId: string }>): Promise<void> {
    if (entries.length === 0) return;
    const now = Date.now();
    const pipe = this.redis.pipeline();
    for (const { userId, socketId } of entries) {
      const key = this.socketsKey(userId);
      pipe.zadd(key, now, socketId);
      pipe.pexpire(key, this.staleAfterMs * 2);
    }
    await pipe.exec();
  }

  async snapshot(userIds: string[]): Promise<Map<string, { online: boolean; lastSeen: Date | null }>> {
    const out = new Map<string, { online: boolean; lastSeen: Date | null }>();
    if (userIds.length === 0) return out;
    const min = Date.now() - this.staleAfterMs;
    const pipe = this.redis.pipeline();
    for (const id of userIds) {
      pipe.zcount(this.socketsKey(id), min, "+inf");
      pipe.get(this.lastSeenKey(id));
    }
    const res = (await pipe.exec()) ?? [];
    userIds.forEach((id, i) => {
      const count = Number(res[i * 2]?.[1] ?? 0);
      const seen = res[i * 2 + 1]?.[1] as string | null | undefined;
      const online = count > 0;
      out.set(id, { online, lastSeen: online || !seen ? null : new Date(seen) });
    });
    return out;
  }

  async close(): Promise<void> {
    /* the Redis client is owned and closed by the realtime server */
  }
}
