/**
 * @file src/services/notification.service.ts
 * @description THE notification service of the API.
 *
 *   await notify({
 *     tenantId,
 *     recipientIds: [userId, …]            // or: audience: { roles: ["PARENT"], classId }
 *     title, body, type,                   // type = Prisma NotificationType
 *     data: { homeworkId },                // optional deep-link payload
 *     channels: ["inApp", "push"],         // default; add "sms" / "email" when needed
 *   });
 *
 * For every recipient it (1) stores a Notification row (history), (2) emits realtime
 * `notification:new`, (3) sends a push through the PushProvider, and optionally (4) SMS / email.
 * Per-user NotificationPreference rows (per category) and the user's global sound switch are
 * honoured. Only the history write can throw; delivery channels never do.
 */

import { Notification, NotificationCategory, NotificationPriority, NotificationType, Prisma, PrismaClient, UserRole } from "@prisma/client";
import { prisma as defaultPrisma } from "../lib/prisma";
import { logger } from "../utils/logger";
import { emitToUser } from "../realtime";
import { sendPushToUsers } from "./push.service";
import { sendSmsMessage } from "./sms.service";
import { hasFeature } from "../modules/billing/entitlements";
import { trySendEmail, escapeHtml } from "../utils/email";
import { Lang, normalizeLang } from "../i18n/lang";
import { RenderedText, TemplateRef, localizeStoredNotification, renderTemplate, toJsonParams } from "../i18n/notificationTemplates";

export { tpl } from "../i18n/notificationTemplates";
export type { TemplateRef } from "../i18n/notificationTemplates";

export const NOTIFICATION_EVENT = "notification:new";
export const NOTIFICATION_READ_EVENT = "notification:read";

export type NotificationChannel = "inApp" | "push" | "sms" | "email";

/** Who should receive a notification. All given filters are combined (union of the groups). */
export interface NotificationAudience {
  /** Everyone active in the tenant. */
  all?: boolean;
  /** Users having one of these roles (optionally narrowed by classId/sectionId for STUDENT/PARENT/TEACHER). */
  roles?: UserRole[];
  /** Narrow STUDENT / PARENT / TEACHER roles to a class (and section). Alone = students of the class. */
  classId?: string;
  sectionId?: string;
  /** Explicit users. */
  userIds?: string[];
  /** Parents of these students. */
  parentsOfStudentIds?: string[];
  /** Also include the parents of every STUDENT matched. */
  includeParents?: boolean;
}

export interface NotifyInput {
  tenantId: string;
  recipientIds?: string[];
  /** Alias of recipientIds. */
  userIds?: string[];
  audience?: NotificationAudience;
  /**
   * The text, for messages people wrote themselves (a broadcast, a notice, an ad). Text the
   * API writes itself goes through `template` instead, so every recipient reads it in their
   * own language; when a template is given, title/body are ignored.
   */
  title?: string;
  body?: string;
  /** System text: rendered per recipient in their saved language (see i18n/notificationTemplates). */
  template?: TemplateRef;
  type: NotificationType;
  priority?: NotificationPriority;
  data?: Record<string, unknown>;
  senderId?: string | null;
  /** Default: ["inApp", "push"]. */
  channels?: NotificationChannel[];
  /** Shorthand to switch push off (`push: false`) without listing channels. */
  push?: boolean;
  /** Numbers already texted in a longer run (one set for all its calls): the same text goes to a number once. */
  smsSentTo?: Set<string>;
  /** Never notify these users (e.g. the sender). */
  excludeUserIds?: string[];
  /** Skip recipient validation against the tenant (cross-tenant platform broadcasts pass their own verified ids). */
  skipTenantCheck?: boolean;
}

export interface NotifyResult {
  count: number;
  recipientIds: string[];
  notifications: Notification[];
  push: { sent: number; failed: number };
  sms: { sent: number; failed: number };
  email: { sent: number; failed: number };
}

