/**
 * @file src/middleware/auth.ts
 * @description JWT authentication + role authorization.
 *
 * `authMiddleware` verifies the Bearer access token, then loads the user from the database so
 * role / tenant / active state are always current (a demoted or deactivated user loses access
 * immediately, whatever their token says). It sets:
 *
 *   req.user = { id, userId, role, tenantId, uniqueId, permissions, type }   (id === userId)
 *
 * `authorize(...roles)` is the role guard used at mount level and inside module routers.
 */

import { Request, Response, NextFunction, RequestHandler } from "express";
import { verifyToken, TokenPayload } from "../utils/jwt";
import { ApiError } from "../utils/ApiError";
import { prisma } from "../lib/prisma";
import { redis } from "../config/redis";
import { tenantStateOf, tenantBlockedError } from "../modules/super-admin/platform.helpers";
import { continueAsUser } from "../lib/requestContext";
import { sha256 } from "../utils/crypto";
import { normalizeLang } from "../i18n/lang";
import { isPlatformRole } from "../utils/roles";

export interface AuthUser extends Omit<TokenPayload, "tenantId"> {
  /** Same value as userId. */
  id: string;
  userId: string;
  role: string;
  /** Every account belongs to a tenant (super admins belong to the internal SYSTEM tenant). */
  tenantId: string;
  uniqueId: string;
  /** Super-admin granular permissions ([] / undefined = full access). */
  permissions?: string[];
  /** The person's saved app language ("en" | "ur") — used for error messages and notifications. */
  language?: string;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: AuthUser;
      resolvedTenantId?: string;
    }
  }
}

/** Redis key helper: auth module may blacklist an access token on logout. */
export const tokenBlacklistKey = (token: string) => `blacklist:${sha256(token)}`;

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header && header.startsWith("Bearer ")) return header.substring(7).trim() || null;
  return null;
}

export async function authMiddleware(req: Request, _res: Response, next: NextFunction): Promise<void> {
  const token = extractToken(req);
  if (!token) {
    return next(ApiError.unauthorized("Access token required", "AUTH_NO_TOKEN"));
  }

  try {
    const decoded = verifyToken(token, "access") as TokenPayload & Record<string, unknown>;

    // Only full access tokens may call the API. Refresh / reset / verify / 2FA-pending tokens are rejected.
    if (
      (decoded.type && decoded.type !== "access") ||
      decoded.twoFactorPending === true ||
      decoded.pending2FA === true ||
      decoded.temp === true ||
      (typeof decoded.purpose === "string" && decoded.purpose !== "access")
    ) {
      return next(ApiError.unauthorized("Invalid token type", "AUTH_INVALID_TOKEN"));
    }
    if (!decoded.userId) {
      return next(ApiError.unauthorized("Invalid token", "AUTH_INVALID_TOKEN"));
    }

    try {
      if (await redis.get(tokenBlacklistKey(token))) {
        return next(ApiError.unauthorized("Token has been revoked", "AUTH_TOKEN_REVOKED"));
      }
    } catch {
      /* blacklist store unavailable — continue with DB checks */
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        role: true,
        tenantId: true,
        uniqueId: true,
        isActive: true,
        isDeleted: true,
        passwordChangedAt: true,
        language: true,
        tenant: { select: { status: true, isDeleted: true } },
      },
    });

    if (!user || !user.isActive || user.isDeleted) {
      return next(ApiError.unauthorized("User not found or inactive", "AUTH_USER_INVALID"));
    }

    // Tokens issued before the last password change are no longer valid.
    const iat = typeof decoded.iat === "number" ? decoded.iat : undefined;
    if (iat && user.passwordChangedAt && iat * 1000 < user.passwordChangedAt.getTime() - 1000) {
      return next(ApiError.unauthorized("Password was changed. Please sign in again.", "AUTH_PASSWORD_CHANGED"));
    }

    // School users of an INACTIVE / PENDING / SUSPENDED / deleted school lose access at once.
    // Platform accounts (internal SYSTEM tenant) are exempt.
    if (!isPlatformRole(user.role)) {
      const state = tenantStateOf(user.tenant);
      if (!state.active) return next(tenantBlockedError(state));
    }

    const permissions = Array.isArray((decoded as any).permissions) ? ((decoded as any).permissions as string[]) : undefined;

    // The saved app language decides the language of error messages when a request does not
    // say (Accept-Language). The apps save it through PUT /users/me/preferences when it changes.
    const language = normalizeLang(user.language);

    req.user = {
      ...(decoded as TokenPayload),
      id: user.id,
      userId: user.id,
      role: user.role,
      tenantId: user.tenantId,
      uniqueId: user.uniqueId,
      permissions,
      language,
      type: "access",
    };
    // The rest of the request runs with the caller on record (tenant guard, audit helpers).
    continueAsUser(req, { id: user.id, role: user.role, tenantId: user.tenantId }, () => next());
  } catch (err) {
    next(err);
  }
}

/** Alias for route-level use. */
export const authenticate = authMiddleware;

/**
 * Role guard factory. Accepts roles as arguments or a single array.
 * 401 when unauthenticated, 403 when the role is not allowed.
 */
export function authorize(...allowedRoles: Array<string | string[]>): RequestHandler {
  const roles = allowedRoles.flat();
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(ApiError.unauthorized("Authentication required", "AUTH_REQUIRED"));
    }
    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden("You do not have permission to perform this action", "RBAC_FORBIDDEN"));
    }
    next();
  };
}

export const requireRoles = authorize;

export const requireSuperAdmin = authorize("SUPER_ADMIN");
export const requireAdmin = authorize("ADMIN", "SUPER_ADMIN");
export const requirePrincipal = authorize("PRINCIPAL", "SUPER_ADMIN");
export const requireTeacher = authorize("TEACHER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN");
export const requireStudent = authorize("STUDENT", "SUPER_ADMIN");
export const requireParent = authorize("PARENT", "SUPER_ADMIN");

/**
 * Request type for controllers behind `authMiddleware` (user is always present).
 * Generic parameters mirror Express so `AuthRequest<{ id: string }>` works.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface AuthRequest<P = any, ResBody = any, ReqBody = any, ReqQuery = any> extends Request<P, ResBody, ReqBody, ReqQuery> {
  user: AuthUser;
}
