/**
 * Handshake authentication for the realtime server.
 *
 * Accepts an ACCESS token only (refresh, reset and 2FA "verify" tokens are
 * rejected), from `auth.token` (preferred) or an `Authorization: Bearer` header.
 * Tokens in the query string are not accepted (they end up in access logs).
 * The user must exist, be active, not deleted, belong to an active school, and
 * the token must be newer than the user's last password change and must not be on the logout
 * blacklist.
 */
import { isPlatformRole } from "../utils/roles";
import type { Socket } from "socket.io";
import { verifyToken, TokenPayload } from "../utils/jwt";
import { SOCKET_ERROR_CODES, SocketErrorCode } from "./events";
import { RealtimeDirectory, RealtimeRole, RealtimeUser } from "./types";

const ROLES = new Set<RealtimeRole>(["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"]);

export class RealtimeAuthError extends Error {
  data: { code: SocketErrorCode };
  constructor(code: SocketErrorCode, message: string) {
    super(message);
    this.name = "RealtimeAuthError";
    this.data = { code };
  }
}

export function extractToken(socket: Pick<Socket, "handshake">): string | null {
  const fromAuth = socket.handshake.auth?.token;
  const header = socket.handshake.headers?.authorization;
  const raw = typeof fromAuth === "string" && fromAuth ? fromAuth : typeof header === "string" ? header : "";
  const token = raw.replace(/^Bearer\s+/i, "").trim();
  return token || null;
}

export interface VerifiedSession {
  user: RealtimeUser;
  /** Token expiry in ms since epoch (null if the token has no exp). */
  expiresAt: number | null;
}

/** Verify an access token and the user behind it. Throws RealtimeAuthError. */
export async function verifySession(token: string, directory: RealtimeDirectory): Promise<VerifiedSession> {
  let decoded: TokenPayload & { iat?: number; exp?: number };
  try {
    decoded = verifyToken(token, "access") as TokenPayload & { iat?: number; exp?: number };
  } catch (err) {
    const code = (err as { code?: string })?.code === "TOKEN_EXPIRED"
      ? SOCKET_ERROR_CODES.AUTH_TOKEN_EXPIRED
      : SOCKET_ERROR_CODES.AUTH_INVALID_TOKEN;
    throw new RealtimeAuthError(code, code === SOCKET_ERROR_CODES.AUTH_TOKEN_EXPIRED ? "Token has expired" : "Invalid token");
  }
  if (!decoded || decoded.type !== "access" || typeof decoded.userId !== "string" || !decoded.userId) {
    throw new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_INVALID_TOKEN, "Invalid token type");
  }

  // A token ended by logout must not open (or refresh) a socket for its remaining minutes.
  if (directory.isTokenRevoked && (await directory.isTokenRevoked(token))) {
    throw new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_INVALID_TOKEN, "Token has been revoked");
  }

  let record;
  try {
    record = await directory.loadAuthUser(decoded.userId);
  } catch {
    throw new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_INTERNAL, "Could not verify user");
  }
  if (!record || !record.isActive || record.isDeleted || !ROLES.has(record.role as RealtimeRole)) {
    throw new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_USER_INVALID, "User not found or inactive");
  }
  if (record.passwordChangedAt && typeof decoded.iat === "number") {
    // iat has 1s resolution; allow tokens issued in the same second as the change.
    if (decoded.iat * 1000 < record.passwordChangedAt.getTime() - 1000) {
      throw new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_INVALID_TOKEN, "Token issued before password change");
    }
  }
  if (!isPlatformRole(record.role) && record.tenantStatus && record.tenantStatus !== "ACTIVE") {
    throw new RealtimeAuthError(SOCKET_ERROR_CODES.AUTH_TENANT_INACTIVE, "School account is not active");
  }

  return {
    user: {
      userId: record.id,
      role: record.role as RealtimeRole,
      // The database is the source of truth for role and school, not the token.
      tenantId: record.tenantId,
      uniqueId: record.uniqueId,
      name: `${record.firstName} ${record.lastName}`.trim(),
    },
    expiresAt: typeof decoded.exp === "number" ? decoded.exp * 1000 : null,
  };
}
