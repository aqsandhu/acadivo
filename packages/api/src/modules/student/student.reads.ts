// ─────────────────────────────────────────────
// Read models for ONE student, shared by the student module (self) and the
// parent module (a linked child). Callers must enforce ownership first.
// Writes for attendance / homework / marks / fees live in the ACADEMIC
// modules; these are thin, tenant-scoped read queries only.
// ─────────────────────────────────────────────

import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { PageQuery, getStudentProfile, monthRange, todayInSchoolTz, userBrief } from "../communication/access";
import { todayDateOnly } from "../academic-common/dates";

const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const round = (n: number) => Math.round(n * 100) / 100;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

async function classOf(tenantId: string, studentId: string) {
  const s = await prisma.student.findFirst({
    where: { userId: studentId, tenantId, isDeleted: false },
    select: { classId: true, sectionId: true },
  });
  if (!s) throw ApiError.notFound("Student profile not found", "STUDENT_NOT_FOUND");
  return s;
}

// ── Profile ────────────────────────────────────

export async function profile(tenantId: string, studentId: string) {
  const s = await getStudentProfile(studentId, tenantId);
  const parents = await prisma.studentParent.findMany({
    where: { studentId, tenantId, isDeleted: false },
    select: { relation: true, isPrimary: true, parent: { select: { user: { select: { ...userBrief, phone: true } } } } },
  });
  return {
    id: s.userId,
    uniqueId: s.user.uniqueId,
    firstName: s.user.firstName,
    lastName: s.user.lastName,
    email: s.user.email,
    phone: s.user.phone,
    avatar: s.user.avatar,
    gender: s.user.gender,
    dateOfBirth: s.user.dateOfBirth,
    address: s.user.address,
    city: s.user.city,
    rollNumber: s.rollNumber,
    admissionNumber: s.admissionNumber,
    admissionDate: s.admissionDate,
    bloodGroup: s.bloodGroup,
    status: s.status,
    class: s.class,
    section: s.section,
    parents: parents.map((p) => ({ ...p.parent.user, relation: p.relation, isPrimary: p.isPrimary })),
  };
}

// ── Timetable ──────────────────────────────────

export async function timetable(tenantId: string, studentId: string) {
  const { classId, sectionId } = await classOf(tenantId, studentId);
  const rows = await prisma.classSchedule.findMany({
    where: { tenantId, classId, sectionId, isActive: true, isDeleted: false },
    select: {
      id: true,
      dayOfWeek: true,
      periodNumber: true,
      startTime: true,
      endTime: true,
      roomNumber: true,
      subject: { select: { id: true, name: true, code: true } },
      teacher: { select: { user: { select: userBrief } } },
    },
    orderBy: [{ dayOfWeek: "asc" }, { periodNumber: "asc" }],
  });
  const flat = rows.map(({ teacher, ...r }) => ({ ...r, teacher: teacher.user }));
  const days = DAY_NAMES.map((name, dayOfWeek) => ({ dayOfWeek, name, periods: flat.filter((r) => r.dayOfWeek === dayOfWeek) })).filter(
    (d) => d.periods.length > 0
  );
  return { days, today: todayInSchoolTz().dayOfWeek };
}

export async function todayClasses(tenantId: string, studentId: string) {
  const { classId, sectionId } = await classOf(tenantId, studentId);
  return prisma.classSchedule.findMany({
    where: { tenantId, classId, sectionId, isActive: true, isDeleted: false, dayOfWeek: todayInSchoolTz().dayOfWeek },
    select: {
      id: true,
      periodNumber: true,
      startTime: true,
      endTime: true,
      roomNumber: true,
      subject: { select: { id: true, name: true } },
      teacher: { select: { user: { select: { id: true, firstName: true, lastName: true } } } },
    },
    orderBy: { periodNumber: "asc" },
  });
}

// ── Attendance ─────────────────────────────────

