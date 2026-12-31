/**
 * @file src/modules/export/export.routes.ts
 * @description Data exports for school administration (mounted at /api/v1/export behind
 * auth + tenant guard + authorize(ADMIN, PRINCIPAL, SUPER_ADMIN)).
 *
 *   GET /students | /teachers | /parents | /attendance | /fee | /results
 *   Query: format=csv|xlsx|json (default csv) plus per-export filters.
 * Every query is scoped to the caller's tenant (a super admin names one with ?tenantId=).
 */

import { Router, Request, Response } from "express";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { asyncHandler } from "../../utils/asyncHandler";
import { validate } from "../../middleware/validate";
import { recordAudit } from "../../services/audit.service";
import { ExportColumn, parseFormat, sendExport } from "../../utils/export";
import { pkDateKey } from "../academic-common/dates";
import { METHOD_LABEL } from "../fee/fee.service";

const router = Router();
const MAX_ROWS = 20000;

const baseQuery = z.object({
  format: z.enum(["csv", "xlsx", "json"]).optional(),
  tenantId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").optional(),
  status: z.string().max(30).optional(),
  academicYear: z.string().max(20).optional(),
  term: z.string().max(20).optional(),
});

function tenantOf(req: Request): string {
  const tenantId = req.user!.role === "SUPER_ADMIN" ? req.resolvedTenantId || req.user!.tenantId : req.user!.tenantId;
  if (!tenantId) throw ApiError.badRequest("tenantId is required", "TENANT_REQUIRED");
  return tenantId;
}

function audit(req: Request, tenantId: string, entity: string, rows: number) {
  void recordAudit({
    tenantId,
    userId: req.user!.id,
    action: "EXPORT",
    entityType: entity,
    newValues: { rows, format: parseFormat(req.query.format), filters: req.query as Record<string, unknown> },
    ipAddress: req.ip,
    userAgent: req.headers["user-agent"] as string | undefined,
  });
}

const name = (u: { firstName: string; lastName: string }) => `${u.firstName} ${u.lastName}`.trim();
const dayRange = (from?: string, to?: string) => ({
  gte: from ? new Date(`${from}T00:00:00.000Z`) : new Date(Date.now() - 30 * 86400000),
  lte: to ? new Date(`${to}T23:59:59.999Z`) : new Date(),
});

router.use(validate(baseQuery, "query"));

// ── Students ─────────────────────────────────────
router.get(
  "/students",
  asyncHandler(async (req: Request, res: Response) => {
    const tenantId = tenantOf(req);
    const q = req.query as z.infer<typeof baseQuery>;
    const students = await prisma.student.findMany({
      where: { tenantId, ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) },
      include: {
        user: { select: { uniqueId: true, firstName: true, lastName: true, email: true, phone: true, gender: true, dateOfBirth: true, city: true, isActive: true } },
        class: { select: { name: true } },
        section: { select: { name: true } },
        parentLinks: {
          where: { isDeleted: false },
          orderBy: { isPrimary: "desc" },
          take: 1,
          include: { parent: { include: { user: { select: { uniqueId: true, firstName: true, lastName: true, phone: true } } } } },
        },
      },
      orderBy: [{ classId: "asc" }, { rollNumber: "asc" }],
      take: MAX_ROWS,
    });
    type Row = (typeof students)[number];
    const columns: ExportColumn<Row>[] = [
      { key: "studentId", header: "Student ID", value: (s) => s.user.uniqueId },
      { key: "rollNumber", header: "Roll No", value: (s) => s.rollNumber },
      { key: "name", header: "Name", value: (s) => name(s.user) },
      { key: "class", header: "Class", value: (s) => s.class.name },
      { key: "section", header: "Section", value: (s) => s.section.name },
      { key: "gender", header: "Gender", value: (s) => s.user.gender },
      { key: "dateOfBirth", header: "Date of Birth", value: (s) => s.user.dateOfBirth },
      { key: "phone", header: "Phone", value: (s) => s.user.phone },
      { key: "email", header: "Email", value: (s) => s.user.email },
      { key: "city", header: "City", value: (s) => s.user.city },
      { key: "parentId", header: "Parent ID", value: (s) => s.parentLinks[0]?.parent.user.uniqueId },
      { key: "parentName", header: "Parent Name", value: (s) => (s.parentLinks[0] ? name(s.parentLinks[0].parent.user) : "") },
      { key: "parentPhone", header: "Parent Phone", value: (s) => s.parentLinks[0]?.parent.user.phone },
      { key: "relation", header: "Relation", value: (s) => s.parentLinks[0]?.relation },
      { key: "bloodGroup", header: "Blood Group", value: (s) => s.bloodGroup },
      { key: "status", header: "Status", value: (s) => s.status },
      { key: "admissionDate", header: "Admission Date", value: (s) => s.admissionDate },
    ];
    audit(req, tenantId, "Student", students.length);
    await sendExport(res, { name: "students", format: parseFormat(q.format), columns, data: students });
  })
);

