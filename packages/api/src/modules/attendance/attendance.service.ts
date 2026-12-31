// ═══════════════════════════════════════════════
// Attendance Service — daily attendance, history, reports,
// monthly summaries and the 3-consecutive-absences parent alert.
//
// Daily attendance is one row per student per day with periodNumber = 0.
// Dates are stored as UTC midnight of the Pakistani calendar day (see academic-common/dates).
// ═══════════════════════════════════════════════

import { AttendanceStatus, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import {
  Actor,
  assertClassSection,
  assertStudentAccess,
  fullName,
  getParentsByStudent,
  getTeacherSections,
  isStaff,
  scopedStudentIds,
  sectionIdsOf,
  teachesSection,
} from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { schoolDayInfo, schoolDayInfoOn } from "../academic-common/school-day";
import { tpl } from "../../i18n/notificationTemplates";
import { addDays, currentMonthKey, keyOf, monthRange, previousMonthKey, toDateOnly, todayDateOnly } from "../academic-common/dates";

export const DAILY_PERIOD = 0;
export const ABSENCE_ALERT_DAYS = Math.max(2, parseInt(process.env.ATTENDANCE_ABSENCE_ALERT_DAYS || "3", 10) || 3);

export type AttendanceStatusInput = `${AttendanceStatus}`;

export interface MarkRecordInput {
  studentId: string;
  status: AttendanceStatusInput;
  remarks?: string;
}

export interface MarkAttendanceInput {
  classId: string;
  sectionId: string;
  date?: string;
  records: MarkRecordInput[];
}

// ── Summary maths ──

export interface AttendanceCounts {
  present: number;
  absent: number;
  late: number;
  leave: number;
  halfDay: number;
  excused: number;
  total: number;
  /** Attendance % = (present + late + ½·half-day) / (total − leave − excused). */
  percentage: number;
}

export function emptyCounts(): AttendanceCounts {
  return { present: 0, absent: 0, late: 0, leave: 0, halfDay: 0, excused: 0, total: 0, percentage: 0 };
}

export function addStatus(c: AttendanceCounts, status: AttendanceStatus | string): void {
  c.total++;
  switch (status) {
    case "PRESENT": c.present++; break;
    case "ABSENT": c.absent++; break;
    case "LATE": c.late++; break;
    case "LEAVE": c.leave++; break;
    case "HALF_DAY": c.halfDay++; break;
    case "EXCUSED": c.excused++; break;
  }
}

export function finalize(c: AttendanceCounts): AttendanceCounts {
  const days = c.total - c.leave - c.excused;
  c.percentage = days > 0 ? Math.round(((c.present + c.late + c.halfDay * 0.5) / days) * 10000) / 100 : 0;
  return c;
}

export function summarize(records: { status: AttendanceStatus | string }[]): AttendanceCounts {
  const c = emptyCounts();
  for (const r of records) addStatus(c, r.status);
  return finalize(c);
}

// ── Helpers ──

const recordInclude = {
  student: { select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true, avatar: true } } } },
  class: { select: { id: true, name: true } },
  section: { select: { id: true, name: true } },
  markedByTeacher: { select: { userId: true, user: { select: { firstName: true, lastName: true } } } },
} satisfies Prisma.AttendanceInclude;

/** A teacher who can be recorded as `markedBy` for a section (FK requires a Teacher row). */
async function teacherForSection(tenantId: string, classId: string, sectionId: string): Promise<string | null> {
  const classTeacher = await prisma.teacher.findFirst({
    where: { tenantId, isDeleted: false, assignedClassId: classId, OR: [{ assignedSectionId: sectionId }, { assignedSectionId: null }] },
    select: { userId: true },
  });
  if (classTeacher) return classTeacher.userId;
  const subjectTeacher = await prisma.teacherSubject.findFirst({
    where: { tenantId, classId, sectionId, isActive: true, isDeleted: false },
    select: { teacherId: true },
  });
  return subjectTeacher?.teacherId ?? null;
}