export async function attendance(tenantId: string, studentId: string, month?: string) {
  const { start, end, month: m } = monthRange(month);
  const records = await prisma.attendance.findMany({
    where: { tenantId, studentId, isDeleted: false, date: { gte: start, lt: end } },
    select: { id: true, date: true, status: true, periodNumber: true, remarks: true, subject: { select: { id: true, name: true } } },
    orderBy: [{ date: "desc" }, { periodNumber: "asc" }],
  });
  return { month: m, records, summary: summarize(records.map((r) => r.status)) };
}

function summarize(statuses: string[]) {
  const c = (s: string) => statuses.filter((x) => x === s).length;
  const total = statuses.length;
  const present = c("PRESENT");
  const late = c("LATE");
  const halfDay = c("HALF_DAY");
  return {
    total,
    present,
    absent: c("ABSENT"),
    late,
    leave: c("LEAVE"),
    halfDay,
    excused: c("EXCUSED"),
    percentage: total ? round(((present + late + halfDay * 0.5) / total) * 100) : 0,
  };
}

export async function attendanceSummary(tenantId: string, studentId: string, month?: string) {
  const { start, end, month: m } = monthRange(month);
  const rows = await prisma.attendance.findMany({
    where: { tenantId, studentId, isDeleted: false, date: { gte: start, lt: end } },
    select: { status: true },
  });
  return { month: m, ...summarize(rows.map((r) => r.status)) };
}

// ── Homework ───────────────────────────────────

export type HomeworkFilter = "all" | "pending" | "overdue" | "submitted" | "graded";

export async function homework(tenantId: string, studentId: string, filter: HomeworkFilter, page: PageQuery, subjectId?: string) {
  const { classId, sectionId } = await classOf(tenantId, studentId);
  const now = new Date();
  const done = { studentId, isDeleted: false, status: { in: ["SUBMITTED", "LATE", "GRADED"] as any } };
  const where: Prisma.HomeworkWhereInput = {
    tenantId,
    classId,
    sectionId,
    isDeleted: false,
    status: { in: ["ACTIVE", "CLOSED"] },
    ...(subjectId ? { subjectId } : {}),
  };
  if (filter === "pending") Object.assign(where, { submissions: { none: done }, dueDate: { gte: now } });
  if (filter === "overdue") Object.assign(where, { submissions: { none: done }, dueDate: { lt: now } });
  if (filter === "submitted") Object.assign(where, { submissions: { some: { studentId, isDeleted: false, status: { in: ["SUBMITTED", "LATE"] } } } });
  if (filter === "graded") Object.assign(where, { submissions: { some: { studentId, isDeleted: false, status: "GRADED" } } });

  const [rows, total] = await Promise.all([
    prisma.homework.findMany({
      where,
      select: {
        id: true,
        title: true,
        description: true,
        attachments: true,
        dueDate: true,
        maxMarks: true,
        status: true,
        createdAt: true,
        subject: { select: { id: true, name: true } },
        teacher: { select: { user: { select: { id: true, firstName: true, lastName: true } } } },
        submissions: {
          where: { studentId, isDeleted: false },
          select: { id: true, status: true, submittedAt: true, marks: true, feedback: true, gradedAt: true },
        },
      },
      orderBy: filter === "pending" ? { dueDate: "asc" } : { dueDate: "desc" },
      skip: page.skip,
      take: page.limit,
    }),
    prisma.homework.count({ where }),
  ]);
  const items = rows.map(({ submissions, teacher, ...hw }) => {
    const sub = submissions[0] ?? null;
    const submitted = !!sub && sub.status !== "PENDING";
    return {
      ...hw,
      teacher: teacher.user,
      submission: sub,
      state: sub?.status === "GRADED" ? "GRADED" : submitted ? "SUBMITTED" : hw.dueDate < now ? "OVERDUE" : "PENDING",
      isLate: !!sub && (sub.status === "LATE" || (!!sub.submittedAt && sub.submittedAt > hw.dueDate)),
    };
  });
  return { items, total };
}

