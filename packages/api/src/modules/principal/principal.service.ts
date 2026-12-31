/**
 * @file src/modules/principal/principal.service.ts
 * @description Principal: notifications & messages to teachers / students / parents
 * (individually or collectively), school notices, and the principal dashboard with
 * attendance, academic, fee-defaulter, teacher-activity and report-request reports.
 * Every query is scoped to the principal's own tenant.
 */

import { AttendanceStatus, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { getParentIdsOfStudents, getTeacherIdsOfClass } from "../../services/notification.service";
import * as comms from "../communication/communication.service";
import * as noticeboard from "../school-admin/noticeboard.service";
import { todayInSchoolTz } from "../communication/access";
import { deliverNotifications, DeliveryChannel, Recipient } from "../super-admin/platform.delivery";
import { tpl } from "../../i18n/notificationTemplates";
import type { Audience } from "./principal.validator";
import { schoolDayStart, schoolYearMonth, todayDateOnly } from "../academic-common/dates";
import { schoolDayInfo } from "../academic-common/school-day";
import { ON_ROLL } from "../../lib/onRoll";

export interface Actor {
  userId: string;
  role: UserRole;
  tenantId: string;
}

const DAY = 86400000;
const STAFF_AND_FAMILY: UserRole[] = ["ADMIN", "TEACHER", "STUDENT", "PARENT"];
const userBrief = { id: true, uniqueId: true, firstName: true, lastName: true, avatar: true, phone: true, email: true } as const;

/**
 * Attendance dates are stored as UTC midnight of the school (Pakistan) calendar day.
 * startOfDay(d) truncates to that convention; schoolToday() is "today" in the school time zone.
 */
function startOfDay(d?: Date) {
  if (!d) return schoolToday();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}
function schoolToday() {
  return new Date(`${todayInSchoolTz().isoDate}T00:00:00.000Z`);
}
function round(n: number, dp = 1) {
  const f = 10 ** dp;
  return Math.round(n * f) / f;
}
const uniq = <T,>(a: T[]) => [...new Set(a)];

// ═══════════════════════════════════════════════
// Directory (to pick people / classes)
// ═══════════════════════════════════════════════

function nameSearch(search?: string): Prisma.UserWhereInput {
  if (!search) return {};
  return {
    AND: search
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 4)
      .map((w) => ({
        OR: [
          { firstName: { contains: w, mode: "insensitive" as const } },
          { lastName: { contains: w, mode: "insensitive" as const } },
          { uniqueId: { contains: w, mode: "insensitive" as const } },
          { phone: { contains: w } },
        ],
      })),
  };
}

export async function listPeople(
  actor: Actor,
  role: "TEACHER" | "STUDENT" | "PARENT" | "ADMIN",
  q: { page: number; limit: number; search?: string; classId?: string; sectionId?: string }
) {
  const where: Prisma.UserWhereInput = { tenantId: actor.tenantId, role, isDeleted: false, ...nameSearch(q.search) };
  if (role === "STUDENT" && (q.classId || q.sectionId)) {
    where.student = { ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) };
  }
  if (role === "PARENT" && (q.classId || q.sectionId)) {
    where.parent = {
      children: { some: { student: { ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) } } },
    };
  }
  if (role === "TEACHER" && q.classId) {
    where.teacher = {
      OR: [
        { assignedClassId: q.classId },
        { subjects: { some: { classId: q.classId, isActive: true, ...(q.sectionId ? { sectionId: q.sectionId } : {}) } } },
      ],
    };
  }
  const include: Prisma.UserSelect = {
    ...userBrief,
    role: true,
    isActive: true,
    lastLoginAt: true,
    ...(role === "STUDENT"
      ? { student: { select: { rollNumber: true, status: true, class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } } } } }
      : {}),
    ...(role === "TEACHER"
      ? {
          teacher: {
            select: {
              specialization: true,
              status: true,
              assignedClass: { select: { id: true, name: true } },
              assignedSection: { select: { id: true, name: true } },
            },
          },
        }
      : {}),
    ...(role === "PARENT"
      ? {
          parent: {
            select: {
              children: {
                select: {
                  relation: true,
                  student: { select: { user: { select: { id: true, uniqueId: true, firstName: true, lastName: true } }, class: { select: { name: true } }, section: { select: { name: true } } } },
                },
              },
            },
          },
        }
      : {}),
    ...(role === "ADMIN" ? { admin: { select: { department: true } } } : {}),
  };
  const [total, items] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, select: include, orderBy: [{ firstName: "asc" }, { lastName: "asc" }], skip: (q.page - 1) * q.limit, take: q.limit }),
  ]);
  return { items, total };
}

export async function listClasses(actor: Actor) {
  const classes = await prisma.class.findMany({
    where: { tenantId: actor.tenantId, isActive: true },
    orderBy: [{ grade: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      grade: true,
      academicYear: true,
      classTeacher: { select: { user: { select: { id: true, firstName: true, lastName: true } } } },
      sections: { where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, _count: { select: { students: { where: ON_ROLL } } } } },
      _count: { select: { students: { where: ON_ROLL } } },
    },
  });
  return classes;
}

// ═══════════════════════════════════════════════
// Audience resolution (individual or collective)
// ═══════════════════════════════════════════════