/** Sections a user may mark / see class sheets for. */
export async function getMarkableSections(actor: Actor) {
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    const ids = sectionIdsOf(sections);
    const rows = await prisma.section.findMany({
      where: { tenantId: actor.tenantId, id: { in: ids }, isDeleted: false },
      select: { id: true, name: true, class: { select: { id: true, name: true, grade: true } } },
      orderBy: [{ class: { name: "asc" } }, { name: "asc" }],
    });
    return rows.map((r) => ({
      classId: r.class.id,
      className: r.class.name,
      grade: r.class.grade,
      sectionId: r.id,
      sectionName: r.name,
      isClassTeacher: sections.some((s) => s.sectionId === r.id && s.isClassTeacher),
    }));
  }
  if (!isStaff(actor)) throw ApiError.forbidden("Only teachers and school staff can mark attendance", "RBAC_FORBIDDEN");
  const rows = await prisma.section.findMany({
    where: { tenantId: actor.tenantId, isDeleted: false },
    select: { id: true, name: true, class: { select: { id: true, name: true, grade: true } } },
    orderBy: [{ class: { name: "asc" } }, { name: "asc" }],
  });
  return rows.map((r) => ({ classId: r.class.id, className: r.class.name, grade: r.class.grade, sectionId: r.id, sectionName: r.name, isClassTeacher: false }));
}

async function assertCanMarkSection(actor: Actor, classId: string, sectionId: string) {
  await assertClassSection(actor.tenantId, classId, sectionId);
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    if (!teachesSection(sections, classId, sectionId)) {
      throw ApiError.forbidden("You can only mark attendance for your assigned classes", "NOT_ASSIGNED");
    }
  } else if (!isStaff(actor)) {
    throw ApiError.forbidden("Only teachers and school staff can mark attendance", "RBAC_FORBIDDEN");
  }
}

/**
 * Teachers may only mark / edit today's attendance; staff may correct any past school day.
 * No future dates. An earlier day on which the school was closed (weekly rest day or dated holiday)
 * cannot get a new register; a day that was marked anyway (the school opened) can still be corrected.
 */
async function assertDateAllowed(actor: Actor, date: Date, alreadyMarked = false) {
  const today = todayDateOnly();
  if (date.getTime() > today.getTime()) throw ApiError.badRequest("Attendance cannot be marked for a future date", "FUTURE_DATE");
  if (actor.role === "TEACHER" && date.getTime() !== today.getTime()) {
    throw ApiError.forbidden("Teachers can only mark or edit attendance on the same day", "ATTENDANCE_LOCKED");
  }
  if (date.getTime() !== today.getTime() && !alreadyMarked) {
    const day = await schoolDayInfoOn(actor.tenantId, keyOf(date));
    if (!day.isSchoolDay) {
      throw ApiError.badRequest(day.holidayName ? `There was no school on this day: ${day.holidayName}` : "There was no school on this day", "NOT_A_SCHOOL_DAY");
    }
  }
}

// ── Class sheet (roster with today's status) ──

export async function getClassSheet(actor: Actor, q: { classId: string; sectionId: string; date?: string }) {
  await assertCanMarkSection(actor, q.classId, q.sectionId);
  const date = toDateOnly(q.date);
  const [students, records, schoolDay] = await Promise.all([
    prisma.student.findMany({
      where: { tenantId: actor.tenantId, classId: q.classId, sectionId: q.sectionId, isDeleted: false, status: "ACTIVE" },
      select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true, avatar: true } } },
      orderBy: { rollNumber: "asc" },
    }),
    prisma.attendance.findMany({
      where: { tenantId: actor.tenantId, classId: q.classId, sectionId: q.sectionId, date, periodNumber: DAILY_PERIOD, isDeleted: false },
      select: { id: true, studentId: true, status: true, remarks: true, updatedAt: true },
    }),
    schoolDayInfo(actor.tenantId),
  ]);
  const byStudent = new Map(records.map((r) => [r.studentId, r]));
  const today = todayDateOnly();
  // For another day than today the sheet also says whether that day was a school day at all,
  // so an empty past day can read "holiday" instead of "not marked".
  const selectedDay = date.getTime() === today.getTime() ? schoolDay : await schoolDayInfoOn(actor.tenantId, keyOf(date));
  return {
    date: keyOf(date),
    classId: q.classId,
    sectionId: q.sectionId,
    isMarked: records.length > 0,
    /** Today for this school: a rest day only shows a friendly note, it never blocks marking. */
    schoolDay,
    /** School-day facts of the requested date itself (equal to `schoolDay` when the date is today). */
    selectedDay,
    editable:
      actor.role === "TEACHER"
        ? date.getTime() === today.getTime()
        : date.getTime() === today.getTime() || (date.getTime() < today.getTime() && (selectedDay.isSchoolDay || records.length > 0)),
    summary: summarize(records),
    students: students.map((s) => {
      const r = byStudent.get(s.userId);
      return {
        studentId: s.userId,
        rollNumber: s.rollNumber,
        uniqueId: s.user.uniqueId,
        name: fullName(s.user),
        avatar: s.user.avatar,
        attendanceId: r?.id ?? null,
        status: r?.status ?? null,
        remarks: r?.remarks ?? null,
      };
    }),
  };
}

