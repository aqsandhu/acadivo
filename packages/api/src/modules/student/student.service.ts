// ─────────────────────────────────────────────
// Student service — the logged-in student's own data only.
// The student profile is always looked up by req.user.userId
// (never "the first student of the school").
// ─────────────────────────────────────────────

import { prisma } from "../../lib/prisma";
import { Actor, todayInSchoolTz } from "../communication/access";
import { listAnnouncements, unreadCounts } from "../communication/communication.service";
import * as reads from "./student.reads";
import { schoolDayInfo } from "../academic-common/school-day";

export async function dashboard(actor: Actor) {
  const { tenantId, userId } = actor;
  const now = new Date();
  const [profile, todayClasses, stats, upcoming, recentMarks, questionCounts, reports, unreadNotifications, messages, announcements, schoolDay] =
    await Promise.all([
      reads.profile(tenantId, userId),
      reads.todayClasses(tenantId, userId),
      reads.quickStats(tenantId, userId),
      reads.homework(tenantId, userId, "pending", { page: 1, limit: 5, skip: 0 }),
      reads.marks(tenantId, userId, {}, { page: 1, limit: 5, skip: 0 }),
      prisma.question.groupBy({
        by: ["status"],
        where: { tenantId, studentId: userId, isDeleted: false },
        _count: { _all: true },
      }),
      prisma.reportRequest.findMany({
        where: { tenantId, studentId: userId, status: "COMPLETED", isDeleted: false },
        select: { id: true, reportType: true, completedAt: true, pdfUrl: true, teacher: { select: { id: true, firstName: true, lastName: true } } },
        orderBy: { completedAt: "desc" },
        take: 3,
      }),
      prisma.notification.count({ where: { tenantId, userId, isRead: false, isDeleted: false } }),
      unreadCounts(actor),
      listAnnouncements(actor, {}, { page: 1, limit: 3, skip: 0 }),
      schoolDayInfo(tenantId, now),
    ]);
  const q = (s: string) => questionCounts.find((x) => x.status === s)?._count._all ?? 0;
  return {
    profile,
    today: { ...todayInSchoolTz(now), classes: todayClasses },
    schoolDay,
    attendance: stats.attendance,
    homework: { ...stats.homework, upcoming: upcoming.items },
    latestResult: stats.latestResult,
    recentMarks: recentMarks.items,
    questions: { open: q("OPEN"), answered: q("ANSWERED"), closed: q("CLOSED") },
    reports,
    fees: stats.fees,
    unread: { notifications: unreadNotifications, messages: messages.messages },
    announcements: announcements.items,
  };
}

export async function updateProfile(actor: Actor, input: { phone?: string; address?: string; city?: string; avatar?: string }) {
  await prisma.user.update({ where: { id: actor.userId }, data: { ...input, updatedBy: actor.userId } });
  return reads.profile(actor.tenantId, actor.userId);
}
