/**
 * @file src/modules/school-admin/messaging.service.ts
 * @description Notifications from the administration / principal to teachers, students and
 * parents — individually or collectively (role, class, section, whole school) — plus fee /
 * dues notices to a student or their parents. Exported for the principal module.
 */

import { todayDateOnly } from "../academic-common/dates";
import crypto from "crypto";
import { AuditAction, NotificationPriority, NotificationType, Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { ApiError } from "../../utils/ApiError";
import { audit } from "../auth/auth.audit";
import { sendNotification } from "./notify.adapter";
import { tpl } from "../../i18n/notificationTemplates";
import { pageMeta, type Actor } from "./people.service";

type TargetRole = "TEACHER" | "STUDENT" | "PARENT" | "ADMIN" | "PRINCIPAL";

export interface NotificationTarget {
  type: "USERS" | "ROLE" | "CLASS" | "SECTION" | "SCHOOL";
  userIds?: string[];
  roles?: TargetRole[];
  classId?: string;
  sectionId?: string;
  include?: Array<"STUDENT" | "PARENT" | "TEACHER">;
}

export interface SendNotificationInput {
  title: string;
  body: string;
  type?: NotificationType;
  priority?: NotificationPriority;
  target: NotificationTarget;
  sms?: boolean;
}

/** Resolve a target to active user ids of this school (never another school's users). */
export async function resolveRecipients(tenantId: string, target: NotificationTarget, excludeUserId?: string): Promise<string[]> {
  const ids = new Set<string>();
  const add = (rows: Array<{ id?: string; userId?: string; parentId?: string }>) =>
    rows.forEach((r) => ids.add((r.id ?? r.userId ?? r.parentId) as string));

  switch (target.type) {
    case "USERS": {
      const requested = Array.from(new Set(target.userIds ?? []));
      const found = await prisma.user.findMany({ where: { tenantId, id: { in: requested }, isActive: true, role: { not: "SUPER_ADMIN" } }, select: { id: true } });
      if (found.length !== requested.length) {
        throw ApiError.badRequest("Some recipients were not found in your school or are inactive", "INVALID_RECIPIENTS", {
          missing: requested.filter((id) => !found.some((f) => f.id === id)),
        });
      }
      add(found);
      break;
    }
    case "ROLE": {
      add(await prisma.user.findMany({ where: { tenantId, role: { in: target.roles ?? [] }, isActive: true }, select: { id: true } }));
      break;
    }
    case "SCHOOL": {
      add(await prisma.user.findMany({ where: { tenantId, isActive: true, role: { in: ["TEACHER", "STUDENT", "PARENT", "ADMIN", "PRINCIPAL"] } }, select: { id: true } }));
      break;
    }
    case "CLASS":
    case "SECTION": {
      let scope: Prisma.StudentWhereInput;
      if (target.type === "SECTION") {
        const s = await prisma.section.findFirst({ where: { id: target.sectionId, tenantId }, select: { id: true } });
        if (!s) throw ApiError.badRequest("Section not found in your school", "INVALID_CLASS_SECTION");
        scope = { tenantId, sectionId: s.id, user: { isActive: true } };
      } else {
        const c = await prisma.class.findFirst({ where: { id: target.classId, tenantId }, select: { id: true } });
        if (!c) throw ApiError.badRequest("Class not found in your school", "INVALID_CLASS_SECTION");
        scope = { tenantId, classId: c.id, ...(target.sectionId ? { sectionId: target.sectionId } : {}), user: { isActive: true } };
      }
      const include = target.include?.length ? target.include : ["STUDENT", "PARENT"];
      if (include.includes("STUDENT")) add(await prisma.student.findMany({ where: scope, select: { userId: true } }));
      if (include.includes("PARENT")) {
        add(await prisma.studentParent.findMany({ where: { tenantId, isDeleted: false, student: scope, parent: { user: { isActive: true } } }, select: { parentId: true } }));
      }
      if (include.includes("TEACHER")) {
        const sectionFilter = target.type === "SECTION" ? { sectionId: target.sectionId } : { classId: target.classId };
        add(await prisma.teacher.findMany({
          where: {
            tenantId,
            user: { isActive: true },
            OR: [
              { subjects: { some: { isActive: true, ...sectionFilter } } },
              target.type === "SECTION" ? { assignedSectionId: target.sectionId } : { assignedClassId: target.classId },
            ],
          },
          select: { userId: true },
        }));
      }
      break;
    }
  }
  if (excludeUserId) ids.delete(excludeUserId);
  return Array.from(ids);
}

export async function sendSchoolNotification(actor: Actor, input: SendNotificationInput) {
  const recipients = await resolveRecipients(actor.tenantId, input.target, actor.id);
  if (recipients.length === 0) {
    throw ApiError.badRequest("No active recipients match this selection", "NO_RECIPIENTS");
  }
  const batchId = crypto.randomUUID();
  const res = await sendNotification({
    tenantId: actor.tenantId,
    userIds: recipients,
    title: input.title,
    body: input.body,
    type: input.type ?? "ANNOUNCEMENT",
    priority: input.priority ?? "NORMAL",
    senderId: actor.id,
    sms: input.sms,
    data: { batchId, kind: "SCHOOL_NOTIFICATION", target: input.target.type, senderRole: actor.role },
  });
  await audit({
    tenantId: actor.tenantId,
    userId: actor.id,
    action: AuditAction.CREATE,
    entityType: "Notification",
    entityId: batchId,
    event: "NOTIFICATION_SENT",
    meta: { target: input.target.type, recipients: res.delivered, sms: !!input.sms },
  });
  return { batchId, recipientCount: res.delivered };
}

/** History of notifications this user sent, grouped per send (batch). */
export async function listSentNotifications(actor: Actor, q: { page: number; limit: number }) {
  const rows = await prisma.notification.findMany({
    where: { tenantId: actor.tenantId, senderId: actor.id },
    orderBy: { createdAt: "desc" },
    take: 5000,
    select: { id: true, title: true, body: true, type: true, priority: true, createdAt: true, isRead: true, data: true },
  });
  const batches = new Map<string, { batchId: string; title: string; body: string; type: string; priority: string; sentAt: Date; target: unknown; recipientCount: number; readCount: number }>();
  for (const r of rows) {
    const d = (r.data ?? {}) as Record<string, unknown>;
    const key = (d.batchId as string) ?? r.id;
    const b = batches.get(key);
    if (b) {
      b.recipientCount++;
      if (r.isRead) b.readCount++;
    } else {
      batches.set(key, { batchId: key, title: r.title, body: r.body, type: r.type, priority: r.priority, sentAt: r.createdAt, target: d.target ?? null, recipientCount: 1, readCount: r.isRead ? 1 : 0 });
    }
  }
  const all = Array.from(batches.values());
  return { items: all.slice((q.page - 1) * q.limit, q.page * q.limit), meta: pageMeta(q.page, q.limit, all.length) };
}

export interface FeeNoticeInput {
  studentId: string;
  feeRecordId?: string;
  title?: string;
  message?: string;
  amount?: number;
  dueDate?: Date;
  notifyParents?: boolean;
  notifyStudent?: boolean;
  sms?: boolean;
}

function pkr(n: number) {
  return `Rs. ${Math.round(n).toLocaleString("en-PK")}`;
}

/** Fee / dues reminder to one student and/or their parents. */
export async function sendFeeNotice(actor: Actor, input: FeeNoticeInput) {
  const student = await prisma.student.findFirst({
    where: { userId: input.studentId, tenantId: actor.tenantId },
    include: {
      user: { select: { firstName: true, lastName: true, uniqueId: true } },
      parentLinks: { where: { isDeleted: false, parent: { user: { isActive: true } } }, select: { parentId: true } },
    },
  });
  if (!student) throw ApiError.notFound("Student not found in your school", "STUDENT_NOT_FOUND");

  let amount = input.amount;
  let dueDate = input.dueDate;
  if (input.feeRecordId) {
    const fee = await prisma.feeRecord.findFirst({ where: { id: input.feeRecordId, tenantId: actor.tenantId, studentId: student.userId } });
    if (!fee) throw ApiError.notFound("Fee record not found for this student", "FEE_RECORD_NOT_FOUND");
    amount = amount ?? Number(fee.balance);
    dueDate = dueDate ?? fee.dueDate;
    await prisma.feeRecord.update({ where: { id: fee.id }, data: { notifiedAt: new Date() } });
  }
  if (amount === undefined) {
    // No bill named: say what is late (or, if nothing is late yet, what is still to pay).
    const open = { tenantId: actor.tenantId, studentId: student.userId, isDeleted: false, status: { notIn: ["PAID", "WAIVED"] as ("PAID" | "WAIVED")[] }, balance: { gt: 0 } };
    const today = todayDateOnly();
    const late = await prisma.feeRecord.aggregate({ where: { ...open, dueDate: { lt: today } }, _sum: { balance: true } });
    const sum = Number(late._sum.balance ?? 0) || Number((await prisma.feeRecord.aggregate({ where: open, _sum: { balance: true } }))._sum.balance ?? 0);
    if (sum > 0) amount = Math.round(sum * 100) / 100;
  }
  const name = `${student.user.firstName} ${student.user.lastName}`.trim();
  const body =
    input.message ??
    `Dues of ${amount !== undefined ? pkr(amount) : "an outstanding amount"} are pending for ${name} (${student.user.uniqueId})${dueDate ? `, due ${dueDate.toISOString().slice(0, 10)}` : ""}. Please clear them at the earliest.`;

  const recipients: string[] = [];
  if (input.notifyParents !== false) recipients.push(...student.parentLinks.map((l) => l.parentId));
  if (input.notifyStudent) recipients.push(student.userId);
  if (recipients.length === 0) throw ApiError.badRequest("No active recipients (student / parents) to notify", "NO_RECIPIENTS");

  const batchId = crypto.randomUUID();
  const res = await sendNotification({
    tenantId: actor.tenantId,
    userIds: recipients,
    template: tpl("fee.duesNotice", { title: input.title ?? null, message: input.message ?? null, amount: amount ?? null, name, uniqueId: student.user.uniqueId, dueDate: dueDate ?? null }),
    type: "FEE_DUE",
    priority: "HIGH",
    senderId: actor.id,
    sms: input.sms,
    data: { batchId, kind: "FEE_NOTICE", studentId: student.userId, feeRecordId: input.feeRecordId ?? null, amount: amount ?? null, target: "FEE_NOTICE" },
  });
  await audit({ tenantId: actor.tenantId, userId: actor.id, action: AuditAction.CREATE, entityType: "Notification", entityId: batchId, event: "FEE_NOTICE_SENT", meta: { studentId: student.userId, recipients: res.delivered } });
  return { batchId, recipientCount: res.delivered, message: body };
}