// ── Mark (bulk; also used for single student) ──

export async function markAttendance(actor: Actor, input: MarkAttendanceInput) {
  await assertCanMarkSection(actor, input.classId, input.sectionId);
  const date = toDateOnly(input.date);
  const markedBefore = await prisma.attendance.count({
    where: { tenantId: actor.tenantId, classId: input.classId, sectionId: input.sectionId, date, periodNumber: DAILY_PERIOD, isDeleted: false },
  });
  await assertDateAllowed(actor, date, markedBefore > 0);

  const ids = [...new Set(input.records.map((r) => r.studentId))];
  if (ids.length !== input.records.length) throw ApiError.badRequest("Each student may appear only once", "DUPLICATE_STUDENT");
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, userId: { in: ids }, classId: input.classId, sectionId: input.sectionId, isDeleted: false },
    select: { userId: true },
  });
  const valid = new Set(students.map((s) => s.userId));
  const invalid = ids.filter((id) => !valid.has(id));
  if (invalid.length) {
    throw new ApiError("Some students are not in this class/section", 400, true, "STUDENT_NOT_IN_SECTION", { studentIds: invalid });
  }

  const markedBy = actor.role === "TEACHER" ? actor.userId : await teacherForSection(actor.tenantId, input.classId, input.sectionId);
  if (!markedBy) throw ApiError.unprocessable("No teacher is assigned to this section yet; assign a class teacher first", "NO_SECTION_TEACHER");

  const existing = await prisma.attendance.findMany({
    // includes soft-deleted rows on purpose: the (studentId, date, periodNumber) unique key still holds them
    where: { tenantId: actor.tenantId, studentId: { in: ids }, date, periodNumber: DAILY_PERIOD },
    select: { id: true, studentId: true, status: true, isDeleted: true },
  });
  const existingByStudent = new Map(existing.map((e) => [e.studentId, e.id]));
  /** Students already saved as ABSENT for this day: their parents were told on the first save. */
  const alreadyAbsent = new Set(existing.filter((e) => e.status === "ABSENT" && !e.isDeleted).map((e) => e.studentId));

  const saved = await prisma.$transaction(
    input.records.map((r) => {
      const id = existingByStudent.get(r.studentId);
      if (id) {
        return prisma.attendance.update({
          where: { id },
          data: { status: r.status, remarks: r.remarks ?? null, updatedBy: actor.userId, isDeleted: false, deletedAt: null },
        });
      }
      return prisma.attendance.create({
        data: {
          tenantId: actor.tenantId,
          studentId: r.studentId,
          classId: input.classId,
          sectionId: input.sectionId,
          date,
          status: r.status,
          remarks: r.remarks ?? null,
          markedBy,
          periodNumber: DAILY_PERIOD,
          method: "MANUAL",
          createdBy: actor.userId,
        },
      });
    })
  );

  const absentIds = input.records.filter((r) => r.status === "ABSENT").map((r) => r.studentId);
  // Same-day notice: tell the parents of every student newly marked absent today (once per day,
  // a second save or a correction of other students does not repeat it).
  if (date.getTime() === todayDateOnly().getTime()) {
    const newlyAbsent = absentIds.filter((id) => !alreadyAbsent.has(id));
    if (newlyAbsent.length) {
      try {
        await notifyAbsentToday(actor.tenantId, date, newlyAbsent, actor.userId);
      } catch (err: any) {
        logger.error(`[attendance] absent-today notice failed: ${err?.message}`);
      }
    }
  }
  let alerts = { checked: 0, alertsCreated: 0, alertsUpdated: 0 };
  if (absentIds.length) {
    try {
      alerts = await checkConsecutiveAbsences(actor.tenantId, date, absentIds);
    } catch (err: any) {
      logger.error(`[attendance] absence check failed: ${err?.message}`);
    }
  }

  return {
    date: keyOf(date),
    classId: input.classId,
    sectionId: input.sectionId,
    created: input.records.length - existing.length,
    updated: existing.length,
    summary: summarize(saved),
    records: saved,
    absenceAlerts: alerts,
  };
}

