/**
 * @file src/modules/ptm/ptm.validator.ts
 * @description Zod validators for /api/v1/ptm (parent-teacher meetings).
 */
import { z } from "zod";
import { isSafeMeetingUrl } from "../live-class/meeting";

const uuid = z.string().uuid();
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD");
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Expected HH:mm (24h)");
const instant = z.string().max(40).refine((v) => !isNaN(Date.parse(v)), "Invalid date-time (ISO 8601)");
const bool = z.union([z.boolean(), z.enum(["true", "false"]).transform((v) => v === "true")]);

export const idParam = z.object({ id: uuid });

export const createEventSchema = z
  .object({
    title: z.string().trim().min(2).max(200),
    description: z.string().trim().max(2000).nullable().optional(),
    date: dateKey,
    startTime: hhmm,
    endTime: hhmm,
    slotMinutes: z.coerce.number().int().min(5).max(120),
    breakMinutes: z.coerce.number().int().min(0).max(60).optional(),
    mode: z.enum(["IN_PERSON", "ONLINE"]).optional(),
    location: z.string().trim().max(200).nullable().optional(),
    teacherIds: z.array(uuid).max(500).optional(),
    cancelCutoffHours: z.coerce.number().int().min(0).max(168).optional(),
    notify: z.boolean().optional(),
  })
  .strict();

export const updateEventSchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    cancelCutoffHours: z.coerce.number().int().min(0).max(168).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const reasonSchema = z.object({ reason: z.string().trim().max(500).nullable().optional() }).strict();

export const eventsQuery = z.object({
  when: z.enum(["upcoming", "past", "all"]).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
  tenantId: uuid.optional(),
});

export const createSlotsSchema = z
  .object({
    eventId: uuid.nullable().optional(),
    teacherId: uuid.optional(),
    date: dateKey,
    startTime: hhmm,
    durationMinutes: z.coerce.number().int().min(5).max(120),
    count: z.coerce.number().int().min(1).max(40).optional(),
    gapMinutes: z.coerce.number().int().min(0).max(60).optional(),
    mode: z.enum(["IN_PERSON", "ONLINE"]).optional(),
    location: z.string().trim().max(200).nullable().optional(),
    externalUrl: z.string().trim().max(1000).refine(isSafeMeetingUrl, "Must be an https link").nullable().optional(),
  })
  .strict();

export const slotsQuery = z.object({
  teacherId: uuid.optional(),
  studentId: uuid.optional(),
  eventId: uuid.optional(),
  from: instant.optional(),
  to: instant.optional(),
  available: bool.optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  tenantId: uuid.optional(),
});

export const teachersQuery = z.object({ studentId: uuid, tenantId: uuid.optional() });

export const bookingsQuery = z.object({
  status: z.enum(["BOOKED", "CANCELLED", "COMPLETED", "NO_SHOW"]).optional(),
  date: dateKey.optional(),
  from: instant.optional(),
  to: instant.optional(),
  when: z.enum(["upcoming", "past", "all"]).optional(),
  eventId: uuid.optional(),
  teacherId: uuid.optional(),
  studentId: uuid.optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  tenantId: uuid.optional(),
});

export const createBookingSchema = z.object({ slotId: uuid, studentId: uuid, agenda: z.string().trim().max(1000).nullable().optional() }).strict();

export const rescheduleSchema = z.object({ slotId: uuid, agenda: z.string().trim().max(1000).nullable().optional() }).strict();

export const updateBookingSchema = z
  .object({
    status: z.enum(["COMPLETED", "NO_SHOW"]).optional(),
    teacherNotes: z.string().trim().max(5000).nullable().optional(),
    notesVisibleToParent: z.boolean().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
