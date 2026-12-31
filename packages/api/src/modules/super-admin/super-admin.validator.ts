/**
 * @file src/modules/super-admin/super-admin.validator.ts
 * @description Zod schemas for every super-admin endpoint.
 */

import { z } from "zod";
import { isHttpUrl, HTTP_URL_MESSAGE } from "../../utils/safeUrl";
import { SA_PERMISSIONS } from "../../middleware/superAdminPermissions";
import { PK_PROVINCES } from "./platform.constants";
import { partialUpdate } from "../../utils/zodPartial";

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);
const uuid = z.string().uuid();
const phone = z
  .string()
  .trim()
  .regex(/^\+?[0-9\-\s]{7,20}$/, "Invalid phone number");
export const password = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(128)
  .regex(/[A-Z]/, "Password needs an uppercase letter")
  .regex(/[a-z]/, "Password needs a lowercase letter")
  .regex(/[0-9]/, "Password needs a number");
const bool = z.preprocess((v) => (v === "true" ? true : v === "false" ? false : v), z.boolean());
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);

export const tenantType = z.enum(["SCHOOL", "COLLEGE", "UNIVERSITY", "INSTITUTE", "ACADEMY"]);
export const province = z.enum(PK_PROVINCES);
export const tier = z.enum(["FREE", "BASIC", "STANDARD", "PREMIUM"]);
export const schoolRole = z.enum(["PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER"]);
export const channel = z.enum(["IN_APP", "PUSH", "SMS", "EMAIL"]);
export const permission = z.enum(SA_PERMISSIONS);

export const idParam = z.object({ id: uuid });

// ── Schools ──

const accountSchema = z.object({
  role: z.enum(["PRINCIPAL", "ADMIN"]).default("PRINCIPAL"),
  firstName: trimmed(1, 100),
  lastName: trimmed(1, 100),
  email: z.string().trim().toLowerCase().email(),
  phone,
  cnic: z.string().trim().regex(/^\d{5}-?\d{7}-?\d$/, "CNIC must be 13 digits (e.g. 35202-1234567-1)").optional(),
  password: password.optional(),
});

export const onboardSchoolSchema = z.object({
  name: trimmed(2, 200),
  type: tenantType,
  city: trimmed(2, 100),
  province,
  address: trimmed(5, 500),
  phone,
  email: z.string().trim().toLowerCase().email(),
  contactPerson: trimmed(2, 150).optional(),
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9]{3,12}$/, "School code must be 3-12 letters/digits, e.g. LHR001")
    .optional(),
  logoUrl: z.string().url().max(1000).refine(isHttpUrl, HTTP_URL_MESSAGE).optional(),
  planId: uuid.optional(),
  plan: tier.optional(),
  billingCycle: z.enum(["MONTHLY", "YEARLY"]).default("YEARLY"),
  trialDays: z.coerce.number().int().min(0).max(90).optional(),
  admin: accountSchema,
});

