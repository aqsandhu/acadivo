/**
 * Acadivo realtime server (Socket.io embedded in the API process).
 *
 * - One deployable: shares the API's HTTP server, port, JWT auth and database.
 * - Clients connect to the API origin, path `/socket.io`, with
 *   `io(API_ORIGIN, { auth: { token: accessToken } })`.
 * - Rooms: `user:{id}`, `tenant:{id}`, `tenant:{id}:role:{ROLE}`, `presence:{id}`.
 * - Multi-node: when REDIS_URL is set, the Redis adapter fans emits out to every
 *   API process and presence is shared through Redis.
 * - Messages are created through REST (communication module), which then calls
 *   `emitToUser(receiverId, SOCKET_EVENTS.MESSAGE_NEW, message)`. Socket handlers
 *   never create messages.
 *
 * Every emit helper is a no-op until `initRealtime()` runs (e.g. in unit tests).
 */
import type http from "http";
import { Server, Socket } from "socket.io";
import Redis from "ioredis";
import { createAdapter } from "@socket.io/redis-adapter";
import { env } from "../config/env";
import { logger } from "../utils/logger";
import { extractToken, RealtimeAuthError, verifySession } from "./auth";
import { prismaDirectory } from "./directory";
import { rooms, SOCKET_ERROR_CODES, SOCKET_EVENTS, SOCKET_PATH } from "./events";
import { defaultInteractionPolicy } from "./policy";
import { MemoryPresenceStore, PresenceStore, RedisPresenceStore } from "./presence";
import { sha256 } from "../utils/crypto";
import { signFileUrls } from "../utils/fileUrl";
import {
  DirectoryUser,
  InteractionPolicy,
  PresenceInfo,
  ReadMessageRow,
  RealtimeDirectory,
  RealtimeOptions,
  RealtimeUser,
  SocketAck,
} from "./types";

export { SOCKET_EVENTS, SOCKET_ERROR_CODES, SOCKET_PATH, rooms } from "./events";
export { rolesMayInteract } from "./policy";
export type { RealtimeUser, RealtimeOptions, PresenceInfo, ReadMessageRow, SocketAck } from "./types";

// ────────────────────────────────────────────────
// State
// ────────────────────────────────────────────────

interface SocketData {
  user: RealtimeUser;
  expiresAt: number | null;
  /** SHA-256 of the access token that authenticated this socket (logout closes exactly these). */
  tokenHash: string;
}

interface RuntimeState {
  server: http.Server;
  presence: PresenceStore;
  directory: RealtimeDirectory;
  canInteract: InteractionPolicy;
  redisClients: Redis[];
  heartbeatTimer: NodeJS.Timeout | null;
  /** socketId → userId for sockets connected to THIS process. */
  localSockets: Map<string, string>;
  expiryTimers: Map<string, NodeJS.Timeout>;
  rateLimit: { points: number; windowMs: number };
  authGraceMs: number;
}

let io: Server | null = null;
let state: RuntimeState | null = null;

const MAX_IDS_PER_REQUEST = 200;
const MAX_ID_LENGTH = 64;
const MAX_TIMEOUT_MS = 2_147_483_647;

function dataOf(socket: Socket): SocketData {
  return socket.data as SocketData;
}

function resolveCorsOrigins(option: RealtimeOptions["corsOrigins"]): string[] | true {
  if (option === "*") return true;
  if (Array.isArray(option)) return option.includes("*") ? true : option;
  const list = [env.WEB_URL, ...(env.CORS_ORIGINS ? env.CORS_ORIGINS.split(",") : [])]
    .map((o) => o.trim())
    .filter(Boolean);
  return list.includes("*") ? true : Array.from(new Set(list));
}

// ────────────────────────────────────────────────
// Init / shutdown
// ────────────────────────────────────────────────

/**
 * Attach Socket.io to the API's HTTP server. Call once, before `server.listen()`.
 * Calling again with the same server returns the existing instance.
 */