async function assertClassesInTenant(tenantId: string, classIds: string[], sectionIds: string[]) {
  if (classIds.length) {
    const n = await prisma.class.count({ where: { tenantId, id: { in: classIds } } });
    if (n !== uniq(classIds).length) throw ApiError.badRequest("One or more classes are not in your school", "CLASS_NOT_FOUND");
  }
  if (sectionIds.length) {
    const n = await prisma.section.count({ where: { tenantId, id: { in: sectionIds } } });
    if (n !== uniq(sectionIds).length) throw ApiError.badRequest("One or more sections are not in your school", "SECTION_NOT_FOUND");
  }
}

/** Resolve an audience to active users of the principal's school (never the principal itself). */
export async function resolveAudience(actor: Actor, a: Audience): Promise<Recipient[]> {
  const { tenantId } = actor;
  await assertClassesInTenant(tenantId, a.classIds, a.sectionIds);
  const ids: string[] = [];

  if (a.userIds.length) {
    const found = await prisma.user.findMany({
      where: { id: { in: a.userIds }, tenantId, isActive: true, role: { not: "SUPER_ADMIN" } },
      select: { id: true },
    });
    const ok = new Set(found.map((u) => u.id));
    const missing = a.userIds.filter((id) => !ok.has(id));
    if (missing.length) {
      throw new ApiError("Some selected people were not found in your school", 404, true, "RECIPIENT_NOT_FOUND", { userIds: missing });
    }
    ids.push(...a.userIds);
  }

  if (a.wholeSchool) {
    const all = await prisma.user.findMany({ where: { tenantId, isActive: true, role: { in: [...STAFF_AND_FAMILY, "PRINCIPAL"] } }, select: { id: true } });
    ids.push(...all.map((u) => u.id));
  }

  const scoped = a.classIds.length > 0 || a.sectionIds.length > 0;
  if (scoped) {
    const studentWhere: Prisma.StudentWhereInput = {
      tenantId,
      status: "ACTIVE",
      user: { isActive: true },
      OR: [...(a.classIds.length ? [{ classId: { in: a.classIds } }] : []), ...(a.sectionIds.length ? [{ sectionId: { in: a.sectionIds } }] : [])],
    };
    const students = (await prisma.student.findMany({ where: studentWhere, select: { userId: true } })).map((s) => s.userId);
    const roles = a.roles.length ? a.roles : (["STUDENT"] as Audience["roles"]);
    if (roles.includes("STUDENT")) ids.push(...students);
    if (roles.includes("PARENT") || a.includeParents) ids.push(...(await getParentIdsOfStudents(tenantId, students)));
    if (roles.includes("TEACHER")) {
      for (const classId of a.classIds) ids.push(...(await getTeacherIdsOfClass(tenantId, classId)));
      if (a.sectionIds.length) {
        const secs = await prisma.section.findMany({ where: { id: { in: a.sectionIds }, tenantId }, select: { id: true, classId: true } });
        for (const s of secs) ids.push(...(await getTeacherIdsOfClass(tenantId, s.classId, s.id)));
      }
    }
    if (roles.includes("ADMIN")) {
      ids.push(...(await prisma.user.findMany({ where: { tenantId, role: "ADMIN", isActive: true }, select: { id: true } })).map((u) => u.id));
    }
  } else if (a.roles.length) {
    const users = await prisma.user.findMany({ where: { tenantId, isActive: true, role: { in: a.roles } }, select: { id: true } });
    ids.push(...users.map((u) => u.id));
    if (a.includeParents && a.roles.includes("STUDENT") && !a.roles.includes("PARENT")) {
      ids.push(...(await prisma.user.findMany({ where: { tenantId, isActive: true, role: "PARENT" }, select: { id: true } })).map((u) => u.id));
    }
  } else if (a.includeParents && a.userIds.length) {
    ids.push(...(await getParentIdsOfStudents(tenantId, a.userIds)));
  }

  const finalIds = uniq(ids).filter((id) => id !== actor.userId);
  if (!finalIds.length) return [];
  return prisma.user.findMany({
    where: { id: { in: finalIds }, tenantId, isActive: true },
    select: { id: true, tenantId: true, phone: true, email: true, firstName: true, role: true },
  });
}

function countByRole(recipients: Array<Recipient & { role?: UserRole }>) {
  const out: Record<string, number> = {};
  for (const r of recipients) out[r.role ?? "UNKNOWN"] = (out[r.role ?? "UNKNOWN"] ?? 0) + 1;
  return out;
}

export async function previewAudience(actor: Actor, a: Audience) {
  const recipients = await resolveAudience(actor, a);
  return { recipients: recipients.length, byRole: countByRole(recipients) };
}

// ═══════════════════════════════════════════════
// Notifications
// ═══════════════════════════════════════════════

export async function sendNotification(
  actor: Actor,
  input: {
    title: string;
    body: string;
    type: "ANNOUNCEMENT" | "FEE_DUE" | "ATTENDANCE_ALERT" | "HOMEWORK" | "RESULT" | "TIMETABLE_CHANGE";
    priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    channels: DeliveryChannel[];
    audience: Audience;
    data?: Record<string, unknown>;
  }
) {
  const recipients = await resolveAudience(actor, input.audience);
  if (!recipients.length) throw ApiError.badRequest("No one matched your selection", "NO_RECIPIENTS");

  const log = await prisma.broadcastLog.create({
    data: {
      tenantId: actor.tenantId,
      senderId: actor.userId,
      senderRole: actor.role,
      title: input.title,
      body: input.body,
      type: input.type,
      priority: input.priority,
      channels: input.channels,
      audience: input.audience as unknown as Prisma.InputJsonValue,
    },
  });
  const delivery = await deliverNotifications({
    recipients,
    title: input.title,
    body: input.body,
    type: input.type,
    priority: input.priority,
    senderId: actor.userId,
    channels: input.channels,
    data: { ...(input.data ?? {}), kind: "PRINCIPAL_NOTICE", broadcastId: log.id, fromRole: actor.role },
  });
  const broadcast = await prisma.broadcastLog.update({
    where: { id: log.id },
    data: { recipientCount: delivery.recipientCount, smsCount: delivery.smsQueued, emailCount: delivery.emailQueued },
  });
  return { broadcast, delivery, byRole: countByRole(recipients) };
}