const TYPE_TO_CATEGORY: Record<string, NotificationCategory> = {
  ANNOUNCEMENT: "ANNOUNCEMENT",
  MESSAGE: "MESSAGE",
  REPORT_READY: "RESULT",
  FEE_DUE: "FEE",
  ATTENDANCE_ALERT: "ATTENDANCE",
  HOMEWORK: "HOMEWORK",
  RESULT: "RESULT",
  TIMETABLE_CHANGE: "EVENT",
  ADVERTISEMENT: "SYSTEM",
};

export function categoryForType(type: NotificationType | string): NotificationCategory {
  return TYPE_TO_CATEGORY[type] ?? "SYSTEM";
}

const uniq = (ids: Array<string | null | undefined>) => [...new Set(ids.filter((v): v is string => !!v))];

// ── Audience resolution ──────────────────────────

/** Active users of a tenant having one of the roles. */
export async function getUserIdsByRoles(tenantId: string, roles: UserRole[], db: PrismaClient = defaultPrisma): Promise<string[]> {
  if (roles.length === 0) return [];
  const users = await db.user.findMany({ where: { tenantId, role: { in: roles }, isActive: true }, select: { id: true } });
  return users.map((u) => u.id);
}

/** Everyone active in the tenant. */
export async function getTenantUserIds(tenantId: string, db: PrismaClient = defaultPrisma): Promise<string[]> {
  const users = await db.user.findMany({ where: { tenantId, isActive: true }, select: { id: true } });
  return users.map((u) => u.id);
}

/** Students of a class (optionally one section). */
export async function getStudentIdsOfClass(tenantId: string, classId: string, sectionId?: string, db: PrismaClient = defaultPrisma): Promise<string[]> {
  const students = await db.student.findMany({
    where: { tenantId, classId, ...(sectionId ? { sectionId } : {}), user: { isActive: true } },
    select: { userId: true },
  });
  return students.map((s) => s.userId);
}

/** Parents linked to the given students. */
export async function getParentIdsOfStudents(tenantId: string, studentIds: string[], db: PrismaClient = defaultPrisma): Promise<string[]> {
  if (studentIds.length === 0) return [];
  const links = await db.studentParent.findMany({
    where: { tenantId, studentId: { in: studentIds }, isDeleted: false, parent: { user: { isActive: true } } },
    select: { parentId: true },
  });
  return uniq(links.map((l) => l.parentId));
}

/** Parents of all students in a class (optionally one section). */
export async function getParentIdsOfClass(tenantId: string, classId: string, sectionId?: string, db: PrismaClient = defaultPrisma): Promise<string[]> {
  return getParentIdsOfStudents(tenantId, await getStudentIdsOfClass(tenantId, classId, sectionId, db), db);
}

/** Teachers who teach in a class/section (subject assignments, timetable, or class teacher). */
export async function getTeacherIdsOfClass(tenantId: string, classId: string, sectionId?: string, db: PrismaClient = defaultPrisma): Promise<string[]> {
  const [subjects, classTeachers] = await Promise.all([
    db.teacherSubject.findMany({ where: { tenantId, classId, ...(sectionId ? { sectionId } : {}), isActive: true }, select: { teacherId: true } }),
    db.teacher.findMany({ where: { tenantId, assignedClassId: classId }, select: { userId: true } }),
  ]);
  return uniq([...subjects.map((s) => s.teacherId), ...classTeachers.map((t) => t.userId)]);
}

export async function resolveAudience(tenantId: string, audience: NotificationAudience, db: PrismaClient = defaultPrisma): Promise<string[]> {
  const ids: string[] = [...(audience.userIds ?? [])];

  if (audience.all) ids.push(...(await getTenantUserIds(tenantId, db)));

  const roles = audience.roles ?? [];
  const classId = audience.classId;
  let studentIds: string[] = [];

  if (classId) {
    const wantsStudents = roles.length === 0 || roles.includes("STUDENT");
    if (wantsStudents || roles.includes("PARENT") || audience.includeParents) {
      studentIds = await getStudentIdsOfClass(tenantId, classId, audience.sectionId, db);
    }
    if (wantsStudents) ids.push(...studentIds);
    if (roles.includes("PARENT") || audience.includeParents) ids.push(...(await getParentIdsOfStudents(tenantId, studentIds, db)));
    if (roles.includes("TEACHER")) ids.push(...(await getTeacherIdsOfClass(tenantId, classId, audience.sectionId, db)));
    const others = roles.filter((r) => !["STUDENT", "PARENT", "TEACHER"].includes(r));
    if (others.length) ids.push(...(await getUserIdsByRoles(tenantId, others, db)));
  } else if (roles.length) {
    const roleIds = await getUserIdsByRoles(tenantId, roles, db);
    ids.push(...roleIds);
    if (audience.includeParents && roles.includes("STUDENT") && !roles.includes("PARENT")) {
      ids.push(...(await getUserIdsByRoles(tenantId, ["PARENT"], db)));
    }
  }

  if (audience.parentsOfStudentIds?.length) {
    ids.push(...(await getParentIdsOfStudents(tenantId, audience.parentsOfStudentIds, db)));
  }

  return uniq(ids);
}