export function initRealtime(server: http.Server, options: RealtimeOptions = {}): Server {
  if (io && state) {
    if (state.server === server) return io;
    throw new Error("Realtime is already attached to another HTTP server; call closeRealtime() first");
  }

  const directory: RealtimeDirectory = { ...prismaDirectory, ...(options.directory ?? {}) };
  const canInteract = options.canInteract ?? defaultInteractionPolicy;
  const heartbeatMs = options.presenceHeartbeatMs ?? 30_000;
  const redisUrl = options.redisUrl !== undefined ? options.redisUrl : env.REDIS_URL ?? null;

  const instance = new Server(server, {
    path: SOCKET_PATH,
    cors: { origin: resolveCorsOrigins(options.corsOrigins), methods: ["GET", "POST"], credentials: true },
    transports: ["websocket", "polling"],
    pingInterval: 25_000,
    pingTimeout: 20_000,
    // Socket payloads are small (typing, receipts); content goes through REST.
    maxHttpBufferSize: 64 * 1024,
    // Brief network drops (mobile) resume with rooms and missed events (in-memory adapter).
    connectionStateRecovery: { maxDisconnectionDuration: 2 * 60 * 1000, skipMiddlewares: false },
  });

  const redisClients: Redis[] = [];
  let presence: PresenceStore;
  if (redisUrl) {
    const pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
    const sub = pub.duplicate();
    for (const client of [pub, sub]) {
      client.on("error", (err) => logger.error(`[realtime] Redis error: ${err.message}`));
      redisClients.push(client);
    }
    instance.adapter(createAdapter(pub, sub, { key: "acadivo:socket.io" }));
    presence = new RedisPresenceStore(pub, heartbeatMs * 3);
    logger.info("[realtime] Redis adapter enabled (multi-node)");
  } else {
    presence = new MemoryPresenceStore();
  }

  const runtime: RuntimeState = {
    server,
    presence,
    directory,
    canInteract,
    redisClients,
    heartbeatTimer: null,
    localSockets: new Map(),
    expiryTimers: new Map(),
    rateLimit: options.rateLimit ?? { points: 60, windowMs: 10_000 },
    authGraceMs: options.authGraceMs ?? 30_000,
  };

  if (redisUrl) {
    runtime.heartbeatTimer = setInterval(() => {
      const entries = Array.from(runtime.localSockets, ([socketId, userId]) => ({ socketId, userId }));
      runtime.presence.heartbeat(entries).catch((err) => logger.warn(`[realtime] presence heartbeat failed: ${err.message}`));
    }, heartbeatMs);
    runtime.heartbeatTimer.unref();
  }

  instance.use(async (socket, next) => {
    const token = extractToken(socket);
    if (!token) return next(new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_NO_TOKEN, "Authentication token required"));
    try {
      const session = await verifySession(token, runtime.directory);
      socket.data = { user: session.user, expiresAt: session.expiresAt, tokenHash: sha256(token) } satisfies SocketData;
      next();
    } catch (err) {
      if (err instanceof RealtimeAuthError) {
        logger.debug?.(`[realtime] handshake rejected (${err.data.code}) from ${socket.handshake.address}`);
        return next(err);
      }
      logger.error(`[realtime] handshake error: ${(err as Error)?.message}`);
      next(new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_INTERNAL, "Authentication failed"));
    }
  });

  instance.on("connection", (socket) => onConnection(instance, runtime, socket));

  io = instance;
  state = runtime;
  logger.info(`[realtime] Socket.io ready on path ${SOCKET_PATH}`);
  return instance;
}

/**
 * Stop realtime: disconnect this process's sockets, close Redis clients and reset
 * state so emit helpers become no-ops. The HTTP server itself is left to the caller.
 */
export async function closeRealtime(): Promise<void> {
  const instance = io;
  const runtime = state;
  io = null;
  state = null;
  if (!instance || !runtime) return;
  if (runtime.heartbeatTimer) clearInterval(runtime.heartbeatTimer);
  runtime.expiryTimers.forEach((t) => clearTimeout(t));
  runtime.expiryTimers.clear();
  instance.local.disconnectSockets(true);
  try {
    await instance.of("/").adapter.close?.();
  } catch {
    /* ignore */
  }
  instance.engine.close();
  await runtime.presence.close();
  await Promise.all(
    runtime.redisClients.map((c) =>
      c.quit().catch(() => {
        c.disconnect();
      })
    )
  );
}

