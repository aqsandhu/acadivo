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
 */

import { Prisma, PrismaClient } from "@prisma/client";
import { AsyncLocalStorage } from "async_hooks";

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

// ── Client singleton ─────────────────────────────
const globalForPrisma = global as unknown as { __acadivoPrisma?: PrismaClient };

function createClient(): PrismaClient {
  const log: Prisma.LogLevel[] = process.env.PRISMA_LOG_QUERIES === "true" ? ["query", "warn", "error"] : process.env.NODE_ENV === "test" ? [] : ["warn", "error"];
  const client = new PrismaClient({ log });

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