export async function listSentNotifications(actor: Actor, page: number, limit: number) {
  const where: Prisma.BroadcastLogWhereInput = { tenantId: actor.tenantId, senderId: actor.userId };
  const [total, items] = await Promise.all([
    prisma.broadcastLog.count({ where }),
    prisma.broadcastLog.findMany({ where, orderBy: { createdAt: "desc" }, skip: (page - 1) * limit, take: limit }),
  ]);
  // Read counts per broadcast (how many recipients opened it).
  const reads = items.length
    ? await prisma.$queryRaw<Array<{ id: string; read: number }>>`
        SELECT ("data"->>'broadcastId') AS id, COUNT(*) FILTER (WHERE "isRead")::int AS read
        FROM "Notification"
        WHERE "tenantId" = ${actor.tenantId} AND ("data"->>'broadcastId') IN (${Prisma.join(items.map((i) => i.id))})
        GROUP BY 1`
    : [];
  const readMap = new Map(reads.map((r) => [r.id, Number(r.read)]));
  return { items: items.map((i) => ({ ...i, readCount: readMap.get(i.id) ?? 0 })), total };
}

// ═══════════════════════════════════════════════
// Messages (direct, via the communication module)
// ═══════════════════════════════════════════════

const MAX_BULK_DM = 300;

export async function sendDirectMessage(actor: Actor, input: { receiverId: string; content: string; attachments?: comms.Attachment[] }) {
  return comms.sendDirect(actor, { receiverId: input.receiverId, content: input.content, attachments: input.attachments });
}

/** Same message as a private chat to each selected person (collective messaging). */
export async function sendBulkMessage(actor: Actor, input: { content: string; attachments?: comms.Attachment[]; audience: Audience }) {
  const recipients = await resolveAudience(actor, input.audience);
  if (!recipients.length) throw ApiError.badRequest("No one matched your selection", "NO_RECIPIENTS");
  if (recipients.length > MAX_BULK_DM) {
    throw ApiError.badRequest(
      `A message can go to at most ${MAX_BULK_DM} people at once (${recipients.length} selected). Use a notification for larger groups.`,
      "TOO_MANY_RECIPIENTS"
    );
  }
  let sent = 0;
  const failed: Array<{ userId: string; reason: string }> = [];
  for (const r of recipients) {
    try {
      await comms.sendDirect(actor, { receiverId: r.id, content: input.content, attachments: input.attachments });
      sent++;
    } catch (err: any) {
      failed.push({ userId: r.id, reason: err?.message ?? "failed" });
    }
  }
  return { recipients: recipients.length, sent, failed };
}

export async function listConversations(actor: Actor, q: { page: number; limit: number; search?: string }) {
  return comms.listConversations(actor, { search: q.search }, { page: q.page, limit: q.limit, skip: (q.page - 1) * q.limit });
}

// ═══════════════════════════════════════════════
// Notices (shared noticeboard service)
// ═══════════════════════════════════════════════

// Principal notices are the school noticeboard (school-admin/noticeboard.service): one service and
// one set of fields (category, pin, archive, audience) for every entry point.
const boardActor = (actor: Actor): noticeboard.BoardActor => ({ id: actor.userId, tenantId: actor.tenantId, role: actor.role });

export async function listNotices(
  actor: Actor,
  q: { page: number; limit: number; search?: string; category?: string; pinned?: boolean; archived?: boolean }
) {
  const { items, meta } = await noticeboard.listAnnouncements(boardActor(actor), {
    page: q.page,
    limit: q.limit,
    status: q.archived ? "archived" : "active",
    category: q.category as noticeboard.AnnouncementListQuery["category"],
    pinned: q.pinned === undefined ? undefined : q.pinned ? "true" : "false",
    search: q.search,
  });
  return { items, total: meta.total };
}

export async function createNotice(
  actor: Actor,
  input: {
    title: string;
    content: string;
    category: "GENERAL" | "EXAM" | "HOLIDAY" | "EVENT";
    priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    targetAudience: "ALL" | "TEACHERS" | "STUDENTS" | "PARENTS" | "ADMIN" | "CLASS";
    targetClassId?: string | null;
    targetSectionId?: string | null;
    isPinned: boolean;
    expiresAt?: Date | null;
    attachments?: comms.Attachment[];
    notify: boolean;
  }
) {
  const isClass = input.targetAudience === "CLASS";
  return noticeboard.createAnnouncement(boardActor(actor), {
    title: input.title,
    content: input.content,
    category: input.category,
    priority: input.priority,
    audience: noticeboard.audienceFromLegacy(input.targetAudience),
    classId: isClass ? input.targetClassId ?? undefined : undefined,
    sectionId: isClass ? input.targetSectionId ?? undefined : undefined,
    isPinned: input.isPinned,
    expiresAt: input.expiresAt ?? null,
    attachments: input.attachments as noticeboard.AnnouncementInput["attachments"],
    notify: input.notify,
  });
}