// ── notify() ─────────────────────────────────────

interface RecipientInfo {
  id: string;
  tenantId: string;
  phone: string;
  email: string | null;
  firstName: string;
  soundEnabled: boolean;
  language: string;
}

/**
 * The title/body each language reads. With a template the text is rendered per language;
 * without one (people's own words) every language gets the given text.
 */
export function contentFor(input: { title?: string; body?: string; template?: TemplateRef }): (lang: Lang) => RenderedText {
  const cache = new Map<Lang, RenderedText>();
  return (lang: Lang) => {
    let c = cache.get(lang);
    if (!c) {
      c = input.template ? renderTemplate(input.template, lang) : { title: input.title ?? "", body: input.body ?? "" };
      cache.set(lang, c);
    }
    return c;
  };
}

/** data stored with the notification: the caller's data + the template key/params (for re-rendering). */
export function dataWithTemplate(data: Record<string, unknown> | undefined, template?: TemplateRef): Record<string, unknown> | undefined {
  if (!template) return data;
  return { ...(data ?? {}), templateKey: template.key, templateParams: toJsonParams(template.params) };
}

function inQuietHours(start?: string | null, end?: string | null, now = new Date()): boolean {
  if (!start || !end) return false;
  // Quiet hours are expressed in Pakistan time (UTC+5, no DST).
  const pk = new Date(now.getTime() + 5 * 60 * 60 * 1000);
  const cur = pk.getUTCHours() * 60 + pk.getUTCMinutes();
  const toMin = (s: string) => {
    const [h, m] = s.split(":").map(Number);
    return (h || 0) * 60 + (m || 0);
  };
  const a = toMin(start);
  const b = toMin(end);
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
}

