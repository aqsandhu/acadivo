// ═══════════════════════════════════════════════
// Result Service — compile term results from marks using the school's grading
// scheme (totals, %, grade, GPA, pass/fail, position in class & section),
// publish → notify students and parents, role-scoped views, result card (data + PDF),
// and the principal's school-wide academic performance analytics.
// ═══════════════════════════════════════════════

import { Prisma, ResultStatus, ResultTerm } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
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
} from "../academic-common/access";
import { ActiveScheme, getActiveScheme, gradeFor, isPass, percentageOf, round2 } from "../academic-common/grading";
import { academicNotify } from "../academic-common/notify";
import { renderResultCardPdf, ResultCardData } from "../academic-common/pdf";

export interface TermScope {
  classId: string;
  sectionId?: string;
  academicYear: string;
  term: ResultTerm;
}

const TERM_LABEL: Record<ResultTerm, string> = { FIRST: "First", SECOND: "Second", THIRD: "Third", FINAL: "Final" };

const resultInclude = {
  student: { select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true, avatar: true } } } },
  class: { select: { id: true, name: true } },
  section: { select: { id: true, name: true } },
  resultDetails: { where: { isDeleted: false }, include: { subject: { select: { id: true, name: true, code: true } } }, orderBy: { subject: { name: "asc" as const } } },
} satisfies Prisma.ResultInclude;

/** Standard competition ranking ("1224"): equal percentages share a position. */
function rankBy<T extends { percentage: number }>(rows: T[]): Map<T, number> {
  const sorted = [...rows].sort((a, b) => b.percentage - a.percentage);
  const out = new Map<T, number>();
  sorted.forEach((r, i) => {
    const prev = sorted[i - 1];
    out.set(r, prev && prev.percentage === r.percentage ? out.get(prev)! : i + 1);
  });
  return out;
}

async function recomputeRanks(tenantId: string, classId: string, academicYear: string, term: ResultTerm) {
  const rows = await prisma.result.findMany({
    where: { tenantId, classId, academicYear, term, isDeleted: false },
    select: { id: true, sectionId: true, percentage: true, status: true },
  });
  const rankable = rows.filter((r) => r.status !== "INCOMPLETE" && r.status !== "ABSENT");
  const classRank = rankBy(rankable);
  const bySection = new Map<string, typeof rankable>();
  for (const r of rankable) {
    if (!bySection.has(r.sectionId)) bySection.set(r.sectionId, []);
    bySection.get(r.sectionId)!.push(r);
  }
  const sectionRank = new Map<(typeof rankable)[number], number>();
  for (const list of bySection.values()) for (const [r, n] of rankBy(list)) sectionRank.set(r, n);
  const ops = rows.map((r) => {
    const rr = rankable.find((x) => x.id === r.id);
    return prisma.result.update({ where: { id: r.id }, data: { rank: rr ? classRank.get(rr)! : null, sectionRank: rr ? sectionRank.get(rr)! : null } });
  });
  for (let i = 0; i < ops.length; i += 200) await prisma.$transaction(ops.slice(i, i + 200));
}

// ── Compile ──

interface SubjectAgg {
  subjectId: string;
  total: number;
  obtained: number;
  absentAll: boolean;
  remarks: string[];
}

