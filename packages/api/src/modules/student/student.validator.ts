// ─────────────────────────────────────────────
// Student validators (Zod)
// ─────────────────────────────────────────────

import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";
import { paginationQuery, uuid } from "../communication/communication.validator";

export const updateProfile = z
  .object({
    phone: z
      .string()
      .trim()
      .regex(/^(\+92|0)3\d{9}$/, "Use a Pakistani mobile number like 03001234567 or +923001234567")
      .optional(),
    address: z.string().trim().max(500).optional(),
    city: z.string().trim().max(100).optional(),
    avatar: z.string().url().max(2048).refine(isHttpUrl, HTTP_URL_MESSAGE).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const monthQuery = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/, "Use YYYY-MM").optional() });

export const homeworkQuery = paginationQuery.extend({
  status: z.enum(["all", "pending", "overdue", "submitted", "graded"]).default("all"),
  subjectId: uuid.optional(),
});

export const marksQuery = paginationQuery.extend({
  subjectId: uuid.optional(),
  academicYear: z.string().max(20).optional(),
  examType: z.enum(["QUIZ", "MIDTERM", "FINAL", "ASSIGNMENT", "PROJECT", "PRACTICAL", "ORAL"]).optional(),
});

export const resultsQuery = z.object({ academicYear: z.string().max(20).optional() });
export const feesQuery = z.object({ status: z.enum(["PAID", "UNPAID", "PARTIAL", "WAIVED", "OVERDUE"]).optional() });
export const idParam = z.object({ id: uuid });
