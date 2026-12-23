// ─────────────────────────────────────────────
// Q&A validators (Zod)
// ─────────────────────────────────────────────

import { z } from "zod";
import { attachmentsSchema, paginationQuery, uuid } from "../communication/communication.validator";

export const askQuestion = z.object({
  teacherId: uuid,
  subjectId: uuid.optional(),
  title: z.string().trim().min(3).max(200).optional(),
  content: z.string().trim().min(3, "Please write your question").max(5000),
  attachments: attachmentsSchema.optional(),
});

export const answerQuestion = z.object({
  answer: z.string().trim().min(1, "Answer cannot be empty").max(10000),
  attachments: attachmentsSchema.optional(),
  shareWithClass: z.boolean().optional(),
  /** True when the teacher used the AI draft / refine helper for this answer (shown as a small badge). */
  aiAssisted: z.boolean().optional(),
});

export const shareQuestion = z.object({ shared: z.boolean() });

export const listQuestions = paginationQuery.extend({
  status: z.enum(["OPEN", "ANSWERED", "CLOSED"]).optional(),
  subjectId: uuid.optional(),
  classId: uuid.optional(),
  teacherId: uuid.optional(),
  /** Parents: the child whose questions to list (required for parents, must be their own child). */
  studentId: uuid.optional(),
  search: z.string().trim().max(100).optional(),
});

export const classFeed = paginationQuery.extend({
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  subjectId: uuid.optional(),
  studentId: uuid.optional(),
  search: z.string().trim().max(100).optional(),
});

export const idParam = z.object({ id: uuid });
