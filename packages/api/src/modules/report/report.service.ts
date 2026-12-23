// ─────────────────────────────────────────────
// Report system
//   Parent requests a report from one of the child's teachers (one action)
//   → teacher notified → teacher fills behaviour + comments (grades and
//   attendance are pulled automatically) → PDF generated and stored →
//   parent(s) and student notified → ownership-checked download.
//   Teachers can also create a progress report on their own initiative.
// ─────────────────────────────────────────────

import { Prisma, ReportRequestStatus, ReportRequestType } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import {
  Actor,
  PageQuery,
  assertParentOwnsChild,
  assertTeacherTeachesStudent,
  getParentChildIds,
  todayInSchoolTz,
  userBrief,
} from "../communication/access";
import { notifyUsers } from "../communication/notify.adapter";
import { tpl } from "../../i18n/notificationTemplates";
import { ReportData, ReportSubjectRow, renderProgressReport, reportTypeWord } from "./report.pdf";
import { loadLogo, schoolInfo } from "../academic-common/branding";
import { reportKey, reportStorage } from "./report.storage";
import { getActiveScheme, gradeFor } from "../academic-common/grading";

const STAFF = ["PRINCIPAL", "ADMIN"];

const requestInclude = {
  parent: { select: { userId: true, user: { select: userBrief } } },
  student: {
    select: {
      userId: true,
      rollNumber: true,
      user: { select: userBrief },
      class: { select: { id: true, name: true, grade: true } },
      section: { select: { id: true, name: true } },
    },
  },
  teacher: { select: userBrief },
} satisfies Prisma.ReportRequestInclude;

type RequestRow = Prisma.ReportRequestGetPayload<{ include: typeof requestInclude }>;

function present(r: RequestRow, viewerRole?: string) {
  const { pdfKey, reportData, ...rest } = r;
  // The parent's note to the teacher is between the two of them — not shown to the student.
  if (viewerRole === "STUDENT") {
    rest.parentNote = null;
    const report = reportData && typeof reportData === "object" && !Array.isArray(reportData) ? { ...(reportData as Record<string, unknown>), parentNote: null } : reportData ?? null;
    return { ...rest, hasPdf: !!pdfKey, report };
  }
  return { ...rest, hasPdf: !!pdfKey, report: reportData ?? null };
}

export function pdfPath(id: string) {
  return `/api/v1/report/requests/${id}/pdf`;
}

// ── Grades ─────────────────────────────────────
// Grades always come from the school's own grading formula (academic-common/grading.ts).

const round = (n: number) => Math.round(n * 100) / 100;

function behaviourLabel(rating: number | null) {
  if (!rating) return null;
  return ["Needs improvement", "Satisfactory", "Good", "Very good", "Excellent"][rating - 1] ?? null;
}

// ── Data assembly ──────────────────────────────

export function defaultRange(from?: string, to?: string) {
  const end = to ?? todayInSchoolTz().isoDate;
  let start = from;
  if (!start) {
    // Day 1 first: on the 29th-31st, stepping the month back first would overflow (30 Jun - 4 months = "30 Feb" = 2 Mar).
    const d = new Date(`${end}T00:00:00Z`);
    d.setUTCDate(1);
    d.setUTCMonth(d.getUTCMonth() - 4);
    start = d.toISOString().slice(0, 10);
  }
  return { from: start, to: end };
}

export interface SummaryOptions {
  from?: string;
  to?: string;
  academicYear?: string;
  term?: string;
}

