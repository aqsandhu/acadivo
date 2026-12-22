/**
 * @file src/lib/prisma.ts
 * @description PrismaClient singleton + two middlewares:
 *
 * 1. Soft delete — for the core entity models below, `delete`/`deleteMany` become updates that set
 *    `isDeleted = true, deletedAt = now()` (and `isActive = false` where the model has it), and
 *    reads (`find*`, `count`, `aggregate`, `groupBy`) hide soft-deleted rows unless the caller
 *    filters on `isDeleted` explicitly. Deactivated (isActive=false) rows are NOT hidden — callers
 *    decide whether they want inactive records.
 *
 * 2. Tenant context (opt-in) — inside `runWithTenant(tenantId, fn)`, queries on models that have a
 *    `tenantId` column are automatically scoped to that tenant when the caller did not scope them.
 *    Used by background jobs; request handlers filter by `req.user.tenantId` explicitly.
 *
 * 3. Tenant guard (defense in depth) — while an HTTP request of a non-platform user is being
 *    served (lib/requestContext), a `findMany` / `updateMany` / `deleteMany` on a tenant-scoped
 *    model whose `where` does not scope the query (see `whereIsScoped`) is a bug: it throws in
 *    development and test, and is logged (never thrown) in production. Override with
 *    TENANT_GUARD=throw|log|off. This is NOT row-level security; it only catches code that forgot
 *    its tenant filter before it ships.
 */

import { Prisma, PrismaClient } from "@prisma/client";
import { AsyncLocalStorage } from "async_hooks";
import fs from "fs";
import { getRequestContext } from "./requestContext";

// ── Tenant context ───────────────────────────────
const tenantStorage = new AsyncLocalStorage<string | null>();

export function runWithTenant<T>(tenantId: string | null, fn: () => Promise<T>): Promise<T> {
  return tenantStorage.run(tenantId, fn);
}

export function getTenantContext(): string | null {
  return tenantStorage.getStore() ?? null;
}

// ── Model metadata (from the generated client) ───
const modelFields = new Map<string, Set<string>>();
for (const model of Prisma.dmmf.datamodel.models) {
  modelFields.set(model.name, new Set(model.fields.map((f) => f.name)));
}
const hasField = (model: string | undefined, field: string) => !!model && !!modelFields.get(model)?.has(field);

/** Models whose deletes are soft. Everything else is hard-deleted. */
export const SOFT_DELETE_MODELS = new Set(
  ["Tenant", "User", "Student", "Teacher", "Parent", "Principal", "SchoolAdmin", "Class", "Section", "Subject", "Homework", "Announcement", "FeeStructure", "Advertisement"].filter(
    (m) => hasField(m, "isDeleted")
  )
);

const READ_ACTIONS = new Set(["findUnique", "findUniqueOrThrow", "findFirst", "findFirstOrThrow", "findMany", "count", "aggregate", "groupBy"]);

// ── Tenant guard ─────────────────────────────────

/** Models that carry a tenantId column (everything a school owns). */
export const TENANT_SCOPED_MODELS = new Set(Array.from(modelFields.entries()).filter(([, f]) => f.has("tenantId")).map(([m]) => m));

const GUARDED_ACTIONS = new Set(["findMany", "updateMany", "deleteMany"]);

export type TenantGuardMode = "throw" | "log" | "off";

export function tenantGuardMode(): TenantGuardMode {
  const v = (process.env.TENANT_GUARD || "").toLowerCase();
  if (v === "throw" || v === "log" || v === "off") return v;
  return process.env.NODE_ENV === "production" ? "log" : "throw";
}

/** Columns that pin a row set to one identity or one parent record (see whereIsScoped). */
const PINNING_KEY = /^(id|.+Id|uniqueId|tokenHash|token)$/;

function isPinned(value: unknown): boolean {
  if (value === undefined) return false;
  if (value === null) return true;
  if (typeof value !== "object" || value instanceof Date) return true; // equality
  const v = value as Record<string, unknown>;
  return v.equals !== undefined || Array.isArray(v.in);
}

/**
 * True when a `where` cannot wander across schools:
 *  - it names `tenantId` (at any depth, e.g. inside AND or a relation filter), or
 *  - it pins the rows by primary / foreign key equality or `in` list at the top level or inside
 *    AND (`{ userId }`, `{ id: { in: ids } }`, `{ conversationId }` …). Such ids were obtained
 *    from a query that was itself tenant- or identity-scoped; what the guard is after is the
 *    broad query (`{ status: "PENDING" }`, `{}`) that silently spans every school.
 */
export function whereIsScoped(where: unknown): boolean {
  if (!where || typeof where !== "object") return false;
  const w = where as Record<string, unknown>;
  for (const [k, v] of Object.entries(w)) {
    if (v === undefined) continue;
    if (k === "tenantId") return true;
    if (k === "AND") {
      if ((Array.isArray(v) ? v : [v]).some(whereIsScoped)) return true;
      continue;
    }
    if (k === "OR") {
      if (Array.isArray(v) && v.length > 0 && v.every(whereIsScoped)) return true;
      continue;
    }
    if (k === "NOT") continue;
    if (PINNING_KEY.test(k) && isPinned(v)) return true;
    // Relation filter: { student: { tenantId } } / { members: { some: { userId } } }
    if (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Date) && !PINNING_KEY.test(k)) {
      const r = v as Record<string, unknown>;
      if (whereIsScoped(r.is ?? r.some ?? r.every ?? r)) return true;
    }
  }
  return false;
}