/** "Your child was marked absent today" to the parents of the given students. Returns how many people were told. */
export async function notifyAbsentToday(tenantId: string, date: Date, studentIds: string[], senderId?: string): Promise<number> {
  if (!studentIds.length) return 0;
  const [students, parents] = await Promise.all([
    prisma.student.findMany({
      where: { tenantId, userId: { in: studentIds } },
      select: { userId: true, user: { select: { firstName: true, lastName: true } }, class: { select: { name: true } }, section: { select: { name: true } } },
    }),
    getParentsByStudent(tenantId, studentIds),
  ]);
  let told = 0;
  for (const st of students) {
    told += await academicNotify({
      tenantId,
      userIds: parents.get(st.userId) ?? [],
      template: tpl("attendance.absentToday", { name: fullName(st.user) || null, className: `${st.class.name}-${st.section.name}`, date: keyOf(date) }),
      type: "ATTENDANCE_ALERT",
      priority: "HIGH",
      senderId,
      data: { kind: "attendance-absent-today", studentId: st.userId, date: keyOf(date) },
    });
  }
  return told;
}

export async function updateAttendance(actor: Actor, id: string, data: { status?: AttendanceStatusInput; remarks?: string | null }) {
  const record = await prisma.attendance.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!record) throw ApiError.notFound("Attendance record not found", "ATTENDANCE_NOT_FOUND");
  await assertCanMarkSection(actor, record.classId, record.sectionId);
  await assertDateAllowed(actor, record.date, true);
  const updated = await prisma.attendance.update({
    where: { id },
    data: { ...(data.status ? { status: data.status } : {}), ...(data.remarks !== undefined ? { remarks: data.remarks } : {}), updatedBy: actor.userId },
    include: recordInclude,
  });
  if (updated.status === "ABSENT") {
    if (record.status !== "ABSENT" && updated.date.getTime() === todayDateOnly().getTime()) {
      try {
        await notifyAbsentToday(actor.tenantId, updated.date, [updated.studentId], actor.userId);
      } catch (err: any) {
        logger.error(`[attendance] absent-today notice failed: ${err?.message}`);
      }
    }
    try {
      await checkConsecutiveAbsences(actor.tenantId, updated.date, [updated.studentId]);
    } catch (err: any) {
      logger.error(`[attendance] absence check failed: ${err?.message}`);
    }
  }
  return updated;
}

// ── Listing ──

export interface ListFilters {
  classId?: string;
  sectionId?: string;
  studentId?: string;
  date?: string;
  startDate?: string;
  endDate?: string;
  status?: AttendanceStatusInput;
  page: number;
  limit: number;
}

function dateFilter(f: { date?: string; startDate?: string; endDate?: string }): Prisma.DateTimeFilter | Date | undefined {
  if (f.date) return toDateOnly(f.date);
  if (f.startDate || f.endDate) {
    const r: Prisma.DateTimeFilter = {};
    if (f.startDate) r.gte = toDateOnly(f.startDate);
    if (f.endDate) r.lte = toDateOnly(f.endDate);
    return r;
  }
  return undefined;
}

async function scopeWhere(actor: Actor, f: { classId?: string; sectionId?: string; studentId?: string }): Promise<Prisma.AttendanceWhereInput> {
  const where: Prisma.AttendanceWhereInput = { tenantId: actor.tenantId, isDeleted: false, periodNumber: DAILY_PERIOD };
  if (f.classId) where.classId = f.classId;
  if (f.sectionId) where.sectionId = f.sectionId;
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    const allowed = sectionIdsOf(sections);
    if (f.sectionId && !allowed.includes(f.sectionId)) throw ApiError.forbidden("You can only view attendance of your assigned classes", "NOT_ASSIGNED");
    if (f.studentId) await assertStudentAccess(actor, f.studentId);
    where.sectionId = f.sectionId ?? { in: allowed };
    if (f.studentId) where.studentId = f.studentId;
    return where;
  }
  const scoped = await scopedStudentIds(actor, f.studentId);
  if (scoped) where.studentId = { in: scoped };
  return where;
}

export async function listAttendance(actor: Actor, f: ListFilters) {
  const where = await scopeWhere(actor, f);
  const d = dateFilter(f);
  if (d) where.date = d;
  if (f.status) where.status = f.status;
  const [records, total] = await Promise.all([
    prisma.attendance.findMany({
      where,
      include: recordInclude,
      orderBy: [{ date: "desc" }, { student: { rollNumber: "asc" } }],
      skip: (f.page - 1) * f.limit,
      take: f.limit,
    }),
    prisma.attendance.count({ where }),
  ]);
  return { records, total };
}