export async function homeworkCounts(tenantId: string, studentId: string) {
  const { classId, sectionId } = await classOf(tenantId, studentId);
  const now = new Date();
  const base: Prisma.HomeworkWhereInput = { tenantId, classId, sectionId, isDeleted: false, status: { in: ["ACTIVE", "CLOSED"] } };
  const done = { studentId, isDeleted: false, status: { in: ["SUBMITTED", "LATE", "GRADED"] as any } };
  const [pending, overdue, submitted] = await Promise.all([
    prisma.homework.count({ where: { ...base, dueDate: { gte: now }, submissions: { none: done } } }),
    prisma.homework.count({ where: { ...base, dueDate: { lt: now }, submissions: { none: done } } }),
    prisma.homework.count({ where: { ...base, submissions: { some: done } } }),
  ]);
  return { pending, overdue, submitted };
}

// ── Results & marks ────────────────────────────

const resultSelect = {
  id: true,
  academicYear: true,
  term: true,
  totalMarks: true,
  obtainedMarks: true,
  percentage: true,
  grade: true,
  rank: true,
  status: true,
  teacherRemarks: true,
  principalRemarks: true,
  publishedAt: true,
  class: { select: { id: true, name: true } },
  section: { select: { id: true, name: true } },
} satisfies Prisma.ResultSelect;

export async function results(tenantId: string, studentId: string, academicYear?: string) {
  return prisma.result.findMany({
    where: { tenantId, studentId, isDeleted: false, isPublished: true, ...(academicYear ? { academicYear } : {}) },
    select: resultSelect,
    orderBy: [{ academicYear: "desc" }, { term: "desc" }],
  });
}

export async function resultDetail(tenantId: string, studentId: string, resultId: string) {
  const r = await prisma.result.findFirst({
    where: { id: resultId, tenantId, studentId, isDeleted: false, isPublished: true },
    select: {
      ...resultSelect,
      resultDetails: {
        where: { isDeleted: false },
        select: { id: true, totalMarks: true, obtainedMarks: true, grade: true, remarks: true, subject: { select: { id: true, name: true, code: true } } },
      },
    },
  });
  if (!r) throw ApiError.notFound("Result not found", "RESULT_NOT_FOUND");
  return r;
}

