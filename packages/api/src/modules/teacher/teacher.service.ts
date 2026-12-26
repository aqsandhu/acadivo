// ─────────────────────────────────────────────
// Teacher service — dashboard, own classes/students, timetable and
// notifications to own students and their parents.
// Attendance / homework / marks writes live in the ACADEMIC modules
// (/attendance, /homework, /marks); Q&A in /qa; reports in /report.
// ─────────────────────────────────────────────

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  PageQuery,
  assertTeacherTeachesStudent,
  getParentIdsOfStudents,
  getTeacherStudentIds,
  getTeacherScopes,
  scopeCovers,
  studentWhereForScopes,
  todayInSchoolTz,
  userBrief,
} from "../communication/access";
import { broadcast, listAnnouncements, unreadCounts } from "../communication/communication.service";
import * as reads from "../student/student.reads";
import { schoolDayInfo } from "../academic-common/school-day";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export async function profile(actor: Actor) {
  const t = await prisma.teacher.findFirst({
    where: { userId: actor.userId, tenantId: actor.tenantId, isDeleted: false },
    include: {
      user: { select: { ...userBrief, email: true, phone: true } },
      assignedClass: { select: { id: true, name: true, grade: true } },
      assignedSection: { select: { id: true, name: true } },
    },
  });
  if (!t) throw ApiError.notFound("Teacher profile not found", "TEACHER_NOT_FOUND");
  return {
    ...t.user,
    employeeId: t.employeeId,
    qualifications: t.qualifications,
    specialization: t.specialization,
    experience: t.experience,
    isClassTeacher: t.isClassTeacher || !!t.assignedClassId,
    assignedClass: t.assignedClass,
    assignedSection: t.assignedSection,
    status: t.status,
  };
}

/** Classes/sections the teacher teaches, with subjects and student counts. */
export async function classes(actor: Actor) {
  const scopes = await getTeacherScopes(actor.userId, actor.tenantId);
  if (scopes.length === 0) return [];
  const classIds = Array.from(new Set(scopes.map((s) => s.classId)));
  const [classRows, sections, subjects, counts, teacher] = await Promise.all([
    prisma.class.findMany({ where: { id: { in: classIds }, tenantId: actor.tenantId, isDeleted: false }, select: { id: true, name: true, grade: true, academicYear: true } }),
    prisma.section.findMany({ where: { classId: { in: classIds }, tenantId: actor.tenantId, isDeleted: false }, select: { id: true, name: true, classId: true } }),
    prisma.subject.findMany({
      where: { id: { in: scopes.map((s) => s.subjectId).filter((x): x is string => !!x) }, tenantId: actor.tenantId },
      select: { id: true, name: true, code: true },
    }),
    prisma.student.groupBy({
      by: ["sectionId"],
      where: { tenantId: actor.tenantId, classId: { in: classIds }, isDeleted: false, status: "ACTIVE" },
      _count: { _all: true },
    }),
    prisma.teacher.findFirst({ where: { userId: actor.userId, tenantId: actor.tenantId }, select: { assignedClassId: true, assignedSectionId: true } }),
  ]);

  const out = new Map<string, any>();
  for (const s of scopes) {
    const secs = s.sectionId ? sections.filter((x) => x.id === s.sectionId) : sections.filter((x) => x.classId === s.classId);
    for (const sec of secs) {
      const key = `${s.classId}|${sec.id}`;
      const cls = classRows.find((c) => c.id === s.classId);
      if (!cls) continue;
      if (!out.has(key)) {
        out.set(key, {
          classId: cls.id,
          className: cls.name,
          grade: cls.grade,
          academicYear: cls.academicYear,
          sectionId: sec.id,
          sectionName: sec.name,
          isClassTeacher:
            teacher?.assignedClassId === cls.id && (!teacher.assignedSectionId || teacher.assignedSectionId === sec.id),
          subjects: [] as { id: string; name: string; code: string }[],
          studentCount: counts.find((c) => c.sectionId === sec.id)?._count._all ?? 0,
        });
      }
      const subj = subjects.find((x) => x.id === s.subjectId);
      const entry = out.get(key);
      if (subj && !entry.subjects.some((x: any) => x.id === subj.id)) entry.subjects.push(subj);
    }
  }
  return Array.from(out.values()).sort((a, b) => a.className.localeCompare(b.className) || a.sectionName.localeCompare(b.sectionName));
}