export async function updateNotice(
  actor: Actor,
  id: string,
  input: Partial<{ title: string; content: string; category: "GENERAL" | "EXAM" | "HOLIDAY" | "EVENT"; priority: "LOW" | "NORMAL" | "HIGH" | "URGENT"; isPinned: boolean; expiresAt: Date | null; attachments: comms.Attachment[] }>
) {
  const { attachments, ...rest } = input;
  return noticeboard.updateAnnouncement(boardActor(actor), id, {
    ...rest,
    ...(attachments !== undefined ? { attachments: attachments as noticeboard.AnnouncementInput["attachments"] } : {}),
  });
}

export async function pinNotice(actor: Actor, id: string, isPinned: boolean) {
  return noticeboard.setPinned(boardActor(actor), id, isPinned);
}

/** Archive (kept in the archive list), not erased. */
export async function archiveNotice(actor: Actor, id: string) {
  return noticeboard.setArchived(boardActor(actor), id, true);
}

/** Put an archived notice back on the board (an expired one loses its end date). */
export async function unarchiveNotice(actor: Actor, id: string) {
  return noticeboard.setArchived(boardActor(actor), id, false);
}

export async function deleteNotice(actor: Actor, id: string) {
  return noticeboard.deleteAnnouncement(boardActor(actor), id);
}

// ═══════════════════════════════════════════════
// Reports
// ═══════════════════════════════════════════════

const PRESENTISH: AttendanceStatus[] = ["PRESENT", "LATE", "HALF_DAY"];

function rate(counts: Partial<Record<AttendanceStatus, number>>) {
  const total = Object.values(counts).reduce((a, b) => a + (b ?? 0), 0);
  const present = PRESENTISH.reduce((a, s) => a + (counts[s] ?? 0), 0);
  return { total, present, rate: total ? round((present / total) * 100) : 0 };
}

export async function attendanceReport(actor: Actor, q: { from?: Date; to?: Date; classId?: string; sectionId?: string }) {
  const tenantId = actor.tenantId;
  const to = startOfDay(q.to); // whole school day, defaults to today (school time zone)
  const from = startOfDay(q.from ?? new Date(to.getTime() - 29 * DAY));
  const where: Prisma.AttendanceWhereInput = {
    tenantId,
    date: { gte: from, lt: new Date(to.getTime() + DAY) },
    ...(q.classId ? { classId: q.classId } : {}),
    ...(q.sectionId ? { sectionId: q.sectionId } : {}),
  };

  const [overall, byClassRows, dailyRows, absentRows, classes, sections] = await Promise.all([
    prisma.attendance.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.attendance.groupBy({ by: ["classId", "sectionId", "status"], where, _count: { _all: true } }),
    prisma.attendance.groupBy({ by: ["date", "status"], where, _count: { _all: true }, orderBy: { date: "asc" } }),
    prisma.attendance.groupBy({
      by: ["studentId"],
      where: { ...where, status: "ABSENT" },
      _count: { _all: true },
      orderBy: { _count: { studentId: "desc" } },
      take: 20,
    }),
    prisma.class.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    prisma.section.findMany({ where: { tenantId }, select: { id: true, name: true } }),
  ]);

  const statusCounts = Object.fromEntries(overall.map((r) => [r.status, r._count._all])) as Partial<Record<AttendanceStatus, number>>;
  const className = new Map(classes.map((c) => [c.id, c.name]));
  const sectionName = new Map(sections.map((s) => [s.id, s.name]));

  const byClass = new Map<string, { classId: string; sectionId: string; counts: Partial<Record<AttendanceStatus, number>> }>();
  for (const r of byClassRows) {
    const key = `${r.classId}|${r.sectionId}`;
    const e = byClass.get(key) ?? { classId: r.classId, sectionId: r.sectionId, counts: {} };
    e.counts[r.status] = (e.counts[r.status] ?? 0) + r._count._all;
    byClass.set(key, e);
  }
  const daily = new Map<string, Partial<Record<AttendanceStatus, number>>>();
  for (const r of dailyRows) {
    const key = r.date.toISOString().slice(0, 10);
    const e = daily.get(key) ?? {};
    e[r.status] = (e[r.status] ?? 0) + r._count._all;
    daily.set(key, e);
  }

  // Students most often absent, with their attendance rate in the period.
  const absentIds = absentRows.map((r) => r.studentId);
  const [absentStudents, absentTotals] = await Promise.all([
    prisma.student.findMany({
      where: { tenantId, userId: { in: absentIds } },
      select: { userId: true, rollNumber: true, user: { select: { uniqueId: true, firstName: true, lastName: true } }, class: { select: { name: true } }, section: { select: { name: true } } },
    }),
    prisma.attendance.groupBy({ by: ["studentId"], where: { ...where, studentId: { in: absentIds } }, _count: { _all: true } }),
  ]);
  const studentMap = new Map(absentStudents.map((s) => [s.userId, s]));
  const totalMap = new Map(absentTotals.map((t) => [t.studentId, t._count._all]));

  // Classes that have not marked attendance today.
  const today = startOfDay();
  const markedToday = await prisma.attendance.groupBy({ by: ["sectionId"], where: { tenantId, date: { gte: today, lt: new Date(today.getTime() + DAY) } } });
  const markedSet = new Set(markedToday.map((m) => m.sectionId));
  const activeSections = await prisma.section.findMany({
    where: { tenantId, isActive: true, students: { some: { status: "ACTIVE" } }, ...(q.classId ? { classId: q.classId } : {}) },
    select: { id: true, name: true, class: { select: { id: true, name: true } } },
  });

  return {
    range: { from, to },
    overall: { ...rate(statusCounts), byStatus: statusCounts },
    byClass: [...byClass.values()]
      .map((c) => ({
        classId: c.classId,
        className: className.get(c.classId) ?? null,
        sectionId: c.sectionId,
        sectionName: sectionName.get(c.sectionId) ?? null,
        ...rate(c.counts),
        byStatus: c.counts,
      }))
      .sort((a, b) => a.rate - b.rate),
    daily: [...daily.entries()].map(([date, counts]) => ({ date, ...rate(counts), byStatus: counts })),
    mostAbsent: absentRows.map((r) => {
      const s = studentMap.get(r.studentId);
      const total = totalMap.get(r.studentId) ?? r._count._all;
      return {
        studentId: r.studentId,
        uniqueId: s?.user.uniqueId,
        name: s ? `${s.user.firstName} ${s.user.lastName}` : null,
        className: s?.class.name,
        sectionName: s?.section.name,
        absences: r._count._all,
        attendanceRate: total ? round(((total - r._count._all) / total) * 100) : 0,
      };
    }),
    notMarkedToday: activeSections
      .filter((s) => !markedSet.has(s.id))
      .map((s) => ({ classId: s.class.id, className: s.class.name, sectionId: s.id, sectionName: s.name })),
  };
}

