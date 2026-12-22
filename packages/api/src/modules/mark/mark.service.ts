// ═══════════════════════════════════════════════
// Mark Service — subject-wise marks entry by the subject teacher.
// Percentage and grade are always derived from the school's grading scheme
// (academic-common/grading) — never hard-coded.
// Students/parents see marks once the exam is COMPLETED (publishing a term's
// results marks its exams COMPLETED).
// ═══════════════════════════════════════════════

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  assertClassSection,
  assertStudentAccess,
  getTeacherSections,
  isStaff,
  scopedStudentIds,
  sectionIdsOf,
  teachesSubject,
} from "../academic-common/access";
import { ActiveScheme, getActiveScheme, gradeFor, percentageOf } from "../academic-common/grading";
import { loadExam } from "../exam/exam.service";

export interface MarkEntry {
  studentId: string;
  obtainedMarks?: number | null;
  isAbsent?: boolean;
  remarks?: string | null;
}

export interface BulkMarksInput {
  examId: string;
  subjectId?: string;
  sectionId: string;
  entries: MarkEntry[];
}

const markInclude = {
  subject: { select: { id: true, name: true, code: true } },
  exam: { select: { id: true, name: true, type: true, term: true, maxMarks: true, passingMarks: true, status: true, startDate: true } },
  student: { select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } } } },
} satisfies Prisma.MarkInclude;

function derive(scheme: ActiveScheme, obtained: number, total: number) {
  const percentage = percentageOf(obtained, total);
  return { percentage, grade: gradeFor(scheme, percentage).grade };
}

async function assertNotPublished(tenantId: string, studentIds: string[], academicYear: string, term: string | null) {
  if (!term) return;
  const published = await prisma.result.findMany({
    where: { tenantId, studentId: { in: studentIds }, academicYear, term: term as any, isPublished: true, isDeleted: false },
    select: { studentId: true },
  });
  if (published.length) {
    throw new ApiError("Results for this term are already published; ask the administration to unpublish before changing marks", 409, true, "RESULT_PUBLISHED", {
      studentIds: published.map((p) => p.studentId),
    });
  }
}

/** Enter / update marks for one exam + subject + section (upsert per student). */
export async function enterMarks(actor: Actor, input: BulkMarksInput) {
  if (actor.role !== "TEACHER") throw ApiError.forbidden("Marks are entered by the subject teacher", "RBAC_FORBIDDEN");
  const exam = await loadExam(actor.tenantId, input.examId);
  if (exam.status === "CANCELLED") throw ApiError.badRequest("This exam is cancelled", "EXAM_CANCELLED");
  const subjectId = exam.subjectId ?? input.subjectId;
  if (!subjectId) throw ApiError.badRequest("subjectId is required for a multi-subject exam", "SUBJECT_REQUIRED");
  if (exam.subjectId && input.subjectId && input.subjectId !== exam.subjectId) throw ApiError.badRequest("This exam is for another subject", "SUBJECT_MISMATCH");
  await assertClassSection(actor.tenantId, exam.classId, input.sectionId);
  const sections = await getTeacherSections(actor.tenantId, actor.userId);
  if (!teachesSubject(sections, exam.classId, input.sectionId, subjectId)) {
    throw ApiError.forbidden("Only the subject teacher of this section can enter these marks", "NOT_ASSIGNED");
  }

  const ids = input.entries.map((e) => e.studentId);
  if (new Set(ids).size !== ids.length) throw ApiError.badRequest("Each student may appear only once", "DUPLICATE_STUDENT");
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, userId: { in: ids }, classId: exam.classId, sectionId: input.sectionId },
    select: { userId: true },
  });
  const valid = new Set(students.map((s) => s.userId));
  const invalid = ids.filter((id) => !valid.has(id));
  if (invalid.length) throw new ApiError("Some students are not in this section", 400, true, "STUDENT_NOT_IN_SECTION", { studentIds: invalid });

  const errors: Record<string, string[]> = {};
  input.entries.forEach((e, i) => {
    if (!e.isAbsent && (e.obtainedMarks === undefined || e.obtainedMarks === null)) errors[`entries.${i}.obtainedMarks`] = ["Required unless the student is absent"];
    if (!e.isAbsent && e.obtainedMarks != null && e.obtainedMarks > exam.maxMarks) errors[`entries.${i}.obtainedMarks`] = [`Cannot exceed ${exam.maxMarks}`];
  });
  if (Object.keys(errors).length) throw new ApiError("Invalid marks", 400, true, "VALIDATION_ERROR", errors);

  await assertNotPublished(actor.tenantId, ids, exam.academicYear, exam.term);

  const scheme = await getActiveScheme(actor.tenantId, exam.academicYear);
  const existing = await prisma.mark.findMany({
    where: { tenantId: actor.tenantId, examId: exam.id, subjectId, studentId: { in: ids } },
    select: { id: true, studentId: true },
  });
  const existingBy = new Map(existing.map((m) => [m.studentId, m.id]));

  const saved = await prisma.$transaction(
    input.entries.map((e) => {
      const obtained = e.isAbsent ? 0 : (e.obtainedMarks as number);
      const d = derive(scheme, obtained, exam.maxMarks);
      const common = {
        obtainedMarks: obtained,
        totalMarks: exam.maxMarks,
        isAbsent: !!e.isAbsent,
        percentage: d.percentage,
        grade: e.isAbsent ? "ABS" : d.grade,
        remarks: e.remarks ?? null,
        gradingSchemeId: scheme.id,
        teacherId: actor.userId,
        isDeleted: false,
        deletedAt: null,
      };
      const id = existingBy.get(e.studentId);
      if (id) return prisma.mark.update({ where: { id }, data: { ...common, updatedBy: actor.userId } });
      return prisma.mark.create({
        data: {
          ...common,
          tenantId: actor.tenantId,
          studentId: e.studentId,
          subjectId,
          classId: exam.classId,
          sectionId: input.sectionId,
          examId: exam.id,
          examType: exam.type,
          academicYear: exam.academicYear,
          createdBy: actor.userId,
        },
      });
    })
  );
  return {
    exam: { id: exam.id, name: exam.name, maxMarks: exam.maxMarks },
    subjectId,
    sectionId: input.sectionId,
    created: input.entries.length - existing.length,
    updated: existing.length,
    gradingScheme: { id: scheme.id, name: scheme.name },
    marks: saved,
  };
}

