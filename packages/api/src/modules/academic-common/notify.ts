// ─────────────────────────────────────────────
// Thin notification wrapper for the academic modules
// (attendance, homework, timetable, exams/marks/results, fees).
//
// Uses CORE's `notify({...})` from services/notification.service when it exists
// (history row + realtime + push + optional SMS/email). Otherwise it saves the
// Notification rows itself and emits `notification:new` over Socket.io.
// Never throws: a failed notification must not undo the academic action.
// ─────────────────────────────────────────────

import { NotificationPriority, NotificationType } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { logger } from "../../utils/logger";
import { normalizeLang } from "../../i18n/lang";
import * as notificationService from "../../services/notification.service";
import { TemplateRef, renderTemplate } from "../../i18n/notificationTemplates";

export interface AcademicNotifyInput {
  tenantId: string;
  userIds: string[];
  /** System text: rendered per recipient in their own language (preferred). */
  template?: TemplateRef;
  /** Text people wrote themselves; with a template these are filled with the English text. */
  title?: string;
  body?: string;
  type: NotificationType;
  priority?: NotificationPriority;
  senderId?: string | null;
  /** Deep-link metadata for clients, e.g. { kind: "homework", homeworkId } */
  data?: Record<string, unknown>;
}

/** Hook for tests: every call is reported here (after delivery). */
export const notifyLog: Array<AcademicNotifyInput & { title: string; body: string }> = [];

/** Returns the number of distinct recipients. */
export async function academicNotify(input: AcademicNotifyInput): Promise<number> {
  const userIds = Array.from(new Set(input.userIds.filter(Boolean)));
  if (userIds.length === 0) return 0;
  const en = input.template ? renderTemplate(input.template, "en") : { title: input.title ?? "", body: input.body ?? "" };
  const payload = { ...input, title: en.title, body: en.body, userIds, priority: input.priority ?? "NORMAL" };
  if (process.env.NODE_ENV === "test") notifyLog.push(payload);

  const coreNotify = (notificationService as any).notify;
  if (typeof coreNotify === "function") {
    try {
      await coreNotify({
        tenantId: payload.tenantId,
        userIds,
        title: payload.title,
        body: payload.body,
        template: payload.template,
        type: payload.type,
        priority: payload.priority,
        senderId: payload.senderId ?? undefined,
        data: payload.data,
      });
      return userIds.length;
    } catch (err: any) {
      logger.error(`[academic-notify] core notify failed, falling back: ${err?.message}`);
    }
  }

  try {
    const content = notificationService.contentFor(payload);
    const langs = new Map(
      (await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, language: true } })).map((u) => [u.id, normalizeLang(u.language)])
    );
    const fallbackData = notificationService.dataWithTemplate(payload.data, payload.template);
    await prisma.notification.createMany({
      data: userIds.map((userId) => ({
        tenantId: payload.tenantId,
        userId,
        title: content(langs.get(userId) ?? "en").title,
        body: content(langs.get(userId) ?? "en").body,
        type: payload.type,
        priority: payload.priority,
        senderId: payload.senderId ?? null,
        data: fallbackData ? JSON.parse(JSON.stringify(fallbackData)) : undefined,
      })),
    });
    const io = (global as any).io;
    if (io) {
      for (const userId of userIds) {
        io.to(`user:${userId}`).emit("notification:new", {
          title: content(langs.get(userId) ?? "en").title,
          body: content(langs.get(userId) ?? "en").body,
          type: payload.type,
          data: payload.data ?? null,
        });
      }
    }
  } catch (err: any) {
    logger.error(`[academic-notify] failed to save notifications: ${err?.message}`);
  }
  return userIds.length;
}
