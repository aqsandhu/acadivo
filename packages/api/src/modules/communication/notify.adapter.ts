// ─────────────────────────────────────────────
// Thin notification adapter for the people/communication modules.
// Delegates to CORE's notify() (history row + realtime `notification:new`
// + push). Never throws: a failed notification must not roll back the
// business action that triggered it.
// ─────────────────────────────────────────────

import { NotificationPriority, NotificationType } from "@prisma/client";
import { notify, TemplateRef } from "../../services/notification.service";
import { logger } from "../../utils/logger";

export interface NotifyInput {
  tenantId: string;
  userIds: string[];
  /** System text, rendered per recipient in their own language (preferred). */
  template?: TemplateRef;
  /** Text people wrote themselves (used when there is no template). */
  title?: string;
  body?: string;
  type: NotificationType;
  priority?: NotificationPriority;
  senderId?: string | null;
  data?: Record<string, unknown>;
}

/** Returns the number of recipients notified. */
export async function notifyUsers(input: NotifyInput): Promise<number> {
  const userIds = Array.from(new Set(input.userIds.filter(Boolean)));
  if (userIds.length === 0) return 0;
  try {
    const result = await notify({
      tenantId: input.tenantId,
      userIds,
      title: input.title,
      body: input.body,
      template: input.template,
      type: input.type,
      priority: input.priority ?? "NORMAL",
      senderId: input.senderId ?? null,
      data: input.data,
    });
    return result.count;
  } catch (err: any) {
    logger.error(`[notify] failed (${input.type} → ${userIds.length} users): ${err?.message}`);
    return 0;
  }
}
