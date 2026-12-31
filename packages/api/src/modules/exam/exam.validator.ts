/**
 * @file src/modules/exam/exam.validator.ts
 * @description Zod validators for exam endpoints.
 */

import { z } from "zod";

const uuid = z.string().uuid();
const dateStr = z.string().refine((v) => !isNaN(Date.parse(v)), "Invalid date");
const year = z.string().regex(/^\d{4}(-\d{4})?$/, "Use e.g. 2026-2027");
export const examType = z.enum(["QUIZ", "MIDTERM", "FINAL", "ASSIGNMENT", "PROJECT", "PRACTICAL", "ORAL"]);
export const examStatus = z.enum(["SCHEDULED", "ONGOING", "COMPLETED", "CANCELLED"]);
export const term = z.enum(["FIRST", "SECOND", "THIRD", "FINAL"]);

export const createExamSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    type: examType,
    term: term.nullable().optional(),
    classId: uuid,
    subjectId: uuid.nullable().optional(),
    startDate: dateStr,
    endDate: dateStr.nullable().optional(),
    maxMarks: z.number().int().positive().max(1000),
    passingMarks: z.number().int().min(0).max(1000).optional(),
    weightage: z.number().min(0).max(100).nullable().optional(),
    academicYear: year.optional(),
  })
  .refine((b) => b.passingMarks === undefined || b.passingMarks <= b.maxMarks, { message: "Passing marks cannot be more than the total marks", path: ["passingMarks"] });

export const updateExamSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    type: examType.optional(),
    term: term.nullable().optional(),
    classId: uuid.optional(),
    subjectId: uuid.nullable().optional(),
    startDate: dateStr.optional(),
    endDate: dateStr.nullable().optional(),
    maxMarks: z.number().int().positive().max(1000).optional(),
    passingMarks: z.number().int().min(0).max(1000).optional(),
    weightage: z.number().min(0).max(100).nullable().optional(),
    academicYear: year.optional(),
    status: examStatus.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const statusSchema = z.object({ status: examStatus });

export const listQuery = z.object({
  classId: uuid.optional(),
  subjectId: uuid.optional(),
  academicYear: year.optional(),
  term: term.optional(),
  type: examType.optional(),
  status: examStatus.optional(),
  studentId: uuid.optional(),
  upcoming: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tenantId: uuid.optional(),
});

export const marksSheetQuery = z.object({ sectionId: uuid, subjectId: uuid.optional(), tenantId: uuid.optional() });
export const idParam = z.object({ id: uuid });