/** One student's history with summary (default: current month). */
export async function getStudentHistory(actor: Actor, studentId: string, q: { startDate?: string; endDate?: string; month?: string }) {
  await assertStudentAccess(actor, studentId);
  let start: Date;
  let end: Date;
  if (q.month) {
    const r = monthRange(q.month);
    start = r.start;
    end = addDays(r.end, -1);
  } else {
    end = q.endDate ? toDateOnly(q.endDate) : todayDateOnly();
    start = q.startDate ? toDateOnly(q.startDate) : monthRange(currentMonthKey()).start;
  }
  if (start > end) throw ApiError.badRequest("startDate must be before endDate", "INVALID_RANGE");
  const [student, records, openAlerts] = await Promise.all([
    prisma.student.findFirst({
      where: { userId: studentId, tenantId: actor.tenantId },
      select: {
        userId: true,
        rollNumber: true,
        user: { select: { firstName: true, lastName: true, uniqueId: true } },
        class: { select: { id: true, name: true } },
        section: { select: { id: true, name: true } },
      },
    }),
    prisma.attendance.findMany({
      where: { tenantId: actor.tenantId, studentId, isDeleted: false, periodNumber: DAILY_PERIOD, date: { gte: start, lte: end } },
      select: { id: true, date: true, status: true, remarks: true },
      orderBy: { date: "desc" },
    }),
    prisma.attendanceAlert.findMany({
      where: { tenantId: actor.tenantId, studentId, isResolved: false, isDeleted: false },
      select: { id: true, startDate: true, endDate: true, consecutiveDays: true, createdAt: true },
    }),
  ]);
  return {
    student: student && {
      studentId: student.userId,
      name: fullName(student.user),
      uniqueId: student.user.uniqueId,
      rollNumber: student.rollNumber,
      class: student.class,
      section: student.section,
    },
    range: { startDate: keyOf(start), endDate: keyOf(end) },
    summary: summarize(records),
    records: records.map((r) => ({ ...r, date: keyOf(r.date) })),
    openAlerts,
  };
}

/** Student → own history. Parent → a summary card per child for the month. */
export async function getMyAttendance(actor: Actor, q: { startDate?: string; endDate?: string; month?: string }) {
  if (actor.role === "STUDENT") return getStudentHistory(actor, actor.userId, q);
  if (actor.role === "PARENT") {
    const ids = (await scopedStudentIds(actor)) ?? [];
    const children = [];
    for (const id of ids) children.push(await getStudentHistory(actor, id, q));
    return { children };
  }
  throw ApiError.forbidden("Only students and parents have personal attendance", "RBAC_FORBIDDEN");
}

// ── School report (principal / administration; teachers for their own sections) ──

export async function getAttendanceReport(actor: Actor, q: { startDate?: string; endDate?: string; classId?: string; sectionId?: string; studentId?: string }) {
  if (!isStaff(actor) && actor.role !== "TEACHER") throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  const end = q.endDate ? toDateOnly(q.endDate) : todayDateOnly();
  const start = q.startDate ? toDateOnly(q.startDate) : addDays(end, -29);
  if (start > end) throw ApiError.badRequest("startDate must be before endDate", "INVALID_RANGE");
  if (end.getTime() - start.getTime() > 400 * 86400000) throw ApiError.badRequest("Range too large (max ~13 months)", "RANGE_TOO_LARGE");

  const where = await scopeWhere(actor, q);
  where.date = { gte: start, lte: end };
  const records = await prisma.attendance.findMany({
    where,
    select: { studentId: true, classId: true, sectionId: true, date: true, status: true },
  });

  const totals = emptyCounts();
  const bySection = new Map<string, AttendanceCounts & { classId: string; sectionId: string; students: Set<string> }>();
  const byDate = new Map<string, AttendanceCounts>();
  const byStudent = new Map<string, AttendanceCounts>();
  for (const r of records) {
    addStatus(totals, r.status);
    const sk = r.sectionId;
    if (!bySection.has(sk)) bySection.set(sk, { ...emptyCounts(), classId: r.classId, sectionId: r.sectionId, students: new Set() });
    const s = bySection.get(sk)!;
    addStatus(s, r.status);
    s.students.add(r.studentId);
    const dk = keyOf(r.date);
    if (!byDate.has(dk)) byDate.set(dk, emptyCounts());
    addStatus(byDate.get(dk)!, r.status);
    if (!byStudent.has(r.studentId)) byStudent.set(r.studentId, emptyCounts());
    addStatus(byStudent.get(r.studentId)!, r.status);
  }

  const sectionIds = [...bySection.keys()];
  const sectionRows = await prisma.section.findMany({
    where: { id: { in: sectionIds }, tenantId: actor.tenantId },
    select: { id: true, name: true, class: { select: { id: true, name: true } } },
  });
  const sectionInfo = new Map(sectionRows.map((s) => [s.id, s]));

  // Per-student detail only for a focused report (one class/section/student) to keep payload small.
  let students: any[] | undefined;
  if (q.classId || q.sectionId || q.studentId) {
    const studentRows = await prisma.student.findMany({
      where: { tenantId: actor.tenantId, userId: { in: [...byStudent.keys()] } },
      select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } }, class: { select: { name: true } }, section: { select: { name: true } } },
      orderBy: { rollNumber: "asc" },
    });
    students = studentRows.map((s) => ({
      studentId: s.userId,
      name: fullName(s.user),
      uniqueId: s.user.uniqueId,
      rollNumber: s.rollNumber,
      className: s.class.name,
      sectionName: s.section.name,
      ...finalize(byStudent.get(s.userId)!),
    }));
  }

  return {
    range: { startDate: keyOf(start), endDate: keyOf(end) },
    totals: finalize(totals),
    studentsCovered: byStudent.size,
    bySection: [...bySection.values()]
      .map(({ students: set, ...c }) => ({
        ...finalize(c),
        className: sectionInfo.get(c.sectionId)?.class.name ?? null,
        sectionName: sectionInfo.get(c.sectionId)?.name ?? null,
        studentCount: set.size,
      }))
      .sort((a, b) => `${a.className}${a.sectionName}`.localeCompare(`${b.className}${b.sectionName}`)),
    byDate: [...byDate.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, c]) => ({ date, ...finalize(c) })),
    lowAttendance: [...byStudent.entries()]
      .map(([studentId, c]) => ({ studentId, ...finalize(c) }))
      .filter((s) => s.total >= 3 && s.percentage < 75)
      .sort((a, b) => a.percentage - b.percentage)
      .slice(0, 50),
    students,
  };
}