export class TenantGuardError extends Error {
  constructor(public readonly model: string, public readonly action: string, public readonly whereKeys: string[], public readonly route?: string) {
    super(
      `[tenant-guard] ${model}.${action} without a tenant scope (where: ${whereKeys.join(", ") || "none"}) during a request of a non-platform user` +
        (route ? ` — ${route}` : "")
    );
    this.name = "TenantGuardError";
  }
}

const reported = new Set<string>();

function guardViolation(model: string, action: string, where: unknown, route?: string): void {
  const keys = where && typeof where === "object" ? Object.keys(where as object) : [];
  const err = new TenantGuardError(model, action, keys, route);
  if (process.env.TENANT_GUARD_REPORT_FILE) {
    // Survey aid: collect every violation of a test run in one file.
    try {
      fs.appendFileSync(process.env.TENANT_GUARD_REPORT_FILE, JSON.stringify({ model, action, keys, route }) + "\n");
    } catch {
      /* diagnostics only */
    }
  }
  if (tenantGuardMode() === "throw") throw err;
  // Production: never break the request — report each distinct query shape once per process.
  const key = `${model}.${action}|${keys.join(",")}|${route ?? ""}`;
  if (reported.has(key)) return;
  if (reported.size < 1000) reported.add(key);
  // eslint-disable-next-line no-console
  console.error(JSON.stringify({ level: "error", event: "TENANT_GUARD_VIOLATION", model, action, whereKeys: keys, route }));
}

// ── Client singleton ─────────────────────────────
const globalForPrisma = global as unknown as { __acadivoPrisma?: PrismaClient };

function createClient(): PrismaClient {
  const log: Prisma.LogLevel[] = process.env.PRISMA_LOG_QUERIES === "true" ? ["query", "warn", "error"] : process.env.NODE_ENV === "test" ? [] : ["warn", "error"];
  const client = new PrismaClient({ log });

  // 3. Tenant guard — registered first so it sees the query exactly as the caller wrote it.
  client.$use(async (params, next) => {
    const model = params.model as string | undefined;
    if (!model || !GUARDED_ACTIONS.has(params.action) || !TENANT_SCOPED_MODELS.has(model)) return next(params);
    const ctx = getRequestContext();
    if (!ctx?.user || ctx.user.role === "SUPER_ADMIN" || ctx.guardOff > 0) return next(params);
    if (tenantGuardMode() === "off" || whereIsScoped(params.args?.where)) return next(params);
    guardViolation(model, params.action, params.args?.where, ctx.route);
    return next(params);
  });

  // 1. Soft delete
  client.$use(async (params, next) => {
    const model = params.model as string | undefined;
    if (!model || !SOFT_DELETE_MODELS.has(model)) return next(params);

    const softData: Record<string, unknown> = { isDeleted: true, deletedAt: new Date() };
    if (hasField(model, "isActive")) softData.isActive = false;

    if (params.action === "delete") {
      params.action = "update";
      params.args = { ...params.args, data: softData };
    } else if (params.action === "deleteMany") {
      params.action = "updateMany";
      params.args = { ...(params.args ?? {}), data: softData };
    } else if (READ_ACTIONS.has(params.action)) {
      params.args = params.args ?? {};
      const where = params.args.where ?? {};
      if (where.isDeleted === undefined) {
        params.args.where = { ...where, isDeleted: false };
      }
    }
    return next(params);
  });

  // 2. Tenant context (only when runWithTenant is active)
  client.$use(async (params, next) => {
    const tenantId = getTenantContext();
    const model = params.model as string | undefined;
    if (!tenantId || !model || !hasField(model, "tenantId")) return next(params);

    if (READ_ACTIONS.has(params.action) || params.action === "updateMany" || params.action === "deleteMany") {
      params.args = params.args ?? {};
      const where = params.args.where ?? {};
      if (where.tenantId === undefined) params.args.where = { ...where, tenantId };
    }
    return next(params);
  });

  return client;
}

const prisma: PrismaClient = globalForPrisma.__acadivoPrisma ?? createClient();
if (process.env.NODE_ENV !== "production") globalForPrisma.__acadivoPrisma = prisma;

/** Permanently remove rows from a soft-delete model (bypasses the middleware). Use with care. */
export async function hardDelete(model: Prisma.ModelName, id: string, idColumn = "id"): Promise<number> {
  if (!/^[A-Za-z_]+$/.test(model) || !/^[A-Za-z_]+$/.test(idColumn)) throw new Error("Invalid identifier");
  return prisma.$executeRawUnsafe(`DELETE FROM "${model}" WHERE "${idColumn}" = $1`, id);
}

export { prisma };
export default prisma;
