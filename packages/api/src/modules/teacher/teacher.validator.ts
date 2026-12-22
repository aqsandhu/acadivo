// ─────────────────────────────────────────────
// Teacher validators (Zod)
// ─────────────────────────────────────────────

import { z } from "zod";
import { paginationQuery, uuid } from "../communication/communication.validator";

export const classStudentsQuery = paginationQuery.extend({
  sectionId: uuid.optional(),
  search: z.string().trim().max(100).optional(),
});

export const classParam = z.object({ classId: uuid });
export const studentParam = z.object({ studentId: uuid });

/** Teacher → own students and/or their parents, individually or collectively. */
export const notifySchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    body: z.string().trim().min(1).max(2000),
    priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).optional(),
    audience: z.enum(["STUDENTS", "PARENTS", "BOTH"]).optional(),
    classId: uuid.optional(),
    sectionId: uuid.optional(),
    studentIds: z.array(uuid).min(1).max(500).optional(),
    includeParents: z.boolean().optional(),
    userIds: z.array(uuid).min(1).max(1000).optional(),
  })
  .refine((v) => !!v.audience || !!v.studentIds || !!v.userIds, {
    message: "Choose an audience (STUDENTS, PARENTS, BOTH), studentIds or userIds",
    path: ["audience"],
  })
  .refine((v) => !v.sectionId || !!v.classId, { message: "sectionId requires classId", path: ["sectionId"] });

export const gradingQuery = paginationQuery.extend({ classId: uuid.optional() });
