/**
 * @file src/modules/advertisement/advertisement.validator.ts
 * @description Zod schemas for advertisements (admin CRUD + user feed/tracking).
 */

import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";
import { PK_PROVINCES } from "../super-admin/platform.constants";

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const url = z.string().trim().url().max(1000).refine(isHttpUrl, HTTP_URL_MESSAGE);
const role = z.enum(["STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN"]);
const tenantType = z.enum(["SCHOOL", "COLLEGE", "UNIVERSITY", "INSTITUTE", "ACADEMY"]);

export const idParam = z.object({ id: z.string().uuid() });

const targeting = {
  targetRoles: z.array(role).max(5).default([]),
  targetProvinces: z.array(z.enum(PK_PROVINCES)).max(10).default([]),
  targetCities: z.array(trimmed(1, 100)).max(500).default([]),
  targetTenantIds: z.array(z.string().uuid()).max(5000).default([]),
  targetSchoolTypes: z.array(tenantType).max(3).default([]),
};

const adFields = z.object({
  title: trimmed(2, 200),
  description: trimmed(2, 5000),
  mediaType: z.enum(["IMAGE", "VIDEO", "TEXT"]).default("IMAGE"),
  imageUrl: url.nullable().optional(),
  videoUrl: url.nullable().optional(),
  linkUrl: url.nullable().optional(),
  ctaLabel: trimmed(1, 40).nullable().optional(),
  advertiserName: trimmed(1, 150).nullable().optional(),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  priority: z.coerce.number().int().min(0).max(100).default(0),
  ...targeting,
});

export const createAdSchema = adFields
  .extend({
    /** Publish immediately (status ACTIVE + notify targeted users). Otherwise saved as DRAFT. */
    publish: z.boolean().default(false),
  })
  .refine((v) => v.endDate > v.startDate, { message: "endDate must be after startDate", path: ["endDate"] })
  .refine((v) => v.mediaType !== "VIDEO" || !!v.videoUrl, { message: "videoUrl is required for a video ad", path: ["videoUrl"] })
  .refine((v) => v.mediaType !== "IMAGE" || !!v.imageUrl, { message: "imageUrl is required for an image ad", path: ["imageUrl"] });

export const updateAdSchema = z
  .object({
    title: trimmed(2, 200),
    description: trimmed(2, 5000),
    mediaType: z.enum(["IMAGE", "VIDEO", "TEXT"]),
    imageUrl: url.nullable(),
    videoUrl: url.nullable(),
    linkUrl: url.nullable(),
    ctaLabel: trimmed(1, 40).nullable(),
    advertiserName: trimmed(1, 150).nullable(),
    startDate: z.coerce.date(),
    endDate: z.coerce.date(),
    priority: z.coerce.number().int().min(0).max(100),
    targetRoles: targeting.targetRoles.removeDefault(),
    targetProvinces: targeting.targetProvinces.removeDefault(),
    targetCities: targeting.targetCities.removeDefault(),
    targetTenantIds: targeting.targetTenantIds.removeDefault(),
    targetSchoolTypes: targeting.targetSchoolTypes.removeDefault(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update")
  .refine((v) => !v.startDate || !v.endDate || v.endDate > v.startDate, { message: "endDate must be after startDate", path: ["endDate"] });

export const statusSchema = z.object({ status: z.enum(["ACTIVE", "PAUSED", "ARCHIVED", "DRAFT"]) });

export const publishSchema = z.object({
  /** Send the "new offer" notification again even if it was already sent. */
  renotify: z.boolean().default(false),
});

export const audiencePreviewSchema = z.object(targeting);

const bool = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());

export const adminListQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["ACTIVE", "PENDING", "EXPIRED", "PAUSED", "ARCHIVED", "DRAFT"]).optional(),
  search: z.string().trim().max(200).optional(),
  includeDeleted: bool.optional(),
});

export const feedQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const trackSchema = z
  .object({ source: z.enum(["FEED", "NOTIFICATION", "DETAIL"]).default("FEED") })
  .prefault({});

export type CreateAdInput = z.infer<typeof createAdSchema>;
export type UpdateAdInput = z.infer<typeof updateAdSchema>;
export type AdTargeting = z.infer<typeof audiencePreviewSchema>;
export type AdminListQuery = z.infer<typeof adminListQuery>;