async function latestAcademicYear(tenantId: string): Promise<string> {
  const r = await prisma.result.findFirst({ where: { tenantId }, orderBy: { createdAt: "desc" }, select: { academicYear: true } });
  if (r) return r.academicYear;
  const m = await prisma.mark.findFirst({ where: { tenantId }, orderBy: { createdAt: "desc" }, select: { academicYear: true } });
  if (m) return m.academicYear;
  const { year: y, month } = schoolYearMonth();
  return month >= 4 ? `${y}-${y + 1}` : `${y - 1}-${y}`; // Pakistani session starts in April
}

export async function academicReport(actor: Actor, q: { academicYear?: string; term?: string; classId?: string }) {
  const tenantId = actor.tenantId;
  const academicYear = q.academicYear ?? (await latestAcademicYear(tenantId));
  const rWhere: Prisma.ResultWhereInput = {
    tenantId,
    academicYear,
    ...(q.term ? { term: q.term as any } : {}),
    ...(q.classId ? { classId: q.classId } : {}),
  };
  const mWhere: Prisma.MarkWhereInput = { tenantId, academicYear, ...(q.classId ? { classId: q.classId } : {}) };

  const [summary, byStatus, byGrade, byClassRows, subjectRows, top, markSubjects, markClasses, classes, subjects] = await Promise.all([
    prisma.result.aggregate({ where: rWhere, _count: { _all: true }, _avg: { percentage: true } }),
    prisma.result.groupBy({ by: ["status"], where: rWhere, _count: { _all: true } }),
    prisma.result.groupBy({ by: ["grade"], where: rWhere, _count: { _all: true }, orderBy: { grade: "asc" } }),
    prisma.result.groupBy({ by: ["classId", "status"], where: rWhere, _count: { _all: true }, _avg: { percentage: true } }),
    prisma.resultDetail.groupBy({ by: ["subjectId"], where: { tenantId, result: rWhere }, _sum: { obtainedMarks: true, totalMarks: true }, _count: { _all: true } }),
    prisma.result.findMany({
      // A result with missing marks (or absent) is not a "top" result: its percentage covers only some subjects.
      where: { ...rWhere, status: { notIn: ["INCOMPLETE", "ABSENT"] } },
      orderBy: { percentage: "desc" },
      take: 10,
      select: {
        percentage: true,
        grade: true,
        term: true,
        student: { select: { userId: true, rollNumber: true, user: { select: { uniqueId: true, firstName: true, lastName: true } } } },
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
    }),
    prisma.mark.groupBy({ by: ["subjectId"], where: mWhere, _avg: { percentage: true }, _count: { _all: true } }),
    prisma.mark.groupBy({ by: ["classId"], where: mWhere, _avg: { percentage: true }, _count: { _all: true } }),
    prisma.class.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    prisma.subject.findMany({ where: { tenantId }, select: { id: true, name: true } }),
  ]);

  const className = new Map(classes.map((c) => [c.id, c.name]));
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
  const statusCounts = Object.fromEntries(byStatus.map((r) => [r.status, r._count._all]));
  const total = summary._count._all;
  const passed = (statusCounts.PASS ?? 0) + (statusCounts.PROMOTED ?? 0);

  const classAgg = new Map<string, { total: number; passed: number; sumPct: number }>();
  for (const r of byClassRows) {
    const e = classAgg.get(r.classId) ?? { total: 0, passed: 0, sumPct: 0 };
    e.total += r._count._all;
    if (r.status === "PASS" || r.status === "PROMOTED") e.passed += r._count._all;
    e.sumPct += (r._avg.percentage ?? 0) * r._count._all;
    classAgg.set(r.classId, e);
  }

  return {
    academicYear,
    term: q.term ?? null,
    results: {
      total,
      averagePercentage: round(summary._avg.percentage ?? 0),
      passRate: total ? round((passed / total) * 100) : 0,
      byStatus: statusCounts,
      gradeDistribution: byGrade.map((g) => ({ grade: g.grade, count: g._count._all })),
      byClass: [...classAgg.entries()]
        .map(([classId, e]) => ({ classId, className: className.get(classId) ?? null, students: e.total, passRate: round((e.passed / e.total) * 100), averagePercentage: round(e.sumPct / e.total) }))
        .sort((a, b) => b.averagePercentage - a.averagePercentage),
      bySubject: subjectRows
        .map((s) => ({
          subjectId: s.subjectId,
          subjectName: subjectName.get(s.subjectId) ?? null,
          entries: s._count._all,
          averagePercentage: s._sum.totalMarks ? round(((s._sum.obtainedMarks ?? 0) / s._sum.totalMarks) * 100) : 0,
        }))
        .sort((a, b) => b.averagePercentage - a.averagePercentage),
      topStudents: top.map((t) => ({
        studentId: t.student.userId,
        uniqueId: t.student.user.uniqueId,
        name: `${t.student.user.firstName} ${t.student.user.lastName}`,
        className: t.class.name,
        sectionName: t.section.name,
        term: t.term,
        percentage: round(t.percentage),
        grade: t.grade,
      })),
    },
    // Ongoing assessments (marks entered by teachers, before results are compiled).
    marks: {
      bySubject: markSubjects.map((m) => ({ subjectId: m.subjectId, subjectName: subjectName.get(m.subjectId) ?? null, entries: m._count._all, averagePercentage: round(m._avg.percentage ?? 0) })),
      byClass: markClasses.map((m) => ({ classId: m.classId, className: className.get(m.classId) ?? null, entries: m._count._all, averagePercentage: round(m._avg.percentage ?? 0) })),
    },
  };
}

const DUE_STATUSES = ["UNPAID", "PARTIAL", "OVERDUE"] as const;

function defaulterWhere(tenantId: string, q: { classId?: string; sectionId?: string; search?: string; studentIds?: string[] }): Prisma.FeeRecordWhereInput {
  return {
    tenantId,
    status: { in: [...DUE_STATUSES] },
    balance: { gt: 0 },
    dueDate: { lt: todayDateOnly() }, // fee due dates are date-only: due today is not yet overdue
    ...(q.studentIds ? { studentId: { in: q.studentIds } } : {}),
    ...(q.classId || q.sectionId || q.search
      ? {
          student: {
            ...(q.classId ? { classId: q.classId } : {}),
            ...(q.sectionId ? { sectionId: q.sectionId } : {}),
            ...(q.search ? { user: nameSearch(q.search) } : {}),
          },
        }
      : {}),
  };
}

export async function feeDefaulters(
  actor: Actor,
  q: { page: number; limit: number; classId?: string; sectionId?: string; minBalance?: number; search?: string }
) {
  const tenantId = actor.tenantId;
  const where = defaulterWhere(tenantId, q);
  const groups = await prisma.feeRecord.groupBy({
    by: ["studentId"],
    where,
    _sum: { balance: true },
    _count: { _all: true },
    _min: { dueDate: true },
    orderBy: { _sum: { balance: "desc" } },
    ...(q.minBalance ? { having: { balance: { _sum: { gte: q.minBalance } } } } : {}),
  });
  const totalOutstanding = groups.reduce((a, g) => a + Number(g._sum.balance ?? 0), 0);
  const pageGroups = groups.slice((q.page - 1) * q.limit, q.page * q.limit);
  const ids = pageGroups.map((g) => g.studentId);
  const students = await prisma.student.findMany({
    where: { tenantId, userId: { in: ids } },
    select: {
      userId: true,
      rollNumber: true,
      user: { select: { uniqueId: true, firstName: true, lastName: true, phone: true } },
      class: { select: { id: true, name: true } },
      section: { select: { id: true, name: true } },
      parentLinks: {
        orderBy: { isPrimary: "desc" },
        take: 2,
        select: { relation: true, parent: { select: { user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, phone: true } } } } },
      },
    },
  });
  const byId = new Map(students.map((s) => [s.userId, s]));
  const items = pageGroups.map((g) => {
    const s = byId.get(g.studentId);
    const oldest = g._min.dueDate;
    return {
      studentId: g.studentId,
      uniqueId: s?.user.uniqueId ?? null,
      name: s ? `${s.user.firstName} ${s.user.lastName}` : null,
      rollNumber: s?.rollNumber ?? null,
      class: s?.class ?? null,
      section: s?.section ?? null,
      outstanding: Number(g._sum.balance ?? 0),
      unpaidRecords: g._count._all,
      oldestDueDate: oldest,
      daysOverdue: oldest ? Math.floor((Date.now() - oldest.getTime()) / DAY) : 0,
      parents: (s?.parentLinks ?? []).map((l) => ({ ...l.parent.user, relation: l.relation })),
    };
  });
  return { items, total: groups.length, summary: { defaulters: groups.length, totalOutstanding } };
}

