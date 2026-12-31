// ═══════════════════════════════════════════════
// Exam Service — exams/tests per class (optionally per subject), attached to a
// result term (FIRST/SECOND/THIRD/FINAL) so marks roll up into term results.
// An exam without subjectId is a multi-subject paper set (e.g. "Mid-Term"):
// every subject is marked out of exam.maxMarks.
// ═══════════════════════════════════════════════

import { ExamStatus, ExamType, Prisma, ResultTerm } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  assertClassSection,
  assertSubject,
  fullName,
  getTeacherSections,
  isStaff,
  scopedStudentIds,
  teachesSubject,
} from "../academic-common/access";
import { getActiveScheme, gradeFor, isPass, percentageOf, round2 } from "../academic-common/grading";
import { schoolDayBounds } from "../academic-common/dates";

export interface ExamInput {
  name: string;
  type: ExamType;
  term?: ResultTerm | null;
  classId: string;
  subjectId?: string | null;
  startDate: string;
  endDate?: string | null;
  maxMarks: number;
  passingMarks?: number;
  weightage?: number | null;
  academicYear?: string;
}

export const examInclude = {
  class: { select: { id: true, name: true, grade: true } },
  subject: { select: { id: true, name: true, code: true } },
  _count: { select: { marks: { where: { isDeleted: false } } } },
} satisfies Prisma.ExamInclude;

export async function loadExam(tenantId: string, id: string) {
  const exam = await prisma.exam.findFirst({ where: { id, tenantId, isDeleted: false }, include: examInclude });
  if (!exam) throw ApiError.notFound("Exam not found", "EXAM_NOT_FOUND");
  return exam;
}

/** Can the actor see this exam? Students/parents: own class. Teachers: classes they teach. */
async function assertExamVisible(actor: Actor, exam: { classId: string }) {
  if (isStaff(actor)) return;
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    if (!sections.some((s) => s.classId === exam.classId)) throw ApiError.forbidden("Not a class you teach", "NOT_ASSIGNED");
    return;
  }
  const ids = (await scopedStudentIds(actor)) ?? [];
  const n = await prisma.student.count({ where: { tenantId: actor.tenantId, userId: { in: ids }, classId: exam.classId } });
  if (!n) throw ApiError.forbidden("Not your class", "NOT_OWNER");
}

export async function createExam(actor: Actor, input: ExamInput) {
  const { cls } = await assertClassSection(actor.tenantId, input.classId);
  if (input.subjectId) await assertSubject(actor.tenantId, input.subjectId);
  const passingMarks = input.passingMarks ?? Math.ceil(input.maxMarks * 0.33);
  if (passingMarks > input.maxMarks) throw ApiError.badRequest("Passing marks cannot be more than the total marks", "INVALID_PASSING_MARKS");
  const startDate = new Date(input.startDate);
  const endDate = input.endDate ? new Date(input.endDate) : null;
  if (endDate && endDate < startDate) throw ApiError.badRequest("endDate must be after startDate", "INVALID_RANGE");
  return prisma.exam.create({
    data: {
      tenantId: actor.tenantId,
      name: input.name,
      type: input.type,
      term: input.term ?? null,
      classId: input.classId,
      subjectId: input.subjectId ?? null,
      startDate,
      endDate,
      maxMarks: input.maxMarks,
      passingMarks,
      weightage: input.weightage ?? null,
      academicYear: input.academicYear ?? cls.academicYear,
      createdBy: actor.userId,
    },
    include: examInclude,
  });
}