/** The Socket.io server, or null before `initRealtime()`. */
export function getIO(): Server | null {
  return io;
}

// ────────────────────────────────────────────────
// Emit helpers (safe no-ops when realtime is not running)
// ────────────────────────────────────────────────

function safeEmit(target: string | string[], event: string, payload: unknown): void {
  if (!io) return;
  try {
    // Private file links inside a payload (attachments, avatars) are signed like in REST responses.
    io.to(target).emit(event, signFileUrls(payload, "internal"));
  } catch (err) {
    logger.warn(`[realtime] emit ${event} failed: ${(err as Error)?.message}`);
  }
}

/** Send an event to a feature room (e.g. `transport:vehicle:{id}`); sockets join such rooms only through a checked handler. */
export function emitToRoom(room: string, event: string, payload: unknown): void {
  if (!room) return;
  safeEmit(room, event, payload);
}

/** Remove every socket of the given users from a feature room (access was withdrawn). */
export function removeUsersFromRoom(userIds: string[], room: string): void {
  if (!io || userIds.length === 0) return;
  try {
    io.in(userIds.map(rooms.user)).socketsLeave(room);
  } catch (err) {
    logger.warn(`[realtime] socketsLeave failed: ${(err as Error)?.message}`);
  }
}

/**
 * Feature modules add their own client→server handlers here (e.g. transport:subscribe). Each
 * handler gets the authenticated user and must do its own authorization before joining a room.
 */
export interface RealtimeExtensionContext {
  socket: Socket;
  user: RealtimeUser;
  /** Register a rate-limited, ack-aware handler (same wrapper the built-in events use). */
  on: (event: string, handler: (payload: unknown) => Promise<SocketAck>) => void;
}
export type RealtimeExtension = (ctx: RealtimeExtensionContext) => void;
const extensions: RealtimeExtension[] = [];
export function registerRealtimeExtension(ext: RealtimeExtension): void {
  if (!extensions.includes(ext)) extensions.push(ext);
}

/** Send an event to every connected device of one user. */
export function emitToUser(userId: string, event: string, payload: unknown): void {
  if (!userId) return;
  safeEmit(rooms.user(userId), event, payload);
}

/** Send an event to several users (each user receives it once). */
export function emitToUsers(userIds: string[], event: string, payload: unknown): void {
  const ids = Array.from(new Set(userIds.filter(Boolean)));
  if (ids.length === 0) return;
  safeEmit(ids.map(rooms.user), event, payload);
}

/** Send an event to everyone connected in one school. */
export function emitToTenant(tenantId: string, event: string, payload: unknown): void {
  if (!tenantId) return;
  safeEmit(rooms.tenant(tenantId), event, payload);
}

/** Send an event to every connected user of one role in one school (e.g. all TEACHERs). */
export function emitToRole(tenantId: string, role: string, event: string, payload: unknown): void {
  if (!tenantId || !role) return;
  safeEmit(rooms.role(tenantId, role), event, payload);
}

/**
 * Seen receipts: tell each sender that `readerId` read their messages, and sync
 * the reader's other devices. Used by the socket `message:read` handler and by
 * the REST mark-as-read endpoint so both send the same payload.
 */
export function emitMessagesRead(readerId: string, messages: ReadMessageRow[], readAt: Date, exceptSocketId?: string): void {
  if (!io || messages.length === 0) return;
  const groups = new Map<string, { senderId: string; conversationId: string | null; ids: string[] }>();
  for (const m of messages) {
    const key = `${m.senderId}|${m.conversationId ?? ""}`;
    const g = groups.get(key) ?? { senderId: m.senderId, conversationId: m.conversationId, ids: [] };
    g.ids.push(m.id);
    groups.set(key, g);
  }
  for (const g of groups.values()) {
    const payload = { messageIds: g.ids, readerId, readAt: readAt.toISOString(), conversationId: g.conversationId };
    if (g.senderId !== readerId) emitToUser(g.senderId, SOCKET_EVENTS.MESSAGE_READ, payload);
    try {
      const op = io.to(rooms.user(readerId));
      (exceptSocketId ? op.except(exceptSocketId) : op).emit(SOCKET_EVENTS.MESSAGE_READ, payload);
    } catch (err) {
      logger.warn(`[realtime] message:read sync failed: ${(err as Error)?.message}`);
    }
  }
}

