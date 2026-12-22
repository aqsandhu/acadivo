/**
 * @file src/modules/principal/principal.validator.ts
 * @description Zod schemas for the principal endpoints.
 */

import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";

const uuid = z.string().uuid();
const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const dateStr = z.coerce.date();

export const idParam = z.object({ id: uuid });

// ── Directory ──

export const directoryQuery = z.object({
  page,
  limit,
  search: z.string().trim().max(100).optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
});

// ── Audience (individual or collective) ──

export const audienceSchema = z
  .object({
    /** Everyone in the school (administration, teachers, students, parents). */
    wholeSchool: z.boolean().default(false),
    /** Whole groups, e.g. ["TEACHER"] or ["STUDENT","PARENT"]. Combined with classIds/sectionIds to narrow. */
    roles: z.array(z.enum(["ADMIN", "TEACHER", "STUDENT", "PARENT"])).max(4).default([]),
    classIds: z.array(uuid).max(200).default([]),
    sectionIds: z.array(uuid).max(500).default([]),
    /** Specific people (pick a person). */
    userIds: z.array(uuid).max(5000).default([]),
    /** Also reach the parents of every student selected. */
    includeParents: z.boolean().default(false),
  })
  .refine((a) => a.wholeSchool || a.roles.length || a.classIds.length || a.sectionIds.length || a.userIds.length, {
    message: "Choose who should receive it: whole school, roles, classes, sections or people",
  });

export type Audience = z.infer<typeof audienceSchema>;

export const sendNotificationSchema = z.object({
  title: trimmed(2, 200),
  body: trimmed(1, 2000),
  type: z.enum(["ANNOUNCEMENT", "FEE_DUE", "ATTENDANCE_ALERT", "HOMEWORK", "RESULT", "TIMETABLE_CHANGE"]).default("ANNOUNCEMENT"),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  channels: z.array(z.enum(["IN_APP", "PUSH", "SMS", "EMAIL"])).min(1).default(["IN_APP", "PUSH"]),
  audience: audienceSchema,
  data: z.record(z.string(), z.unknown()).optional(),
});

export const audiencePreviewSchema = z.object({ audience: audienceSchema });

export const historyQuery = z.object({ page, limit });

// ── Messages ──

const attachment = z.object({
  url: z.string().url().max(1000).refine(isHttpUrl, HTTP_URL_MESSAGE),
  name: trimmed(1, 200),
  mimeType: z.string().max(100).optional(),
  size: z.number().int().min(0).optional(),
});

export const sendMessageSchema = z
  .object({
    receiverId: uuid,
    content: z.string().trim().max(5000).default(""),
    attachments: z.array(attachment).max(10).optional(),
  })
  .refine((m) => m.content.length > 0 || (m.attachments?.length ?? 0) > 0, { message: "Message is empty", path: ["content"] });

export const bulkMessageSchema = z.object({
  content: trimmed(1, 5000),
  attachments: z.array(attachment).max(10).optional(),
  audience: audienceSchema,
});

export const conversationsQuery = z.object({ page, limit, search: z.string().trim().max(100).optional() });

// ── Notices ──

export const createNoticeSchema = z
  .object({
    title: trimmed(2, 200),
    content: trimmed(1, 10000),
    category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).default("GENERAL"),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
    targetAudience: z.enum(["ALL", "TEACHERS", "STUDENTS", "PARENTS", "ADMIN", "CLASS"]).default("ALL"),
    targetClassId: uuid.nullable().optional(),
    targetSectionId: uuid.nullable().optional(),
    isPinned: z.boolean().default(false),
    expiresAt: dateStr.nullable().optional(),
    attachments: z.array(attachment).max(10).optional(),
    notify: z.boolean().default(true),
  })
  .refine((n) => n.targetAudience !== "CLASS" || !!n.targetClassId, { message: "targetClassId is required for a class notice", path: ["targetClassId"] });

export const updateNoticeSchema = z
  .object({
    title: trimmed(2, 200),
    content: trimmed(1, 10000),
    category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]),
    isPinned: z.boolean(),
    expiresAt: dateStr.nullable(),
    attachments: z.array(attachment).max(10),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const pinSchema = z.object({ isPinned: z.boolean() });

const bool = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

export const noticesQuery = z.object({
  page,
  limit,
  search: z.string().trim().max(100).optional(),
  category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).optional(),
  pinned: bool.optional(),
  archived: bool.optional(),
});

// ── Reports ──

export const rangeQuery = z
  .object({
    from: dateStr.optional(),
    to: dateStr.optional(),
    classId: uuid.optional(),
    sectionId: uuid.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "from must be before to", path: ["from"] });

export const academicQuery = z.object({
  academicYear: z.string().trim().regex(/^\d{4}(-\d{4})?$/, "e.g. 2026-2027").optional(),
  term: z.enum(["FIRST", "SECOND", "THIRD", "FINAL"]).optional(),
  classId: uuid.optional(),
});

export const defaultersQuery = z.object({
  page,
  limit,
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  minBalance: z.coerce.number().min(0).optional(),
  search: z.string().trim().max(100).optional(),
});

export const remindDefaultersSchema = z.object({
  /** Specific students; omit to remind every defaulter (optionally within a class). */
  studentIds: z.array(uuid).max(5000).optional(),
  classId: uuid.optional(),
  message: trimmed(2, 1000).optional(),
  channels: z.array(z.enum(["IN_APP", "PUSH", "SMS"])).min(1).default(["IN_APP", "PUSH"]),
});

export const reportRequestsQuery = z.object({
  page,
  limit,
  status: z.enum(["PENDING", "COMPLETED", "REJECTED"]).optional(),
});
