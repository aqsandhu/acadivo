/**
 * @file src/modules/auth/token.service.ts
 * @description Access / refresh / 2FA token issuing.
 *
 * - Access token: utils/jwt signToken(type "access") — what authMiddleware accepts.
 * - Refresh token: JWT (refresh secret) carrying jti = RefreshToken row id + familyId.
 *   Stored hashed. Every refresh rotates (old row revoked, new row in the same family).
 *   Presenting an already-rotated token = reuse → whole family revoked.
 * - 2FA token: type "2fa", signed with a key derived from the access secret (so it can never
 *   verify as an access token), 5 minutes, only accepted by /auth/2fa/verify.
 */

import crypto from "crypto";
import jwt, { JwtPayload } from "jsonwebtoken";
import { prisma } from "../../config/database";
import { env } from "../../config/env";
import { signToken, JWT_ALGORITHM } from "../../utils/jwt";
import { ApiError } from "../../utils/ApiError";
import { sha256 } from "../../utils/crypto";

export interface TokenUser {
  id: string;
  role: string;
  tenantId: string | null;
  uniqueId: string;
}

export interface ClientInfo {
  ipAddress?: string;
  userAgent?: string;
}

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresIn: string;
  refreshTokenExpiresAt: string;
}

const REFRESH_TTL_MS = parseDuration(env.JWT_REFRESH_EXPIRY, 7 * 24 * 3600 * 1000);
const TWO_FA_TTL = "5m";

export function parseDuration(value: string | undefined, fallbackMs: number): number {
  if (!value) return fallbackMs;
  const m = /^(\d+)\s*(ms|s|m|h|d)?$/.exec(value.trim());
  if (!m) return fallbackMs;
  const n = Number(m[1]);
  const unit = m[2] ?? "s";
  const mult = unit === "ms" ? 1 : unit === "s" ? 1000 : unit === "m" ? 60000 : unit === "h" ? 3600000 : 86400000;
  return n * mult;
}

function twoFactorSecret(): string {
  return crypto.createHash("sha256").update(`${env.JWT_ACCESS_SECRET}|acadivo-2fa-challenge`).digest("hex");
}

function base(user: TokenUser) {
  return { userId: user.id, role: user.role, tenantId: user.tenantId, uniqueId: user.uniqueId };
}

export function signAccessToken(user: TokenUser): string {
  // The random id keeps two sign-ins of one account in the same second apart: without it both devices
  // hold the very same token, and logging out on one (which blacklists it) signs the other out too.
  return signToken({ ...base(user), type: "access" }, { jwtid: crypto.randomUUID() });
}

async function createRefreshRow(user: TokenUser, familyId: string, client: ClientInfo) {
  const id = crypto.randomUUID();
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS);
  const token = jwt.sign(
    { ...base(user), type: "refresh", fam: familyId },
    env.JWT_REFRESH_SECRET,
    { jwtid: id, algorithm: JWT_ALGORITHM, expiresIn: Math.floor(REFRESH_TTL_MS / 1000) }
  );
  await prisma.refreshToken.create({
    data: {
      id,
      userId: user.id,
      familyId,
      tokenHash: sha256(token),
      expiresAt,
      ipAddress: client.ipAddress?.slice(0, 100),
      userAgent: client.userAgent?.slice(0, 500),
    },
  });
  return { id, token, expiresAt };
}

/** Issue a fresh access + refresh pair (new rotation family = new session). */
export async function issueTokens(user: TokenUser, client: ClientInfo = {}): Promise<TokenPair> {
  const row = await createRefreshRow(user, crypto.randomUUID(), client);
  return {
    accessToken: signAccessToken(user),
    refreshToken: row.token,
    accessTokenExpiresIn: env.JWT_ACCESS_EXPIRY,
    refreshTokenExpiresAt: row.expiresAt.toISOString(),
  };
}

/** Rotate a refresh token. Detects reuse and revokes the whole family. */
export async function rotateRefreshToken(refreshToken: string, client: ClientInfo = {}) {
  let decoded: JwtPayload & { userId?: string; type?: string; fam?: string };
  try {
    decoded = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, { algorithms: [JWT_ALGORITHM] }) as typeof decoded;
  } catch {
    throw ApiError.unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN");
  }
  if (decoded.type !== "refresh" || !decoded.jti || !decoded.userId) {
    throw ApiError.unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN");
  }
  const row = await prisma.refreshToken.findUnique({ where: { id: decoded.jti } });
  if (!row || row.tokenHash !== sha256(refreshToken) || row.userId !== decoded.userId) {
    throw ApiError.unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN");
  }
  if (row.revokedAt) {
    // Reuse of a rotated/revoked token: assume theft, kill the whole session family.
    await revokeFamily(row.familyId, "reuse_detected");
    throw ApiError.unauthorized("Refresh token has been revoked", "REFRESH_TOKEN_REUSED");
  }
  if (row.expiresAt < new Date()) {
    throw ApiError.unauthorized("Invalid or expired refresh token", "INVALID_REFRESH_TOKEN");
  }

  const users = await prisma.$queryRaw<Array<{ id: string; role: string; tenantId: string; uniqueId: string; isActive: boolean; isDeleted: boolean }>>`
    SELECT "id", "role"::text AS "role", "tenantId", "uniqueId", "isActive", "isDeleted" FROM "User" WHERE "id" = ${row.userId} LIMIT 1`;
  const user = users[0];
  if (!user || !user.isActive || user.isDeleted) {
    await revokeFamily(row.familyId, "user_inactive");
    throw ApiError.unauthorized("Account is not active", "ACCOUNT_INACTIVE");
  }

  const next = await createRefreshRow(user, row.familyId, client);
  // Conditional update: only one concurrent rotation of the same token can win.
  const res = await prisma.refreshToken.updateMany({
    where: { id: row.id, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: "rotated", replacedById: next.id, lastUsedAt: new Date() },
  });
  if (res.count === 0) {
    await revokeFamily(row.familyId, "reuse_detected");
    throw ApiError.unauthorized("Refresh token has been revoked", "REFRESH_TOKEN_REUSED");
  }
  return {
    user,
    tokens: {
      accessToken: signAccessToken(user),
      refreshToken: next.token,
      accessTokenExpiresIn: env.JWT_ACCESS_EXPIRY,
      refreshTokenExpiresAt: next.expiresAt.toISOString(),
    } as TokenPair,
  };
}