/** Auto-filled part of a report: attendance, academics and homework for a period. */
export async function buildSummary(tenantId: string, studentId: string, opts: SummaryOptions) {
  const student = await prisma.student.findFirst({
    where: { userId: studentId, tenantId, isDeleted: false },
    select: {
      userId: true,
      classId: true,
      sectionId: true,
      rollNumber: true,
      user: { select: { firstName: true, lastName: true, uniqueId: true } },
      class: { select: { name: true, academicYear: true } },
      section: { select: { name: true } },
    },
  });
  if (!student) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
  const { from, to } = defaultRange(opts.from, opts.to);
  const start = new Date(`${from}T00:00:00Z`);
  const endExclusive = new Date(`${to}T00:00:00Z`);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  const academicYear = opts.academicYear ?? student.class.academicYear;
  const scheme = await getActiveScheme(tenantId, academicYear);

  // Attendance (day-level rows only, so period-wise rows don't double count)
  const att = await prisma.attendance.groupBy({
    by: ["status"],
    where: { tenantId, studentId, isDeleted: false, date: { gte: start, lt: endExclusive } },
    _count: { _all: true },
  });
  const count = (s: string) => att.find((a) => a.status === s)?._count._all ?? 0;
  const totalDays = att.reduce((n, a) => n + a._count._all, 0);
  const present = count("PRESENT");
  const late = count("LATE");
  const halfDay = count("HALF_DAY");
  const attendance = {
    totalDays,
    present,
    absent: count("ABSENT"),
    late,
    leave: count("LEAVE") + count("EXCUSED"),
    halfDay,
    percentage: totalDays ? round(((present + late + halfDay * 0.5) / totalDays) * 100) : 0,
  };

  // Academics: a published compiled result if there is one, otherwise raw marks.
  let source: "RESULT" | "MARKS" | "NONE" = "NONE";
  let subjects: ReportSubjectRow[] = [];
  const result = await prisma.result.findFirst({
    where: {
      tenantId,
      studentId,
      isDeleted: false,
      isPublished: true,
      academicYear,
      ...(opts.term ? { term: opts.term as any } : {}),
    },
    orderBy: { generatedAt: "desc" },
    include: { resultDetails: { where: { isDeleted: false }, include: { subject: { select: { name: true } } } } },
  });
  if (result && result.resultDetails.length) {
    source = "RESULT";
    subjects = result.resultDetails.map((d) => {
      const pct = d.totalMarks ? round((d.obtainedMarks / d.totalMarks) * 100) : 0;
      return { subject: d.subject.name, obtained: d.obtainedMarks, total: d.totalMarks, percentage: pct, grade: d.grade, remarks: d.remarks };
    });
  } else {
    const marks = await prisma.mark.findMany({
      where: {
        tenantId,
        studentId,
        isDeleted: false,
        OR: [{ academicYear }, { createdAt: { gte: start, lt: endExclusive } }],
      },
      select: { subjectId: true, obtainedMarks: true, totalMarks: true, subject: { select: { name: true } } },
    });
    if (marks.length) {
      source = "MARKS";
      const bySubject = new Map<string, { name: string; obtained: number; total: number }>();
      for (const m of marks) {
        const e = bySubject.get(m.subjectId) ?? { name: m.subject.name, obtained: 0, total: 0 };
        e.obtained += m.obtainedMarks;
        e.total += m.totalMarks;
        bySubject.set(m.subjectId, e);
      }
      subjects = Array.from(bySubject.values())
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((e) => {
          const pct = e.total ? round((e.obtained / e.total) * 100) : 0;
          return { subject: e.name, obtained: e.obtained, total: e.total, percentage: pct, grade: gradeFor(scheme, pct).grade };
        });
    }
  }
  const sumO = subjects.reduce((n, s) => n + s.obtained, 0);
  const sumT = subjects.reduce((n, s) => n + s.total, 0);
  const overall = sumT
    ? {
        obtained: sumO,
        total: sumT,
        percentage: round((sumO / sumT) * 100),
        grade: source === "RESULT" && result ? result.grade : gradeFor(scheme, (sumO / sumT) * 100).grade,
      }
    : null;

  // Homework completion for the class/section in the period
  const homework = await prisma.homework.findMany({
    where: {
      tenantId,
      classId: student.classId,
      sectionId: student.sectionId,
      isDeleted: false,
      dueDate: { gte: start, lt: endExclusive },
    },
    select: { id: true, dueDate: true, submissions: { where: { studentId, isDeleted: false }, select: { status: true, submittedAt: true } } },
  });
  let submitted = 0;
  let lateHw = 0;
  for (const hw of homework) {
    const s = hw.submissions[0];
    if (s && s.status !== "PENDING") {
      submitted++;
      if (s.status === "LATE" || (s.submittedAt && s.submittedAt > hw.dueDate)) lateHw++;
    }
  }

  return {
    student,
    period: { from, to, academicYear, term: opts.term ?? (result ? result.term : null) },
    attendance,
    academics: { source, subjects, overall },
    homework: {
      assigned: homework.length,
      submitted,
      late: lateHw,
      completionRate: homework.length ? round((submitted / homework.length) * 100) : 0,
    },
  };
}

// ── Access ─────────────────────────────────────

async function assertCanSeeStudent(actor: Actor, studentId: string) {
  if (STAFF.includes(actor.role)) return;
  if (actor.role === "TEACHER") return assertTeacherTeachesStudent(actor.userId, studentId, actor.tenantId);
  if (actor.role === "PARENT") return assertParentOwnsChild(actor.userId, studentId, actor.tenantId);
  if (actor.role === "STUDENT" && actor.userId === studentId) return;
  throw ApiError.forbidden("You cannot view this student's reports", "REPORT_FORBIDDEN");
}