// ── Monthly summary ──

async function computeMonthly(tenantId: string, month: string, where: Prisma.AttendanceWhereInput = {}) {
  const { start, end } = monthRange(month);
  const records = await prisma.attendance.findMany({
    where: { ...where, tenantId, isDeleted: false, periodNumber: DAILY_PERIOD, date: { gte: start, lt: end } },
    select: { studentId: true, classId: true, sectionId: true, status: true, date: true },
    orderBy: { date: "asc" },
  });
  const map = new Map<string, AttendanceCounts & { classId: string; sectionId: string }>();
  for (const r of records) {
    if (!map.has(r.studentId)) map.set(r.studentId, { ...emptyCounts(), classId: r.classId, sectionId: r.sectionId });
    const c = map.get(r.studentId)!;
    c.classId = r.classId; // latest wins if the student changed section mid-month
    c.sectionId = r.sectionId;
    addStatus(c, r.status);
  }
  for (const c of map.values()) finalize(c);
  return map;
}

/** On-demand monthly summary (role-scoped). */
export async function getMonthlySummary(actor: Actor, q: { month?: string; classId?: string; sectionId?: string; studentId?: string }) {
  const month = q.month ?? currentMonthKey();
  const where = await scopeWhere(actor, q);
  const map = await computeMonthly(actor.tenantId, month, where);
  const rows = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, userId: { in: [...map.keys()] } },
    select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } }, class: { select: { name: true } }, section: { select: { name: true } } },
    orderBy: [{ class: { name: "asc" } }, { section: { name: "asc" } }, { rollNumber: "asc" }],
  });
  const overall = emptyCounts();
  const students = rows.map((s) => {
    const c = map.get(s.userId)!;
    overall.present += c.present; overall.absent += c.absent; overall.late += c.late; overall.leave += c.leave;
    overall.halfDay += c.halfDay; overall.excused += c.excused; overall.total += c.total;
    return {
      studentId: s.userId,
      name: fullName(s.user),
      uniqueId: s.user.uniqueId,
      rollNumber: s.rollNumber,
      className: s.class.name,
      sectionName: s.section.name,
      ...c,
    };
  });
  return { month, overall: finalize(overall), students };
}

/**
 * Generate and store the monthly attendance summary for every student of a tenant
 * (AttendanceMonthlySummary rows, idempotent per student+month) and, by default,
 * send each student and their parents an in-app summary.
 * Used by CORE's monthly cron (month defaults to the previous month) and the on-demand endpoint.
 */
