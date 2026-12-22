/**
 * Default (Prisma) data access for the realtime server.
 */
import { prisma } from "../lib/prisma";
import { logger } from "../utils/logger";
import { AuthUserRecord, DirectoryUser, ReadMessageRow, RealtimeDirectory } from "./types";
import { redis } from "../config/redis";
import { sha256 } from "../utils/crypto";

/** Same key the HTTP auth middleware checks (middleware/auth `tokenBlacklistKey`). */
async function isTokenRevoked(token: string): Promise<boolean> {
  try {
    return Boolean(await redis.get(`blacklist:${sha256(token)}`));
  } catch {
    return false; // store unavailable: the token still expires within minutes
  }
}

const LOOKUP_TTL_MS = 60 * 1000;
const LOOKUP_MAX = 20_000;
const lookupCache = new Map<string, { user: DirectoryUser | null; expires: number }>();

export function clearDirectoryCache(): void {
  lookupCache.clear();
}

async function loadAuthUser(userId: string): Promise<AuthUserRecord | null> {
  const u = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      role: true,
      tenantId: true,
      uniqueId: true,
      firstName: true,
      lastName: true,
      isActive: true,
      isDeleted: true,
      passwordChangedAt: true,
      tenant: { select: { status: true, isDeleted: true } },
    },
  });
  if (!u) return null;
  return {
    id: u.id,
    role: u.role,
    tenantId: u.tenantId,
    uniqueId: u.uniqueId,
    firstName: u.firstName,
    lastName: u.lastName,
    isActive: u.isActive,
    isDeleted: u.isDeleted,
    passwordChangedAt: u.passwordChangedAt,
    // A deleted school reads as "DELETED" so the handshake blocks it like any non-ACTIVE status.
    tenantStatus: u.tenant ? (u.tenant.isDeleted ? "DELETED" : u.tenant.status) : null,
  };
}

async function lookupUsers(userIds: string[]): Promise<Map<string, DirectoryUser>> {
  const out = new Map<string, DirectoryUser>();
  const now = Date.now();
  const missing: string[] = [];
  for (const id of new Set(userIds)) {
    const hit = lookupCache.get(id);
    if (hit && hit.expires > now) {
      if (hit.user) out.set(id, hit.user);
    } else {
      missing.push(id);
    }
  }
  if (missing.length > 0) {
    const rows = await prisma.user.findMany({
      where: { id: { in: missing } },
      select: { id: true, role: true, tenantId: true, isActive: true, isDeleted: true },
    });
    const found = new Map(rows.map((r) => [r.id, r]));
    for (const id of missing) {
      const r = found.get(id);
      const user: DirectoryUser | null = r
        ? { id: r.id, role: r.role, tenantId: r.tenantId, isActive: r.isActive && !r.isDeleted }
        : null;
      if (lookupCache.size >= LOOKUP_MAX) {
        const oldest = lookupCache.keys().next().value;
        if (oldest !== undefined) lookupCache.delete(oldest);
      }
      lookupCache.set(id, { user, expires: now + LOOKUP_TTL_MS });
      if (user) out.set(id, user);
    }
  }
  return out;
}

async function markMessagesRead(
  readerId: string,
  tenantId: string,
  messageIds: string[],
  readAt: Date
): Promise<ReadMessageRow[]> {
  const rows = await prisma.message.findMany({
    where: { id: { in: messageIds }, receiverId: readerId, tenantId, isDeleted: false },
    select: { id: true, senderId: true, conversationId: true, isRead: true },
  });
  const unread = rows.filter((r) => !r.isRead).map((r) => r.id);
  if (unread.length > 0) {
    await prisma.message.updateMany({
      where: { id: { in: unread }, receiverId: readerId, tenantId, isRead: false },
      data: { isRead: true, readAt },
    });
  }
  return rows.map((r) => ({ id: r.id, senderId: r.senderId, conversationId: r.conversationId }));
}

async function persistLastSeen(userId: string, at: Date): Promise<void> {
  try {
    await prisma.user.update({ where: { id: userId }, data: { lastSeenAt: at } });
  } catch (err) {
    logger.warn(`[realtime] could not store lastSeenAt for ${userId}: ${(err as Error)?.message}`);
  }
}

async function loadLastSeen(userIds: string[]): Promise<Map<string, Date | null>> {
  const out = new Map<string, Date | null>();
  if (userIds.length === 0) return out;
  const rows = await prisma.user.findMany({
    where: { id: { in: userIds } },
    select: { id: true, lastSeenAt: true },
  });
  for (const r of rows) out.set(r.id, r.lastSeenAt ?? null);
  return out;
}

export const prismaDirectory: RealtimeDirectory = {
  loadAuthUser,
  lookupUsers,
  markMessagesRead,
  persistLastSeen,
  loadLastSeen,
  isTokenRevoked,
};