export async function compileResults(actor: Actor, scope: TermScope) {
  const { cls } = await assertClassSection(actor.tenantId, scope.classId, scope.sectionId);
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    const own = sections.filter((s) => s.isClassTeacher && s.classId === scope.classId);
    if (!scope.sectionId || !own.some((s) => s.sectionId === scope.sectionId)) {
      throw ApiError.forbidden("Only the class teacher of this section (or school staff) can compile its results", "NOT_ASSIGNED");
    }
  } else if (!isStaff(actor)) throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");

  const exams = await prisma.exam.findMany({
    where: { tenantId: actor.tenantId, classId: scope.classId, academicYear: scope.academicYear, term: scope.term, isDeleted: false, status: { not: "CANCELLED" } },
    select: { id: true, name: true },
  });
  if (!exams.length) throw ApiError.badRequest(`No exams found for ${cls.name}, ${TERM_LABEL[scope.term]} term ${scope.academicYear}. Set the term on the exams first.`, "NO_EXAMS");

  const scheme = await getActiveScheme(actor.tenantId, scope.academicYear);
  const students = await prisma.student.findMany({
    where: { tenantId: actor.tenantId, classId: scope.classId, ...(scope.sectionId ? { sectionId: scope.sectionId } : {}), status: "ACTIVE" },
    select: { userId: true, sectionId: true },
  });
  if (!students.length) throw ApiError.badRequest("No active students in this class/section", "NO_STUDENTS");
  const marks = await prisma.mark.findMany({
    where: { tenantId: actor.tenantId, examId: { in: exams.map((e) => e.id) }, studentId: { in: students.map((s) => s.userId) }, isDeleted: false },
    select: { studentId: true, subjectId: true, sectionId: true, examId: true, obtainedMarks: true, totalMarks: true, isAbsent: true, remarks: true },
  });

  // Subjects each section sat (a subject counts for a section once any student there has marks in it)
  const sectionSubjects = new Map<string, Set<string>>();
  const sectionExamSubject = new Map<string, Set<string>>(); // section → "examId|subjectId" papers held
  for (const m of marks) {
    if (!sectionSubjects.has(m.sectionId)) sectionSubjects.set(m.sectionId, new Set());
    sectionSubjects.get(m.sectionId)!.add(m.subjectId);
    if (!sectionExamSubject.has(m.sectionId)) sectionExamSubject.set(m.sectionId, new Set());
    sectionExamSubject.get(m.sectionId)!.add(`${m.examId}|${m.subjectId}`);
  }
  const marksByStudent = new Map<string, typeof marks>();
  for (const m of marks) {
    if (!marksByStudent.has(m.studentId)) marksByStudent.set(m.studentId, []);
    marksByStudent.get(m.studentId)!.push(m);
  }

  const counts = { compiled: 0, passed: 0, failed: 0, incomplete: 0, absent: 0 };
  let pctSum = 0;
  for (const st of students) {
    const mine = marksByStudent.get(st.userId) ?? [];
    const papers = sectionExamSubject.get(st.sectionId) ?? new Set<string>();
    if (papers.size === 0) continue; // nothing entered for this section yet
    const have = new Set(mine.map((m) => `${m.examId}|${m.subjectId}`));
    const missing = [...papers].filter((p) => !have.has(p));

    const subjects = new Map<string, SubjectAgg>();
    for (const m of mine) {
      if (!subjects.has(m.subjectId)) subjects.set(m.subjectId, { subjectId: m.subjectId, total: 0, obtained: 0, absentAll: true, remarks: [] });
      const a = subjects.get(m.subjectId)!;
      a.total += m.totalMarks;
      a.obtained += m.obtainedMarks;
      if (!m.isAbsent) a.absentAll = false;
      if (m.remarks) a.remarks.push(m.remarks);
    }
    const aggs = [...subjects.values()];
    const totalMarks = aggs.reduce((s, a) => s + a.total, 0);
    const obtainedMarks = aggs.reduce((s, a) => s + a.obtained, 0);
    const percentage = percentageOf(obtainedMarks, totalMarks);
    const band = gradeFor(scheme, percentage);
    const failedSubject = aggs.some((a) => !isPass(scheme, percentageOf(a.obtained, a.total)));

    let status: ResultStatus;
    if (aggs.length && aggs.every((a) => a.absentAll)) status = "ABSENT";
    else if (missing.length) status = "INCOMPLETE";
    else if (!isPass(scheme, percentage) || (scheme.requirePassInEachSubject && failedSubject)) status = "FAIL";
    else status = "PASS";

    const data = {
      classId: scope.classId,
      sectionId: st.sectionId,
      totalMarks,
      obtainedMarks,
      percentage,
      grade: band.grade,
      gpa: band.gpa,
      status,
      generatedAt: new Date(),
      generatedBy: actor.userId,
      isDeleted: false,
      deletedAt: null,
    };
    const result = await prisma.result.upsert({
      where: { studentId_academicYear_term: { studentId: st.userId, academicYear: scope.academicYear, term: scope.term } },
      create: { ...data, tenantId: actor.tenantId, studentId: st.userId, academicYear: scope.academicYear, term: scope.term, createdBy: actor.userId },
      update: { ...data, updatedBy: actor.userId },
    });
    await prisma.$transaction([
      prisma.resultDetail.deleteMany({ where: { resultId: result.id } }),
      prisma.resultDetail.createMany({
        data: aggs.map((a) => {
          const pct = percentageOf(a.obtained, a.total);
          return {
            tenantId: actor.tenantId,
            resultId: result.id,
            subjectId: a.subjectId,
            totalMarks: a.total,
            obtainedMarks: a.obtained,
            grade: a.absentAll ? "ABS" : gradeFor(scheme, pct).grade,
            remarks: a.remarks.join("; ").slice(0, 500) || (isPass(scheme, pct) ? null : "Below pass mark"),
            createdBy: actor.userId,
          };
        }),
      }),
    ]);
    counts.compiled++;
    pctSum += percentage;
    if (status === "PASS") counts.passed++;
    else if (status === "FAIL") counts.failed++;
    else if (status === "INCOMPLETE") counts.incomplete++;
    else counts.absent++;
  }
  await recomputeRanks(actor.tenantId, scope.classId, scope.academicYear, scope.term);
  return {
    ...counts,
    exams: exams.map((e) => e.name),
    classAverage: counts.compiled ? round2(pctSum / counts.compiled) : 0,
    gradingScheme: { id: scheme.id, name: scheme.name, passPercentage: scheme.passPercentage, requirePassInEachSubject: scheme.requirePassInEachSubject },
  };
}