export async function notify(input: NotifyInput, db: PrismaClient = defaultPrisma): Promise<NotifyResult> {
  const result: NotifyResult = {
    count: 0,
    recipientIds: [],
    notifications: [],
    push: { sent: 0, failed: 0 },
    sms: { sent: 0, failed: 0 },
    email: { sent: 0, failed: 0 },
  };

  let channels = new Set<NotificationChannel>(input.channels ?? ["inApp", "push"]);
  if (input.push === false) channels.delete("push");
  if (input.push === true) channels.add("push");

  // 1. Recipients
  let ids = uniq([...(input.recipientIds ?? []), ...(input.userIds ?? [])]);
  if (!input.template && !input.title) throw new Error("notify(): give a template or a title");
  if (input.audience) ids = uniq([...ids, ...(await resolveAudience(input.tenantId, input.audience, db))]);
  const exclude = new Set(input.excludeUserIds ?? []);
  ids = ids.filter((id) => !exclude.has(id));
  if (ids.length === 0) return result;

  const users: RecipientInfo[] = await db.user.findMany({
    where: { id: { in: ids }, isActive: true, ...(input.skipTenantCheck ? {} : { tenantId: input.tenantId }) },
    select: { id: true, tenantId: true, phone: true, email: true, firstName: true, soundEnabled: true, language: true },
  });
  if (users.length === 0) return result;
  // Each person reads the notification in the language they use the app in.
  const content = contentFor(input);
  const langOf = (u: RecipientInfo): Lang => normalizeLang(u.language);

  // 2. Preferences for this category
  const category = categoryForType(input.type);
  const prefs = await db.notificationPreference.findMany({ where: { userId: { in: users.map((u) => u.id) }, category } });
  const prefByUser = new Map(prefs.map((p) => [p.userId, p]));
  const urgent = input.priority === "URGENT";

  const fullData = dataWithTemplate(input.data, input.template);
  const data = fullData ? (JSON.parse(JSON.stringify(fullData)) as Prisma.InputJsonValue) : undefined;
  const priority: NotificationPriority = input.priority ?? "NORMAL";

  // 3. History rows (always stored — the in-app list is the system of record)
  const inAppUsers = channels.has("inApp") ? users.filter((u) => prefByUser.get(u.id)?.inAppEnabled !== false) : [];
  if (inAppUsers.length > 0) {
    result.notifications = await db.notification.createManyAndReturn({
      data: inAppUsers.map((u) => ({
        tenantId: u.tenantId,
        userId: u.id,
        title: content(langOf(u)).title,
        body: content(langOf(u)).body,
        type: input.type,
        priority,
        senderId: input.senderId ?? null,
        data,
      })),
    });
  }
  result.count = result.notifications.length;
  result.recipientIds = users.map((u) => u.id);
  const notificationIdByUser = new Map(result.notifications.map((n) => [n.userId, n.id]));

  // 4. Realtime
  for (const n of result.notifications) {
    try {
      emitToUser(n.userId, NOTIFICATION_EVENT, n);
    } catch (err: any) {
      logger.warn(`[notify] realtime emit failed for ${n.userId}: ${err.message}`);
    }
  }

  // 5. Push (grouped by sound setting and language so the device plays — or doesn't play — the
  //    alert tone, and every person reads the push in their own language)
  if (channels.has("push")) {
    const groups = new Map<string, { ids: string[]; sound: boolean; lang: Lang }>();
    const add = (u: RecipientInfo, sound: boolean) => {
      const lang = langOf(u);
      const k = `${sound ? 1 : 0}:${lang}`;
      const g = groups.get(k) ?? { ids: [], sound, lang };
      g.ids.push(u.id);
      groups.set(k, g);
    };
    for (const u of users) {
      const p = prefByUser.get(u.id);
      if (p?.pushEnabled === false) continue;
      if (!urgent && inQuietHours(p?.quietHoursStart, p?.quietHoursEnd)) {
        add(u, false);
        continue;
      }
      add(u, u.soundEnabled && p?.soundEnabled !== false);
    }
    for (const { ids: group, sound, lang } of groups.values()) {
      // One provider call per group; notificationId is attached when a single user is targeted.
      const text = content(lang);
      const res = await sendPushToUsers(group, {
        title: text.title,
        body: text.body,
        sound,
        priority: priority === "LOW" ? "normal" : "high",
        data: {
          ...(fullData ?? {}),
          type: input.type,
          tenantId: input.tenantId,
          lang,
          // The app opens a chat with the sender when a chat-message push is tapped.
          ...(input.senderId ? { senderId: input.senderId } : {}),
          ...(group.length === 1 && notificationIdByUser.get(group[0]) ? { notificationId: notificationIdByUser.get(group[0]) } : {}),
        },
      });
      result.push.sent += res.successCount;
      result.push.failed += res.failureCount;
    }
  }

  // 6. SMS (explicit channel; a preference row can opt the user out)
  // SMS alerts are a premium feature: without it the SMS channel is skipped silently (in-app and
  // push above still went out). Login / password OTP texts never pass through here — they always send.
  if (channels.has("sms") && !input.skipTenantCheck && !(await hasFeature(input.tenantId, "SMS").catch(() => true))) channels.delete("sms");
  if (channels.has("sms")) {
    // A child often carries the parent's phone number: the same text goes to a number only once.
    const texted = input.smsSentTo ?? new Set<string>();
    for (const u of users) {
      const p = prefByUser.get(u.id);
      if (p && p.smsEnabled === false && !urgent) continue;
      if (!u.phone) continue;
      const text = content(langOf(u));
      const sms = `${text.title}: ${text.body}`.slice(0, 480);
      const once = `${u.phone.replace(/[^0-9+]/g, "")}|${sms}`;
      if (texted.has(once)) continue;
      texted.add(once);
      const res = await sendSmsMessage(u.phone, sms);
      res.success ? result.sms.sent++ : result.sms.failed++;
    }
  }

  // 7. Email
  if (channels.has("email")) {
    for (const u of users) {
      const p = prefByUser.get(u.id);
      if (p?.emailEnabled === false) continue;
      if (!u.email || u.email.endsWith("@placeholder.acadivo.local")) continue;
      const lang = langOf(u);
      const text = content(lang);
      const greeting = lang === "ur" ? `محترم ${u.firstName}،` : `Dear ${u.firstName},`;
      const dir = lang === "ur" ? ' dir="rtl" lang="ur"' : "";
      const ok = await trySendEmail({
        to: u.email,
        subject: text.title,
        text: `${greeting}\n\n${text.body}\n\nAcadivo`,
        html: `<div${dir} style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto"><h2>${escapeHtml(text.title)}</h2><p>${escapeHtml(greeting)}</p><p>${escapeHtml(text.body).replace(/\n/g, "<br/>")}</p><hr/><small>Acadivo</small></div>`,
      });
      ok ? result.email.sent++ : result.email.failed++;
    }
  }

  return result;
}