export async function remindDefaulters(
  actor: Actor,
  input: { studentIds?: string[]; classId?: string; message?: string; channels: DeliveryChannel[] }
) {
  const tenantId = actor.tenantId;
  const where = defaulterWhere(tenantId, { classId: input.classId, studentIds: input.studentIds });
  const groups = await prisma.feeRecord.groupBy({ by: ["studentId"], where, _sum: { balance: true } });
  if (!groups.length) throw ApiError.badRequest("No fee defaulters matched", "NO_DEFAULTERS");
  const studentIds = groups.map((g) => g.studentId);
  const balance = new Map(groups.map((g) => [g.studentId, Number(g._sum.balance ?? 0)]));
  const links = await prisma.studentParent.findMany({
    where: { tenantId, studentId: { in: studentIds } },
    select: { studentId: true, parentId: true, student: { select: { user: { select: { firstName: true, lastName: true } } } } },
  });
  const users = await prisma.user.findMany({
    where: { tenantId, isActive: true, id: { in: [...studentIds, ...links.map((l) => l.parentId)] } },
    select: { id: true, tenantId: true, phone: true, email: true, firstName: true },
  });
  const userMap = new Map(users.map((u) => [u.id, u]));
  let notified = 0;
  // One personalised notice per student (to the student and their parents).
  for (const sid of studentIds) {
    const parentIds = links.filter((l) => l.studentId === sid).map((l) => l.parentId);
    const child = links.find((l) => l.studentId === sid)?.student.user;
    const recipients = [sid, ...parentIds].map((id) => userMap.get(id)).filter((u): u is NonNullable<typeof u> => !!u);
    if (!recipients.length) continue;
    const amount = balance.get(sid) ?? 0;
    const res = await deliverNotifications({
      recipients,
      template: tpl("fee.overdueNotice", { amount, child: child ? `${child.firstName} ${child.lastName}` : null, message: input.message ?? null }),
      type: "FEE_DUE",
      priority: "HIGH",
      senderId: actor.userId,
      channels: input.channels,
      data: { kind: "FEE_REMINDER", studentId: sid, outstanding: amount },
    });
    notified += res.recipientCount;
  }
  return { students: studentIds.length, notified };
}

