/**
 * @file src/modules/school-admin/reports.service.ts
 * @description School dashboard, reports and analytics: attendance %, academic performance,
 * engagement (messages, logins, homework submission, notification reads), enrollment and
 * teacher activity monitoring. Every query is filtered by the actor's tenant.
 */

import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import type { Actor } from "./people.service";
import { getActiveScheme } from "../academic-common/grading";
import { todayDateOnly, schoolDateKey, dateFromKey, schoolDayBounds, schoolDayStart } from "../academic-common/dates";
import { schoolDayInfo } from "../academic-common/school-day";
import { ON_ROLL } from "../../lib/onRoll";

export interface RangeQuery {
  from?: Date;
  to?: Date;
  classId?: string;
  sectionId?: string;
  academicYear?: string;
}

const DAY = 24 * 3600 * 1000;
const ATTENDED = new Set(["PRESENT", "LATE", "HALF_DAY"]);

/**
 * The period of a report. A chosen day counts whole: `to=2027-01-01` arrives as midnight and used to
 * cut that day off (everything the teachers did today was missing). The principal's reports use this
 * too, so both offices read the same figures.
 */
export function reportRange(q: { from?: Date; to?: Date }, defaultDays = 30) {
  const to = q.to ? new Date(schoolDayBounds(schoolDateKey(q.to)).end.getTime() - 1) : new Date();
  const from = q.from ? schoolDayStart(schoolDateKey(q.from)) : new Date(to.getTime() - defaultDays * DAY);
  return { from, to };
}

/**
 * Attendance rows store the school (Pakistan) calendar day as a date-only value, so a range of
 * instants must be turned into school days before filtering — otherwise between 00:00 and 05:00
 * PKT "today" lies after the UTC instant `to` and today's marks drop out of every report.
 */
export function schoolDayRange(from: Date, to: Date) {
  return { from: dateFromKey(schoolDateKey(from)), to: dateFromKey(schoolDateKey(to)) };
}

function pct(num: number, den: number): number | null {
  return den > 0 ? Math.round((num / den) * 1000) / 10 : null;
}

/** Today (school time zone) as a stored date-only value. */
function startOfToday() {
  return todayDateOnly();
}

// ────────────────────────────────────────────────
// Dashboard
// ────────────────────────────────────────────────

export async function dashboard(actor: Actor) {
  const tenantId = actor.tenantId;
  const today = startOfToday();
  const activeUser = { user: { isActive: true } };
  const [teachers, students, parents, classes, sections, subjects, todayAtt, feeDue, pinned, lockedUsers, pendingSetup, staff, periods, feeStructures, gradingSchemes] = await Promise.all([
    prisma.teacher.count({ where: { tenantId, ...activeUser } }),
    prisma.student.count({ where: { tenantId, ...ON_ROLL } }),
    prisma.parent.count({ where: { tenantId, ...activeUser } }),
    prisma.class.count({ where: { tenantId, isActive: true } }),
    prisma.section.count({ where: { tenantId, isActive: true } }),
    prisma.subject.count({ where: { tenantId, isActive: true } }),
    prisma.attendance.groupBy({ by: ["status"], where: { tenantId, date: { gte: today, lt: new Date(today.getTime() + DAY) } }, _count: { _all: true } }),
    prisma.feeRecord.aggregate({ where: { tenantId, status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] } }, _sum: { balance: true }, _count: { _all: true } }),
    prisma.announcement.count({ where: { tenantId, isPinned: true, isArchived: false } }),
    prisma.user.count({ where: { tenantId, lockUntil: { gt: new Date() } } }),
    prisma.user.count({ where: { tenantId, isActive: true, passwordSetupRequired: true } }),
    // What a new school has set up so far (the home screen's "Set up your school" list reads these).
    prisma.schoolAdmin.count({ where: { tenantId, ...activeUser } }),
    prisma.classSchedule.count({ where: { tenantId, isActive: true, isDeleted: false } }),
    prisma.feeStructure.count({ where: { tenantId, isActive: true, isDeleted: false } }),
    prisma.gradingScheme.count({ where: { tenantId, isDeleted: false } }),
  ]);
  const marked = todayAtt.reduce((a, r) => a + r._count._all, 0);
  const attended = todayAtt.filter((r) => ATTENDED.has(r.status)).reduce((a, r) => a + r._count._all, 0);
  return {
    counts: { teachers, students, parents, classes, sections, subjects },
    schoolDay: await schoolDayInfo(tenantId),
    today: {
      attendanceMarked: marked,
      attendancePercentage: pct(attended, marked),
      absent: todayAtt.find((r) => r.status === "ABSENT")?._count._all ?? 0,
      // Only sections that have students need a register (an empty new section is not "not marked").
      sectionsNotMarked: Math.max(
        0,
        (await prisma.section.count({ where: { tenantId, isActive: true, students: { some: { status: "ACTIVE" } } } })) -
          (await prisma.attendance.groupBy({ by: ["sectionId"], where: { tenantId, date: { gte: today, lt: new Date(today.getTime() + DAY) }, section: { students: { some: { status: "ACTIVE" } } } } })).length
      ),
    },
    fees: {
      pendingRecords: feeDue._count._all,
      // One student can have several unpaid bills: "n students have not paid" must count students, not bills.
      pendingStudents: (await prisma.feeRecord.groupBy({ by: ["studentId"], where: { tenantId, status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] } } })).length,
      pendingAmount: Number(feeDue._sum.balance ?? 0),
      // "n students are late with their fee": only bills past their due date, the same students and amount as
      // Fees > Not paid and the principal's dashboard (a bill due next week is not late).
      ...(await (async () => {
        const late = await prisma.feeRecord.groupBy({
          by: ["studentId"],
          where: { tenantId, status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] }, balance: { gt: 0 }, dueDate: { lt: todayDateOnly() } },
          _sum: { balance: true },
        });
        return { lateStudents: late.length, lateAmount: late.reduce((sum, g) => sum + Number(g._sum.balance ?? 0), 0) };
      })()),
    },
    noticeboard: { pinned },
    accounts: { locked: lockedUsers, awaitingPasswordSetup: pendingSetup },
    setup: { staff, timetablePeriods: periods, feeStructures, gradingSchemes },
  };
}

