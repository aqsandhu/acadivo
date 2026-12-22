/**
 * @file src/modules/homework/homework.validator.ts
 * @description Zod validators for homework endpoints.
 */

import { z } from "zod";
import { isHttpUrl } from "../../utils/safeUrl";

const uuid = z.string().uuid();

export const attachmentSchema = z.object({
  url: z
    .string()
    .url()
    .max(2048)
    .refine((u) => /^https?:\/\//i.test(u), "Attachment URL must be http(s) (use /api/v1/upload first)")
    .refine(isHttpUrl, "Attachment URL must be a plain http(s) link"),
  name: z.string().trim().max(255).optional(),
  mimeType: z.string().trim().max(120).optional(),
  size: z.number().int().nonnegative().optional(),
});

const deadline = z.string().refine((v) => !isNaN(Date.parse(v)), "Invalid deadline (ISO date-time)");

export const createHomeworkSchema = z.object({
  classId: uuid,
  sectionId: uuid,
  subjectId: uuid,
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(1).max(10000),
  attachments: z.array(attachmentSchema).max(10).optional(),
  dueDate: deadline,
  maxMarks: z.number().int().positive().max(1000).nullable().optional(),
});

export const updateHomeworkSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().min(1).max(10000).optional(),
    attachments: z.array(attachmentSchema).max(10).optional(),
    dueDate: deadline.optional(),
    maxMarks: z.number().int().positive().max(1000).nullable().optional(),
    status: z.enum(["ACTIVE", "CLOSED"]).optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const submitHomeworkSchema = z
  .object({
    submissionText: z.string().trim().max(20000).optional(),
    attachments: z.array(attachmentSchema).max(10).optional(),
  })
  .refine((b) => (b.submissionText && b.submissionText.length > 0) || (b.attachments && b.attachments.length > 0), {
    message: "Write an answer or attach at least one file",
  });

export const gradeSchema = z.object({
  marks: z.number().min(0).max(1000).int().nullable().optional(),
  feedback: z.string().trim().max(2000).nullable().optional(),
});

export const legacyGradeSchema = gradeSchema.extend({
  submissionId: uuid.optional(),
  studentId: uuid.optional(),
}).refine((b) => b.submissionId || b.studentId, { message: "submissionId or studentId is required" });

export const listQuery = z.object({
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  subjectId: uuid.optional(),
  studentId: uuid.optional(),
  status: z.enum(["upcoming", "past", "all"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tenantId: uuid.optional(),
});

export const studentListQuery = z.object({
  status: z.enum(["upcoming", "past", "all"]).default("all"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  tenantId: uuid.optional(),
});

export const idParam = z.object({ id: uuid });
export const studentIdParam = z.object({ studentId: uuid });
export const submissionIdParam = z.object({ submissionId: uuid });
