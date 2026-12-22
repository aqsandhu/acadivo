/**
 * @file src/middleware/tenantGuard.ts
 * @description Tenant isolation guard.
 *
 * - Regular users: any tenant id named in the request (header `x-tenant-id`, `:tenantId` param,
 *   `tenantId` in query/body) must equal their own tenant, otherwise 403. `req.resolvedTenantId`
 *   is set to their tenant.
 * - SUPER_ADMIN: may name any tenant (cross-tenant operations); `req.resolvedTenantId` is the
 *   named tenant, or their own (SYSTEM) tenant when none is named.
 *
 * Controllers must still filter every query by tenant; this guard is defense in depth.
 */

import { Request, Response, NextFunction, RequestHandler } from "express";
import { ApiError } from "../utils/ApiError";

function requestedTenantId(req: Request): string | undefined {
  const header = req.headers["x-tenant-id"];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const fromQuery = typeof req.query?.tenantId === "string" ? (req.query.tenantId as string) : undefined;
  const fromBody = typeof req.body?.tenantId === "string" ? (req.body.tenantId as string) : undefined;
  return fromHeader || req.params?.tenantId || fromBody || fromQuery || undefined;
}

/**
 * @param allowSuperAdmin when false, SUPER_ADMIN is held to their own tenant like everyone else.
 */
export function tenantGuard(allowSuperAdmin = true): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const user = req.user;
    if (!user) {
      return next(ApiError.unauthorized("Authentication required", "TENANT_UNAUTHORIZED"));
    }

    const requested = requestedTenantId(req);

    if (allowSuperAdmin && user.role === "SUPER_ADMIN") {
      req.resolvedTenantId = requested || user.tenantId || undefined;
      return next();
    }

    if (!user.tenantId) {
      return next(ApiError.forbidden("User is not associated with a tenant", "TENANT_MISSING"));
    }
    if (requested && requested !== user.tenantId) {
      return next(ApiError.forbidden("Cross-tenant access denied", "TENANT_MISMATCH"));
    }

    req.resolvedTenantId = user.tenantId;
    next();
  };
}

export const tenantIsolation = tenantGuard;
export default tenantGuard;