// ────────────────────────────────────────────────
// Attendance
// ────────────────────────────────────────────────

export async function attendanceReport(actor: Actor, q: RangeQuery) {
  const { from, to } = reportRange(q);
  const days = schoolDayRange(from, to);
  const where: Prisma.AttendanceWhereInput = {
    tenantId: actor.tenantId,
    date: { gte: days.from, lte: days.to },
    ...(q.classId ? { classId: q.classId } : {}),
    ...(q.sectionId ? { sectionId: q.sectionId } : {}),
  };
  const [byStatus, byClass, byDay] = await Promise.all([
    prisma.attendance.groupBy({ by: ["status"], where, _count: { _all: true } }),
    prisma.attendance.groupBy({ by: ["classId", "sectionId", "status"], where, _count: { _all: true } }),
    prisma.attendance.groupBy({ by: ["date", "status"], where, _count: { _all: true }, orderBy: { date: "asc" } }),
  ]);
  const total = byStatus.reduce((a, r) => a + r._count._all, 0);
  const attended = byStatus.filter((r) => ATTENDED.has(r.status)).reduce((a, r) => a + r._count._all, 0);

  const sectionIds = Array.from(new Set(byClass.map((r) => r.sectionId)));
  const sections = await prisma.section.findMany({ where: { id: { in: sectionIds }, tenantId: actor.tenantId }, select: { id: true, name: true, class: { select: { id: true, name: true } } } });
  const secMap = new Map(sections.map((s) => [s.id, s]));
  const perSection = new Map<string, { total: number; attended: number; absent: number }>();
  for (const r of byClass) {
    const e = perSection.get(r.sectionId) ?? { total: 0, attended: 0, absent: 0 };
    e.total += r._count._all;
    if (ATTENDED.has(r.status)) e.attended += r._count._all;
    if (r.status === "ABSENT") e.absent += r._count._all;
    perSection.set(r.sectionId, e);
  }
  const perDay = new Map<string, { total: number; attended: number }>();
  for (const r of byDay) {
    const key = r.date.toISOString().slice(0, 10);
    const e = perDay.get(key) ?? { total: 0, attended: 0 };
    e.total += r._count._all;
    if (ATTENDED.has(r.status)) e.attended += r._count._all;
    perDay.set(key, e);
  }
  return {
    range: { from, to },
    overall: {
      records: total,
      attendancePercentage: pct(attended, total),
      byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
    },
    bySection: Array.from(perSection.entries())
      .map(([sectionId, e]) => ({
        sectionId,
        sectionName: secMap.get(sectionId)?.name ?? null,
        classId: secMap.get(sectionId)?.class.id ?? null,
        className: secMap.get(sectionId)?.class.name ?? null,
        records: e.total,
        absences: e.absent,
        /** Present or late: "on leave" is neither absent nor present, so it must not be counted as present. */
        attended: e.attended,
        attendancePercentage: pct(e.attended, e.total),
      }))
      .sort((a, b) => (a.attendancePercentage ?? 0) - (b.attendancePercentage ?? 0)),
    trend: Array.from(perDay.entries()).map(([date, e]) => ({ date, records: e.total, attendancePercentage: pct(e.attended, e.total) })),
  };
}

