// ─────────────────────────────────────────────
// Communication validators (Zod)
// ─────────────────────────────────────────────

import { z } from "zod";

export const uuid = z.string().uuid("Must be a valid id");

/** File reference produced by the upload service. */
export const attachmentSchema = z.object({
  url: z
    .string()
    .min(1)
    .max(2048)
    .refine((v) => /^https:\/\//i.test(v) || /^http:\/\/localhost/i.test(v) || v.startsWith("/"), "Attachment url must be https or a relative path")
    // eslint-disable-next-line no-control-regex
    .refine((v) => !/[\u0000-\u0020\u007f"<>\\`]/.test(v) && !v.startsWith("//"), "Attachment url contains characters that are not allowed"),
  name: z.string().min(1).max(255),
  mimeType: z.string().max(127).optional(),
  size: z.number().int().nonnegative().max(50 * 1024 * 1024).optional(),
});
export const attachmentsSchema = z.array(attachmentSchema).max(10);

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

// ── Messaging ──────────────────────────────────

export const contactsQuery = paginationQuery.extend({
  search: z.string().trim().max(100).optional(),
  role: z.enum(["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"]).optional(),
});

export const conversationsQuery = paginationQuery.extend({
  search: z.string().trim().max(100).optional(),
});

export const startConversation = z.object({ participantId: uuid });

const messageBody = {
  content: z.string().trim().max(5000).default(""),
  attachments: attachmentsSchema.optional(),
  messageType: z.enum(["TEXT", "IMAGE", "FILE", "VOICE", "VIDEO"]).optional(),
  replyToId: uuid.optional(),
};

const hasContent = (v: { content?: string; attachments?: unknown[] }) =>
  (v.content && v.content.length > 0) || (v.attachments && v.attachments.length > 0);

export const sendInConversation = z
  .object(messageBody)
  .refine(hasContent, { message: "Message must have text or at least one attachment", path: ["content"] });

export const sendDirect = z
  .object({ receiverId: uuid, ...messageBody })
  .refine(hasContent, { message: "Message must have text or at least one attachment", path: ["content"] });

export const historyQuery = paginationQuery.extend({
  before: z.coerce.date().optional(),
});

export const idParam = z.object({ id: uuid });

// ── Announcements ──────────────────────────────

const announcementFields = {
  title: z.string().trim().min(3).max(200),
  content: z.string().trim().min(1).max(10000),
  category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  targetAudience: z.enum(["ALL", "TEACHERS", "STUDENTS", "PARENTS", "ADMIN", "CLASS"]).optional(),
  targetClassId: uuid.nullable().optional(),
  targetSectionId: uuid.nullable().optional(),
  isPinned: z.boolean().optional(),
  expiresAt: z.coerce.date().nullable().optional(),
  attachments: attachmentsSchema.optional(),
};

export const createAnnouncement = z
  .object({ ...announcementFields, notify: z.boolean().default(true) })
  .refine((v) => v.targetAudience !== "CLASS" || !!v.targetClassId, {
    message: "targetClassId is required for CLASS announcements",
    path: ["targetClassId"],
  });

export const updateAnnouncement = z
  .object({
    title: announcementFields.title.optional(),
    content: announcementFields.content.optional(),
    category: announcementFields.category,
    priority: announcementFields.priority,
    isPinned: announcementFields.isPinned,
    expiresAt: announcementFields.expiresAt,
    attachments: announcementFields.attachments,
  })
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update" });

export const pinAnnouncement = z.object({ isPinned: z.boolean() });

export const announcementsQuery = paginationQuery.extend({
  archived: z.enum(["true", "false"]).optional(),
  pinned: z.enum(["true", "false"]).optional(),
  search: z.string().trim().max(100).optional(),
  studentId: uuid.optional(),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
  category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).optional(),
});

// ── Broadcast notifications ───────────────────

export const notifySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(2000),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
    userIds: z.array(uuid).min(1).max(1000).optional(),
    roles: z.array(z.enum(["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"])).min(1).optional(),
    classId: uuid.optional(),
    sectionId: uuid.optional(),
    data: z.record(z.string(), z.unknown()).optional(),
  })
  .refine((v) => !!v.userIds || !!v.roles, {
    message: "Provide userIds (individual) or roles (group)",
    path: ["roles"],
  })
  .refine((v) => !v.sectionId || !!v.classId, { message: "sectionId requires classId", path: ["sectionId"] });

export type NotifyInputBody = z.infer<typeof notifySchema>;
