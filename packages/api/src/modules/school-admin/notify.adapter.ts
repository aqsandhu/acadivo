/**
 * @file src/modules/school-admin/notify.adapter.ts
 * @description Single entry point for sending notifications from the school-admin and
 * principal modules. Delegates to the shared notification service (`notify({...})`: history
 * row + realtime + push + optional SMS). Falls back to the legacy bulk helper if `notify`
 * is not available, so sending never silently does nothing.
 */

import { NotificationPriority, NotificationType } from "@prisma/client";
import { prisma } from "../../config/database";
import { logger } from "../../utils/logger";
import { sendSms } from "../auth/auth.messaging";
import { normalizePkPhone } from "../auth/identity.utils";

export interface NotifyInput {
  tenantId: string;
  userIds: string[];
  title: string;
  body: string;
  type: NotificationType;
  priority?: NotificationPriority;
  senderId?: string;
  data?: Record<string, unknown>;
  sms?: boolean;
}

const CHUNK = 500;

export async function sendNotification(input: NotifyInput): Promise<{ delivered: number }> {
  const userIds = Array.from(new Set(input.userIds));
  if (userIds.length === 0) return { delivered: 0 };
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const svc = require("../../services/notification.service");
  let usedCore = false;
  if (typeof svc.notify === "function") {
    try {
      for (let i = 0; i < userIds.length; i += CHUNK) {
        await svc.notify({
          tenantId: input.tenantId,
          userIds: userIds.slice(i, i + CHUNK),
          title: input.title,
          body: input.body,
          type: input.type,
          priority: input.priority ?? "NORMAL",
          senderId: input.senderId,
          data: input.data,
          channels: input.sms ? ["inApp", "push", "sms"] : ["inApp", "push"],
        });
      }
      usedCore = true;
    } catch (err) {
      logger.error(`[notify] shared notify() failed, falling back: ${(err as Error).message}`);
    }
  }
  if (!usedCore) {
    for (let i = 0; i < userIds.length; i += CHUNK) {
      const ids = userIds.slice(i, i + CHUNK);
      await prisma.notification.createMany({
        data: ids.map((userId) => ({
          tenantId: input.tenantId,
          userId,
          title: input.title,
          body: input.body,
          type: input.type,
          priority: input.priority ?? "NORMAL",
          senderId: input.senderId ?? null,
          data: input.data ? JSON.parse(JSON.stringify(input.data)) : undefined,
        })),
      });
    }
    if (input.sms) await smsFallback(input.tenantId, userIds, `${input.title}: ${input.body}`);
  }
  return { delivered: userIds.length };
}

async function smsFallback(tenantId: string, userIds: string[], text: string) {
  // SMS alerts are a premium feature (billing/entitlements); skipped silently without it.
  const { hasFeature } = await import("../billing/entitlements");
  if (!(await hasFeature(tenantId, "SMS").catch(() => true))) return;
  const users = await prisma.user.findMany({ where: { tenantId, id: { in: userIds } }, select: { phone: true } });
  const phones = Array.from(new Set(users.map((u) => normalizePkPhone(u.phone)).filter((p): p is string => !!p)));
  for (const p of phones) await sendSms(p, text.slice(0, 600));
}