export async function teacherActivity(actor: Actor, q: { from?: Date; to?: Date }) {
  const tenantId = actor.tenantId;
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 30 * DAY);
  const range = { gte: from, lte: to };

  const teachers = await prisma.teacher.findMany({
    where: { tenantId, user: { isActive: true } },
    select: {
      userId: true,
      status: true,
      user: { select: { uniqueId: true, firstName: true, lastName: true, avatar: true, lastLoginAt: true } },
      assignedClass: { select: { name: true } },
    },
  });
  const ids = teachers.map((t) => t.userId);
  if (!ids.length) return { range: { from, to }, items: [] };

  const [att, hw, marks, msgs, answered, openQ, rrDone, rrPending, graded] = await Promise.all([
    prisma.attendance.groupBy({ by: ["markedBy"], where: { tenantId, markedBy: { in: ids }, createdAt: range }, _count: { _all: true } }),
    prisma.homework.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, createdAt: range }, _count: { _all: true } }),
    prisma.mark.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, createdAt: range }, _count: { _all: true } }),
    prisma.message.groupBy({ by: ["senderId"], where: { tenantId, senderId: { in: ids }, createdAt: range, isDeleted: false }, _count: { _all: true } }),
    prisma.question.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, answeredAt: range }, _count: { _all: true } }),
    prisma.question.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, answeredAt: null }, _count: { _all: true } }),
    prisma.reportRequest.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, status: "COMPLETED", completedAt: range }, _count: { _all: true } }),
    prisma.reportRequest.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, status: "PENDING" }, _count: { _all: true } }),
    prisma.homeworkSubmission.groupBy({ by: ["gradedBy"], where: { tenantId, gradedBy: { in: ids }, gradedAt: range }, _count: { _all: true } }),
  ]);
  const m = <T extends { _count: { _all: number } }>(rows: T[], key: keyof T) => new Map(rows.map((r) => [String(r[key]), r._count._all]));
  const [mAtt, mHw, mMarks, mMsgs, mAns, mOpen, mDone, mPend, mGraded] = [
    m(att, "markedBy"),
    m(hw, "teacherId"),
    m(marks, "teacherId"),
    m(msgs, "senderId"),
    m(answered, "teacherId"),
    m(openQ, "teacherId"),
    m(rrDone, "teacherId"),
    m(rrPending, "teacherId"),
    m(graded, "gradedBy"),
  ];

  const items = teachers
    .map((t) => {
      const id = t.userId;
      const stats = {
        attendanceMarked: mAtt.get(id) ?? 0,
        homeworkPosted: mHw.get(id) ?? 0,
        submissionsGraded: mGraded.get(id) ?? 0,
        marksEntered: mMarks.get(id) ?? 0,
        messagesSent: mMsgs.get(id) ?? 0,
        questionsAnswered: mAns.get(id) ?? 0,
        questionsOpen: mOpen.get(id) ?? 0,
        reportsCompleted: mDone.get(id) ?? 0,
        reportsPending: mPend.get(id) ?? 0,
      };
      const activityScore =
        stats.attendanceMarked / 20 + stats.homeworkPosted * 2 + stats.submissionsGraded / 5 + stats.marksEntered / 10 + stats.messagesSent / 5 + stats.questionsAnswered * 2 + stats.reportsCompleted * 3;
      const lastLoginAt = t.user.lastLoginAt;
      return {
        teacherId: id,
        uniqueId: t.user.uniqueId,
        name: `${t.user.firstName} ${t.user.lastName}`,
        avatar: t.user.avatar,
        status: t.status,
        classTeacherOf: t.assignedClass?.name ?? null,
        lastLoginAt,
        inactiveDays: lastLoginAt ? Math.floor((Date.now() - lastLoginAt.getTime()) / DAY) : null,
        ...stats,
        activityScore: round(activityScore),
      };
    })
    .sort((a, b) => b.activityScore - a.activityScore);
  return { range: { from, to }, items };
}