async function loadRequest(actor: Actor, id: string): Promise<RequestRow> {
  const r = await prisma.reportRequest.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include: requestInclude });
  if (!r) throw ApiError.notFound("Report request not found", "REPORT_NOT_FOUND");
  let ok = false;
  if (STAFF.includes(actor.role)) ok = true;
  else if (actor.role === "TEACHER") ok = r.teacherId === actor.userId;
  else if (actor.role === "PARENT") ok = r.parentId === actor.userId || (await getParentChildIds(actor.userId, actor.tenantId)).includes(r.studentId);
  else if (actor.role === "STUDENT") ok = r.studentId === actor.userId && r.status === "COMPLETED";
  if (!ok) throw ApiError.notFound("Report request not found", "REPORT_NOT_FOUND");
  return r;
}

// ── Parent: request a report ──────────────────

export async function createRequest(actor: Actor, input: { studentId: string; teacherId: string; reportType: ReportRequestType; note?: string }) {
  await assertParentOwnsChild(actor.userId, input.studentId, actor.tenantId);
  const teacher = await prisma.user.findFirst({
    where: { id: input.teacherId, tenantId: actor.tenantId, role: "TEACHER", isActive: true, isDeleted: false },
    select: { id: true },
  });
  if (!teacher) throw ApiError.notFound("Teacher not found in your school", "TEACHER_NOT_FOUND");
  await assertTeacherTeachesStudent(input.teacherId, input.studentId, actor.tenantId).catch(() => {
    throw ApiError.forbidden("This teacher does not teach your child", "NOT_CHILDS_TEACHER");
  });

  const pending = await prisma.reportRequest.findFirst({
    where: {
      tenantId: actor.tenantId,
      parentId: actor.userId,
      studentId: input.studentId,
      teacherId: input.teacherId,
      status: "PENDING",
      isDeleted: false,
    },
    select: { id: true },
  });
  if (pending) throw new ApiError("You already have a pending report request with this teacher", 409, true, "REPORT_ALREADY_REQUESTED", { requestId: [pending.id] });

  const created = await prisma.reportRequest.create({
    data: {
      tenantId: actor.tenantId,
      parentId: actor.userId,
      studentId: input.studentId,
      teacherId: input.teacherId,
      reportType: input.reportType,
      parentNote: input.note ?? null,
      createdBy: actor.userId,
    },
    include: requestInclude,
  });

  const parentName = `${created.parent.user.firstName} ${created.parent.user.lastName}`.trim();
  const childName = `${created.student.user.firstName} ${created.student.user.lastName}`.trim();
  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: [input.teacherId],
    template: tpl("report.requested", { parent: parentName, reportType: input.reportType, child: childName, className: `${created.student.class.name}-${created.student.section.name}` }),
    type: "MESSAGE",
    priority: "HIGH",
    senderId: actor.userId,
    data: { kind: "REPORT_REQUESTED", reportRequestId: created.id, studentId: input.studentId },
  });
  return present(created);
}

// ── Lists & detail ─────────────────────────────

export async function listRequests(actor: Actor, opts: { status?: ReportRequestStatus; studentId?: string }, page: PageQuery) {
  const where: Prisma.ReportRequestWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (actor.role === "TEACHER") where.teacherId = actor.userId;
  else if (actor.role === "PARENT") {
    const kids = await getParentChildIds(actor.userId, actor.tenantId);
    if (opts.studentId && !kids.includes(opts.studentId)) throw ApiError.forbidden("You can only access your own children", "NOT_YOUR_CHILD");
    where.studentId = { in: opts.studentId ? [opts.studentId] : kids };
  } else if (actor.role === "STUDENT") {
    where.studentId = actor.userId;
    where.status = "COMPLETED";
  } else if (!STAFF.includes(actor.role)) throw ApiError.forbidden("Reports are not available for this role", "REPORT_FORBIDDEN");

  if (opts.status && actor.role !== "STUDENT") where.status = opts.status;
  if (opts.studentId && actor.role !== "PARENT" && actor.role !== "STUDENT") where.studentId = opts.studentId;

  const [rows, total] = await Promise.all([
    prisma.reportRequest.findMany({
      where,
      include: requestInclude,
      orderBy: actor.role === "TEACHER" ? [{ status: "asc" }, { requestedAt: "desc" }] : [{ requestedAt: "desc" }],
      skip: page.skip,
      take: page.limit,
    }),
    prisma.reportRequest.count({ where }),
  ]);
  return { items: rows.map((r) => present(r, actor.role)), total };
}

