/**
 * @file src/lib/requestContext.ts
 * @description Per-request context (AsyncLocalStorage). Created for every HTTP request by
 * `requestContextMiddleware`; `authMiddleware` records the authenticated user in it.
 *
 * Used by:
 *  - the tenant guard in lib/prisma.ts (defense in depth: a non-platform caller must never issue
 *    an unscoped bulk query on tenant data),
 *  - audit helpers that want the caller's IP / user agent without threading `req` everywhere.
 *
 * Background work (cron jobs, socket handlers, scripts) has no context and is not guarded.
 */

import { AsyncLocalStorage } from "async_hooks";
import type { Request, Response, NextFunction } from "express";

export interface ContextUser {
  id: string;
  role: string;
  tenantId: string;
}

export interface RequestContext {
  user: ContextUser | null;
  ip?: string;
  userAgent?: string;
  /** "GET /api/v1/…" — names the request in tenant-guard reports. */
  route?: string;
  /** 1 while inside `withoutTenantGuard`. */
  guardOff: number;
  /** Shared by every context of one HTTP request: see `markExplicitAudit`. */
  auditMark?: AuditMark;
}

/**
 * One deed, one audit row. A service that writes its own, richer audit entry for a change
 * ("Tenant SUSPEND, old → new status") marks the request; the generic audit trail
 * (middleware/auditLog `auditTrail`) then does not add a second "PATCH /schools/:id/status" row.
 */
export interface AuditMark {
  explicit: boolean;
}
const auditMarks = new WeakMap<object, AuditMark>();

/** The mark of this request (created on first use). */
export function auditMarkOf(req: object): AuditMark {
  let m = auditMarks.get(req);
  if (!m) auditMarks.set(req, (m = { explicit: false }));
  return m;
}

/** Called by explicit audit writers for a state-changing deed. */
export function markExplicitAudit(req?: object | null): void {
  const m = req ? auditMarkOf(req) : storage.getStore()?.auditMark;
  if (m) m.explicit = true;
}

const storage = new AsyncLocalStorage<RequestContext>();

export function getRequestContext(): RequestContext | undefined {
  return storage.getStore();
}

/** Run `fn` inside a fresh context (HTTP middleware and tests). */
export function runWithRequestContext<T>(ctx: Partial<RequestContext>, fn: () => T): T {
  return storage.run({ user: null, guardOff: 0, ...ctx }, fn);
}

const routeOf = (req: Request) => `${req.method} ${(req.originalUrl || req.url || "").split("?")[0]}`.slice(0, 200);

/** Express middleware: one context per request. Mount before any route. */
export function requestContextMiddleware(req: Request, _res: Response, next: NextFunction): void {
  const ua = req.headers["user-agent"];
  storage.run({ user: null, guardOff: 0, ip: req.ip, userAgent: typeof ua === "string" ? ua : undefined, route: routeOf(req), auditMark: auditMarkOf(req) }, next);
}

/** Record the caller in the current context (if there is one). */
export function setContextUser(user: ContextUser | null): void {
  const ctx = storage.getStore();
  if (ctx) ctx.user = user;
}

/**
 * Called by authMiddleware once the caller is known: continue the request inside a context that
 * carries the user. A fresh `run` (instead of mutating the outer store) because body parsers and
 * other stream-driven middleware can resume the chain outside the context it started in.
 */
export function continueAsUser(req: Request, user: ContextUser, next: () => void): void {
  const ua = req.headers["user-agent"];
  storage.run({ user, guardOff: 0, ip: req.ip, userAgent: typeof ua === "string" ? ua : undefined, route: routeOf(req), auditMark: auditMarkOf(req) }, next);
}

/** IP / user agent of the current request (empty object outside a request). */
export function contextClient(): { ipAddress?: string; userAgent?: string } {
  const ctx = storage.getStore();
  return ctx ? { ipAddress: ctx.ip, userAgent: ctx.userAgent } : {};
}

/**
 * Deliberately run a cross-tenant / identity-scoped bulk query inside a request (e.g. "all of MY
 * sessions", platform-wide advertisements shown to a school user). Every call site is a reviewed
 * exception — keep the callback as small as possible.
 */
export function withoutTenantGuard<T>(fn: () => Promise<T>): Promise<T> {
  const ctx = storage.getStore();
  if (!ctx) return fn();
  // Prisma promises are lazy: await inside the run, or the query would start outside of it.
  return storage.run({ ...ctx, guardOff: 1 }, async () => await fn());
}