// ── Publish ──

export async function setPublished(actor: Actor, scope: TermScope, publish: boolean) {
  await assertClassSection(actor.tenantId, scope.classId, scope.sectionId);
  const where: Prisma.ResultWhereInput = {
    tenantId: actor.tenantId,
    classId: scope.classId,
    academicYear: scope.academicYear,
    term: scope.term,
    isDeleted: false,
    ...(scope.sectionId ? { sectionId: scope.sectionId } : {}),
  };
  const rows = await prisma.result.findMany({
    where: { ...where, isPublished: !publish },
    select: { id: true, studentId: true, percentage: true, grade: true, status: true, rank: true },
  });
  if (publish && rows.length === 0) {
    const any = await prisma.result.count({ where });
    if (!any) throw ApiError.badRequest("Compile the results before publishing", "NOT_COMPILED");
  }
  await prisma.result.updateMany({
    where: { id: { in: rows.map((r) => r.id) } },
    data: { isPublished: publish, publishedAt: publish ? new Date() : null, updatedBy: actor.userId },
  });
  if (publish) {
    await prisma.exam.updateMany({
      where: { tenantId: actor.tenantId, classId: scope.classId, academicYear: scope.academicYear, term: scope.term, isDeleted: false, status: { not: "CANCELLED" } },
      data: { status: "COMPLETED" },
    });
  }

  let notified = 0;
  // Families read this text: plain words, not the enum.
  const RESULT_STATUS_TEXT: Record<string, string> = { PASS: "Passed", FAIL: "Not passed", INCOMPLETE: "Incomplete (some marks are missing)", ABSENT: "Absent", PROMOTED: "Promoted" };
  if (publish && rows.length) {
    const parents = await getParentsByStudent(actor.tenantId, rows.map((r) => r.studentId));
    const names = new Map(
      (await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.studentId) } }, select: { id: true, firstName: true, lastName: true } })).map((u) => [u.id, fullName(u)])
    );
    const label = `${TERM_LABEL[scope.term]} term ${scope.academicYear}`;
    for (const r of rows) {
      notified += await academicNotify({
        tenantId: actor.tenantId,
        userIds: [r.studentId, ...(parents.get(r.studentId) ?? [])],
        title: `Result published: ${label}`,
        body: `${names.get(r.studentId) ?? "Result"}: ${r.percentage}% (${r.grade}) — ${RESULT_STATUS_TEXT[r.status] ?? r.status}${r.rank ? `, position ${r.rank}` : ""}.`,
        type: "RESULT",
        priority: "HIGH",
        senderId: actor.userId,
        data: { kind: "result", resultId: r.id, studentId: r.studentId, academicYear: scope.academicYear, term: scope.term },
      });
    }
  }
  return { updated: rows.length, published: publish, notified };
}

// ── Views ──

function canSeeUnpublished(actor: Actor) {
  return actor.role !== "STUDENT" && actor.role !== "PARENT";
}

export interface ResultFilters {
  classId?: string;
  sectionId?: string;
  academicYear?: string;
  term?: ResultTerm;
  status?: ResultStatus;
  isPublished?: boolean;
  studentId?: string;
  page: number;
  limit: number;
}