// ────────────────────────────────────────────────
// Academic performance
// ────────────────────────────────────────────────

/** A student has passed when the average reaches the pass mark and (where the scheme says so) no single mark is below it. */
export function passedOverall(average: number | null, failedAMark: boolean, passPercentage: number): boolean {
  return (average ?? 0) >= passPercentage && !failedAMark;
}

export async function performanceReport(actor: Actor, q: RangeQuery) {
  const where: Prisma.MarkWhereInput = {
    tenantId: actor.tenantId,
    ...(q.academicYear ? { academicYear: q.academicYear } : {}),
    ...(q.classId ? { classId: q.classId } : {}),
    ...(q.sectionId ? { sectionId: q.sectionId } : {}),
    ...(q.from || q.to ? { createdAt: { ...(q.from ? { gte: q.from } : {}), ...(q.to ? { lte: q.to } : {}) } } : {}),
  };
  const [overall, byClass, bySubject, byGrade, byStudent] = await Promise.all([
    prisma.mark.aggregate({ where, _avg: { percentage: true }, _count: { _all: true } }),
    prisma.mark.groupBy({ by: ["classId"], where, _avg: { percentage: true }, _count: { _all: true } }),
    prisma.mark.groupBy({ by: ["subjectId"], where, _avg: { percentage: true }, _count: { _all: true } }),
    prisma.mark.groupBy({ by: ["grade"], where, _count: { _all: true }, orderBy: { grade: "asc" } }),
    prisma.mark.groupBy({ by: ["studentId"], where, _avg: { percentage: true }, _count: { _all: true } }),
  ]);
  const [classes, subjects] = await Promise.all([
    prisma.class.findMany({ where: { tenantId: actor.tenantId, id: { in: byClass.map((c) => c.classId) } }, select: { id: true, name: true } }),
    prisma.subject.findMany({ where: { tenantId: actor.tenantId, id: { in: bySubject.map((s) => s.subjectId) } }, select: { id: true, name: true, code: true } }),
  ]);
  const ranked = byStudent
    .filter((s) => s._avg.percentage !== null)
    .sort((a, b) => (b._avg.percentage ?? 0) - (a._avg.percentage ?? 0));
  const studentIds = [...ranked.slice(0, 10), ...ranked.slice(-10)].map((s) => s.studentId);
  const users = await prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: studentIds } }, select: { id: true, uniqueId: true, firstName: true, lastName: true } });
  const uMap = new Map(users.map((u) => [u.id, u]));
  const student = (s: (typeof ranked)[number]) => ({
    studentId: s.studentId,
    uniqueId: uMap.get(s.studentId)?.uniqueId,
    fullName: `${uMap.get(s.studentId)?.firstName ?? ""} ${uMap.get(s.studentId)?.lastName ?? ""}`.trim(),
    averagePercentage: Math.round((s._avg.percentage ?? 0) * 10) / 10,
  });
  const round = (n: number | null) => (n === null ? null : Math.round(n * 10) / 10);
  // Pass mark comes from the administration's grading formula, never a hard-coded 33%.
  const scheme = await getActiveScheme(actor.tenantId, q.academicYear);
  // "Must pass every subject": one mark under the pass mark fails the student, even with a passing average
  // (the same rule the compiled result uses), so a school with F grades is never shown as "100% passed".
  const failedAMark = scheme.requirePassInEachSubject
    ? new Set((await prisma.mark.groupBy({ by: ["studentId"], where: { ...where, percentage: { lt: scheme.passPercentage } } })).map((m) => m.studentId))
    : new Set<string>();
  return {
    overall: { marksEntered: overall._count._all, averagePercentage: round(overall._avg.percentage), passRate: pct(ranked.filter((s) => passedOverall(s._avg.percentage, failedAMark.has(s.studentId), scheme.passPercentage)).length, ranked.length) },
    byClass: byClass.map((c) => ({ classId: c.classId, className: classes.find((x) => x.id === c.classId)?.name ?? null, averagePercentage: round(c._avg.percentage), marksEntered: c._count._all })),
    bySubject: bySubject.map((s) => ({ subjectId: s.subjectId, subject: subjects.find((x) => x.id === s.subjectId) ?? null, averagePercentage: round(s._avg.percentage), marksEntered: s._count._all })),
    gradeDistribution: byGrade.map((g) => ({ grade: g.grade, count: g._count._all })),
    topStudents: ranked.slice(0, 10).map(student),
    needsAttention: ranked.slice(-10).reverse().filter((s) => (s._avg.percentage ?? 0) < 50).map(student),
  };
}