/** notify() that logs instead of throwing — for fire-and-forget call sites. */
export async function notifySafe(input: NotifyInput): Promise<NotifyResult | null> {
  try {
    return await notify(input);
  } catch (err: any) {
    logger.error(`[notify] failed (${input.type} "${input.template?.key ?? input.title}"): ${err.message}`);
    return null;
  }
}

// ── Reading / state ──────────────────────────────

export interface ListNotificationsOptions {
  page?: number;
  limit?: number;
  unreadOnly?: boolean;
  type?: NotificationType;
  /** The reader's language now: stored texts are shown in it where the template is known. */
  lang?: Lang;
}

export async function listNotifications(userId: string, options: ListNotificationsOptions = {}, db: PrismaClient = defaultPrisma) {
  const page = Math.max(1, options.page ?? 1);
  const limit = Math.min(100, Math.max(1, options.limit ?? 20));
  const where: Prisma.NotificationWhereInput = {
    userId,
    ...(options.unreadOnly ? { isRead: false } : {}),
    ...(options.type ? { type: options.type } : {}),
  };
  const [notifications, total, unreadCount] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (page - 1) * limit,
      take: limit,
      include: { sender: { select: { id: true, firstName: true, lastName: true, role: true, avatar: true } } },
    }),
    db.notification.count({ where }),
    db.notification.count({ where: { userId, isRead: false } }),
  ]);
  const lang = options.lang;
  return { notifications: lang ? notifications.map((n) => localizeStoredNotification(n, lang)) : notifications, total, unreadCount, page, limit };
}

export async function getUnreadCount(userId: string, db: PrismaClient = defaultPrisma): Promise<number> {
  return db.notification.count({ where: { userId, isRead: false } });
}

/** Marks one notification read. Returns null when it does not belong to the user. */
export async function markAsRead(notificationId: string, userId: string, db: PrismaClient = defaultPrisma) {
  const existing = await db.notification.findFirst({ where: { id: notificationId, userId } });
  if (!existing) return null;
  if (existing.isRead) return existing;
  const updated = await db.notification.update({ where: { id: notificationId }, data: { isRead: true, readAt: new Date() } });
  try {
    emitToUser(userId, NOTIFICATION_READ_EVENT, { ids: [notificationId], unreadCount: await getUnreadCount(userId, db) });
  } catch {
    /* realtime is best-effort */
  }
  return updated;
}

export async function markAllAsRead(userId: string, db: PrismaClient = defaultPrisma): Promise<number> {
  const res = await db.notification.updateMany({ where: { userId, isRead: false }, data: { isRead: true, readAt: new Date() } });
  try {
    emitToUser(userId, NOTIFICATION_READ_EVENT, { all: true, unreadCount: 0 });
  } catch {
    /* realtime is best-effort */
  }
  return res.count;
}

export async function deleteNotification(notificationId: string, userId: string, db: PrismaClient = defaultPrisma): Promise<boolean> {
  const res = await db.notification.deleteMany({ where: { id: notificationId, userId } });
  return res.count > 0;
}

