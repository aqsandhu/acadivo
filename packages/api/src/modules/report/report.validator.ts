// ─────────────────────────────────────────────
// Report system validators (Zod)
// ─────────────────────────────────────────────

import { z } from "zod";
import { paginationQuery, uuid } from "../communication/communication.validator";

export const reportType = z.enum(["PROGRESS", "ATTENDANCE", "BEHAVIOR", "COMPREHENSIVE"]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

export const createRequest = z.object({
  studentId: uuid,
  teacherId: uuid,
  reportType: reportType.default("PROGRESS"),
  note: z.string().trim().max(1000).optional(),
});

export const listRequests = paginationQuery.extend({
  status: z.enum(["PENDING", "COMPLETED", "REJECTED"]).optional(),
  studentId: uuid.optional(),
});

const reportContent = {
  behaviourRating: z.number().int().min(1).max(5),
  behaviourLabel: z.string().trim().max(60).optional(),
  remarks: z.string().trim().min(3, "Please write your remarks").max(4000),
  strengths: z.string().trim().max(2000).optional(),
  improvements: z.string().trim().max(2000).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  academicYear: z.string().trim().max(20).optional(),
  term: z.enum(["FIRST", "SECOND", "THIRD", "FINAL"]).optional(),
  subjectRemarks: z.record(uuid, z.string().trim().max(200)).optional(),
};

const rangeOk = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;

export const completeRequest = z.object(reportContent).refine(rangeOk, { message: "from must be before to", path: ["from"] });

export const teacherReport = z
  .object({ studentId: uuid, reportType: reportType.default("PROGRESS"), ...reportContent })
  .refine(rangeOk, { message: "from must be before to", path: ["from"] });

export const rejectRequest = z.object({ reason: z.string().trim().min(3).max(1000) });

export const summaryQuery = z
  .object({ from: isoDate.optional(), to: isoDate.optional(), academicYear: z.string().max(20).optional() })
  .refine(rangeOk, { message: "from must be before to", path: ["from"] });

export const idParam = z.object({ id: uuid });
export const studentParam = z.object({ studentId: uuid });