// ────────────────────────────────────────────────
// Engagement
// ────────────────────────────────────────────────

export async function engagementReport(actor: Actor, q: RangeQuery) {
  const tenantId = actor.tenantId;
  const { from, to } = reportRange(q);
  const [messages, logins, loginUsers, activeByRole, totalByRole, homeworks, notifTotal, notifRead, questions] = await Promise.all([
    prisma.message.count({ where: { tenantId, createdAt: { gte: from, lte: to } } }),
    prisma.loginHistory.count({ where: { tenantId, status: "SUCCESS", createdAt: { gte: from, lte: to } } }),
    prisma.loginHistory.groupBy({ by: ["userId"], where: { tenantId, status: "SUCCESS", createdAt: { gte: from, lte: to } } }),
    prisma.user.groupBy({ by: ["role"], where: { tenantId, isActive: true, lastLoginAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.user.groupBy({ by: ["role"], where: { tenantId, isActive: true }, _count: { _all: true } }),
    prisma.homework.findMany({
      where: { tenantId, dueDate: { gte: from, lte: to }, ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) },
      select: { id: true, sectionId: true, _count: { select: { submissions: { where: { status: { in: ["SUBMITTED", "LATE", "GRADED"] } } } } } },
    }),
    prisma.notification.count({ where: { tenantId, createdAt: { gte: from, lte: to } } }),
    prisma.notification.count({ where: { tenantId, createdAt: { gte: from, lte: to }, isRead: true } }),
    prisma.message.count({ where: { tenantId, createdAt: { gte: from, lte: to }, replyToId: null, sender: { role: "STUDENT" } } }),
  ]);
  const sectionSizes = await prisma.student.groupBy({
    by: ["sectionId"],
    where: { tenantId, sectionId: { in: Array.from(new Set(homeworks.map((h) => h.sectionId))) }, user: { isActive: true } },
    _count: { _all: true },
  });
  const size = new Map(sectionSizes.map((s) => [s.sectionId, s._count._all]));
  const expected = homeworks.reduce((a, h) => a + (size.get(h.sectionId) ?? 0), 0);
  const submitted = homeworks.reduce((a, h) => a + h._count.submissions, 0);
  const totals = new Map(totalByRole.map((r) => [r.role, r._count._all]));
  return {
    range: { from, to },
    messages: { total: messages, questionsFromStudents: questions },
    logins: { total: logins, uniqueUsers: loginUsers.length },
    activeUsersByRole: totalByRole.map((r) => {
      const active = activeByRole.find((a) => a.role === r.role)?._count._all ?? 0;
      return { role: r.role, active, total: totals.get(r.role) ?? 0, activePercentage: pct(active, totals.get(r.role) ?? 0) };
    }),
    homework: { assigned: homeworks.length, expectedSubmissions: expected, submissions: submitted, submissionRate: pct(submitted, expected) },
    notifications: { sent: notifTotal, read: notifRead, readRate: pct(notifRead, notifTotal) },
  };
}

// ────────────────────────────────────────────────
// Teacher activity monitoring
// ────────────────────────────────────────────────

export async function teacherActivityReport(actor: Actor, q: RangeQuery) {
  const tenantId = actor.tenantId;
  const { from, to } = reportRange(q);
  const teachers = await prisma.teacher.findMany({
    where: { tenantId, user: { isActive: true } },
    select: { userId: true, user: { select: { uniqueId: true, firstName: true, lastName: true, lastLoginAt: true } }, subjects: { where: { isActive: true }, select: { sectionId: true } } },
  });
  const ids = teachers.map((t) => t.userId);
  if (ids.length === 0) return { range: { from, to }, teachers: [] };
  const [attendance, homework, graded, answers, reportsDone, reportsPending, logins, messagesSent] = await Promise.all([
    prisma.$queryRaw<Array<{ markedBy: string; sessions: bigint; records: bigint }>>`
      SELECT "markedBy", COUNT(DISTINCT ("date", "sectionId")) AS sessions, COUNT(*) AS records
      FROM "Attendance" WHERE "tenantId" = ${tenantId} AND "date" >= ${schoolDayRange(from, to).from} AND "date" <= ${schoolDayRange(from, to).to} AND "isDeleted" = false
      GROUP BY "markedBy"`,
    prisma.homework.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, createdAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.homeworkSubmission.groupBy({ by: ["gradedBy"], where: { tenantId, gradedBy: { in: ids }, gradedAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.question.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, answeredAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.reportRequest.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, status: "COMPLETED", completedAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.reportRequest.groupBy({ by: ["teacherId"], where: { tenantId, teacherId: { in: ids }, status: "PENDING" }, _count: { _all: true } }),
    prisma.loginHistory.groupBy({ by: ["userId"], where: { tenantId, userId: { in: ids }, status: "SUCCESS", createdAt: { gte: from, lte: to } }, _count: { _all: true } }),
    prisma.message.groupBy({ by: ["senderId"], where: { tenantId, senderId: { in: ids }, createdAt: { gte: from, lte: to } }, _count: { _all: true } }),
  ]);
  const count = <T extends { _count: { _all: number } }>(rows: T[], key: keyof T, id: string) => rows.find((r) => r[key] === id)?._count._all ?? 0;
  const now = Date.now();
  const list = teachers.map((t) => {
    const att = attendance.find((a) => a.markedBy === t.userId);
    const lastLogin = t.user.lastLoginAt;
    return {
      teacherId: t.userId,
      uniqueId: t.user.uniqueId,
      fullName: `${t.user.firstName} ${t.user.lastName}`.trim(),
      lastLoginAt: lastLogin,
      daysSinceLastLogin: lastLogin ? Math.floor((now - lastLogin.getTime()) / DAY) : null,
      logins: count(logins, "userId", t.userId),
      sectionsTaught: new Set(t.subjects.map((s) => s.sectionId)).size,
      attendanceSessionsMarked: Number(att?.sessions ?? 0),
      attendanceRecordsMarked: Number(att?.records ?? 0),
      homeworkPosted: count(homework, "teacherId", t.userId),
      submissionsGraded: count(graded, "gradedBy", t.userId),
      questionsAnswered: count(answers, "teacherId", t.userId),
      messagesSent: count(messagesSent, "senderId", t.userId),
      reportsSent: count(reportsDone, "teacherId", t.userId),
      reportRequestsPending: count(reportsPending, "teacherId", t.userId),
    };
  });
  list.sort((a, b) => (a.daysSinceLastLogin ?? 9999) - (b.daysSinceLastLogin ?? 9999));
  return {
    range: { from, to },
    summary: {
      teachers: list.length,
      inactiveOver7Days: list.filter((t) => t.daysSinceLastLogin === null || t.daysSinceLastLogin > 7).length,
      pendingReportRequests: list.reduce((a, t) => a + t.reportRequestsPending, 0),
    },
    teachers: list,
  };
}

// ────────────────────────────────────────────────
// Enrollment
// ────────────────────────────────────────────────

export async function enrollmentReport(actor: Actor) {
  const tenantId = actor.tenantId;
  const [byClass, byStatus, byGender] = await Promise.all([
    prisma.student.groupBy({ by: ["classId", "sectionId"], where: { tenantId, ...ON_ROLL }, _count: { _all: true } }),
    prisma.student.groupBy({ by: ["status"], where: { tenantId }, _count: { _all: true } }),
    prisma.user.groupBy({ by: ["gender"], where: { tenantId, role: "STUDENT", isActive: true }, _count: { _all: true } }),
  ]);
  const sections = await prisma.section.findMany({ where: { tenantId }, select: { id: true, name: true, capacity: true, class: { select: { id: true, name: true } } } });
  const sMap = new Map(sections.map((s) => [s.id, s]));
  return {
    total: byClass.reduce((a, r) => a + r._count._all, 0),
    byStatus: Object.fromEntries(byStatus.map((r) => [r.status, r._count._all])),
    byGender: Object.fromEntries(byGender.map((r) => [r.gender ?? "UNSPECIFIED", r._count._all])),
    bySection: byClass.map((r) => ({
      classId: r.classId,
      className: sMap.get(r.sectionId)?.class.name ?? null,
      sectionId: r.sectionId,
      sectionName: sMap.get(r.sectionId)?.name ?? null,
      students: r._count._all,
      capacity: sMap.get(r.sectionId)?.capacity ?? null,
    })),
  };
}