export async function reportRequests(actor: Actor, q: { page: number; limit: number; status?: "PENDING" | "COMPLETED" | "REJECTED" }) {
  const where: Prisma.ReportRequestWhereInput = { tenantId: actor.tenantId, ...(q.status ? { status: q.status } : {}) };
  const [total, items, byStatus] = await Promise.all([
    prisma.reportRequest.count({ where }),
    prisma.reportRequest.findMany({
      where,
      orderBy: [{ status: "asc" }, { requestedAt: "asc" }],
      skip: (q.page - 1) * q.limit,
      take: q.limit,
      select: {
        id: true,
        status: true,
        reportType: true,
        requestedAt: true,
        completedAt: true,
        pdfUrl: true,
        parent: { select: { user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, phone: true } } } },
        student: { select: { user: { select: { id: true, uniqueId: true, firstName: true, lastName: true } }, class: { select: { name: true } }, section: { select: { name: true } } } },
        teacher: { select: { id: true, uniqueId: true, firstName: true, lastName: true } },
      },
    }),
    prisma.reportRequest.groupBy({ by: ["status"], where: { tenantId: actor.tenantId }, _count: { _all: true } }),
  ]);
  return {
    items: items.map((r) => ({
      ...r,
      parent: r.parent.user,
      student: { ...r.student.user, className: r.student.class.name, sectionName: r.student.section.name },
      waitingDays: r.status === "PENDING" ? Math.floor((Date.now() - r.requestedAt.getTime()) / DAY) : null,
    })),
    total,
    counts: Object.fromEntries(byStatus.map((s) => [s.status, s._count._all])),
  };
}

// ═══════════════════════════════════════════════
// Dashboard
// ═══════════════════════════════════════════════

export async function getDashboard(actor: Actor) {
  const tenantId = actor.tenantId;
  const today = startOfDay();
  const tomorrow = new Date(today.getTime() + DAY);
  const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));

  const [
    school,
    teachers,
    students,
    parents,
    admins,
    classes,
    attendanceToday,
    collectedThisMonth,
    outstanding,
    defaulterGroups,
    pendingReports,
    recentNotices,
    unread,
    activeTeachers7d,
    recentBroadcasts,
  ] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: tenantId }, select: { id: true, name: true, code: true, city: true, logo: true, type: true, subscriptionPlan: true, subscriptionExpiry: true } }),
    prisma.teacher.count({ where: { tenantId, user: { isActive: true } } }),
    prisma.student.count({ where: { tenantId, ...ON_ROLL } }),
    prisma.parent.count({ where: { tenantId, user: { isActive: true } } }),
    prisma.schoolAdmin.count({ where: { tenantId, user: { isActive: true } } }),
    prisma.class.count({ where: { tenantId, isActive: true } }),
    prisma.attendance.groupBy({ by: ["status"], where: { tenantId, date: { gte: today, lt: tomorrow } }, _count: { _all: true } }),
    // Money that came in this month = the payments dated this month (a bill's paidAmount also
    // holds what was paid in earlier months, so it cannot be used for this).
    prisma.feePayment.aggregate({ where: { tenantId, status: "COMPLETED", paidAt: { gte: schoolDayStart(monthStart.toISOString().slice(0, 10)) } }, _sum: { amount: true } }),
    prisma.feeRecord.aggregate({ where: { tenantId, status: { in: [...DUE_STATUSES] }, balance: { gt: 0 } }, _sum: { balance: true } }),
    prisma.feeRecord.groupBy({ by: ["studentId"], where: defaulterWhere(tenantId, {}), _sum: { balance: true } }),
    prisma.reportRequest.count({ where: { tenantId, status: "PENDING" } }),
    prisma.announcement.findMany({
      where: { tenantId, isArchived: false, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
      orderBy: [{ isPinned: "desc" }, { pinnedAt: "desc" }, { createdAt: "desc" }], // same order as the noticeboard
      take: 5,
      select: { id: true, title: true, category: true, priority: true, isPinned: true, createdAt: true, targetAudience: true },
    }),
    prisma.conversationMember.aggregate({ where: { tenantId, userId: actor.userId, leftAt: null }, _sum: { unreadCount: true } }),
    prisma.teacher.count({ where: { tenantId, user: { isActive: true, lastLoginAt: { gte: new Date(Date.now() - 7 * DAY) } } } }),
    prisma.broadcastLog.findMany({ where: { tenantId, senderId: actor.userId }, orderBy: { createdAt: "desc" }, take: 5 }),
  ]);

  const att = Object.fromEntries(attendanceToday.map((a) => [a.status, a._count._all])) as Partial<Record<AttendanceStatus, number>>;
  const attRate = rate(att);
  return {
    school,
    schoolDay: await schoolDayInfo(actor.tenantId),
    counts: { teachers, students, parents, admins, classes },
    attendanceToday: {
      ...attRate,
      present: att.PRESENT ?? 0,
      absent: att.ABSENT ?? 0,
      late: att.LATE ?? 0,
      leave: (att.LEAVE ?? 0) + (att.EXCUSED ?? 0),
      notMarked: Math.max(0, students - attRate.total),
    },
    fees: {
      collectedThisMonth: Number(collectedThisMonth._sum.amount ?? 0),
      outstanding: Number(outstanding._sum.balance ?? 0),
      defaulters: defaulterGroups.length,
      /** What those late students owe (past due date); `outstanding` also holds bills not due yet. */
      overdue: defaulterGroups.reduce((sum, g) => sum + Number(g._sum.balance ?? 0), 0),
    },
    pendingReportRequests: pendingReports,
    teachers: { active7d: activeTeachers7d, inactive7d: Math.max(0, teachers - activeTeachers7d) },
    unreadMessages: unread._sum.unreadCount ?? 0,
    recentNotices,
    recentNotifications: recentBroadcasts,
  };
}
