/**
 * @file src/modules/live-class/live-class.validator.ts
 * @description Zod validators for /api/v1/live-classes.
 */
import { z } from "zod";
import { isSafeMeetingUrl } from "./meeting";

const uuid = z.string().uuid();
const instant = z.string().max(40).refine((v) => !isNaN(Date.parse(v)), "Invalid date-time (ISO 8601)");
const httpsUrl = z.string().trim().max(1000).refine(isSafeMeetingUrl, "Must be an https link");

export const idParam = z.object({ id: uuid });

export const createSchema = z
  .object({
    classId: uuid,
    sectionId: uuid,
    subjectId: uuid,
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(5000).nullable().optional(),
    startAt: instant,
    endAt: instant,
    provider: z.enum(["JITSI", "EXTERNAL"]).optional(),
    externalUrl: httpsUrl.nullable().optional(),
    repeatWeeks: z.coerce.number().int().min(1).max(26).optional(),
  })
  .strict()
  .refine((v) => v.provider !== "EXTERNAL" || !!v.externalUrl, { message: "externalUrl is required for an external meeting", path: ["externalUrl"] });

export const updateSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(5000).nullable().optional(),
    startAt: instant.optional(),
    endAt: instant.optional(),
    provider: z.enum(["JITSI", "EXTERNAL"]).optional(),
    externalUrl: httpsUrl.nullable().optional(),
    recordingUrl: httpsUrl.nullable().optional(),
    applyToSeries: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).some((k) => k !== "applyToSeries"), "Nothing to update");

export const cancelSchema = z.object({ reason: z.string().trim().max(500).nullable().optional(), applyToSeries: z.boolean().optional() }).strict();

export const joinSchema = z.object({ studentId: uuid.optional() }).strict();

export const attendanceSchema = z
  .object({ entries: z.array(z.object({ studentId: uuid, status: z.enum(["PRESENT", "LATE", "ABSENT", "EXCUSED"]) })).min(1).max(500) })
  .strict();

export const listQuery = z
  .object({
    page: z.coerce.number().int().min(1).optional(),
    limit: z.coerce.number().int().min(1).max(100).optional(),
    from: instant.optional(),
    to: instant.optional(),
    when: z.enum(["upcoming", "past", "today", "all"]).optional(),
    status: z.enum(["SCHEDULED", "LIVE", "ENDED", "CANCELLED"]).optional(),
    classId: uuid.optional(),
    sectionId: uuid.optional(),
    subjectId: uuid.optional(),
    teacherId: uuid.optional(),
    studentId: uuid.optional(),
    tenantId: uuid.optional(),
  });

export const overviewQuery = z.object({ from: instant.optional(), to: instant.optional(), tenantId: uuid.optional() });
