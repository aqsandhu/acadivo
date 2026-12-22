/**
 * @file src/modules/attendance/attendance.validator.ts
 * @description Zod validators for attendance endpoints.
 */

import { z } from "zod";
import { DATE_ONLY_REGEX, MONTH_REGEX } from "../academic-common/dates";

export const attendanceStatus = z.enum(["PRESENT", "ABSENT", "LATE", "LEAVE", "HALF_DAY", "EXCUSED"]);
const dateInput = z.string().refine((v) => DATE_ONLY_REGEX.test(v) || !isNaN(Date.parse(v)), "Invalid date (use YYYY-MM-DD)");
const uuid = z.string().uuid();

export const markAttendanceSchema = z.object({
  classId: uuid,
  sectionId: uuid,
  date: dateInput.optional(),
  records: z
    .array(
      z.object({
        studentId: uuid,
        status: attendanceStatus,
        remarks: z.string().trim().max(500).optional(),
      })
    )
    .min(1)
    .max(500),
});

/** Legacy single-student body: { classId, sectionId, studentId, status, date?, remarks? } */
export const markSingleSchema = z
  .object({
    classId: uuid,
    sectionId: uuid,
    date: dateInput.optional(),
    studentId: uuid,
    status: attendanceStatus,
    remarks: z.string().trim().max(500).optional(),
  })
  .transform((b) => ({
    classId: b.classId,
    sectionId: b.sectionId,
    date: b.date,
    records: [{ studentId: b.studentId, status: b.status, remarks: b.remarks }],
  }));

export const updateAttendanceSchema = z
  .object({
    status: attendanceStatus.optional(),
    remarks: z.string().trim().max(500).nullable().optional(),
  })
  .refine((b) => b.status !== undefined || b.remarks !== undefined, { message: "Provide status or remarks" });

export const classSheetQuery = z.object({
  classId: uuid,
  sectionId: uuid,
  date: dateInput.optional(),
});

export const listQuery = z.object({
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  studentId: uuid.optional(),
  date: dateInput.optional(),
  startDate: dateInput.optional(),
  endDate: dateInput.optional(),
  status: attendanceStatus.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  tenantId: uuid.optional(),
});

export const historyQuery = z.object({
  startDate: dateInput.optional(),
  endDate: dateInput.optional(),
  month: z.string().regex(MONTH_REGEX, "Use YYYY-MM").optional(),
  tenantId: uuid.optional(),
});

export const reportQuery = z.object({
  startDate: dateInput.optional(),
  endDate: dateInput.optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  studentId: uuid.optional(),
  tenantId: uuid.optional(),
});

export const monthlyQuery = z.object({
  month: z.string().regex(MONTH_REGEX, "Use YYYY-MM").optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  studentId: uuid.optional(),
  tenantId: uuid.optional(),
});

export const generateMonthlySchema = z.object({
  month: z.string().regex(MONTH_REGEX, "Use YYYY-MM").optional(),
  notify: z.boolean().optional(),
  tenantId: uuid.optional(),
});

export const alertsQuery = z.object({
  isResolved: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  studentId: uuid.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(20),
  tenantId: uuid.optional(),
});

export const runAbsenceCheckSchema = z.object({
  date: dateInput.optional(),
  tenantId: uuid.optional(),
});

export const idParam = z.object({ id: uuid });
export const studentIdParam = z.object({ studentId: uuid });
