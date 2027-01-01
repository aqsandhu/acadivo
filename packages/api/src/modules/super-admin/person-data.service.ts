/**
 * @file src/modules/super-admin/person-data.service.ts
 * @description Plan section 13: "all students, teachers, principals, parents and administration data
 * accessible by the Super Admin". A READ-ONLY view of one person's school data for platform staff
 * holding USERS_DATA_VIEW:
 *
 *   student            → class, parents, attendance this month, latest results, fee status
 *   teacher            → classes / subjects and what they did in the last 30 days
 *   parent             → children with attendance and dues
 *   principal / office → their school and their own latest activity
 *
 * Nothing is computed twice: the numbers come from the same services the school's own pages use,
 * called with an actor pinned to THAT person's school (explicit tenant on every query). Opening
 * the view is recorded in the audit log.
 */

import type { Request } from "express";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import type { Actor } from "../academic-common/access";
import { getStudentHistory } from "../attendance/attendance.service";
import { getStudentResults } from "../result/result.service";
import { getStudentFees } from "../fee/fee.service";
import { teacherActivityReport } from "../school-admin/reports.service";
import { writeAudit } from "./platform.helpers";

const DAY = 86_400_000;
const name = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();

/** Attendance of the current month + money still owed, as the school's own pages show them. */
async function studentNumbers(actor: Actor, studentId: string) {
  const [attendance, fees] = await Promise.all([getStudentHistory(actor, studentId, {}), getStudentFees(actor, studentId)]);
  return { attendance, fees };
}

async function studentData(actor: Actor, studentId: string) {
  const [student, numbers, results] = await Promise.all([
    prisma.student.findFirst({
      where: { userId: studentId, tenantId: actor.tenantId },
      select: {
        rollNumber: true,
        status: true,
        class: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
        parentLinks: {
          where: { tenantId: actor.tenantId, isDeleted: false },
          select: { relation: true, isPrimary: true, parent: { select: { user: { select: { id: true, uniqueId: true, firstName: true, lastName: true, phone: true } } } } },
        },
      },
    }),
    studentNumbers(actor, studentId),
    getStudentResults(actor, studentId, {}),
  ]);
  if (!student) return null;
  return {
    class: student.class,
    section: student.section,
    rollNumber: student.rollNumber,
    status: student.status,
    parents: student.parentLinks.map((l) => ({ id: l.parent.user.id, uniqueId: l.parent.user.uniqueId, name: name(l.parent.user), phone: l.parent.user.phone, relation: l.relation, isPrimary: l.isPrimary })),
    attendance: { range: numbers.attendance.range, summary: numbers.attendance.summary, days: numbers.attendance.records.map((r) => ({ date: r.date, status: r.status })) },
    results: results.slice(0, 3).map((r) => ({
      id: r.id,
      academicYear: r.academicYear,
      term: r.term,
      obtainedMarks: r.obtainedMarks,
      totalMarks: r.totalMarks,
      percentage: r.percentage,
      grade: r.grade,
      rank: r.rank,
      status: r.status,
      isPublished: r.isPublished,
      subjects: r.resultDetails.length,
    })),
    fees: {
      totals: numbers.fees.totals,
      nextDue: numbers.fees.nextDue,
      records: numbers.fees.records.slice(0, 6).map((r: any) => ({ id: r.id, name: r.feeStructure?.name ?? null, period: r.period, dueDate: r.dueDate, finalAmount: r.finalAmount, paidAmount: r.paidAmount, balance: r.balance, status: r.status, isOverdue: r.isOverdue })),
    },
  };
}

async function teacherData(tenantId: string, teacherId: string, viewerId: string) {
  const to = new Date();
  const from = new Date(to.getTime() - 30 * DAY);
  const [teacher, report] = await Promise.all([
    prisma.teacher.findFirst({
      where: { userId: teacherId, tenantId },
      select: {
        assignedClass: { select: { id: true, name: true } },
        assignedSection: { select: { id: true, name: true } },
        subjects: {
          where: { tenantId, isActive: true, isDeleted: false },
          select: { subject: { select: { id: true, name: true } }, class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } } },
          orderBy: [{ class: { name: "asc" } }, { section: { name: "asc" } }],
        },
      },
    }),
    teacherActivityReport({ id: viewerId, tenantId, role: "SUPER_ADMIN" }, { from, to }),
  ]);
  if (!teacher) return null;
  const mine = report.teachers.find((t) => t.teacherId === teacherId) ?? null;
  return {
    classTeacherOf: teacher.assignedClass ? { class: teacher.assignedClass, section: teacher.assignedSection } : null,
    assignments: teacher.subjects,
    activity: mine && {
      range: { from, to },
      lastLoginAt: mine.lastLoginAt,
      logins: mine.logins,
      attendanceSessionsMarked: mine.attendanceSessionsMarked,
      homeworkPosted: mine.homeworkPosted,
      submissionsGraded: mine.submissionsGraded,
      questionsAnswered: mine.questionsAnswered,
      messagesSent: mine.messagesSent,
      reportsSent: mine.reportsSent,
      reportRequestsPending: mine.reportRequestsPending,
    },
  };
}

