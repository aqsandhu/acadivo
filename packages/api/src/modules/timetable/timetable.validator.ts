/**
 * @file src/modules/timetable/timetable.validator.ts
 * @description Zod validators for timetable endpoints.
 */

import { z } from "zod";

const uuid = z.string().uuid();
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM (24h)");
const year = z.string().regex(/^\d{4}(-\d{4})?$/, "Use e.g. 2026-2027");

const entryShape = {
  classId: uuid,
  sectionId: uuid,
  subjectId: uuid,
  teacherId: uuid,
  dayOfWeek: z.number().int().min(0).max(6),
  periodNumber: z.number().int().min(0).max(20),
  startTime: hhmm,
  endTime: hhmm,
  roomNumber: z.string().trim().max(30).nullable().optional(),
  academicYear: year.optional(),
};

const timeOrder = (b: { startTime?: string; endTime?: string }) => !b.startTime || !b.endTime || b.startTime < b.endTime;

export const scheduleSchema = z.object(entryShape).refine(timeOrder, { message: "The period must end after it starts", path: ["endTime"] });

export const updateScheduleSchema = z
  .object(Object.fromEntries(Object.entries(entryShape).map(([k, v]) => [k, (v as z.ZodTypeAny).optional()])) as any)
  .refine((b: any) => Object.keys(b).length > 0, { message: "Nothing to update" })
  .refine(timeOrder, { message: "The period must end after it starts", path: ["endTime"] });

export const bulkSchema = z.object({
  mode: z.enum(["append", "replace"]).default("append"),
  entries: z.array(scheduleSchema).min(1).max(500),
});

export const checkSchema = z.object({ ...entryShape, excludeId: uuid.optional() });

export const listQuery = z.object({
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  teacherId: uuid.optional(),
  studentId: uuid.optional(),
  dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
  academicYear: year.optional(),
  tenantId: uuid.optional(),
});

export const viewQuery = z.object({
  dayOfWeek: z.coerce.number().int().min(0).max(6).optional(),
  academicYear: year.optional(),
  tenantId: uuid.optional(),
});

export const auditQuery = z.object({ academicYear: year.optional(), tenantId: uuid.optional() });
export const idParam = z.object({ id: uuid });
export const teacherIdParam = z.object({ teacherId: uuid });
export const studentIdParam = z.object({ studentId: uuid });