export async function listResults(actor: Actor, f: ResultFilters) {
  const where: Prisma.ResultWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.classId) where.classId = f.classId;
  if (f.sectionId) where.sectionId = f.sectionId;
  if (f.academicYear) where.academicYear = f.academicYear;
  if (f.term) where.term = f.term;
  if (f.status) where.status = f.status;
  if (f.isPublished !== undefined) where.isPublished = f.isPublished;
  if (actor.role === "TEACHER") {
    const allowed = sectionIdsOf(await getTeacherSections(actor.tenantId, actor.userId));
    if (f.sectionId && !allowed.includes(f.sectionId)) throw ApiError.forbidden("Not your class", "NOT_ASSIGNED");
    if (!f.sectionId) where.sectionId = { in: allowed };
    if (f.studentId) where.studentId = f.studentId;
  } else {
    const scoped = await scopedStudentIds(actor, f.studentId);
    if (scoped) where.studentId = { in: scoped };
    if (!canSeeUnpublished(actor)) where.isPublished = true;
  }
  const [items, total] = await Promise.all([
    prisma.result.findMany({
      where,
      include: resultInclude,
      orderBy: [{ academicYear: "desc" }, { term: "desc" }, { rank: { sort: "asc", nulls: "last" } }],
      skip: (f.page - 1) * f.limit,
      take: f.limit,
    }),
    prisma.result.count({ where }),
  ]);
  return { items, total };
}

export async function getStudentResults(actor: Actor, studentId: string, f: { academicYear?: string; term?: ResultTerm }) {
  await assertStudentAccess(actor, studentId);
  return prisma.result.findMany({
    where: {
      tenantId: actor.tenantId,
      studentId,
      isDeleted: false,
      ...(f.academicYear ? { academicYear: f.academicYear } : {}),
      ...(f.term ? { term: f.term } : {}),
      ...(canSeeUnpublished(actor) ? {} : { isPublished: true }),
    },
    include: resultInclude,
    orderBy: [{ academicYear: "desc" }, { term: "desc" }],
  });
}

export async function getResult(actor: Actor, id: string) {
  const r = await prisma.result.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: resultInclude });
  if (!r) throw ApiError.notFound("Result not found", "RESULT_NOT_FOUND");
  await assertStudentAccess(actor, r.studentId);
  if (!r.isPublished && !canSeeUnpublished(actor)) throw ApiError.notFound("Result not found", "RESULT_NOT_FOUND");
  return r;
}

export async function updateRemarks(actor: Actor, id: string, input: { teacherRemarks?: string | null; principalRemarks?: string | null }) {
  const r = await getResult(actor, id);
  const data: Prisma.ResultUncheckedUpdateInput = { updatedBy: actor.userId };
  if (input.teacherRemarks !== undefined) {
    if (actor.role === "TEACHER") {
      const sections = await getTeacherSections(actor.tenantId, actor.userId);
      if (!sections.some((s) => s.isClassTeacher && s.sectionId === r.sectionId)) throw ApiError.forbidden("Only the class teacher can add teacher remarks", "NOT_ASSIGNED");
    } else if (!isStaff(actor)) throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
    data.teacherRemarks = input.teacherRemarks;
  }
  if (input.principalRemarks !== undefined) {
    if (!isStaff(actor)) throw ApiError.forbidden("Only the principal/administration can add these remarks", "RBAC_FORBIDDEN");
    data.principalRemarks = input.principalRemarks;
  }
  return prisma.result.update({ where: { id }, data, include: resultInclude });
}

export async function deleteResult(actor: Actor, id: string) {
  const r = await prisma.result.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!r) throw ApiError.notFound("Result not found", "RESULT_NOT_FOUND");
  if (r.isPublished) throw ApiError.conflict("Unpublish the result before deleting it", "RESULT_PUBLISHED");
  await prisma.result.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } });
  await recomputeRanks(actor.tenantId, r.classId, r.academicYear, r.term);
  return { id, deleted: true };
}