export async function updateExam(actor: Actor, id: string, input: Partial<ExamInput> & { status?: ExamStatus }) {
  const exam = await loadExam(actor.tenantId, id);
  if (input.classId && input.classId !== exam.classId && exam._count.marks > 0) {
    throw ApiError.conflict("Cannot move an exam that already has marks to another class", "EXAM_HAS_MARKS");
  }
  if (input.subjectId !== undefined && input.subjectId !== exam.subjectId && exam._count.marks > 0) {
    throw ApiError.conflict("Cannot change the subject of an exam that already has marks", "EXAM_HAS_MARKS");
  }
  if (input.classId) await assertClassSection(actor.tenantId, input.classId);
  if (input.subjectId) await assertSubject(actor.tenantId, input.subjectId);
  // The dates as they will be after this change (either may come from the stored exam).
  const startsOn = new Date(input.startDate ?? exam.startDate);
  const endsOn = input.endDate === undefined ? exam.endDate : input.endDate;
  if (endsOn && new Date(endsOn).getTime() < startsOn.getTime()) {
    throw ApiError.badRequest("The last day of an exam cannot be before its first day", "INVALID_EXAM_DATES");
  }
  const maxMarks = input.maxMarks ?? exam.maxMarks;
  const passingMarks = input.passingMarks ?? (input.maxMarks ? Math.min(exam.passingMarks, maxMarks) : exam.passingMarks);
  if (passingMarks > maxMarks) throw ApiError.badRequest("Passing marks cannot be more than the total marks", "INVALID_PASSING_MARKS");
  if (input.maxMarks !== undefined && input.maxMarks !== exam.maxMarks) {
    const over = await prisma.mark.count({ where: { examId: id, isDeleted: false, obtainedMarks: { gt: input.maxMarks } } });
    if (over) throw ApiError.badRequest("Some entered marks exceed the new max marks", "MAX_MARKS_TOO_LOW");
  }

  const updated = await prisma.exam.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.type !== undefined ? { type: input.type } : {}),
      ...(input.term !== undefined ? { term: input.term } : {}),
      ...(input.classId !== undefined ? { classId: input.classId } : {}),
      ...(input.subjectId !== undefined ? { subjectId: input.subjectId } : {}),
      ...(input.startDate !== undefined ? { startDate: new Date(input.startDate) } : {}),
      ...(input.endDate !== undefined ? { endDate: input.endDate ? new Date(input.endDate) : null } : {}),
      ...(input.weightage !== undefined ? { weightage: input.weightage } : {}),
      ...(input.academicYear !== undefined ? { academicYear: input.academicYear } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      maxMarks,
      passingMarks,
      updatedBy: actor.userId,
    },
    include: examInclude,
  });

  // Max marks changed → re-derive totals / % / grades of existing marks
  if (maxMarks !== exam.maxMarks) {
    const scheme = await getActiveScheme(actor.tenantId, updated.academicYear);
    const marks = await prisma.mark.findMany({ where: { examId: id, isDeleted: false }, select: { id: true, obtainedMarks: true } });
    await prisma.$transaction(
      marks.map((m) => {
        const pct = percentageOf(m.obtainedMarks, maxMarks);
        return prisma.mark.update({ where: { id: m.id }, data: { totalMarks: maxMarks, percentage: pct, grade: gradeFor(scheme, pct).grade, gradingSchemeId: scheme.id } });
      })
    );
  }
  return updated;
}

export async function deleteExam(actor: Actor, id: string) {
  await loadExam(actor.tenantId, id);
  await prisma.$transaction([
    prisma.mark.updateMany({ where: { examId: id, tenantId: actor.tenantId }, data: { isDeleted: true, deletedAt: new Date() } }),
    prisma.exam.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), status: "CANCELLED", updatedBy: actor.userId } }),
  ]);
  return { id, deleted: true };
}

export interface ExamFilters {
  classId?: string;
  subjectId?: string;
  academicYear?: string;
  term?: ResultTerm;
  type?: ExamType;
  status?: ExamStatus;
  studentId?: string;
  upcoming?: boolean;
  page: number;
  limit: number;
}

export async function listExams(actor: Actor, f: ExamFilters) {
  const where: Prisma.ExamWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.subjectId) where.subjectId = f.subjectId;
  if (f.academicYear) where.academicYear = f.academicYear;
  if (f.term) where.term = f.term;
  if (f.type) where.type = f.type;
  if (f.status) where.status = f.status;
  if (f.upcoming) where.startDate = { gte: schoolDayBounds().start }; // from the start of today, school time

  if (actor.role === "TEACHER") {
    const classIds = [...new Set((await getTeacherSections(actor.tenantId, actor.userId)).map((s) => s.classId))];
    if (f.classId && !classIds.includes(f.classId)) throw ApiError.forbidden("Not a class you teach", "NOT_ASSIGNED");
    where.classId = f.classId ?? { in: classIds };
  } else if (actor.role === "STUDENT" || actor.role === "PARENT") {
    const ids = (await scopedStudentIds(actor, f.studentId)) ?? [];
    const classes = await prisma.student.findMany({ where: { tenantId: actor.tenantId, userId: { in: ids } }, select: { classId: true } });
    where.classId = { in: [...new Set(classes.map((c) => c.classId))] };
    where.status = f.status ?? { not: "CANCELLED" };
  } else if (f.classId) {
    where.classId = f.classId;
  }

  const [items, total] = await Promise.all([
    prisma.exam.findMany({ where, include: examInclude, orderBy: { startDate: "desc" }, skip: (f.page - 1) * f.limit, take: f.limit }),
    prisma.exam.count({ where }),
  ]);
  return { items, total };
}

export async function getExam(actor: Actor, id: string) {
  const exam = await loadExam(actor.tenantId, id);
  await assertExamVisible(actor, exam);
  return exam;
}

