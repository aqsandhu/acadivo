// ─────────────────────────────────────────────
// Parent service — multiple children, child switcher and per-child reads.
// Every child read is preceded by an ownership check (StudentParent link).
// ─────────────────────────────────────────────

import { prisma } from "../../lib/prisma";
import { Actor, getParentChildIds, userBrief } from "../communication/access";
import { listAnnouncements, unreadCounts } from "../communication/communication.service";
import * as reads from "../student/student.reads";
import { schoolDayInfo } from "../academic-common/school-day";

/** Child switcher data. */
export async function children(actor: Actor) {
  const links = await prisma.studentParent.findMany({
    where: { parentId: actor.userId, tenantId: actor.tenantId, isDeleted: false, student: { isDeleted: false } },
    select: {
      relation: true,
      isPrimary: true,
      student: {
        select: {
          userId: true,
          rollNumber: true,
          status: true,
          user: { select: userBrief },
          class: { select: { id: true, name: true, grade: true } },
          section: { select: { id: true, name: true } },
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
  return links.map((l) => ({
    id: l.student.userId,
    uniqueId: l.student.user.uniqueId,
    firstName: l.student.user.firstName,
    lastName: l.student.user.lastName,
    avatar: l.student.user.avatar,
    rollNumber: l.student.rollNumber,
    status: l.student.status,
    /**
     * The child is no longer a current student (moved to the alumni network, V19): "GRADUATED" or "LEFT".
     * Clients show that instead of the daily school items (today's attendance, homework, timetable, van).
     */
    leftSchool: l.student.user.role === "ALUMNI" || l.student.status === "GRADUATED" ? (l.student.status === "GRADUATED" ? "GRADUATED" : "LEFT") : null,
    class: l.student.class,
    section: l.student.section,
    relation: l.relation,
    isPrimary: l.isPrimary,
  }));
}

export async function dashboard(actor: Actor) {
  const { tenantId, userId } = actor;
  const kids = await children(actor);
  const [perChild, unreadNotifications, messages, announcements, pendingRequests, readyReports, schoolDay] = await Promise.all([
    Promise.all(kids.map(async (k) => ({ ...k, stats: await reads.quickStats(tenantId, k.id) }))),
    prisma.notification.count({ where: { tenantId, userId, isRead: false, isDeleted: false } }),
    unreadCounts(actor),
    listAnnouncements(actor, {}, { page: 1, limit: 5, skip: 0 }),
    prisma.reportRequest.count({ where: { tenantId, parentId: userId, status: "PENDING", isDeleted: false } }),
    prisma.reportRequest.findMany({
      where: { tenantId, studentId: { in: kids.map((k) => k.id) }, status: "COMPLETED", isDeleted: false },
      select: {
        id: true,
        studentId: true,
        reportType: true,
        completedAt: true,
        pdfUrl: true,
        teacher: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { completedAt: "desc" },
      take: 5,
    }),
    schoolDayInfo(tenantId),
  ]);
  const outstanding = perChild.reduce((n, c) => n + c.stats.fees.outstanding, 0);
  return {
    children: perChild,
    schoolDay,
    totals: {
      children: kids.length,
      feesOutstanding: Math.round(outstanding * 100) / 100,
      pendingReportRequests: pendingRequests,
    },
    reports: readyReports,
    unread: { notifications: unreadNotifications, messages: messages.messages },
    announcements: announcements.items,
  };
}

export async function childReports(actor: Actor, studentId: string) {
  return prisma.reportRequest.findMany({
    where: { tenantId: actor.tenantId, studentId, isDeleted: false },
    select: {
      id: true,
      reportType: true,
      status: true,
      requestedAt: true,
      completedAt: true,
      pdfUrl: true,
      rejectionReason: true,
      isTeacherInitiated: true,
      teacher: { select: userBrief },
    },
    orderBy: { requestedAt: "desc" },
  });
}

export { getParentChildIds };