export async function classStudents(actor: Actor, classId: string, opts: { sectionId?: string; search?: string }, page: PageQuery) {
  const scopes = await getTeacherScopes(actor.userId, actor.tenantId);
  const allowed = opts.sectionId ? scopeCovers(scopes, classId, opts.sectionId) : scopes.some((s) => s.classId === classId);
  if (!allowed) throw ApiError.forbidden("You do not teach this class", "NOT_YOUR_CLASS");

  const where: Prisma.StudentWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    status: "ACTIVE",
    ...studentWhereForScopes(scopes, { classId, sectionId: opts.sectionId }),
    ...(opts.search
      ? {
          OR: [
            { rollNumber: { contains: opts.search, mode: "insensitive" } },
            { user: { firstName: { contains: opts.search, mode: "insensitive" } } },
            { user: { lastName: { contains: opts.search, mode: "insensitive" } } },
            { user: { uniqueId: { contains: opts.search, mode: "insensitive" } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.student.findMany({
      where,
      select: {
        userId: true,
        rollNumber: true,
        user: { select: userBrief },
        section: { select: { id: true, name: true } },
        parentLinks: {
          where: { isDeleted: false },
          select: { relation: true, isPrimary: true, parent: { select: { user: { select: { ...userBrief, phone: true } } } } },
        },
      },
      orderBy: [{ rollNumber: "asc" }],
      skip: page.skip,
      take: page.limit,
    }),
    prisma.student.count({ where }),
  ]);
  const items = rows.map((r) => ({
    ...r.user,
    rollNumber: r.rollNumber,
    section: r.section,
    parents: r.parentLinks.map((p) => ({ ...p.parent.user, relation: p.relation, isPrimary: p.isPrimary })),
  }));
  return { items, total };
}

export async function studentDetail(actor: Actor, studentId: string) {
  await assertTeacherTeachesStudent(actor.userId, studentId, actor.tenantId);
  const [profileData, attendance, homework] = await Promise.all([
    reads.profile(actor.tenantId, studentId),
    reads.attendanceSummary(actor.tenantId, studentId),
    reads.homeworkCounts(actor.tenantId, studentId),
  ]);
  const scopes = await getTeacherScopes(actor.userId, actor.tenantId);
  const mySubjects = scopes.map((s) => s.subjectId).filter((x): x is string => !!x);
  const marks = await prisma.mark.findMany({
    where: { tenantId: actor.tenantId, studentId, isDeleted: false, ...(mySubjects.length ? { subjectId: { in: mySubjects } } : {}) },
    select: { id: true, examType: true, obtainedMarks: true, totalMarks: true, percentage: true, grade: true, createdAt: true, subject: { select: { id: true, name: true } } },
    orderBy: { createdAt: "desc" },
    take: 10,
  });
  return { ...profileData, attendance, homework, recentMarks: marks };
}

export async function timetable(actor: Actor) {
  const rows = await prisma.classSchedule.findMany({
    where: { teacherId: actor.userId, tenantId: actor.tenantId, isActive: true, isDeleted: false },
    select: {
      id: true,
      dayOfWeek: true,
      periodNumber: true,
      startTime: true,
      endTime: true,
      roomNumber: true,
      academicYear: true,
      class: { select: { id: true, name: true } },
      section: { select: { id: true, name: true } },
      subject: { select: { id: true, name: true, code: true } },
    },
    orderBy: [{ dayOfWeek: "asc" }, { startTime: "asc" }, { periodNumber: "asc" }],
  });
  const days = DAY_NAMES.map((name, dayOfWeek) => ({ dayOfWeek, name, periods: rows.filter((r) => r.dayOfWeek === dayOfWeek) })).filter(
    (d) => d.periods.length
  );
  return { days, today: todayInSchoolTz().dayOfWeek, totalPeriods: rows.length };
}

export async function pendingGrading(actor: Actor, opts: { classId?: string }, page: PageQuery) {
  const where: Prisma.HomeworkSubmissionWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    status: { in: ["SUBMITTED", "LATE"] },
    homework: { teacherId: actor.userId, isDeleted: false, ...(opts.classId ? { classId: opts.classId } : {}) },
  };
  const [items, total] = await Promise.all([
    prisma.homeworkSubmission.findMany({
      where,
      select: {
        id: true,
        status: true,
        submittedAt: true,
        homework: {
          select: {
            id: true,
            title: true,
            dueDate: true,
            maxMarks: true,
            class: { select: { id: true, name: true } },
            section: { select: { id: true, name: true } },
            subject: { select: { id: true, name: true } },
          },
        },
        student: { select: { userId: true, rollNumber: true, user: { select: userBrief } } },
      },
      orderBy: { submittedAt: "asc" },
      skip: page.skip,
      take: page.limit,
    }),
    prisma.homeworkSubmission.count({ where }),
  ]);
  return { items, total };
}

export async function dashboard(actor: Actor) {
  const { tenantId, userId } = actor;
  const today = todayInSchoolTz();
  const dayStart = new Date(`${today.isoDate}T00:00:00Z`);
  const dayEnd = new Date(dayStart.getTime() + 24 * 3600 * 1000);

  const [me, myClasses, todays, openQ, questions, pendingReports, reports, grading, unreadNotifications, messages, announcements, schoolDay] =
    await Promise.all([
      profile(actor),
      classes(actor),
      prisma.classSchedule.findMany({
        where: { teacherId: userId, tenantId, isActive: true, isDeleted: false, dayOfWeek: today.dayOfWeek },
        select: {
          id: true,
          periodNumber: true,
          startTime: true,
          endTime: true,
          roomNumber: true,
          classId: true,
          sectionId: true,
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
          subject: { select: { id: true, name: true } },
        },
        orderBy: [{ startTime: "asc" }, { periodNumber: "asc" }],
      }),
      prisma.question.count({ where: { tenantId, teacherId: userId, status: "OPEN", isDeleted: false } }),
      prisma.question.findMany({
        where: { tenantId, teacherId: userId, status: "OPEN", isDeleted: false },
        select: {
          id: true,
          title: true,
          content: true,
          createdAt: true,
          student: { select: userBrief },
          subject: { select: { id: true, name: true } },
          class: { select: { id: true, name: true } },
          section: { select: { id: true, name: true } },
        },
        orderBy: { createdAt: "asc" },
        take: 5,
      }),
      prisma.reportRequest.count({ where: { tenantId, teacherId: userId, status: "PENDING", isDeleted: false } }),
      prisma.reportRequest.findMany({
        where: { tenantId, teacherId: userId, status: "PENDING", isDeleted: false },
        select: {
          id: true,
          reportType: true,
          requestedAt: true,
          parentNote: true,
          parent: { select: { user: { select: userBrief } } },
          student: { select: { userId: true, user: { select: userBrief }, class: { select: { name: true } }, section: { select: { name: true } } } },
        },
        orderBy: { requestedAt: "asc" },
        take: 5,
      }),
      pendingGrading(actor, {}, { page: 1, limit: 5, skip: 0 }),
      prisma.notification.count({ where: { tenantId, userId, isRead: false, isDeleted: false } }),
      unreadCounts(actor),
      listAnnouncements(actor, {}, { page: 1, limit: 3, skip: 0 }),
      schoolDayInfo(tenantId),
    ]);

  // Was attendance already taken today for each of today's classes?
  const marked = todays.length
    ? await prisma.attendance.groupBy({
        by: ["classId", "sectionId"],
        where: {
          tenantId,
          isDeleted: false,
          date: { gte: dayStart, lt: dayEnd },
          OR: todays.map((t) => ({ classId: t.classId, sectionId: t.sectionId })),
        },
        _count: { _all: true },
      })
    : [];

  return {
    profile: me,
    schoolDay,
    today: {
      ...today,
      classes: todays.map((t) => ({
        ...t,
        attendanceMarked: marked.some((m) => m.classId === t.classId && m.sectionId === t.sectionId),
      })),
    },
    stats: {
      classes: myClasses.length,
      students: myClasses.reduce((n, c) => n + c.studentCount, 0),
      pendingQuestions: openQ,
      pendingReportRequests: pendingReports,
      homeworkToGrade: grading.total,
      unreadNotifications,
      unreadMessages: messages.messages,
    },
    classes: myClasses,
    pendingQuestions: questions,
    pendingReportRequests: reports,
    homeworkToGrade: grading.items,
    announcements: announcements.items,
  };
}

/** Notify own students and/or their parents (individually or collectively). */
export async function notify(
  actor: Actor,
  input: {
    title: string;
    body: string;
    priority?: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    audience?: "STUDENTS" | "PARENTS" | "BOTH";
    classId?: string;
    sectionId?: string;
    studentIds?: string[];
    includeParents?: boolean;
    userIds?: string[];
  }
) {
  if (input.studentIds) {
    const mine = new Set(await getTeacherStudentIds(actor.userId, actor.tenantId));
    const denied = input.studentIds.filter((id) => !mine.has(id));
    if (denied.length) {
      throw new ApiError("Some students are not in your classes", 403, true, "NOT_YOUR_STUDENT", { studentIds: denied });
    }
    const audience = input.audience ?? (input.includeParents ? "BOTH" : "STUDENTS");
    const parents = audience === "STUDENTS" ? [] : await getParentIdsOfStudents(input.studentIds, actor.tenantId);
    const userIds = [...(audience === "PARENTS" ? [] : input.studentIds), ...parents];
    return broadcast(actor, { title: input.title, body: input.body, priority: input.priority, userIds });
  }
  if (input.userIds) {
    return broadcast(actor, { title: input.title, body: input.body, priority: input.priority, userIds: input.userIds });
  }
  const roles: ("STUDENT" | "PARENT")[] =
    input.audience === "STUDENTS" ? ["STUDENT"] : input.audience === "PARENTS" ? ["PARENT"] : ["STUDENT", "PARENT"];
  return broadcast(actor, {
    title: input.title,
    body: input.body,
    priority: input.priority,
    roles,
    classId: input.classId,
    sectionId: input.sectionId,
  });
}
