/**
 * @file src/modules/super-admin/platform.delivery.ts
 * @description Thin delivery wrapper used by the super-admin, advertisement and principal modules.
 *
 * Everything that has to reach a person goes through `deliverNotifications()`:
 *   - groups recipients by their own tenant (a platform broadcast reaches many schools) and calls
 *     the shared `notify()` once per tenant → Notification rows (history) + realtime
 *     `notification:new` + push, honouring each user's preferences;
 *   - SMS / email (when asked) are sent through the same `notify()` in the background so a large
 *     broadcast never blocks the HTTP request.
 * Keeping this in one file means the three modules adapt to service changes in one place.
 */

import { NotificationPriority, NotificationType } from "@prisma/client";
import { notify, NotificationChannel, TemplateRef } from "../../services/notification.service";
import { emitToUser } from "../../realtime";
import { logger } from "../../utils/logger";

export type DeliveryChannel = "IN_APP" | "PUSH" | "SMS" | "EMAIL";
export const DELIVERY_CHANNELS: DeliveryChannel[] = ["IN_APP", "PUSH", "SMS", "EMAIL"];

export interface Recipient {
  id: string;
  tenantId: string;
  phone?: string | null;
  email?: string | null;
  firstName?: string | null;
}

export interface DeliveryInput {
  recipients: Recipient[];
  /** System text, rendered per recipient in their own language (preferred). */
  template?: TemplateRef;
  /** Text people wrote themselves (a broadcast, an ad) — used when there is no template. */
  title?: string;
  body?: string;
  type: NotificationType;
  priority?: NotificationPriority;
  senderId?: string | null;
  data?: Record<string, unknown>;
  channels?: DeliveryChannel[];
}

export interface DeliveryResult {
  recipientCount: number;
  inApp: number;
  push: { sent: number; failed: number };
  smsQueued: number;
  emailQueued: number;
}

const CHANNEL_MAP: Record<DeliveryChannel, NotificationChannel> = { IN_APP: "inApp", PUSH: "push", SMS: "sms", EMAIL: "email" };
const BATCH = 2000;

/** Realtime emit that never throws (used for message:new etc.). */
export function emitRealtime(userId: string, event: string, payload: unknown): void {
  try {
    emitToUser(userId, event, payload);
  } catch (err: any) {
    logger.warn(`[delivery] realtime emit failed: ${err?.message}`);
  }
}

function groupByTenant(recipients: Recipient[]): Map<string, string[]> {
  const byTenant = new Map<string, string[]>();
  for (const r of recipients) {
    const list = byTenant.get(r.tenantId) ?? [];
    list.push(r.id);
    byTenant.set(r.tenantId, list);
  }
  return byTenant;
}

/**
 * Deliver a notification to many recipients across any number of tenants.
 * Recipients are de-duplicated by id. Default channels: IN_APP + PUSH.
 */
export async function deliverNotifications(input: DeliveryInput): Promise<DeliveryResult> {
  const channels = new Set<DeliveryChannel>(input.channels?.length ? input.channels : ["IN_APP", "PUSH"]);
  const unique = new Map<string, Recipient>();
  for (const r of input.recipients) if (r?.id && r.tenantId) unique.set(r.id, r);
  const recipients = [...unique.values()];
  const result: DeliveryResult = { recipientCount: recipients.length, inApp: 0, push: { sent: 0, failed: 0 }, smsQueued: 0, emailQueued: 0 };
  if (!recipients.length) return result;

  const base = {
    title: input.title,
    body: input.body,
    template: input.template,
    type: input.type,
    priority: input.priority ?? "NORMAL",
    senderId: input.senderId ?? null,
    data: input.data,
  };
  const byTenant = groupByTenant(recipients);

  // 1) In-app history + realtime + push — awaited.
  const now = (["IN_APP", "PUSH"] as DeliveryChannel[]).filter((c) => channels.has(c)).map((c) => CHANNEL_MAP[c]);
  if (now.length) {
    for (const [tenantId, ids] of byTenant) {
      for (let i = 0; i < ids.length; i += BATCH) {
        const res = await notify({ ...base, tenantId, recipientIds: ids.slice(i, i + BATCH), channels: now });
        result.inApp += res.count;
        result.push.sent += res.push.sent;
        result.push.failed += res.push.failed;
      }
    }
  }

  // 2) SMS / email — background (provider calls are slow; preferences honoured by notify()).
  const later = (["SMS", "EMAIL"] as DeliveryChannel[]).filter((c) => channels.has(c)).map((c) => CHANNEL_MAP[c]);
  if (later.length) {
    if (channels.has("SMS")) result.smsQueued = recipients.filter((r) => r.phone).length;
    if (channels.has("EMAIL")) result.emailQueued = recipients.filter((r) => r.email).length;
    setImmediate(() => {
      (async () => {
        for (const [tenantId, ids] of byTenant) {
          for (let i = 0; i < ids.length; i += BATCH) {
            await notify({ ...base, tenantId, recipientIds: ids.slice(i, i + BATCH), channels: later });
          }
        }
      })().catch((err) => logger.error(`[delivery] SMS/email dispatch failed: ${err?.message}`));
    });
  }
  return result;
}