/** Roster of a section for one exam + subject with marks already entered (marks-entry screen). */
export async function getMarksSheet(actor: Actor, id: string, q: { sectionId: string; subjectId?: string }) {
  const exam = await loadExam(actor.tenantId, id);
  const subjectId = exam.subjectId ?? q.subjectId;
  if (!subjectId) throw ApiError.badRequest("subjectId is required for a multi-subject exam", "SUBJECT_REQUIRED");
  if (exam.subjectId && q.subjectId && q.subjectId !== exam.subjectId) throw ApiError.badRequest("This exam is for another subject", "SUBJECT_MISMATCH");
  await assertClassSection(actor.tenantId, exam.classId, q.sectionId);
  const subject = await assertSubject(actor.tenantId, subjectId);
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    if (!teachesSubject(sections, exam.classId, q.sectionId, subjectId)) throw ApiError.forbidden("You do not teach this subject in this section", "NOT_ASSIGNED");
  } else if (!isStaff(actor)) throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");

  const [students, marks] = await Promise.all([
    prisma.student.findMany({
      where: { tenantId: actor.tenantId, classId: exam.classId, sectionId: q.sectionId, status: "ACTIVE" },
      select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } } },
      orderBy: { rollNumber: "asc" },
    }),
    prisma.mark.findMany({ where: { tenantId: actor.tenantId, examId: id, subjectId, sectionId: q.sectionId, isDeleted: false } }),
  ]);
  const byStudent = new Map(marks.map((m) => [m.studentId, m]));
  // Marks of students whose term result is already published cannot be changed (see mark.service
  // assertNotPublished) — tell the sheet up front so the teacher is not surprised on save.
  const published = exam.term
    ? await prisma.result.findMany({
        where: { tenantId: actor.tenantId, studentId: { in: students.map((s) => s.userId) }, academicYear: exam.academicYear, term: exam.term, isPublished: true, isDeleted: false },
        select: { studentId: true },
      })
    : [];
  const locked = new Set(published.map((p) => p.studentId));
  return {
    exam: { id: exam.id, name: exam.name, type: exam.type, term: exam.term, maxMarks: exam.maxMarks, passingMarks: exam.passingMarks, academicYear: exam.academicYear, status: exam.status },
    subject,
    sectionId: q.sectionId,
    entered: marks.length,
    lockedCount: locked.size,
    students: students.map((s) => {
      const m = byStudent.get(s.userId);
      return {
        locked: locked.has(s.userId),
        studentId: s.userId,
        rollNumber: s.rollNumber,
        name: fullName(s.user),
        uniqueId: s.user.uniqueId,
        markId: m?.id ?? null,
        obtainedMarks: m ? m.obtainedMarks : null,
        isAbsent: m?.isAbsent ?? false,
        percentage: m?.percentage ?? null,
        grade: m?.grade ?? null,
        remarks: m?.remarks ?? null,
      };
    }),
  };
}

/** Per subject × section statistics for an exam. */
export async function getExamStatistics(actor: Actor, id: string) {
  const exam = await loadExam(actor.tenantId, id);
  let sectionFilter: string[] | null = null;
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    if (!sections.some((s) => s.classId === exam.classId)) throw ApiError.forbidden("Not a class you teach", "NOT_ASSIGNED");
    sectionFilter = sections.filter((s) => s.classId === exam.classId).map((s) => s.sectionId);
  }
  const marks = await prisma.mark.findMany({
    where: { examId: id, isDeleted: false, ...(sectionFilter ? { sectionId: { in: sectionFilter } } : {}) },
    select: { subjectId: true, sectionId: true, obtainedMarks: true, totalMarks: true, percentage: true, grade: true, isAbsent: true, studentId: true },
  });
  const scheme = await getActiveScheme(actor.tenantId, exam.academicYear);
  const groups = new Map<string, typeof marks>();
  for (const m of marks) {
    const k = m.subjectId;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(m);
  }
  const subjects = await prisma.subject.findMany({ where: { id: { in: [...groups.keys()] } }, select: { id: true, name: true } });
  const subjectName = new Map(subjects.map((s) => [s.id, s.name]));
  const stats = [...groups.entries()].map(([subjectId, ms]) => {
    const appeared = ms.filter((m) => !m.isAbsent);
    const pcts = appeared.map((m) => m.percentage);
    const gradeDistribution: Record<string, number> = {};
    for (const m of appeared) gradeDistribution[m.grade] = (gradeDistribution[m.grade] ?? 0) + 1;
    return {
      subjectId,
      subjectName: subjectName.get(subjectId) ?? null,
      entered: ms.length,
      absent: ms.length - appeared.length,
      average: pcts.length ? round2(pcts.reduce((a, b) => a + b, 0) / pcts.length) : 0,
      highest: appeared.length ? Math.max(...appeared.map((m) => m.obtainedMarks)) : null,
      lowest: appeared.length ? Math.min(...appeared.map((m) => m.obtainedMarks)) : null,
      passPercentage: appeared.length ? round2((appeared.filter((m) => isPass(scheme, m.percentage)).length / appeared.length) * 100) : 0,
      gradeDistribution,
    };
  });
  return { exam: { id: exam.id, name: exam.name, maxMarks: exam.maxMarks, academicYear: exam.academicYear, term: exam.term }, scheme: { id: scheme.id, name: scheme.name, passPercentage: scheme.passPercentage }, subjects: stats };
}