export async function generateMonthlyAttendanceSummary(
  tenantId: string,
  month: string = previousMonthKey(),
  opts: { notify?: boolean } = {}
): Promise<{ month: string; students: number; notified: number }> {
  const notify = opts.notify !== false;
  const map = await computeMonthly(tenantId, month);
  const entries = [...map.entries()];
  for (let i = 0; i < entries.length; i += 200) {
    const chunk = entries.slice(i, i + 200);
    await prisma.$transaction(
      chunk.map(([studentId, c]) =>
        prisma.attendanceMonthlySummary.upsert({
          where: { studentId_month: { studentId, month } },
          create: {
            tenantId, studentId, month, classId: c.classId, sectionId: c.sectionId,
            present: c.present, absent: c.absent, late: c.late, leave: c.leave, halfDay: c.halfDay, excused: c.excused,
            totalDays: c.total, percentage: c.percentage,
          },
          update: {
            classId: c.classId, sectionId: c.sectionId,
            present: c.present, absent: c.absent, late: c.late, leave: c.leave, halfDay: c.halfDay, excused: c.excused,
            totalDays: c.total, percentage: c.percentage, generatedAt: new Date(),
          },
        })
      )
    );
  }

  let notified = 0;
  if (notify && entries.length) {
    const parents = await getParentsByStudent(tenantId, entries.map(([id]) => id));
    for (const [studentId, c] of entries) {
      notified += await academicNotify({
        tenantId,
        userIds: [studentId, ...(parents.get(studentId) ?? [])],
        template: tpl("attendance.monthlySummary", { month, present: c.present + c.late, total: c.total, absent: c.absent, leave: c.leave, percentage: c.percentage }),
        type: "ATTENDANCE_ALERT",
        priority: "LOW",
        data: { kind: "attendance-monthly-summary", studentId, month, ...c },
      });
    }
  }
  return { month, students: entries.length, notified };
}

/** Stored summaries (generated by cron) — role-scoped. */
export async function getStoredMonthlySummaries(actor: Actor, q: { month?: string; classId?: string; sectionId?: string; studentId?: string }) {
  const where: Prisma.AttendanceMonthlySummaryWhereInput = { tenantId: actor.tenantId };
  if (q.month) where.month = q.month;
  if (q.classId) where.classId = q.classId;
  if (q.sectionId) where.sectionId = q.sectionId;
  if (actor.role === "TEACHER") {
    const allowed = sectionIdsOf(await getTeacherSections(actor.tenantId, actor.userId));
    if (q.sectionId && !allowed.includes(q.sectionId)) throw ApiError.forbidden("Not your class", "NOT_ASSIGNED");
    where.sectionId = q.sectionId ?? { in: allowed };
    if (q.studentId) where.studentId = q.studentId;
  } else {
    const scoped = await scopedStudentIds(actor, q.studentId);
    if (scoped) where.studentId = { in: scoped };
  }
  return prisma.attendanceMonthlySummary.findMany({ where, orderBy: [{ month: "desc" }, { studentId: "asc" }], take: 2000 });
}

// ── 3 consecutive absences → parent alert ──

/**
 * Find students whose daily attendance shows ABSENT on `date` and on the school days
 * immediately before it (days with no record — weekends/holidays — are skipped),
 * reaching ABSENCE_ALERT_DAYS (default 3). Creates one AttendanceAlert per streak
 * (deduped by the streak's start date) and notifies the parents (and class teacher)
 * once per streak. A longer streak only updates the existing alert.
 * Used by CORE's daily cron and right after attendance is marked.
 */