export async function getRankings(actor: Actor, classId: string, f: { academicYear: string; term: ResultTerm; sectionId?: string }) {
  if (!isStaff(actor) && actor.role !== "TEACHER") throw ApiError.forbidden("Not allowed", "RBAC_FORBIDDEN");
  if (actor.role === "TEACHER") {
    const sections = await getTeacherSections(actor.tenantId, actor.userId);
    if (!sections.some((s) => s.classId === classId)) throw ApiError.forbidden("Not a class you teach", "NOT_ASSIGNED");
  }
  await assertClassSection(actor.tenantId, classId, f.sectionId); // 404 for a class of another school
  const rows = await prisma.result.findMany({
    where: { tenantId: actor.tenantId, classId, academicYear: f.academicYear, term: f.term, isDeleted: false, ...(f.sectionId ? { sectionId: f.sectionId } : {}) },
    include: { student: resultInclude.student, section: resultInclude.section },
    orderBy: [{ rank: { sort: "asc", nulls: "last" } }],
  });
  return rows.map((r) => ({
    resultId: r.id,
    rank: r.rank,
    sectionRank: r.sectionRank,
    studentId: r.studentId,
    name: fullName(r.student.user),
    uniqueId: r.student.user.uniqueId,
    rollNumber: r.student.rollNumber,
    section: r.section.name,
    percentage: r.percentage,
    grade: r.grade,
    status: r.status,
    isPublished: r.isPublished,
  }));
}

// ── Result card ──

export async function getResultCard(actor: Actor, id: string): Promise<ResultCardData & { resultId: string }> {
  const r = await getResult(actor, id);
  const [tenant, classSize, scheme] = await Promise.all([
    prisma.tenant.findUnique({ where: { id: actor.tenantId }, select: { name: true, city: true } }),
    prisma.result.count({ where: { tenantId: actor.tenantId, classId: r.classId, academicYear: r.academicYear, term: r.term, isDeleted: false, status: { notIn: ["INCOMPLETE", "ABSENT"] } } }),
    getActiveScheme(actor.tenantId, r.academicYear),
  ]);
  return {
    resultId: r.id,
    school: { name: tenant?.name ?? "School", city: tenant?.city },
    student: {
      name: fullName(r.student.user),
      uniqueId: r.student.user.uniqueId,
      rollNumber: r.student.rollNumber,
      className: r.class.name,
      sectionName: r.section.name,
    },
    academicYear: r.academicYear,
    term: TERM_LABEL[r.term],
    subjects: r.resultDetails.map((d) => ({
      name: d.subject.name,
      totalMarks: d.totalMarks,
      obtainedMarks: d.obtainedMarks,
      percentage: percentageOf(d.obtainedMarks, d.totalMarks),
      grade: d.grade,
      remarks: d.remarks,
    })),
    totalMarks: r.totalMarks,
    obtainedMarks: r.obtainedMarks,
    percentage: r.percentage,
    grade: r.grade,
    gpa: r.gpa,
    status: r.status,
    rank: r.rank,
    sectionRank: r.sectionRank,
    classSize,
    teacherRemarks: r.teacherRemarks,
    principalRemarks: r.principalRemarks,
    gradingScheme: { name: scheme.name, passPercentage: scheme.passPercentage },
    publishedAt: r.publishedAt,
  };
}

export async function getResultCardPdf(actor: Actor, id: string): Promise<{ filename: string; buffer: Buffer }> {
  const card = await getResultCard(actor, id);
  const buffer = await renderResultCardPdf(card);
  const safe = `${card.student.uniqueId}-${card.term}-${card.academicYear}`.replace(/[^A-Za-z0-9_-]/g, "_");
  return { filename: `result-${safe}.pdf`, buffer };
}

// ── Principal analytics ──