async function parentData(actor: Actor, parentId: string) {
  const links = await prisma.studentParent.findMany({
    where: { tenantId: actor.tenantId, parentId, isDeleted: false, student: { tenantId: actor.tenantId, isDeleted: false } },
    select: {
      relation: true,
      student: { select: { userId: true, rollNumber: true, class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } }, user: { select: { uniqueId: true, firstName: true, lastName: true } } } },
    },
  });
  const children = [];
  for (const l of links) {
    const n = await studentNumbers(actor, l.student.userId);
    children.push({
      id: l.student.userId,
      uniqueId: l.student.user.uniqueId,
      name: name(l.student.user),
      relation: l.relation,
      rollNumber: l.student.rollNumber,
      class: l.student.class,
      section: l.student.section,
      attendance: n.attendance.summary,
      fees: { balance: n.fees.totals.balance, overdue: n.fees.totals.overdue, nextDue: n.fees.nextDue },
    });
  }
  return {
    children,
    totals: { balance: children.reduce((s, c) => s + c.fees.balance, 0), overdue: children.reduce((s, c) => s + c.fees.overdue, 0) },
  };
}

/** Principal and office staff: the size of their school and what they themselves did lately. */
async function staffData(tenantId: string, userId: string) {
  const since = new Date(Date.now() - 30 * DAY);
  const [students, teachers, parents, classes, logins, actions, recent] = await Promise.all([
    prisma.user.count({ where: { tenantId, role: "STUDENT", isActive: true } }),
    prisma.user.count({ where: { tenantId, role: "TEACHER", isActive: true } }),
    prisma.user.count({ where: { tenantId, role: "PARENT", isActive: true } }),
    prisma.class.count({ where: { tenantId } }),
    prisma.loginHistory.count({ where: { tenantId, userId, status: "SUCCESS", createdAt: { gte: since } } }),
    prisma.auditLog.count({ where: { tenantId, userId, isDeleted: false, action: { notIn: ["READ", "LOGIN", "LOGOUT"] }, NOT: { entityType: "users/me/preferences" }, createdAt: { gte: since } } }),
    prisma.auditLog.findMany({
      where: { tenantId, userId, isDeleted: false, action: { notIn: ["READ", "LOGIN", "LOGOUT"] }, NOT: { entityType: "users/me/preferences" } },
      orderBy: { createdAt: "desc" },
      take: 5,
      select: { id: true, action: true, entityType: true, createdAt: true, newValues: true },
    }),
  ]);
  // Only what the sentence on screen needs (which event, and that a row came from a request), never the values themselves.
  const did = recent.map(({ newValues, ...r }) => {
    const v = (newValues ?? {}) as { event?: unknown; method?: unknown };
    return { ...r, newValues: { ...(typeof v.event === "string" ? { event: v.event } : {}), ...(typeof v.method === "string" ? { method: v.method } : {}) } };
  });
  return { school: { students, teachers, parents, classes }, activity: { since, logins, actions, recent: did } };
}

export async function getUserData(id: string, req?: Request) {
  const user = await prisma.user.findFirst({
    where: { id, isDeleted: false },
    select: {
      id: true,
      uniqueId: true,
      role: true,
      firstName: true,
      lastName: true,
      isActive: true,
      lastLoginAt: true,
      tenantId: true,
      tenant: { select: { id: true, name: true, code: true, city: true, type: true, status: true } },
    },
  });
  if (!user) throw ApiError.notFound("User not found", "USER_NOT_FOUND");
  // Platform accounts have no school data; their own activity is in the audit log.
  const isSchoolPerson = user.role !== "SUPER_ADMIN";
  const viewerId = req?.user?.userId ?? "";
  // Every query below is pinned to the person's own school.
  const actor: Actor = { userId: viewerId, role: "SUPER_ADMIN", tenantId: user.tenantId };

  const data = {
    user: { id: user.id, uniqueId: user.uniqueId, role: user.role, name: name(user), isActive: user.isActive, lastLoginAt: user.lastLoginAt },
    school: user.tenant,
    student: isSchoolPerson && user.role === "STUDENT" ? await studentData(actor, id) : null,
    teacher: isSchoolPerson && user.role === "TEACHER" ? await teacherData(user.tenantId, id, viewerId) : null,
    parent: isSchoolPerson && user.role === "PARENT" ? await parentData(actor, id) : null,
    staff: isSchoolPerson && (user.role === "PRINCIPAL" || user.role === "ADMIN") ? await staffData(user.tenantId, id) : null,
  };

  // Looking into a person's school record is recorded: who looked, at whom, in which school.
  await writeAudit({
    req,
    tenantId: user.tenantId,
    action: "READ",
    entityType: "UserData",
    entityId: id,
    newValues: { event: "USER_DATA_VIEWED", role: user.role },
    severity: "MEDIUM",
  });
  return data;
}