export async function getRequest(actor: Actor, id: string) {
  return present(await loadRequest(actor, id), actor.role);
}

export async function studentSummary(actor: Actor, studentId: string, opts: SummaryOptions) {
  await assertCanSeeStudent(actor, studentId);
  const s = await buildSummary(actor.tenantId, studentId, opts);
  const { student, ...rest } = s;
  return {
    student: {
      id: student.userId,
      name: `${student.user.firstName} ${student.user.lastName}`.trim(),
      uniqueId: student.user.uniqueId,
      className: student.class.name,
      sectionName: student.section.name,
      rollNumber: student.rollNumber,
    },
    ...rest,
  };
}

export async function prefill(actor: Actor, id: string, opts: SummaryOptions) {
  const r = await loadRequest(actor, id);
  if (actor.role === "TEACHER" && r.teacherId !== actor.userId) throw ApiError.forbidden("Not your report request", "NOT_YOUR_REPORT");
  return { request: present(r), summary: await studentSummary(actor, r.studentId, opts) };
}

// ── Teacher: fill & generate ──────────────────

export interface ReportContentInput extends SummaryOptions {
  behaviourRating: number;
  behaviourLabel?: string;
  remarks: string;
  strengths?: string;
  improvements?: string;
  subjectRemarks?: Record<string, string>;
}

async function generateAndStore(actor: Actor, r: RequestRow, input: ReportContentInput) {
  const [summary, tenant, teacher] = await Promise.all([
    buildSummary(actor.tenantId, r.studentId, input),
    schoolInfo(actor.tenantId),
    prisma.user.findUnique({ where: { id: r.teacherId }, select: { firstName: true, lastName: true, uniqueId: true } }),
  ]);

  // Optional per-subject remarks keyed by subjectId → map to subject names.
  if (input.subjectRemarks && Object.keys(input.subjectRemarks).length) {
    const subs = await prisma.subject.findMany({
      where: { id: { in: Object.keys(input.subjectRemarks) }, tenantId: actor.tenantId },
      select: { id: true, name: true },
    });
    for (const s of subs) {
      const row = summary.academics.subjects.find((x) => x.subject === s.name);
      if (row) row.remarks = input.subjectRemarks[s.id];
    }
  }

  const data: ReportData = {
    school: tenant,
    student: {
      name: `${summary.student.user.firstName} ${summary.student.user.lastName}`.trim(),
      uniqueId: summary.student.user.uniqueId,
      className: summary.student.class.name,
      sectionName: summary.student.section.name,
      rollNumber: summary.student.rollNumber,
    },
    reportType: r.reportType,
    period: summary.period,
    attendance: summary.attendance,
    academics: summary.academics,
    homework: summary.homework,
    behaviour: { rating: input.behaviourRating, label: input.behaviourLabel ?? behaviourLabel(input.behaviourRating) },
    teacher: { name: `${teacher?.firstName ?? ""} ${teacher?.lastName ?? ""}`.trim(), uniqueId: teacher?.uniqueId ?? "" },
    comments: { remarks: input.remarks, strengths: input.strengths ?? null, improvements: input.improvements ?? null },
    parentNote: r.parentNote,
    generatedAt: new Date().toISOString(),
  };

  const pdf = await renderProgressReport(data, await loadLogo(tenant.logoUrl));
  const key = reportKey(actor.tenantId, r.id);
  await reportStorage().save(key, pdf);

  const updated = await prisma.reportRequest.update({
    where: { id: r.id },
    data: {
      status: "COMPLETED",
      completedAt: new Date(),
      teacherRemarks: input.remarks,
      behaviourRating: input.behaviourRating,
      reportData: data as unknown as Prisma.InputJsonValue,
      pdfKey: key,
      pdfUrl: pdfPath(r.id),
      academicYear: data.period.academicYear ?? null,
      term: data.period.term ?? null,
      updatedBy: actor.userId,
    },
    include: requestInclude,
  });

  // "Report ready" → every linked parent and the student.
  const parents = await prisma.studentParent.findMany({
    where: { studentId: r.studentId, tenantId: actor.tenantId, isDeleted: false },
    select: { parentId: true },
  });
  const childName = data.student.name;
  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: Array.from(new Set([r.parentId, ...parents.map((p) => p.parentId)])),
    template: tpl("report.readyParent", { child: childName, reportType: r.reportType, teacher: data.teacher.name }),
    type: "REPORT_READY",
    priority: "HIGH",
    senderId: actor.userId,
    data: { kind: "REPORT_READY", reportRequestId: r.id, studentId: r.studentId, pdfUrl: pdfPath(r.id) },
  });
  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: [r.studentId],
    template: tpl("report.readyStudent", { teacher: data.teacher.name, reportType: r.reportType }),
    type: "REPORT_READY",
    senderId: actor.userId,
    data: { kind: "REPORT_READY", reportRequestId: r.id, pdfUrl: pdfPath(r.id) },
  });
  return present(updated);
}