export async function checkConsecutiveAbsences(
  tenantId: string,
  date: Date | string = todayDateOnly(),
  studentIds?: string[]
): Promise<{ checked: number; alertsCreated: number; alertsUpdated: number }> {
  const day = toDateOnly(date);
  const absentToday = await prisma.attendance.findMany({
    where: {
      tenantId,
      date: day,
      periodNumber: DAILY_PERIOD,
      status: "ABSENT",
      isDeleted: false,
      ...(studentIds ? { studentId: { in: studentIds } } : {}),
    },
    select: { studentId: true, classId: true, sectionId: true },
  });

  let alertsCreated = 0;
  let alertsUpdated = 0;
  for (const a of absentToday) {
    const history = await prisma.attendance.findMany({
      where: { tenantId, studentId: a.studentId, periodNumber: DAILY_PERIOD, isDeleted: false, date: { lte: day } },
      select: { date: true, status: true },
      orderBy: { date: "desc" },
      take: 60,
    });
    let streak = 0;
    let streakStart = day;
    for (const h of history) {
      if (h.status !== "ABSENT") break;
      streak++;
      streakStart = h.date;
    }
    if (streak < ABSENCE_ALERT_DAYS) continue;

    // One alert per streak even when two checks run at once (sheet saved from web and phone, or the
    // 18:30 job while a teacher saves): the find-or-create runs under a per-student lock.
    const outcome = await prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`absence-alert:${tenantId}:${a.studentId}`}))`;
      const existing = await tx.attendanceAlert.findFirst({
        where: { tenantId, studentId: a.studentId, startDate: streakStart, isDeleted: false },
      });
      if (existing) {
        if (existing.consecutiveDays !== streak || (existing.endDate?.getTime() ?? 0) !== day.getTime()) {
          await tx.attendanceAlert.update({ where: { id: existing.id }, data: { consecutiveDays: streak, endDate: day } });
          return "updated" as const;
        }
        return "unchanged" as const;
      }
      await tx.attendanceAlert.create({
        data: { tenantId, studentId: a.studentId, consecutiveDays: streak, startDate: streakStart, endDate: day },
      });
      return "created" as const;
    });
    if (outcome === "updated") alertsUpdated++;
    if (outcome !== "created") continue;
    alertsCreated++;

    const [student, parents, classTeacher] = await Promise.all([
      prisma.student.findFirst({
        where: { userId: a.studentId, tenantId },
        select: { user: { select: { firstName: true, lastName: true } }, class: { select: { name: true } }, section: { select: { name: true } } },
      }),
      getParentsByStudent(tenantId, [a.studentId]),
      prisma.teacher.findFirst({
        where: { tenantId, isDeleted: false, assignedClassId: a.classId, OR: [{ assignedSectionId: a.sectionId }, { assignedSectionId: null }] },
        select: { userId: true },
      }),
    ]);
    const name = fullName(student?.user) || "Your child";
    const cls = student ? `${student.class.name}-${student.section.name}` : "";
    await academicNotify({
      tenantId,
      userIds: parents.get(a.studentId) ?? [],
      template: tpl("attendance.absenceAlertParent", { name: fullName(student?.user) || null, className: cls, days: streak, since: keyOf(streakStart) }),
      type: "ATTENDANCE_ALERT",
      priority: "HIGH",
      data: { kind: "attendance-absence-alert", studentId: a.studentId, consecutiveDays: streak, startDate: keyOf(streakStart) },
    });
    if (classTeacher) {
      await academicNotify({
        tenantId,
        userIds: [classTeacher.userId],
        template: tpl("attendance.absenceAlertTeacher", { name, className: cls, days: streak }),
        type: "ATTENDANCE_ALERT",
        priority: "NORMAL",
        data: { kind: "attendance-absence-alert", studentId: a.studentId, consecutiveDays: streak },
      });
    }
  }
  return { checked: absentToday.length, alertsCreated, alertsUpdated };
}

// ── Alerts ──

export async function listAlerts(actor: Actor, q: { isResolved?: boolean; studentId?: string; page: number; limit: number }) {
  const where: Prisma.AttendanceAlertWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (q.isResolved !== undefined) where.isResolved = q.isResolved;
  if (actor.role === "TEACHER") {
    const allowed = sectionIdsOf(await getTeacherSections(actor.tenantId, actor.userId));
    where.student = { sectionId: { in: allowed } };
    if (q.studentId) where.studentId = q.studentId;
  } else {
    const scoped = await scopedStudentIds(actor, q.studentId);
    if (scoped) where.studentId = { in: scoped };
  }
  const [items, total] = await Promise.all([
    prisma.attendanceAlert.findMany({
      where,
      include: {
        student: { select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } }, class: { select: { name: true } }, section: { select: { name: true } } } },
      },
      orderBy: { createdAt: "desc" },
      skip: (q.page - 1) * q.limit,
      take: q.limit,
    }),
    prisma.attendanceAlert.count({ where }),
  ]);
  return { items, total };
}

export async function resolveAlert(actor: Actor, id: string) {
  const alert = await prisma.attendanceAlert.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!alert) throw ApiError.notFound("Alert not found", "ALERT_NOT_FOUND");
  if (actor.role === "TEACHER") await assertStudentAccess(actor, alert.studentId);
  else if (!isStaff(actor)) throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  if (alert.isResolved) return alert;
  return prisma.attendanceAlert.update({
    where: { id },
    data: { isResolved: true, resolvedAt: new Date(), resolvedBy: actor.userId, updatedBy: actor.userId },
  });
}