// ── Teachers ─────────────────────────────────────
router.get(
  "/teachers",
  asyncHandler(async (req: Request, res: Response) => {
    const tenantId = tenantOf(req);
    const teachers = await prisma.teacher.findMany({
      where: { tenantId },
      include: {
        user: { select: { uniqueId: true, firstName: true, lastName: true, email: true, phone: true, gender: true, isActive: true } },
        assignedClass: { select: { name: true } },
        assignedSection: { select: { name: true } },
      },
      orderBy: { createdAt: "asc" },
      take: MAX_ROWS,
    });
    type Row = (typeof teachers)[number];
    const columns: ExportColumn<Row>[] = [
      { key: "teacherId", header: "Teacher ID", value: (t) => t.user.uniqueId },
      { key: "name", header: "Name", value: (t) => name(t.user) },
      { key: "phone", header: "Phone", value: (t) => t.user.phone },
      { key: "email", header: "Email", value: (t) => t.user.email },
      { key: "gender", header: "Gender", value: (t) => t.user.gender },
      { key: "specialization", header: "Specialization", value: (t) => t.specialization },
      { key: "qualifications", header: "Qualifications", value: (t) => t.qualifications },
      { key: "experience", header: "Experience (years)", value: (t) => t.experience },
      { key: "joiningDate", header: "Joining Date", value: (t) => t.joiningDate },
      { key: "classTeacherOf", header: "Class Teacher Of", value: (t) => [t.assignedClass?.name, t.assignedSection?.name].filter(Boolean).join(" - ") },
      { key: "status", header: "Status", value: (t) => t.status },
      { key: "active", header: "Active", value: (t) => (t.user.isActive ? "Yes" : "No") },
    ];
    audit(req, tenantId, "Teacher", teachers.length);
    await sendExport(res, { name: "teachers", format: parseFormat(req.query.format), columns, data: teachers });
  })
);

// ── Parents ──────────────────────────────────────
router.get(
  "/parents",
  asyncHandler(async (req: Request, res: Response) => {
    const tenantId = tenantOf(req);
    const q = req.query as z.infer<typeof baseQuery>;
    const parents = await prisma.parent.findMany({
      // The screen's class filter applies to the file too: parents with a child in that class (or section).
      where: {
        tenantId,
        ...(q.classId || q.sectionId
          ? { children: { some: { isDeleted: false, student: { ...(q.classId ? { classId: q.classId } : {}), ...(q.sectionId ? { sectionId: q.sectionId } : {}) } } } }
          : {}),
      },
      include: {
        user: { select: { uniqueId: true, firstName: true, lastName: true, email: true, phone: true, isActive: true } },
        children: {
          where: { isDeleted: false },
          include: { student: { include: { user: { select: { uniqueId: true, firstName: true, lastName: true } }, class: { select: { name: true } } } } },
        },
      },
      orderBy: { createdAt: "asc" },
      take: MAX_ROWS,
    });
    type Row = (typeof parents)[number];
    const columns: ExportColumn<Row>[] = [
      { key: "parentId", header: "Parent ID", value: (p) => p.user.uniqueId },
      { key: "name", header: "Name", value: (p) => name(p.user) },
      { key: "phone", header: "Phone", value: (p) => p.user.phone },
      { key: "email", header: "Email", value: (p) => p.user.email },
      { key: "occupation", header: "Occupation", value: (p) => p.occupation },
      { key: "children", header: "Children", value: (p) => p.children.map((c) => `${name(c.student.user)} (${c.student.user.uniqueId}, ${c.student.class.name})`).join("; ") },
      { key: "active", header: "Active", value: (p) => (p.user.isActive ? "Yes" : "No") },
    ];
    audit(req, tenantId, "Parent", parents.length);
    await sendExport(res, { name: "parents", format: parseFormat(req.query.format), columns, data: parents });
  })
);

