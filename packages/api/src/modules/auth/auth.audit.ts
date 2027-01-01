/**
 * @file src/modules/auth/auth.audit.ts
 * @description Audit trail + login history for identity events. Never throws (auditing must
 * not break the user's request) and never records secrets.
 */

import { AuditAction, AuditSeverity, LoginStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { logger } from "../../utils/logger";
import { contextClient, markExplicitAudit } from "../../lib/requestContext";

export interface AuditInput {
  tenantId: string;
  userId?: string | null;
  action: AuditAction;
  entityType: string;
  entityId: string;
  event: string;
  severity?: AuditSeverity;
  meta?: Record<string, unknown>;
  ipAddress?: string;
  userAgent?: string;
}

export async function audit(input: AuditInput): Promise<void> {
  // Callers that do not thread the request through still get network + device on the record.
  const fromRequest = contextClient();
  input = { ...input, ipAddress: input.ipAddress ?? fromRequest.ipAddress, userAgent: input.userAgent ?? fromRequest.userAgent };
  // This row names the deed itself: the generic request trail must not add a second one ("POST /teachers").
  if (input.action !== AuditAction.READ && input.action !== AuditAction.LOGIN) markExplicitAudit();
  try {
    await prisma.auditLog.create({
      data: {
        tenantId: input.tenantId,
        userId: input.userId ?? null,
        action: input.action,
        entityType: input.entityType,
        entityId: input.entityId,
        newValues: JSON.parse(JSON.stringify({ event: input.event, ...(input.meta ?? {}) })),
        severity: input.severity ?? AuditSeverity.LOW,
        ipAddress: input.ipAddress?.slice(0, 100) ?? null,
        userAgent: input.userAgent?.slice(0, 500) ?? null,
        createdBy: input.userId ?? null,
      },
    });
  } catch (err) {
    logger.error(`[audit] failed to write ${input.event}: ${(err as Error).message}`);
  }
}

function deviceType(ua?: string): string | null {
  if (!ua) return null;
  if (/dart|flutter|okhttp|cfnetwork/i.test(ua)) return "app";
  if (/mobile|android|iphone/i.test(ua)) return "mobile-web";
  return "web";
}

export async function recordLogin(params: {
  userId: string;
  tenantId: string;
  success: boolean;
  reason?: string;
  ipAddress?: string;
  userAgent?: string;
}): Promise<void> {
  try {
    await prisma.loginHistory.create({
      data: {
        userId: params.userId,
        tenantId: params.tenantId,
        status: params.success ? LoginStatus.SUCCESS : LoginStatus.FAILED,
        failureReason: params.reason ?? null,
        ipAddress: params.ipAddress?.slice(0, 100) ?? null,
        userAgent: params.userAgent?.slice(0, 500) ?? null,
        deviceType: deviceType(params.userAgent),
      },
    });
  } catch (err) {
    logger.error(`[audit] failed to write login history: ${(err as Error).message}`);
  }
}
