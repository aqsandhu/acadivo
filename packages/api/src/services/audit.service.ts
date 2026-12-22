/**
 * @file src/services/audit.service.ts
 * @description Audit trail. `recordAudit()` is the main entry (never throws); the older
 * `createAuditLog(prisma, data)` signature is kept. Free-form action names such as
 * "USER_CREATED" or "DELETE_STUDENT" are mapped onto the AuditAction enum and the original
 * label is preserved in `newValues._action`.
 */

import { AuditAction, AuditSeverity, Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/prisma";
import { logger } from "../utils/logger";
import { contextClient } from "../lib/requestContext";

export interface AuditLogData {
  tenantId: string;
  userId?: string | null;
  action: AuditAction | string;
  entityType: string;
  entityId?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
  severity?: AuditSeverity;
}

const ENUM_VALUES = new Set<string>(Object.values(AuditAction));

const KEYWORDS: Array<[RegExp, AuditAction]> = [
  [/LOGOUT|SIGN_?OUT/, "LOGOUT"],
  [/LOGIN|SIGN_?IN/, "LOGIN"],
  [/EXPORT|DOWNLOAD/, "EXPORT"],
  [/IMPORT|UPLOAD/, "IMPORT"],
  [/APPROVE|PUBLISH/, "APPROVE"],
  [/REJECT|DECLINE/, "REJECT"],
  [/SUSPEND|DEACTIVAT|DISABLE|BLOCK|LOCK/, "SUSPEND"],
  [/ACTIVAT|ENABLE|RESTORE|UNLOCK/, "ACTIVATE"],
  [/DELETE|REMOVE|DESTROY/, "DELETE"],
  [/CREATE|ADD|REGISTER|GENERATE|ASSIGN|SEND/, "CREATE"],
  [/READ|VIEW|LIST|GET/, "READ"],
  [/UPDATE|EDIT|CHANGE|RESET|MARK|SET|PAY/, "UPDATE"],
];

/** Map any action label onto the AuditAction enum. */
export function normalizeAuditAction(action: string): AuditAction {
  const upper = String(action || "").toUpperCase().replace(/[\s-]+/g, "_");
  if (ENUM_VALUES.has(upper)) return upper as AuditAction;
  for (const [re, mapped] of KEYWORDS) if (re.test(upper)) return mapped;
  return "UPDATE";
}

export function actionFromMethod(method: string): AuditAction {
  switch (method.toUpperCase()) {
    case "POST":
      return "CREATE";
    case "DELETE":
      return "DELETE";
    case "GET":
    case "HEAD":
      return "READ";
    default:
      return "UPDATE";
  }
}

const SECRET_KEYS = /pass(word)?|token|secret|otp|cnic|authorization|cookie/i;

/** Remove secrets and cap size before values are written to the audit trail. */
export function redactForAudit(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 5) return "[truncated]";
  if (typeof value === "string") return value.length > 500 ? `${value.slice(0, 500)}…` : value;
  if (typeof value !== "object") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redactForAudit(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    out[k] = SECRET_KEYS.test(k) ? "[redacted]" : redactForAudit(v, depth + 1);
  }
  return out;
}

function toJson(v: Record<string, unknown> | null | undefined): Prisma.InputJsonValue | undefined {
  if (v === null || v === undefined) return undefined;
  return JSON.parse(JSON.stringify(redactForAudit(v))) as Prisma.InputJsonValue;
}

function buildRow(data: AuditLogData): Prisma.AuditLogUncheckedCreateInput {
  const action = normalizeAuditAction(String(data.action));
  const label = String(data.action);
  const newValues = label.toUpperCase() !== action ? { ...(data.newValues ?? {}), _action: label } : data.newValues;
  const fromRequest = contextClient();
  const severity: AuditSeverity = data.severity ?? (action === "DELETE" || action === "SUSPEND" ? "HIGH" : action === "READ" ? "LOW" : "MEDIUM");
  return {
    tenantId: data.tenantId,
    userId: data.userId || null,
    action,
    entityType: data.entityType,
    entityId: data.entityId || "-",
    oldValues: toJson(data.oldValues),
    newValues: toJson(newValues),
    ipAddress: (data.ipAddress || fromRequest.ipAddress || null)?.slice(0, 100) ?? null,
    userAgent: data.userAgent || fromRequest.userAgent ? String(data.userAgent || fromRequest.userAgent).slice(0, 500) : null,
    severity,
  };
}

export async function createAuditLog(prisma: PrismaClient | Prisma.TransactionClient, data: AuditLogData) {
  return prisma.auditLog.create({ data: buildRow(data) });
}

export async function createAuditLogs(prisma: PrismaClient, entries: AuditLogData[]) {
  if (entries.length === 0) return { count: 0 };
  return prisma.auditLog.createMany({ data: entries.map(buildRow) });
}

/** Fire-and-forget audit write: logs failures, never throws. */
export async function recordAudit(data: AuditLogData): Promise<void> {
  try {
    await defaultPrisma.auditLog.create({ data: buildRow(data) });
  } catch (err: any) {
    logger.error(`[Audit] failed to record ${data.action} ${data.entityType}: ${err.message}`);
  }
}

export interface AuditQuery {
  userId?: string;
  entityType?: string;
  entityId?: string;
  action?: string;
  severity?: AuditSeverity;
  page?: number;
  limit?: number;
  from?: Date;
  to?: Date;
}

export async function getAuditLogs(prisma: PrismaClient, tenantId: string | null, options: AuditQuery = {}) {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(100, Math.max(1, options.limit ?? 20));
  const where: Prisma.AuditLogWhereInput = {
    ...(tenantId ? { tenantId } : {}),
    ...(options.userId ? { userId: options.userId } : {}),
    ...(options.entityType ? { entityType: options.entityType } : {}),
    ...(options.entityId ? { entityId: options.entityId } : {}),
    ...(options.action ? { action: normalizeAuditAction(options.action) } : {}),
    ...(options.severity ? { severity: options.severity } : {}),
    ...(options.from || options.to
      ? { createdAt: { ...(options.from ? { gte: options.from } : {}), ...(options.to ? { lte: options.to } : {}) } }
      : {}),
  };
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: { user: { select: { firstName: true, lastName: true, role: true, uniqueId: true } } },
    }),
    prisma.auditLog.count({ where }),
  ]);
  return { logs, total, page, limit };
}