// ── Attendance ───────────────────────────────────
router.get(
  "/attendance",
  asyncHandler(async (req: Request, res: Response) => {
    const tenantId = tenantOf(req);
    const q = req.query as z.infer<typeof baseQuery>;
    const records = await prisma.attendance.findMany({
      where: {
        tenantId,
        date: dayRange(q.from, q.to),
        ...(q.classId ? { classId: q.classId } : {}),
        ...(q.sectionId ? { sectionId: q.sectionId } : {}),
        ...(q.status ? { status: q.status.toUpperCase() as Prisma.EnumAttendanceStatusFilter["equals"] } : {}),
      },
      include: {
        student: { select: { rollNumber: true, user: { select: { uniqueId: true, firstName: true, lastName: true } } } },
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
      orderBy: [{ date: "desc" }, { classId: "asc" }],
      take: MAX_ROWS,
    });
    type Row = (typeof records)[number];
    const columns: ExportColumn<Row>[] = [
      { key: "date", header: "Date", value: (r) => r.date },
      { key: "studentId", header: "Student ID", value: (r) => r.student.user.uniqueId },
      { key: "rollNumber", header: "Roll No", value: (r) => r.student.rollNumber },
      { key: "name", header: "Name", value: (r) => name(r.student.user) },
      { key: "class", header: "Class", value: (r) => r.class.name },
      { key: "section", header: "Section", value: (r) => r.section.name },
      { key: "status", header: "Status", value: (r) => r.status },
      { key: "period", header: "Period", value: (r) => r.periodNumber || "" },
      { key: "remarks", header: "Remarks", value: (r) => r.remarks },
    ];
    audit(req, tenantId, "Attendance", records.length);
    await sendExport(res, { name: "attendance", format: parseFormat(q.format), columns, data: records });
  })
);

// ── Fee records ──────────────────────────────────
const FEE_STATUS_LABEL: Record<string, string> = { UNPAID: "Unpaid", PARTIAL: "Partly paid", OVERDUE: "Overdue", PAID: "Paid", WAIVED: "Waived" };
const feeExport = asyncHandler(async (req: Request, res: Response) => {
  const tenantId = tenantOf(req);
  const q = req.query as z.infer<typeof baseQuery>;
  const records = await prisma.feeRecord.findMany({
    where: {
      tenantId,
      isDeleted: false,
      ...(q.status ? { status: q.status.toUpperCase() as Prisma.EnumFeeStatusFilter["equals"] } : {}),
      ...(q.classId ? { student: { classId: q.classId } } : {}),
      ...(q.from || q.to ? { dueDate: dayRange(q.from, q.to) } : {}),
    },
    include: {
      feeStructure: { select: { name: true, feeType: true, frequency: true } },
      student: { select: { rollNumber: true, user: { select: { uniqueId: true, firstName: true, lastName: true } }, class: { select: { name: true } }, section: { select: { name: true } } } },
    },
    orderBy: { dueDate: "desc" },
    take: MAX_ROWS,
  });
  type Row = (typeof records)[number];
  const columns: ExportColumn<Row>[] = [
    { key: "studentId", header: "Student ID", value: (r) => r.student.user.uniqueId },
    { key: "name", header: "Name", value: (r) => name(r.student.user) },
    { key: "class", header: "Class", value: (r) => r.student.class.name },
    { key: "section", header: "Section", value: (r) => r.student.section.name },
    { key: "fee", header: "Fee", value: (r) => r.feeStructure.name },
    { key: "period", header: "Period", value: (r) => (r.period === "ONE_TIME" ? "One time" : r.period ?? "") },
    { key: "feeType", header: "Type", value: (r) => r.feeStructure.feeType },
    { key: "amount", header: "Amount (PKR)", value: (r) => r.amount },
    { key: "discount", header: "Discount", value: (r) => r.discountAmount ?? 0 },
    { key: "fine", header: "Fine", value: (r) => r.fineAmount ?? 0 },
    { key: "finalAmount", header: "Payable", value: (r) => r.finalAmount },
    { key: "paid", header: "Paid", value: (r) => r.paidAmount },
    { key: "balance", header: "Balance", value: (r) => r.balance },
    { key: "status", header: "Status", value: (r) => FEE_STATUS_LABEL[r.status] ?? r.status },
    { key: "dueDate", header: "Due Date", value: (r) => r.dueDate },
    // The payment time is an instant: show the school's calendar day, not the UTC day (which is a day early).
    { key: "paidDate", header: "Paid Date", value: (r) => (r.paidDate ? pkDateKey(r.paidDate) : "") },
    { key: "method", header: "Payment Method", value: (r) => (r.paymentMethod ? METHOD_LABEL[r.paymentMethod] ?? r.paymentMethod : "") },
    { key: "receipt", header: "Receipt No", value: (r) => r.receiptNumber },
  ];
  audit(req, tenantId, "FeeRecord", records.length);
  await sendExport(res, { name: "fee_records", format: parseFormat(q.format), columns, data: records });
});
router.get("/fee", feeExport);
router.get("/fees", feeExport);

// ── Results ──────────────────────────────────────
router.get(
  "/results",
  asyncHandler(async (req: Request, res: Response) => {
    const tenantId = tenantOf(req);
    const q = req.query as z.infer<typeof baseQuery>;
    const results = await prisma.result.findMany({
      where: {
        tenantId,
        ...(q.classId ? { classId: q.classId } : {}),
        ...(q.sectionId ? { sectionId: q.sectionId } : {}),
        ...(q.academicYear ? { academicYear: q.academicYear } : {}),
        ...(q.term ? { term: q.term.toUpperCase() as Prisma.EnumResultTermFilter["equals"] } : {}),
      },
      include: {
        student: { select: { rollNumber: true, user: { select: { uniqueId: true, firstName: true, lastName: true } } } },
        class: { select: { name: true } },
        section: { select: { name: true } },
      },
      orderBy: [{ classId: "asc" }, { rank: "asc" }],
      take: MAX_ROWS,
    });
    type Row = (typeof results)[number];
    const columns: ExportColumn<Row>[] = [
      { key: "studentId", header: "Student ID", value: (r) => r.student.user.uniqueId },
      { key: "rollNumber", header: "Roll No", value: (r) => r.student.rollNumber },
      { key: "name", header: "Name", value: (r) => name(r.student.user) },
      { key: "class", header: "Class", value: (r) => r.class.name },
      { key: "section", header: "Section", value: (r) => r.section.name },
      { key: "academicYear", header: "Academic Year", value: (r) => r.academicYear },
      { key: "term", header: "Term", value: (r) => r.term },
      { key: "total", header: "Total Marks", value: (r) => r.totalMarks },
      { key: "obtained", header: "Obtained", value: (r) => r.obtainedMarks },
      { key: "percentage", header: "Percentage", value: (r) => Math.round(r.percentage * 100) / 100 },
      { key: "grade", header: "Grade", value: (r) => r.grade },
      { key: "rank", header: "Position", value: (r) => r.rank },
      { key: "status", header: "Result", value: (r) => r.status },
      { key: "published", header: "Published", value: (r) => (r.isPublished ? "Yes" : "No") },
    ];
    audit(req, tenantId, "Result", results.length);
    await sendExport(res, { name: "results", format: parseFormat(q.format), columns, data: results });
  })
);

export default router;