async function loadMark(actor: Actor, id: string) {
  const mark = await prisma.mark.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: { exam: true } });
  if (!mark) throw ApiError.notFound("Mark not found", "MARK_NOT_FOUND");
  return mark;
}

async function assertCanEdit(actor: Actor, mark: { classId: string; sectionId: string; subjectId: string }) {
  if (isStaff(actor)) return;
  if (actor.role !== "TEACHER") throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  const sections = await getTeacherSections(actor.tenantId, actor.userId);
  if (!teachesSubject(sections, mark.classId, mark.sectionId, mark.subjectId)) throw ApiError.forbidden("You do not teach this subject in this section", "NOT_ASSIGNED");
}

export async function updateMark(actor: Actor, id: string, input: { obtainedMarks?: number; isAbsent?: boolean; remarks?: string | null }) {
  const mark = await loadMark(actor, id);
  await assertCanEdit(actor, mark);
  if (mark.exam) await assertNotPublished(actor.tenantId, [mark.studentId], mark.academicYear, mark.exam.term);
  const isAbsent = input.isAbsent ?? mark.isAbsent;
  const obtained = isAbsent ? 0 : input.obtainedMarks ?? mark.obtainedMarks;
  if (obtained > mark.totalMarks) throw ApiError.badRequest(`Marks cannot exceed ${mark.totalMarks}`, "MARKS_EXCEED_MAX");
  const scheme = await getActiveScheme(actor.tenantId, mark.academicYear);
  const d = derive(scheme, obtained, mark.totalMarks);
  return prisma.mark.update({
    where: { id },
    data: {
      obtainedMarks: obtained,
      isAbsent,
      percentage: d.percentage,
      grade: isAbsent ? "ABS" : d.grade,
      gradingSchemeId: scheme.id,
      ...(input.remarks !== undefined ? { remarks: input.remarks } : {}),
      updatedBy: actor.userId,
    },
    include: markInclude,
  });
}

export async function deleteMark(actor: Actor, id: string) {
  const mark = await loadMark(actor, id);
  await assertCanEdit(actor, mark);
  if (mark.exam) await assertNotPublished(actor.tenantId, [mark.studentId], mark.academicYear, mark.exam.term);
  await prisma.mark.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } });
  return { id, deleted: true };
}

export interface MarkFilters {
  examId?: string;
  classId?: string;
  sectionId?: string;
  subjectId?: string;
  studentId?: string;
  academicYear?: string;
  term?: string;
  page: number;
  limit: number;
}