export async function complete(actor: Actor, id: string, input: ReportContentInput) {
  const r = await loadRequest(actor, id);
  if (r.teacherId !== actor.userId) throw ApiError.forbidden("This report was not requested from you", "NOT_YOUR_REPORT");
  if (r.status === "REJECTED") throw ApiError.badRequest("This request was declined", "REPORT_REJECTED");
  // A completed report may be re-issued (corrections); the PDF is regenerated.
  return generateAndStore(actor, r, input);
}

export async function reject(actor: Actor, id: string, reason: string) {
  const r = await loadRequest(actor, id);
  if (r.teacherId !== actor.userId) throw ApiError.forbidden("This report was not requested from you", "NOT_YOUR_REPORT");
  if (r.status !== "PENDING") throw ApiError.badRequest("Only pending requests can be declined", "REPORT_NOT_PENDING");
  const updated = await prisma.reportRequest.update({
    where: { id },
    data: { status: "REJECTED", rejectionReason: reason, completedAt: new Date(), updatedBy: actor.userId },
    include: requestInclude,
  });
  await notifyUsers({
    tenantId: actor.tenantId,
    userIds: [r.parentId],
    template: tpl("report.declined", { reason }),
    type: "MESSAGE",
    senderId: actor.userId,
    data: { kind: "REPORT_REJECTED", reportRequestId: id },
  });
  return present(updated);
}

export async function teacherInitiated(actor: Actor, input: ReportContentInput & { studentId: string; reportType: ReportRequestType }) {
  await assertTeacherTeachesStudent(actor.userId, input.studentId, actor.tenantId);
  const parents = await prisma.studentParent.findMany({
    where: { studentId: input.studentId, tenantId: actor.tenantId, isDeleted: false },
    select: { parentId: true, isPrimary: true },
    orderBy: [{ isPrimary: "desc" }, { createdAt: "asc" }],
  });
  if (parents.length === 0) {
    throw new ApiError("No parent account is linked to this student yet", 422, true, "NO_PARENT_LINKED");
  }
  const created = await prisma.reportRequest.create({
    data: {
      tenantId: actor.tenantId,
      parentId: parents[0].parentId,
      studentId: input.studentId,
      teacherId: actor.userId,
      reportType: input.reportType,
      isTeacherInitiated: true,
      createdBy: actor.userId,
    },
    include: requestInclude,
  });
  return generateAndStore(actor, created, input);
}

// ── Download ───────────────────────────────────

export async function downloadPdf(actor: Actor, id: string) {
  const r = await loadRequest(actor, id);
  if (r.status !== "COMPLETED" || !r.reportData) throw ApiError.notFound("This report is not ready yet", "REPORT_NOT_READY");
  const key = r.pdfKey ?? reportKey(actor.tenantId, r.id);
  // Render from the stored report data with the school's current letterhead (logo, contact,
  // app colours), so older reports also print the way the school looks now. The content
  // (marks, remarks) is the stored snapshot. The stored file is the fallback.
  const stored = r.reportData as unknown as ReportData;
  let pdf: Buffer | null = null;
  try {
    const school = await schoolInfo(actor.tenantId);
    pdf = await renderProgressReport({ ...stored, school }, await loadLogo(school.logoUrl));
    await reportStorage().save(key, pdf);
    if (!r.pdfKey) await prisma.reportRequest.update({ where: { id }, data: { pdfKey: key } });
  } catch {
    pdf = await reportStorage().read(key);
  }
  if (!pdf) throw ApiError.notFound("This report is not ready yet", "REPORT_NOT_READY");
  const safeId = (r.student.user.uniqueId || "student").replace(/[^A-Za-z0-9_-]/g, "");
  const date = todayInSchoolTz(r.completedAt ?? new Date()).isoDate;
  return { pdf, filename: `${reportTypeWord(r.reportType)}-report-${safeId}-${date}.pdf` };
}