/** Force-disconnect every device of a user (deactivation, password change, logout-all). */
export function disconnectUser(userId: string, reason = "revoked"): void {
  if (!io || !userId) return;
  try {
    io.to(rooms.user(userId)).emit(SOCKET_EVENTS.SESSION_REVOKED, { reason });
    io.in(rooms.user(userId)).disconnectSockets(true);
  } catch (err) {
    logger.warn(`[realtime] disconnectUser failed: ${(err as Error)?.message}`);
  }
}

/**
 * Close the sockets that were authenticated with one specific access token (single-device
 * logout). Works across nodes through the adapter.
 */
export async function disconnectUserSession(userId: string, tokenHash: string, reason = "logout"): Promise<number> {
  if (!io || !userId || !tokenHash) return 0;
  let closed = 0;
  try {
    const sockets = await io.in(rooms.user(userId)).fetchSockets();
    for (const s of sockets) {
      if ((s.data as Partial<SocketData>)?.tokenHash !== tokenHash) continue;
      s.emit(SOCKET_EVENTS.SESSION_REVOKED, { reason });
      s.disconnect(true);
      closed++;
    }
  } catch (err) {
    logger.warn(`[realtime] disconnectUserSession failed: ${(err as Error)?.message}`);
  }
  return closed;
}

/** Presence of the given users (online flag + last seen). Empty when realtime is off. */
export async function getPresence(userIds: string[]): Promise<PresenceInfo[]> {
  if (!state) return [];
  return presenceFor(state, Array.from(new Set(userIds.filter(Boolean))));
}

export async function isUserOnline(userId: string): Promise<boolean> {
  const [p] = await getPresence([userId]);
  return Boolean(p?.online);
}

// ────────────────────────────────────────────────
// Connection handling
// ────────────────────────────────────────────────

async function presenceFor(runtime: RuntimeState, userIds: string[]): Promise<PresenceInfo[]> {
  if (userIds.length === 0) return [];
  let snap: Map<string, { online: boolean; lastSeen: Date | null }>;
  try {
    snap = await runtime.presence.snapshot(userIds);
  } catch (err) {
    logger.warn(`[realtime] presence snapshot failed: ${(err as Error)?.message}`);
    snap = new Map();
  }
  const needDb = userIds.filter((id) => !snap.get(id)?.online && !snap.get(id)?.lastSeen);
  let dbSeen = new Map<string, Date | null>();
  if (needDb.length > 0) {
    try {
      dbSeen = await runtime.directory.loadLastSeen(needDb);
    } catch (err) {
      logger.warn(`[realtime] lastSeen lookup failed: ${(err as Error)?.message}`);
    }
  }
  return userIds.map((id) => {
    const s = snap.get(id);
    const online = Boolean(s?.online);
    const seen = online ? null : s?.lastSeen ?? dbSeen.get(id) ?? null;
    return { userId: id, online, lastSeen: seen ? seen.toISOString() : null };
  });
}

function isId(v: unknown): v is string {
  return typeof v === "string" && v.length > 0 && v.length <= MAX_ID_LENGTH;
}

function idList(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_IDS_PER_REQUEST) return null;
  if (!v.every(isId)) return null;
  return Array.from(new Set(v as string[]));
}

const invalid = (): SocketAck => ({ ok: false, error: SOCKET_ERROR_CODES.INVALID_PAYLOAD });

/** Users from `ids` that `user` may see (same school, allowed to chat). */
async function permittedUsers(runtime: RuntimeState, user: RealtimeUser, ids: string[]): Promise<DirectoryUser[]> {
  const others = ids.filter((id) => id !== user.userId);
  if (others.length === 0) return [];
  const found = await runtime.directory.lookupUsers(others);
  const checks = await Promise.all(
    others.map(async (id) => {
      const target = found.get(id);
      if (!target) return null;
      return (await runtime.canInteract(user, target)) ? target : null;
    })
  );
  return checks.filter((t): t is DirectoryUser => t !== null);
}