export async function marks(
  tenantId: string,
  studentId: string,
  opts: { subjectId?: string; academicYear?: string; examType?: string },
  page: PageQuery
) {
  const where: Prisma.MarkWhereInput = {
    tenantId,
    studentId,
    isDeleted: false,
    ...(opts.subjectId ? { subjectId: opts.subjectId } : {}),
    ...(opts.academicYear ? { academicYear: opts.academicYear } : {}),
    ...(opts.examType ? { examType: opts.examType as any } : {}),
  };
  const [items, total] = await Promise.all([
    prisma.mark.findMany({
      where,
      select: {
        id: true,
        examType: true,
        totalMarks: true,
        obtainedMarks: true,
        percentage: true,
        grade: true,
        remarks: true,
        academicYear: true,
        createdAt: true,
        subject: { select: { id: true, name: true } },
        exam: { select: { id: true, name: true, startDate: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: page.skip,
      take: page.limit,
    }),
    prisma.mark.count({ where }),
  ]);
  return { items, total };
}

// ── Fees ───────────────────────────────────────

export async function fees(tenantId: string, studentId: string, status?: string) {
  const records = await prisma.feeRecord.findMany({
    where: { tenantId, studentId, isDeleted: false, ...(status ? { status: status as any } : {}) },
    select: {
      id: true,
      amount: true,
      discountAmount: true,
      discountReason: true,
      fineAmount: true,
      finalAmount: true,
      paidAmount: true,
      balance: true,
      status: true,
      dueDate: true,
      paidDate: true,
      paymentMethod: true,
      receiptNumber: true,
      remarks: true,
      feeStructure: { select: { id: true, name: true, feeType: true, frequency: true } },
      installments: {
        where: { isDeleted: false },
        select: { id: true, installmentNumber: true, amount: true, paidAmount: true, dueDate: true, paidDate: true, status: true, receiptNumber: true },
        orderBy: { dueDate: "asc" },
      },
    },
    orderBy: { dueDate: "desc" },
  });
  // Fee due dates are date-only (school calendar day): a fee due today is not overdue yet.
  const now = todayDateOnly();
  const open = records.filter((r) => r.status !== "PAID" && r.status !== "WAIVED");
  const nextDue = open.filter((r) => r.dueDate >= now).sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0] ?? null;
  return {
    summary: {
      totalBilled: round(records.reduce((n, r) => n + num(r.finalAmount), 0)),
      totalPaid: round(records.reduce((n, r) => n + num(r.paidAmount), 0)),
      outstanding: round(open.reduce((n, r) => n + num(r.balance), 0)),
      overdueCount: open.filter((r) => r.dueDate < now).length,
      /** What is actually late (past its due date), as opposed to everything still to pay. */
      overdueAmount: round(open.filter((r) => r.dueDate < now).reduce((n, r) => n + num(r.balance), 0)),
      nextDue: nextDue ? { id: nextDue.id, dueDate: nextDue.dueDate, amount: num(nextDue.balance), name: nextDue.feeStructure.name } : null,
    },
    records,
    payments: await paymentHistory(tenantId, studentId, records),
  };
}

/**
 * One row per payment (newest first). Rows from FeePayment carry `id` so the
 * receipt (GET /fee/payments/:id/receipt[.pdf]) can be opened; records paid
 * before payments were tracked one by one fall back to a record-level row (id null).
 */
async function paymentHistory(
  tenantId: string,
  studentId: string,
  records: Array<{ id: string; paidAmount: unknown; paidDate: Date | null; paymentMethod: unknown; receiptNumber: string | null; status: unknown; feeStructure: { name: string } }>
) {
  const byRecord = new Map(records.map((r) => [r.id, r]));
  const rows = await prisma.feePayment.findMany({
    where: { tenantId, studentId, status: "COMPLETED", feeRecordId: { in: records.map((r) => r.id) } },
    select: { id: true, feeRecordId: true, amount: true, method: true, paidAt: true, createdAt: true, receiptNumber: true },
    orderBy: { createdAt: "desc" },
  });
  const tracked = new Set(rows.map((p) => p.feeRecordId));
  const out = rows.map((p) => {
    const r = byRecord.get(p.feeRecordId)!;
    return {
      id: p.id,
      feeRecordId: p.feeRecordId,
      name: r.feeStructure.name,
      paidAmount: p.amount,
      paidDate: p.paidAt ?? p.createdAt,
      paymentMethod: p.method,
      receiptNumber: p.receiptNumber,
      status: r.status,
    };
  });
  for (const r of records) {
    if (tracked.has(r.id) || num(r.paidAmount as never) <= 0) continue;
    out.push({
      id: null as unknown as string,
      feeRecordId: r.id,
      name: r.feeStructure.name,
      paidAmount: r.paidAmount as never,
      paidDate: (r.paidDate ?? null) as never,
      paymentMethod: r.paymentMethod as never,
      receiptNumber: r.receiptNumber,
      status: r.status,
    });
  }
  return out.sort((a, b) => new Date(String(b.paidDate ?? 0)).getTime() - new Date(String(a.paidDate ?? 0)).getTime());
}

// ── Compact stats for dashboards ───────────────

export async function quickStats(tenantId: string, studentId: string) {
  const [att, hw, latestResult, feeSummary, todayRow] = await Promise.all([
    attendanceSummary(tenantId, studentId),
    homeworkCounts(tenantId, studentId),
    prisma.result.findFirst({
      where: { tenantId, studentId, isDeleted: false, isPublished: true },
      select: { id: true, academicYear: true, term: true, percentage: true, grade: true, status: true },
      orderBy: { publishedAt: "desc" },
    }),
    fees(tenantId, studentId),
    // Today's day-level mark (period 0): parents' first question is "is my child in school today?"
    prisma.attendance.findFirst({
      where: { tenantId, studentId, isDeleted: false, date: todayDateOnly(), periodNumber: 0 },
      select: { status: true, remarks: true },
    }),
  ]);
  return {
    attendance: { ...att, today: todayRow ? { status: todayRow.status, remarks: todayRow.remarks } : null },
    homework: hw,
    latestResult,
    fees: feeSummary.summary,
  };
}
