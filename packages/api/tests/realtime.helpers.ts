/**
 * Helpers for the realtime (Socket.io) tests. Import this FIRST in a test file:
 * it fills in env defaults before src/config/env is loaded.
 */
import "./realtime.env";
import http from "http";
import { AddressInfo } from "net";
import { io as ioClient, Socket as ClientSocket } from "socket.io-client";
import { signToken } from "../src/utils/jwt";
import type { AuthUserRecord, DirectoryUser, ReadMessageRow, RealtimeDirectory } from "../src/realtime/types";

export interface FakeUser extends AuthUserRecord {}

export function fakeUser(id: string, role: string, tenantId: string, extra: Partial<FakeUser> = {}): FakeUser {
  return {
    id,
    role,
    tenantId,
    uniqueId: `${role.slice(0, 3)}-${tenantId}-${id}`,
    firstName: "Test",
    lastName: id,
    isActive: true,
    isDeleted: false,
    passwordChangedAt: null,
    tenantStatus: "ACTIVE",
    ...extra,
  };
}

/** In-memory directory for tests (no database). */
export function fakeDirectory(users: FakeUser[], messages: Array<ReadMessageRow & { receiverId: string; tenantId: string }> = []) {
  const byId = new Map(users.map((u) => [u.id, u]));
  const read = new Set<string>();
  const lastSeen = new Map<string, Date>();
  const dir: RealtimeDirectory & { read: Set<string>; lastSeen: Map<string, Date> } = {
    read,
    lastSeen,
    async loadAuthUser(id) {
      return byId.get(id) ?? null;
    },
    async lookupUsers(ids) {
      const out = new Map<string, DirectoryUser>();
      for (const id of ids) {
        const u = byId.get(id);
        if (u) out.set(id, { id: u.id, role: u.role, tenantId: u.tenantId, isActive: u.isActive && !u.isDeleted });
      }
      return out;
    },
    async markMessagesRead(readerId, tenantId, ids) {
      const rows = messages.filter((m) => ids.includes(m.id) && m.receiverId === readerId && m.tenantId === tenantId);
      rows.forEach((r) => read.add(r.id));
      return rows.map(({ id, senderId, conversationId }) => ({ id, senderId, conversationId }));
    },
    async persistLastSeen(userId, at) {
      lastSeen.set(userId, at);
    },
    async loadLastSeen(ids) {
      return new Map(ids.map((id) => [id, lastSeen.get(id) ?? null]));
    },
  };
  return dir;
}

export function accessToken(u: { id: string; role: string; tenantId: string; uniqueId: string }, expiresIn: string | number = "15m"): string {
  return signToken(
    { userId: u.id, role: u.role, tenantId: u.tenantId, uniqueId: u.uniqueId, type: "access" },
    { expiresIn: expiresIn as any }
  );
}

export async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

export async function closeServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

export interface ConnectOptions {
  token?: string;
  headers?: Record<string, string>;
}

/** Connect and wait for `session:ready`. Rejects with the connect_error. */
export function connect(url: string, opts: ConnectOptions = {}): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const socket = ioClient(url, {
      path: "/socket.io",
      transports: ["websocket"],
      reconnection: false,
      forceNew: true,
      auth: opts.token !== undefined ? { token: opts.token } : {},
      extraHeaders: opts.headers,
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error("connect timeout"));
    }, 5000);
    socket.once("session:ready", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("connect_error", (err: Error & { data?: { code?: string } }) => {
      clearTimeout(timer);
      socket.close();
      reject(err);
    });
  });
}

/** Resolve with the first `event` payload, or reject after `ms`. */
export function waitFor<T = any>(socket: ClientSocket, event: string, ms = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout waiting for ${event}`)), ms);
    socket.once(event, (payload: T) => {
      clearTimeout(timer);
      resolve(payload);
    });
  });
}

/** Resolve true if `event` does NOT arrive within `ms`. */
export function expectNoEvent(socket: ClientSocket, event: string, ms = 300): Promise<boolean> {
  return new Promise((resolve) => {
    const handler = () => {
      clearTimeout(timer);
      resolve(false);
    };
    const timer = setTimeout(() => {
      socket.off(event, handler);
      resolve(true);
    }, ms);
    socket.once(event, handler);
  });
}

export function emitAck<T = any>(socket: ClientSocket, event: string, payload?: unknown): Promise<T> {
  return socket.timeout(3000).emitWithAck(event, payload) as Promise<T>;
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
