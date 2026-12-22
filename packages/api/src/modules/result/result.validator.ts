/**
 * @file src/modules/result/result.validator.ts
 * @description Zod validators for results and grading schemes.
 */

import { z } from "zod";
import { gradeBandSchema } from "../academic-common/grading";

const uuid = z.string().uuid();
const year = z.string().regex(/^\d{4}(-\d{4})?$/, "Use e.g. 2026-2027");
export const term = z.enum(["FIRST", "SECOND", "THIRD", "FINAL"]);

export const termScopeSchema = z.object({
  classId: uuid,
  sectionId: uuid.optional(),
  academicYear: year,
  term,
  tenantId: uuid.optional(),
});

export const listQuery = z.object({
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  academicYear: year.optional(),
  term: term.optional(),
  status: z.enum(["PASS", "FAIL", "PROMOTED", "ABSENT", "INCOMPLETE"]).optional(),
  isPublished: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  studentId: uuid.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  tenantId: uuid.optional(),
});

export const studentQuery = z.object({ academicYear: year.optional(), term: term.optional(), tenantId: uuid.optional() });
export const rankingsQuery = z.object({ academicYear: year, term, sectionId: uuid.optional(), tenantId: uuid.optional() });
export const analyticsQuery = z.object({ academicYear: year.optional(), term: term.optional(), classId: uuid.optional(), tenantId: uuid.optional() });

export const remarksSchema = z
  .object({
    teacherRemarks: z.string().trim().max(1000).nullable().optional(),
    principalRemarks: z.string().trim().max(1000).nullable().optional(),
  })
  .refine((b) => b.teacherRemarks !== undefined || b.principalRemarks !== undefined, { message: "Nothing to update" });

export const createSchemeSchema = z.object({
  name: z.string().trim().min(2).max(100),
  academicYear: year,
  grades: z.array(gradeBandSchema).min(2).max(20),
  passPercentage: z.number().min(0).max(100).optional(),
  requirePassInEachSubject: z.boolean().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isDefault: z.boolean().optional(),
});

export const updateSchemeSchema = z
  .object({
    name: z.string().trim().min(2).max(100).optional(),
    academicYear: year.optional(),
    grades: z.array(gradeBandSchema).min(2).max(20).optional(),
    passPercentage: z.number().min(0).max(100).optional(),
    requirePassInEachSubject: z.boolean().optional(),
    description: z.string().trim().max(500).nullable().optional(),
    isDefault: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const activeSchemeQuery = z.object({ academicYear: year.optional(), tenantId: uuid.optional() });
export const idParam = z.object({ id: uuid });
export const studentIdParam = z.object({ studentId: uuid });
export const classIdParam = z.object({ classId: uuid });