export const updateSchoolSchema = z
  .object({
    name: trimmed(2, 200),
    type: tenantType,
    city: trimmed(2, 100),
    province,
    address: trimmed(5, 500),
    phone,
    email: z.string().trim().toLowerCase().email(),
    contactPerson: trimmed(2, 150).nullable(),
    logoUrl: z.string().url().max(1000).refine(isHttpUrl, HTTP_URL_MESSAGE).nullable(),
    maxStudents: z.coerce.number().int().min(1).max(1_000_000),
    maxTeachers: z.coerce.number().int().min(1).max(100_000),
    maxStorageMb: z.coerce.number().int().min(1).max(10_000_000),
    smsQuotaMonthly: z.coerce.number().int().min(0).max(10_000_000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const schoolStatusSchema = z.object({
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]),
  reason: trimmed(2, 500).optional(),
  notify: z.boolean().default(true),
});

export const deleteSchoolSchema = z.object({ reason: trimmed(2, 500).optional() }).default({});

export const listSchoolsQuery = z.object({
  page,
  limit,
  search: z.string().trim().max(200).optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED", "PENDING"]).optional(),
  type: tenantType.optional(),
  city: z.string().trim().max(100).optional(),
  province: z.string().trim().max(100).optional(),
  plan: tier.optional(),
  includeDeleted: bool.optional(),
  sortBy: z.enum(["createdAt", "name", "code", "city"]).default("createdAt"),
  sortOrder: z.enum(["asc", "desc"]).default("desc"),
});

export const suggestCodeQuery = z.object({ city: trimmed(2, 100) });

export const createSchoolAccountSchema = accountSchema;

// ── Plans & subscriptions ──

const planBase = z.object({
  name: trimmed(2, 100),
  tier,
  description: trimmed(0, 1000).optional(),
  priceMonthly: z.coerce.number().min(0).max(10_000_000),
  priceYearly: z.coerce.number().min(0).max(100_000_000),
  maxStudents: z.coerce.number().int().min(1).max(1_000_000),
  maxTeachers: z.coerce.number().int().min(1).max(100_000),
  maxStorageMb: z.coerce.number().int().min(1).max(10_000_000),
  smsQuotaMonthly: z.coerce.number().int().min(0).max(10_000_000),
  features: z.array(trimmed(1, 100)).max(100).default([]),
  sortOrder: z.coerce.number().int().min(0).max(1000).default(0),
  isActive: z.boolean().default(true),
});
export const createPlanSchema = planBase;
export const updatePlanSchema = partialUpdate(planBase).refine((v) => Object.keys(v).length > 0, "Nothing to update");

// ── Offline payments (manual grants before a payment gateway exists) ──

export const offlinePaymentSchema = z
  .object({
    method: z.enum(["BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CASH", "CHEQUE", "OTHER"]),
    /** Needed for everything but cash (a cash payment is known by its receipt number). */
    reference: trimmed(2, 100).optional(),
    amount: z.coerce.number().min(0).max(100_000_000),
    paidAt: z.coerce
      .date()
      .refine((d) => d.getTime() <= Date.now() + 5 * 60_000, "paidAt cannot be in the future")
      .optional(),
    note: trimmed(1, 500).optional(),
  })
  .strict()
  .refine((v) => v.method === "CASH" || !!v.reference, { message: "The reference number of this payment is needed", path: ["reference"] });

export const assignSubscriptionSchema = z
  .object({
    extend: z.boolean().default(false),
    payment: offlinePaymentSchema.optional(),
    allowDuplicateReference: z.boolean().default(false),
    note: trimmed(1, 500).optional(),
    planId: uuid.optional(),
    plan: tier.optional(),
    billingCycle: z.enum(["MONTHLY", "YEARLY"]).default("YEARLY"),
    durationMonths: z.coerce.number().int().min(1).max(60).optional(),
    startDate: z.coerce.date().optional(),
    endDate: z.coerce.date().optional(),
    status: z.enum(["ACTIVE", "TRIAL"]).default("ACTIVE"),
    amountPaid: z.coerce.number().min(0).optional(),
    paymentMethod: trimmed(1, 50).optional(),
    autoRenew: z.boolean().default(false),
    force: z.boolean().default(false),
  })
  .refine((v) => v.planId || v.plan, { message: "planId or plan is required", path: ["planId"] })
  .refine((v) => !v.startDate || !v.endDate || v.endDate > v.startDate, { message: "endDate must be after startDate", path: ["endDate"] });

export const updateSubscriptionSchema = z
  .object({
    status: z.enum(["ACTIVE", "TRIAL", "EXPIRED", "CANCELLED"]),
    endDate: z.coerce.date(),
    autoRenew: z.boolean(),
    amountPaid: z.coerce.number().min(0),
    paymentMethod: trimmed(1, 50),
    paymentReference: trimmed(2, 100),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const listSubscriptionsQuery = z.object({
  page,
  limit,
  status: z.enum(["ACTIVE", "TRIAL", "EXPIRED", "CANCELLED"]).optional(),
  plan: tier.optional(),
  tenantId: uuid.optional(),
  expiringWithinDays: z.coerce.number().int().min(0).max(365).optional(),
});

export const listPlansQuery = z.object({ includeInactive: bool.optional() });

export const listPaymentsQuery = z
  .object({
    page,
    limit,
    kind: z.enum(["INSTITUTION", "STUDENT_AI"]).optional(),
    gateway: trimmed(1, 30).optional(),
    method: offlinePaymentSchema.shape.method.optional(),
    status: z.enum(["PENDING", "COMPLETED", "FAILED", "REVERSED"]).optional(),
    tenantId: uuid.optional(),
    q: trimmed(1, 100).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "from must be before to", path: ["from"] });

export const listStudentAiQuery = z.object({
  page,
  limit,
  q: trimmed(1, 100).optional(),
  tenantId: uuid.optional(),
  status: z.enum(["ACTIVE", "EXPIRED", "CANCELLED"]).optional(),
});

export const studentRefQuery = z.object({ student: trimmed(3, 60) });

export const grantStudentAiSchema = z
  .object({
    student: trimmed(3, 60),
    months: z.coerce.number().int().min(1).max(24).default(1),
    /** @deprecated 2026-12-23: the plan has a daily limit, not a count. Accepted and ignored (with a warning). */
    verifications: z.coerce.number().int().min(1).max(100_000).optional(),
    payment: offlinePaymentSchema.optional(),
    allowDuplicateReference: z.boolean().default(false),
    note: trimmed(1, 500).optional(),
  })
  .strict();

export const studentIdParam = z.object({ studentId: uuid });
export const revokeStudentAiSchema = z.object({ reason: trimmed(3, 500) }).strict();

// ── Analytics ──

export const analyticsQuery = z
  .object({
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    period: z.enum(["7d", "30d", "90d", "1y"]).optional(),
    groupBy: z.enum(["day", "week", "month"]).optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { message: "from must be before to", path: ["from"] });

// ── Users data ──

export const searchUsersQuery = z.object({
  page,
  limit,
  q: z.string().trim().max(200).optional(),
  uniqueId: z.string().trim().max(50).optional(),
  phone: z.string().trim().max(30).optional(),
  role: z.enum(["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT", "DRIVER", "ALUMNI", "CASHIER", "SUPER_CASHIER"]).optional(),
  tenantId: uuid.optional(),
  schoolCode: z.string().trim().max(20).optional(),
  city: z.string().trim().max(100).optional(),
  isActive: bool.optional(),
});

// ── Announcements ──

export const audienceFilters = z
  .object({
    tenantIds: z.array(uuid).max(5000).default([]),
    cities: z.array(trimmed(1, 100)).max(500).default([]),
    provinces: z.array(province).max(10).default([]),
    types: z.array(tenantType).max(3).default([]),
    roles: z.array(schoolRole).max(8).default([]),
  })
  .prefault({});

export const createAnnouncementSchema = z.object({
  title: trimmed(2, 200),
  body: trimmed(2, 5000),
  priority: z.enum(["LOW", "NORMAL", "HIGH", "URGENT"]).default("NORMAL"),
  channels: z.array(channel).min(1).default(["IN_APP", "PUSH"]),
  filters: audienceFilters,
  postToNoticeboard: z.boolean().default(false),
  category: z.enum(["GENERAL", "EXAM", "HOLIDAY", "EVENT"]).default("GENERAL"),
});

export const audiencePreviewSchema = z.object({ filters: audienceFilters });

export const listBroadcastsQuery = z.object({ page, limit });

// ── Super admins ──

export const createSuperAdminSchema = z.object({
  firstName: trimmed(1, 100),
  lastName: trimmed(1, 100),
  email: z.string().trim().toLowerCase().email(),
  phone,
  password,
  permissions: z.array(permission).min(1, "Give at least one permission"),
});

export const updatePermissionsSchema = z.object({ permissions: z.array(permission) });
export const superAdminStatusSchema = z.object({ isActive: z.boolean() });

// ── Audit ──

export const auditQuery = z.object({
  page,
  limit,
  tenantId: uuid.optional(),
  userId: uuid.optional(),
  action: z
    .enum(["CREATE", "READ", "UPDATE", "DELETE", "LOGIN", "LOGOUT", "EXPORT", "IMPORT", "APPROVE", "REJECT", "SUSPEND", "ACTIVATE"])
    .optional(),
  entityType: z.string().trim().max(100).optional(),
  entityId: z.string().trim().min(1).max(100).optional(),
  /** Named event, e.g. LOGIN_FAILED, LOGIN_THROTTLED, PASSWORD_CHANGED, 2FA_DISABLED, USER_SEARCH. */
  event: z.string().trim().regex(/^[A-Za-z0-9_]{2,60}$/).optional(),
  ipAddress: z.string().trim().min(2).max(100).optional(),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
});

export type OnboardSchoolInput = z.infer<typeof onboardSchoolSchema>;
export type UpdateSchoolInput = z.infer<typeof updateSchoolSchema>;
export type ListSchoolsQuery = z.infer<typeof listSchoolsQuery>;
export type SchoolAccountInput = z.infer<typeof createSchoolAccountSchema>;
export type CreatePlanInput = z.infer<typeof createPlanSchema>;
export type UpdatePlanInput = z.infer<typeof updatePlanSchema>;
export type AssignSubscriptionInput = z.infer<typeof assignSubscriptionSchema>;
export type UpdateSubscriptionInput = z.infer<typeof updateSubscriptionSchema>;
export type ListSubscriptionsQuery = z.infer<typeof listSubscriptionsQuery>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuery>;
export type ListStudentAiQuery = z.infer<typeof listStudentAiQuery>;
export type GrantStudentAiInput = z.infer<typeof grantStudentAiSchema>;
export type AnalyticsQuery = z.infer<typeof analyticsQuery>;
export type SearchUsersQuery = z.infer<typeof searchUsersQuery>;
export type AudienceFilters = z.infer<typeof audienceFilters>;
export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;
export type CreateSuperAdminInput = z.infer<typeof createSuperAdminSchema>;
export type AuditQuery = z.infer<typeof auditQuery>;

// ── Platform settings ──

export const settingSchema = z.object({
  key: z.string().trim().regex(/^[a-zA-Z0-9_.-]{1,100}$/, "Key may contain letters, digits, _ . -"),
  value: z.string().max(5000),
  category: z.enum(["GENERAL", "ACADEMIC", "FEE", "COMMUNICATION", "NOTIFICATION"]).default("GENERAL"),
});
export const settingKeyParam = z.object({ key: z.string().regex(/^[a-zA-Z0-9_.-]{1,100}$/) });
