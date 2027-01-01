/**
 * @file src/middleware/auditLog.ts
 * @description Audit trail middleware.
 *
 *  - `auditLog({ action, entityType })` — explicit, for a specific sensitive route.
 *  - `auditTrail()` — generic, mounted once on the API: records every successful state-changing
 *    request (POST/PUT/PATCH/DELETE) of an authenticated user with a redacted copy of the body.
 *
 * Entries are written after the response finishes and never block or fail the request.
 */

import { Request, Response, NextFunction, RequestHandler } from "express";
import { AuditAction, AuditSeverity } from "@prisma/client";
import { recordAudit, actionFromMethod, redactForAudit } from "../services/audit.service";
import { auditMarkOf } from "../lib/requestContext";

export interface AuditLogOptions {
  action: AuditAction | string;
  entityType?: string;
  entityId?: string;
  severity?: AuditSeverity;
  oldValues?: Record<string, unknown>;
  newValues?: Record<string, unknown>;
  /** Also record failed (4xx/5xx) attempts. Default false. */
  includeFailures?: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** "/api/v1/school-admin/students/<uuid>" → { entityType: "school-admin/students", entityId: "<uuid>" } */
export function describeRequest(req: Request): { entityType: string; entityId: string | null } {
  const segments = req.originalUrl.split("?")[0].replace(/^\/api\/v\d+\//, "").split("/").filter(Boolean);
  const ids = segments.filter((s) => UUID.test(s));
  const names = segments.filter((s) => !UUID.test(s));
  return {
    entityType: names.slice(0, 3).join("/") || "root",
    entityId: (req.params?.id as string | undefined) || ids[ids.length - 1] || null,
  };
}

function write(req: Request, res: Response, startedAt: number, options: Partial<AuditLogOptions>): void {
  const user = req.user;
  if (!user?.tenantId) return;
  const info = describeRequest(req);
  void recordAudit({
    tenantId: req.resolvedTenantId || user.tenantId,
    userId: user.id,
    action: options.action ?? actionFromMethod(req.method),
    entityType: options.entityType || info.entityType,
    entityId: options.entityId || info.entityId,
    oldValues: options.oldValues,
    newValues: options.newValues ?? {
      method: req.method,
      path: req.originalUrl.split("?")[0],
      statusCode: res.statusCode,
      durationMs: Date.now() - startedAt,
      ...(req.body && typeof req.body === "object" && Object.keys(req.body).length ? { body: redactForAudit(req.body) as Record<string, unknown> } : {}),
    },
    ipAddress: req.ip,
    userAgent: req.headers["user-agent"] as string | undefined,
    severity: options.severity,
  });
}

/** Explicit audit entry for one route. */
export function auditLog(options: AuditLogOptions): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const startedAt = Date.now();
    res.on("finish", () => {
      if (res.statusCode >= 400 && !options.includeFailures) return;
      write(req, res, startedAt, options);
    });
    next();
  };
}

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
/** Chatty or self-auditing endpoints the generic trail skips. */
/** Also skipped: previews (nothing is added or changed), an advertisement being shown (counted in that ad's own statistics) and a person switching their own language, theme or sounds. */
/** … nor requests that only look something up: clash checks, "is this person here already", a chat being read. */
const SKIP = [/\/notifications(\/|$)/, /\/communication\/messages/, /\/auth\//, /\/health/, /\/typing/, /\/(view|click|impression)$/, /(\/|-)preview$/, /\/(check-clashes|people-check)$/, /\/conversations\/[^/]+\/read$/, /\/users\/me\/preferences$/];

/** True for the endpoints the generic trail leaves out. */
export const trailSkips = (path: string) => SKIP.some((re) => re.test(path));

/** Generic audit trail for every successful mutating request of a signed-in user. */
export function auditTrail(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!MUTATING.has(req.method) || process.env.AUDIT_TRAIL === "off") return next();
    const startedAt = Date.now();
    res.on("finish", () => {
      if (res.statusCode >= 400 || !req.user) return;
      const path = req.originalUrl.split("?")[0];
      if (trailSkips(path)) return;
      // The service already wrote its own entry for this deed (who, what, old and new values): no echo.
      if (auditMarkOf(req).explicit) return;
      write(req, res, startedAt, {});
    });
    next();
  };
}