export async function revokeFamily(familyId: string, reason: string) {
  await prisma.refreshToken.updateMany({
    where: { familyId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/** Revoke the session a refresh token belongs to (logout). Silently ignores bad tokens. */
export async function revokeRefreshToken(refreshToken: string, userId: string): Promise<boolean> {
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
  if (!row || row.userId !== userId) return false;
  await revokeFamily(row.familyId, "logout");
  return true;
}

/**
 * End every session of a user (logout-all, password change / reset, admin reset, deactivation).
 * Live realtime connections are closed too — a socket must not outlive the session that opened it.
 */
export async function revokeAllForUser(userId: string, reason: string, exceptFamilyId?: string) {
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null, ...(exceptFamilyId ? { NOT: { familyId: exceptFamilyId } } : {}) },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
  try {
    // Lazy import: realtime pulls in socket.io, which token helpers used by scripts do not need.
    const { disconnectUser } = await import("../../realtime");
    disconnectUser(userId, reason);
  } catch {
    /* realtime not running */
  }
}

/** The session (family) a refresh token belongs to; undefined when it is missing or not valid. */
function sessionIdOf(refreshToken: string | undefined, userId: string): string | undefined {
  if (!refreshToken) return undefined;
  try {
    const d = jwt.verify(refreshToken, env.JWT_REFRESH_SECRET, { algorithms: [JWT_ALGORITHM] }) as JwtPayload & { userId?: string; fam?: string };
    return d.userId === userId ? d.fam : undefined;
  } catch {
    return undefined;
  }
}

/** `refreshToken` (the browser's cookie) marks which row is the device the person is holding. */
export async function listSessions(userId: string, refreshToken?: string) {
  const currentId = sessionIdOf(refreshToken, userId);
  const rows = await prisma.refreshToken.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: "desc" },
    select: { familyId: true, ipAddress: true, userAgent: true, createdAt: true, expiresAt: true },
  });
  return rows.map((r) => ({
    id: r.familyId,
    current: r.familyId === currentId,
    ipAddress: r.ipAddress,
    userAgent: r.userAgent,
    lastActiveAt: r.createdAt,
    expiresAt: r.expiresAt,
  }));
}

export async function revokeSession(userId: string, familyId: string): Promise<boolean> {
  const res = await prisma.refreshToken.updateMany({
    where: { userId, familyId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: "session_revoked" },
  });
  return res.count > 0;
}

// ── 2FA challenge token ──

export function signTwoFactorToken(userId: string): string {
  return jwt.sign({ userId, type: "2fa" }, twoFactorSecret(), { algorithm: JWT_ALGORITHM, expiresIn: TWO_FA_TTL });
}

export function verifyTwoFactorToken(token: string): string {
  try {
    const decoded = jwt.verify(token, twoFactorSecret(), { algorithms: [JWT_ALGORITHM] }) as JwtPayload & { userId?: string; type?: string };
    if (decoded.type !== "2fa" || !decoded.userId) throw new Error("bad type");
    return decoded.userId;
  } catch {
    throw ApiError.unauthorized("Two-factor session expired. Please log in again.", "INVALID_2FA_TOKEN");
  }
}

// ── Password-setup token (temporary password accepted → may choose an own password) ──

function passwordSetupSecret(): string {
  return crypto.createHash("sha256").update(`${env.JWT_ACCESS_SECRET}|acadivo-password-setup`).digest("hex");
}

/** 10 minutes, type "pwd-setup", own derived key: can never verify as an access / refresh / 2FA token. */
export function signPasswordSetupToken(userId: string): string {
  return jwt.sign({ userId, type: "pwd-setup" }, passwordSetupSecret(), { algorithm: JWT_ALGORITHM, expiresIn: "10m" });
}

export function verifyPasswordSetupToken(token: string): string {
  try {
    const decoded = jwt.verify(token, passwordSetupSecret(), { algorithms: [JWT_ALGORITHM] }) as JwtPayload & { userId?: string; type?: string };
    if (decoded.type !== "pwd-setup" || !decoded.userId) throw new Error("bad type");
    return decoded.userId;
  } catch {
    throw ApiError.unauthorized("This step has expired. Please sign in again with your temporary password.", "INVALID_SETUP_TOKEN");
  }
}

/** Refresh-token lifetime in seconds (also the Max-Age of the web refresh cookie). */
export const REFRESH_TTL_SECONDS = Math.floor(REFRESH_TTL_MS / 1000);