function scheduleExpiry(runtime: RuntimeState, socket: Socket): void {
  const existing = runtime.expiryTimers.get(socket.id);
  if (existing) clearTimeout(existing);
  const { expiresAt } = dataOf(socket);
  if (!expiresAt) return;
  const delay = Math.max(0, Math.min(expiresAt - Date.now(), MAX_TIMEOUT_MS));
  const timer = setTimeout(() => {
    // Tell the client, then give it a short grace period to send `auth:refresh`
    // with a new access token before the socket is closed.
    socket.emit(SOCKET_EVENTS.AUTH_EXPIRED, {
      expiredAt: new Date(expiresAt).toISOString(),
      graceSeconds: Math.round(runtime.authGraceMs / 1000),
    });
    const grace = setTimeout(() => {
      runtime.expiryTimers.delete(socket.id);
      socket.disconnect(true);
    }, runtime.authGraceMs);
    grace.unref();
    runtime.expiryTimers.set(socket.id, grace);
  }, delay);
  timer.unref();
  runtime.expiryTimers.set(socket.id, timer);
}

function onConnection(instance: Server, runtime: RuntimeState, socket: Socket): void {
  const { user } = dataOf(socket);
  socket.join([rooms.user(user.userId), rooms.tenant(user.tenantId), rooms.role(user.tenantId, user.role)]);
  runtime.localSockets.set(socket.id, user.userId);
  scheduleExpiry(runtime, socket);

  // Per-socket fixed-window rate limit for client events.
  let windowStart = Date.now();
  let used = 0;
  const allow = (): boolean => {
    const now = Date.now();
    if (now - windowStart >= runtime.rateLimit.windowMs) {
      windowStart = now;
      used = 0;
    }
    used += 1;
    return used <= runtime.rateLimit.points;
  };

  const on = (event: string, handler: (payload: unknown) => Promise<SocketAck>) => {
    socket.on(event, async (...args: unknown[]) => {
      const last = args[args.length - 1];
      const ack = typeof last === "function" ? (last as (r: SocketAck) => void) : null;
      const payload = ack && args.length === 1 ? undefined : args[0];
      const reply = (r: SocketAck) => {
        if (ack) ack(r);
      };
      if (!allow()) return reply({ ok: false, error: SOCKET_ERROR_CODES.RATE_LIMITED });
      try {
        reply(await handler(payload));
      } catch (err) {
        logger.error(`[realtime] ${event} handler failed: ${(err as Error)?.message}`);
        reply({ ok: false, error: SOCKET_ERROR_CODES.INTERNAL });
      }
    });
  };

  // ── typing ────────────────────────────────────
  on(SOCKET_EVENTS.TYPING, async (payload) => {
    const p = (payload ?? {}) as { to?: unknown; receiverId?: unknown; isTyping?: unknown; conversationId?: unknown };
    const to = p.to ?? p.receiverId;
    if (!isId(to) || typeof p.isTyping !== "boolean") return invalid();
    if (p.conversationId !== undefined && p.conversationId !== null && !isId(p.conversationId)) return invalid();
    const [target] = await permittedUsers(runtime, user, [to]);
    if (!target) return { ok: false, error: SOCKET_ERROR_CODES.FORBIDDEN };
    const out: { from: string; isTyping: boolean; conversationId?: string } = { from: user.userId, isTyping: p.isTyping };
    if (typeof p.conversationId === "string") out.conversationId = p.conversationId;
    instance.to(rooms.user(target.id)).emit(SOCKET_EVENTS.TYPING, out);
    return { ok: true };
  });

  // ── read receipts ─────────────────────────────
  on(SOCKET_EVENTS.MESSAGE_READ, async (payload) => {
    const ids = idList((payload as { messageIds?: unknown } | undefined)?.messageIds);
    if (!ids) return invalid();
    const readAt = new Date();
    const rows = await runtime.directory.markMessagesRead(user.userId, user.tenantId, ids, readAt);
    emitMessagesRead(user.userId, rows, readAt, socket.id);
    return { ok: true, count: rows.length, readAt: readAt.toISOString() };
  });

  // ── presence ──────────────────────────────────
  on(SOCKET_EVENTS.PRESENCE_SUBSCRIBE, async (payload) => {
    const ids = idList((payload as { userIds?: unknown } | undefined)?.userIds);
    if (!ids) return invalid();
    const allowed = await permittedUsers(runtime, user, ids);
    if (allowed.length > 0) await socket.join(allowed.map((u) => rooms.presence(u.id)));
    return { ok: true, presence: await presenceFor(runtime, allowed.map((u) => u.id)) };
  });

  on(SOCKET_EVENTS.PRESENCE_UNSUBSCRIBE, async (payload) => {
    const ids = idList((payload as { userIds?: unknown } | undefined)?.userIds);
    if (!ids) return invalid();
    await Promise.all(ids.map((id) => socket.leave(rooms.presence(id))));
    return { ok: true };
  });

  on(SOCKET_EVENTS.PRESENCE_QUERY, async (payload) => {
    const ids = idList((payload as { userIds?: unknown } | undefined)?.userIds);
    if (!ids) return invalid();
    const allowed = await permittedUsers(runtime, user, ids);
    return { ok: true, presence: await presenceFor(runtime, allowed.map((u) => u.id)) };
  });

  // ── token refresh on a live socket ────────────
  on(SOCKET_EVENTS.AUTH_REFRESH, async (payload) => {
    const token = (payload as { token?: unknown } | undefined)?.token;
    if (typeof token !== "string" || !token) return invalid();
    try {
      const fresh = token.replace(/^Bearer\s+/i, "");
      const session = await verifySession(fresh, runtime.directory);
      if (session.user.userId !== user.userId) return { ok: false, error: SOCKET_ERROR_CODES.FORBIDDEN };
      dataOf(socket).expiresAt = session.expiresAt;
      dataOf(socket).tokenHash = sha256(fresh);
      scheduleExpiry(runtime, socket);
      return { ok: true, expiresAt: session.expiresAt ? new Date(session.expiresAt).toISOString() : null };
    } catch (err) {
      if (err instanceof RealtimeAuthError) return { ok: false, error: err.data.code };
      throw err;
    }
  });

  // ── feature modules (transport tracking, …) ───
  for (const ext of extensions) {
    try {
      ext({ socket, user, on });
    } catch (err) {
      logger.error(`[realtime] extension failed to register: ${(err as Error)?.message}`);
    }
  }

  socket.on("disconnect", () => {
    const timer = runtime.expiryTimers.get(socket.id);
    if (timer) clearTimeout(timer);
    runtime.expiryTimers.delete(socket.id);
    runtime.localSockets.delete(socket.id);
    const at = new Date();
    runtime.presence
      .disconnect(user.userId, socket.id, at)
      .then(async ({ offline }) => {
        if (!offline) return;
        instance
          .to(rooms.presence(user.userId))
          .emit(SOCKET_EVENTS.PRESENCE, { userId: user.userId, online: false, lastSeen: at.toISOString() });
        await runtime.directory.persistLastSeen(user.userId, at);
      })
      .catch((err) => logger.warn(`[realtime] presence disconnect failed: ${err.message}`));
  });

  // Presence + ready signal (async; handlers above are already registered).
  void (async () => {
    try {
      const cameOnline = await runtime.presence.connect(user.userId, socket.id);
      if (!socket.connected) {
        // Disconnected while we were registering: undo.
        await runtime.presence.disconnect(user.userId, socket.id, new Date());
        return;
      }
      if (cameOnline) {
        instance
          .to(rooms.presence(user.userId))
          .emit(SOCKET_EVENTS.PRESENCE, { userId: user.userId, online: true, lastSeen: null });
      }
    } catch (err) {
      logger.warn(`[realtime] presence connect failed: ${(err as Error)?.message}`);
    }
    const { expiresAt } = dataOf(socket);
    socket.emit(SOCKET_EVENTS.SESSION_READY, {
      userId: user.userId,
      tenantId: user.tenantId,
      role: user.role,
      uniqueId: user.uniqueId,
      expiresAt: expiresAt ? new Date(expiresAt).toISOString() : null,
      recovered: socket.recovered,
      serverTime: new Date().toISOString(),
    });
  })();
}
