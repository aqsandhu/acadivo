/**
 * @file src/modules/alumni/alumni.validator.ts
 * @description Zod validators for the alumni network endpoints.
 */
import { z } from "zod";
import { schoolDayBounds } from "../academic-common/dates";

const uuid = z.string().uuid();
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const text = (max: number) => z.string().trim().max(max).nullable().optional();
const year = z.coerce.number().int().min(1950).max(2100);
const dateStr = z.string().refine((v) => !isNaN(Date.parse(v)), "Invalid date");

/** https only, no credentials, plain host — never javascript:, data:, http: … */
function httpsUrl(v: string, hostSuffix?: string): boolean {
  try {
    const u = new URL(v);
    if (u.protocol !== "https:" || u.username || u.password) return false;
    if (hostSuffix && !(u.hostname === hostSuffix || u.hostname.endsWith(`.${hostSuffix}`))) return false;
    return true;
  } catch {
    return false;
  }
}

export const idParam = z.object({ id: uuid });

export const graduateBody = z.object({
  studentIds: z.array(uuid).min(1).max(500),
  batchYear: year,
  reason: z.enum(["GRADUATED", "LEFT"]).default("GRADUATED"),
  sendSms: z.boolean().optional(),
  tenantId: uuid.optional(),
});

export const profileUpdate = z
  .object({
    currentCity: text(80),
    occupation: text(120),
    organization: text(160),
    university: text(160),
    linkedinUrl: z
      .string()
      .trim()
      .max(300)
      .refine((v) => httpsUrl(v, "linkedin.com"), "LinkedIn link must start with https:// and be on linkedin.com")
      .nullable()
      .optional(),
    bio: text(1000),
    showInDirectory: z.boolean().optional(),
    showCity: z.boolean().optional(),
    showOccupation: z.boolean().optional(),
    showOrganization: z.boolean().optional(),
    showUniversity: z.boolean().optional(),
    showLinkedin: z.boolean().optional(),
    mentorshipOptIn: z.boolean().optional(),
    mentorshipTopics: text(300),
  })
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const directoryQuery = z.object({
  page,
  limit,
  batch: year.optional(),
  city: z.string().trim().max(80).optional(),
  profession: z.string().trim().max(120).optional(),
  q: z.string().trim().max(100).optional(),
  tenantId: uuid.optional(),
});

export const memberQuery = z.object({ page, limit, batch: year.optional(), q: z.string().trim().max(100).optional(), tenantId: uuid.optional() });
export const tenantQuery = z.object({ tenantId: uuid.optional() });

const kind = z.enum(["EVENT", "NEWS", "JOB", "INTERNSHIP"]);
const postBase = z.object({
  kind,
  title: z.string().trim().min(3).max(160),
  // Named `content` (not `body`): validate() treats a schema with a `body` key as a { body, query, params } wrapper.
  content: z.string().trim().min(1).max(5000),
  eventAt: dateStr.nullable().optional(),
  location: text(200),
  company: text(160),
  applyUrl: z.string().trim().max(500).refine((v) => httpsUrl(v), "Link must start with https://").nullable().optional(),
  tenantId: uuid.optional(),
});
export const postCreate = postBase
  .refine((v) => v.kind !== "EVENT" || !!v.eventAt, { message: "An event needs a date and time", path: ["eventAt"] })
  // A new event in the past is a typing slip (wrong year): alumni would be invited to something already over.
  // Earlier today is still allowed (a note about an event that is running).
  .refine((v) => v.kind !== "EVENT" || !v.eventAt || Date.parse(v.eventAt) >= schoolDayBounds().start.getTime(), { message: "The event date is in the past", path: ["eventAt"] });
export const postUpdate = postBase.omit({ kind: true }).partial().refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const postQuery = z.object({
  page,
  limit,
  kind: kind.optional(),
  status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(),
  mine: z.enum(["true", "false"]).optional(),
  tenantId: uuid.optional(),
});

export const moderateBody = z.object({ decision: z.enum(["APPROVED", "REJECTED"]), note: text(300) });
export const commentBody = z.object({ content: z.string().trim().min(1).max(1000) });
export const rsvpBody = z.object({ status: z.enum(["GOING", "MAYBE", "NOT_GOING"]) });

export const mentorQuery = z.object({ page, limit, q: z.string().trim().max(100).optional(), tenantId: uuid.optional() });
export const mentorshipCreate = z.object({ mentorId: uuid, topic: z.string().trim().min(3).max(160), message: z.string().trim().min(10).max(1500) });
export const mentorshipQuery = z.object({
  page,
  limit,
  status: z.enum(["PENDING_ADMIN", "PENDING_MENTOR", "ACCEPTED", "DECLINED", "REJECTED", "CANCELLED"]).optional(),
  tenantId: uuid.optional(),
});
export const mentorshipDecide = z.object({ decision: z.enum(["APPROVE", "REJECT"]), note: text(300) });
export const mentorshipRespond = z.object({ accept: z.boolean(), reply: text(1000) });