export async function getAnalytics(actor: Actor, f: { academicYear?: string; term?: ResultTerm; classId?: string }) {
  if (!isStaff(actor)) throw ApiError.forbidden("Only the principal/administration can view school analytics", "RBAC_FORBIDDEN");
  let { academicYear, term } = f;
  if (!academicYear || !term) {
    const latest = await prisma.result.findFirst({
      where: { tenantId: actor.tenantId, isDeleted: false, ...(academicYear ? { academicYear } : {}) },
      orderBy: [{ academicYear: "desc" }, { generatedAt: "desc" }],
      select: { academicYear: true, term: true },
    });
    if (!latest) return { academicYear: academicYear ?? null, term: term ?? null, overall: null, classes: [], subjects: [], toppers: [], gradeDistribution: {} };
    academicYear = academicYear ?? latest.academicYear;
    term = term ?? latest.term;
  }
  const results = await prisma.result.findMany({
    where: { tenantId: actor.tenantId, academicYear, term, isDeleted: false, ...(f.classId ? { classId: f.classId } : {}) },
    include: {
      student: { select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } } } },
      class: { select: { id: true, name: true } },
      section: { select: { id: true, name: true } },
      resultDetails: { where: { isDeleted: false }, select: { subjectId: true, totalMarks: true, obtainedMarks: true, subject: { select: { name: true } } } },
    },
  });
  const scheme: ActiveScheme = await getActiveScheme(actor.tenantId, academicYear);
  const graded = results.filter((r) => r.status !== "INCOMPLETE" && r.status !== "ABSENT");
  const avg = (xs: number[]) => (xs.length ? round2(xs.reduce((a, b) => a + b, 0) / xs.length) : 0);
  const passPct = (rs: typeof results) => (rs.length ? round2((rs.filter((r) => r.status === "PASS").length / rs.length) * 100) : 0);

  const gradeDistribution: Record<string, number> = {};
  for (const r of graded) gradeDistribution[r.grade] = (gradeDistribution[r.grade] ?? 0) + 1;

  const byClass = new Map<string, typeof results>();
  for (const r of graded) {
    if (!byClass.has(r.classId)) byClass.set(r.classId, []);
    byClass.get(r.classId)!.push(r);
  }
  const classes = [...byClass.values()].map((rs) => {
    const sections = new Map<string, typeof results>();
    for (const r of rs) {
      if (!sections.has(r.sectionId)) sections.set(r.sectionId, []);
      sections.get(r.sectionId)!.push(r);
    }
    const top = [...rs].sort((a, b) => b.percentage - a.percentage).slice(0, 3);
    return {
      classId: rs[0].class.id,
      className: rs[0].class.name,
      students: rs.length,
      average: avg(rs.map((r) => r.percentage)),
      passPercentage: passPct(rs),
      highest: Math.max(...rs.map((r) => r.percentage)),
      sections: [...sections.values()].map((ss) => ({ sectionId: ss[0].section.id, sectionName: ss[0].section.name, students: ss.length, average: avg(ss.map((r) => r.percentage)), passPercentage: passPct(ss) })),
      toppers: top.map((r) => ({ studentId: r.studentId, name: fullName(r.student.user), section: r.section.name, percentage: r.percentage, grade: r.grade, rank: r.rank })),
    };
  }).sort((a, b) => a.className.localeCompare(b.className, undefined, { numeric: true }));

  const bySubject = new Map<string, { name: string; pcts: number[] }>();
  for (const r of graded) {
    for (const d of r.resultDetails) {
      if (!bySubject.has(d.subjectId)) bySubject.set(d.subjectId, { name: d.subject.name, pcts: [] });
      bySubject.get(d.subjectId)!.pcts.push(percentageOf(d.obtainedMarks, d.totalMarks));
    }
  }
  const subjects = [...bySubject.entries()]
    .map(([subjectId, s]) => ({
      subjectId,
      subjectName: s.name,
      students: s.pcts.length,
      average: avg(s.pcts),
      highest: s.pcts.length ? Math.max(...s.pcts) : 0,
      passPercentage: s.pcts.length ? round2((s.pcts.filter((p) => isPass(scheme, p)).length / s.pcts.length) * 100) : 0,
    }))
    .sort((a, b) => b.average - a.average);

  const toppers = [...graded]
    .sort((a, b) => b.percentage - a.percentage)
    .slice(0, 10)
    .map((r, i) => ({ position: i + 1, studentId: r.studentId, name: fullName(r.student.user), uniqueId: r.student.user.uniqueId, className: r.class.name, section: r.section.name, percentage: r.percentage, grade: r.grade }));

  return {
    academicYear,
    term,
    gradingScheme: { id: scheme.id, name: scheme.name, passPercentage: scheme.passPercentage },
    overall: {
      results: results.length,
      graded: graded.length,
      incomplete: results.filter((r) => r.status === "INCOMPLETE").length,
      absent: results.filter((r) => r.status === "ABSENT").length,
      average: avg(graded.map((r) => r.percentage)),
      passPercentage: passPct(graded),
      published: results.filter((r) => r.isPublished).length,
    },
    gradeDistribution,
    classes,
    subjects,
    toppers,
  };
}