export async function listMarks(actor: Actor, f: MarkFilters) {
  const where: Prisma.MarkWhereInput = { tenantId: actor.tenantId, isDeleted: false, OR: [{ examId: null }, { exam: { isDeleted: false } }] };
  if (f.examId) where.examId = f.examId;
  if (f.classId) where.classId = f.classId;
  if (f.sectionId) where.sectionId = f.sectionId;
  if (f.subjectId) where.subjectId = f.subjectId;
  if (f.academicYear) where.academicYear = f.academicYear;
  if (f.term) where.exam = { term: f.term as any, isDeleted: false };

  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    const allowed = sectionIdsOf(sections);
    if (f.sectionId && !allowed.includes(f.sectionId)) throw ApiError.forbidden("Not your class", "NOT_ASSIGNED");
    if (f.studentId) await assertStudentAccess(actor, f.studentId);
    if (!f.sectionId) where.sectionId = { in: allowed };
    if (f.studentId) where.studentId = f.studentId;
  } else if (actor.role === "STUDENT" || actor.role === "PARENT") {
    where.studentId = { in: (await scopedStudentIds(actor, f.studentId)) ?? [] };
    where.exam = { ...(where.exam as object), status: "COMPLETED", isDeleted: false };
  } else if (f.studentId) {
    where.studentId = f.studentId;
  }

  const [items, total] = await Promise.all([
    prisma.mark.findMany({
      where,
      include: markInclude,
      orderBy: [{ createdAt: "desc" }],
      skip: (f.page - 1) * f.limit,
      take: f.limit,
    }),
    prisma.mark.count({ where }),
  ]);
  return { items, total };
}

/** One student's marks grouped by exam (released exams only for students/parents). */
export async function getStudentMarks(actor: Actor, studentId: string, f: { academicYear?: string; term?: string }) {
  await assertStudentAccess(actor, studentId);
  const examWhere: Prisma.ExamWhereInput = { isDeleted: false };
  if (f.term) examWhere.term = f.term as any;
  if (actor.role === "STUDENT" || actor.role === "PARENT") examWhere.status = "COMPLETED";
  const marks = await prisma.mark.findMany({
    where: { tenantId: actor.tenantId, studentId, isDeleted: false, ...(f.academicYear ? { academicYear: f.academicYear } : {}), exam: examWhere },
    include: markInclude,
    orderBy: [{ exam: { startDate: "desc" } }, { subject: { name: "asc" } }],
  });
  const byExam = new Map<string, { exam: any; subjects: any[]; obtained: number; total: number }>();
  for (const m of marks) {
    const k = m.examId ?? "none";
    if (!byExam.has(k)) byExam.set(k, { exam: m.exam, subjects: [], obtained: 0, total: 0 });
    const g = byExam.get(k)!;
    g.subjects.push({ markId: m.id, subject: m.subject, obtainedMarks: m.obtainedMarks, totalMarks: m.totalMarks, percentage: m.percentage, grade: m.grade, isAbsent: m.isAbsent, remarks: m.remarks });
    g.obtained += m.obtainedMarks;
    g.total += m.totalMarks;
  }
  const scheme = await getActiveScheme(actor.tenantId, f.academicYear);
  return [...byExam.values()].map((g) => {
    const pct = percentageOf(g.obtained, g.total);
    return { exam: g.exam, subjects: g.subjects, obtainedMarks: g.obtained, totalMarks: g.total, percentage: pct, grade: gradeFor(scheme, pct).grade };
  });
}

/** Re-grade stored marks with the scheme currently in force (after the administration changes the formula). */
export async function recalculateGrades(actor: Actor, f: { academicYear?: string; examId?: string }) {
  if (!isStaff(actor)) throw ApiError.forbidden("Only school staff can re-grade", "RBAC_FORBIDDEN");
  const marks = await prisma.mark.findMany({
    where: { tenantId: actor.tenantId, isDeleted: false, ...(f.academicYear ? { academicYear: f.academicYear } : {}), ...(f.examId ? { examId: f.examId } : {}) },
    select: { id: true, obtainedMarks: true, totalMarks: true, isAbsent: true, academicYear: true },
  });
  const schemes = new Map<string, ActiveScheme>();
  let changed = 0;
  for (let i = 0; i < marks.length; i += 200) {
    const chunk = marks.slice(i, i + 200);
    const ops = [];
    for (const m of chunk) {
      if (!schemes.has(m.academicYear)) schemes.set(m.academicYear, await getActiveScheme(actor.tenantId, m.academicYear));
      const scheme = schemes.get(m.academicYear)!;
      const d = derive(scheme, m.obtainedMarks, m.totalMarks);
      ops.push(prisma.mark.update({ where: { id: m.id }, data: { percentage: d.percentage, grade: m.isAbsent ? "ABS" : d.grade, gradingSchemeId: scheme.id } }));
      changed++;
    }
    await prisma.$transaction(ops);
  }
  return { regraded: changed };
}