// ── Preferences (per category: channels + sound) ─

export const NOTIFICATION_CATEGORIES: NotificationCategory[] = ["ATTENDANCE", "HOMEWORK", "FEE", "RESULT", "MESSAGE", "ANNOUNCEMENT", "SYSTEM", "EVENT"];

export interface PreferenceView {
  category: NotificationCategory;
  pushEnabled: boolean;
  emailEnabled: boolean;
  smsEnabled: boolean;
  inAppEnabled: boolean;
  soundEnabled: boolean;
  quietHoursStart: string | null;
  quietHoursEnd: string | null;
}

export async function getPreferences(userId: string, db: PrismaClient = defaultPrisma): Promise<{ soundEnabled: boolean; categories: PreferenceView[] }> {
  const [user, rows] = await Promise.all([
    db.user.findUnique({ where: { id: userId }, select: { soundEnabled: true } }),
    db.notificationPreference.findMany({ where: { userId } }),
  ]);
  const byCategory = new Map(rows.map((r) => [r.category, r]));
  return {
    soundEnabled: user?.soundEnabled ?? true,
    categories: NOTIFICATION_CATEGORIES.map((category) => {
      const r = byCategory.get(category);
      return {
        category,
        pushEnabled: r?.pushEnabled ?? true,
        emailEnabled: r?.emailEnabled ?? true,
        smsEnabled: r?.smsEnabled ?? false,
        inAppEnabled: r?.inAppEnabled ?? true,
        soundEnabled: r?.soundEnabled ?? true,
        quietHoursStart: r?.quietHoursStart ?? null,
        quietHoursEnd: r?.quietHoursEnd ?? null,
      };
    }),
  };
}

export async function updatePreferences(
  userId: string,
  tenantId: string,
  input: { soundEnabled?: boolean; categories?: Array<Partial<PreferenceView> & { category: NotificationCategory }> },
  db: PrismaClient = defaultPrisma
) {
  if (typeof input.soundEnabled === "boolean") {
    await db.user.update({ where: { id: userId }, data: { soundEnabled: input.soundEnabled } });
  }
  for (const c of input.categories ?? []) {
    const { category, ...rest } = c;
    const data = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined));
    await db.notificationPreference.upsert({
      where: { userId_category: { userId, category } },
      update: data,
      create: { userId, tenantId, category, ...data },
    });
  }
  return getPreferences(userId, db);
}

// ── Legacy API (older call sites pass a PrismaClient first) ──

export interface CreateNotificationData {
  tenantId: string;
  userId: string;
  title: string;
  body: string;
  type: NotificationType;
  senderId?: string;
  data?: Record<string, unknown>;
}

export interface BulkNotificationData extends Omit<CreateNotificationData, "userId"> {
  userIds: string[];
}

export async function createNotification(db: PrismaClient, d: CreateNotificationData) {
  const res = await notify({ ...d, recipientIds: [d.userId] }, db);
  return res.notifications[0] ?? null;
}

export async function createBulkNotifications(db: PrismaClient, d: BulkNotificationData) {
  return (await notify({ ...d, recipientIds: d.userIds }, db)).notifications;
}

export async function getUserNotifications(db: PrismaClient, userId: string, _tenantId: string, options?: { page?: number; limit?: number; unreadOnly?: boolean }) {
  const { notifications, total } = await listNotifications(userId, options, db);
  return { notifications, total };
}

export async function markNotificationRead(db: PrismaClient, notificationId: string, userId: string) {
  return markAsRead(notificationId, userId, db);
}

export async function markAllNotificationsRead(db: PrismaClient, userId: string, _tenantId: string) {
  return { count: await markAllAsRead(userId, db) };
}

export async function notifyRoleGroup(
  db: PrismaClient,
  tenantId: string,
  role: UserRole,
  title: string,
  body: string,
  type: NotificationType,
  senderId?: string,
  data?: Record<string, unknown>
) {
  return (await notify({ tenantId, audience: { roles: [role] }, title, body, type, senderId, data }, db)).notifications;
}
