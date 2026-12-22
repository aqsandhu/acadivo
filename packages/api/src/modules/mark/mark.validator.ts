/**
 * @file src/modules/mark/mark.validator.ts
 * @description Zod validators for marks endpoints.
 */

import { z } from "zod";

const uuid = z.string().uuid();
const term = z.enum(["FIRST", "SECOND", "THIRD", "FINAL"]);
const year = z.string().regex(/^\d{4}(-\d{4})?$/, "Use e.g. 2026-2027");

export const bulkMarksSchema = z.object({
  examId: uuid,
  subjectId: uuid.optional(),
  sectionId: uuid,
  entries: z
    .array(
      z.object({
        studentId: uuid,
        obtainedMarks: z.number().int().min(0).max(1000).nullable().optional(),
        isAbsent: z.boolean().optional(),
        remarks: z.string().trim().max(500).nullable().optional(),
      })
    )
    .min(1)
    .max(500),
});

export const updateMarkSchema = z
  .object({
    obtainedMarks: z.number().int().min(0).max(1000).optional(),
    isAbsent: z.boolean().optional(),
    remarks: z.string().trim().max(500).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const listQuery = z.object({
  examId: uuid.optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  subjectId: uuid.optional(),
  studentId: uuid.optional(),
  academicYear: year.optional(),
  term: term.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(500).default(50),
  tenantId: uuid.optional(),
});

export const studentQuery = z.object({ academicYear: year.optional(), term: term.optional(), tenantId: uuid.optional() });
export const recalcSchema = z.object({ academicYear: year.optional(), examId: uuid.optional(), tenantId: uuid.optional() });
export const idParam = z.object({ id: uuid });
export const studentIdParam = z.object({ studentId: uuid });
