/**
 * @file src/modules/fee/fee.validator.ts
 * @description Zod validators for fee endpoints.
 */

import { z } from "zod";
import { DATE_ONLY_REGEX } from "../academic-common/dates";

const uuid = z.string().uuid();
const dateInput = z.string().refine((v) => DATE_ONLY_REGEX.test(v) || !isNaN(Date.parse(v)), "Invalid date (use YYYY-MM-DD)");
const year = z.string().regex(/^\d{4}(-\d{4})?$/, "Use e.g. 2026-2027");
const amount = z.number().nonnegative().max(10_000_000).multipleOf(0.01);
const positiveAmount = z.number().positive().max(10_000_000).multipleOf(0.01);
export const feeType = z.enum(["TUITION", "ADMISSION", "EXAM", "LAB", "SPORTS", "LIBRARY", "TRANSPORT", "MISC"]);
export const frequency = z.enum(["MONTHLY", "QUARTERLY", "SEMESTERLY", "YEARLY", "ONE_TIME"]);
export const feeStatus = z.enum(["PAID", "UNPAID", "PARTIAL", "WAIVED", "OVERDUE"]);
/** Accepts the common spelling EASYPAISA as an alias of the stored enum value EASYPAYSA. */
export const paymentMethod = z
  .string()
  .transform((v) => (v.toUpperCase() === "EASYPAISA" ? "EASYPAYSA" : v.toUpperCase()))
  .pipe(z.enum(["CASH", "BANK_TRANSFER", "EASYPAYSA", "JAZZCASH", "CHEQUE", "CARD", "ONLINE"]));
const onlineMethod = z
  .string()
  .transform((v) => (v.toUpperCase() === "EASYPAISA" ? "EASYPAYSA" : v.toUpperCase()))
  .pipe(z.enum(["JAZZCASH", "EASYPAYSA", "CARD", "ONLINE"]));
const discountCategory = z.enum(["SIBLING", "SCHOLARSHIP", "STAFF_CHILD", "MERIT", "NEED_BASED", "OTHER"]);
const page = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(200).default(50), tenantId: uuid.optional() };

// Structures
export const createStructureSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(1000).nullable().optional(),
  classId: uuid.nullable().optional(),
  feeType,
  amount: positiveAmount,
  frequency,
  dueDay: z.number().int().min(1).max(28).nullable().optional(),
  lateFeePerDay: amount.nullable().optional(),
  academicYear: year,
  isActive: z.boolean().optional(),
});
export const updateStructureSchema = createStructureSchema.partial().refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });
export const structureQuery = z.object({
  classId: uuid.optional(),
  academicYear: year.optional(),
  feeType: feeType.optional(),
  isActive: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  studentId: uuid.optional(),
  tenantId: uuid.optional(),
});

// Records
export const generateSchema = z.object({
  feeStructureId: uuid,
  dueDate: dateInput,
  period: z.string().trim().min(1).max(30).optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  studentIds: z.array(uuid).min(1).max(2000).optional(),
  notify: z.boolean().optional(),
});
export const createRecordSchema = z.object({
  studentId: uuid,
  feeStructureId: uuid,
  amount: positiveAmount.optional(),
  dueDate: dateInput,
  period: z.string().trim().min(1).max(30).optional(),
  discountAmount: amount.optional(),
  discountReason: z.string().trim().max(190).nullable().optional(),
  fineAmount: amount.optional(),
  fineReason: z.string().trim().max(190).nullable().optional(),
  remarks: z.string().trim().max(1000).nullable().optional(),
});
export const updateRecordSchema = z
  .object({
    amount: amount.optional(),
    discountAmount: amount.optional(),
    discountReason: z.string().trim().max(190).nullable().optional(),
    fineAmount: amount.optional(),
    fineReason: z.string().trim().max(190).nullable().optional(),
    dueDate: dateInput.optional(),
    remarks: z.string().trim().max(1000).nullable().optional(),
    reason: z.string().trim().min(3).max(190).optional(),
  })
  .refine((b) => Object.keys(b).some((k) => k !== "reason"), { message: "Nothing to update" });
export const waiveSchema = z.object({ reason: z.string().trim().min(3).max(190) });
export const recordQuery = z.object({
  studentId: uuid.optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  status: feeStatus.optional(),
  feeStructureId: uuid.optional(),
  feeType: feeType.optional(),
  period: z.string().max(30).optional(),
  dueFrom: dateInput.optional(),
  dueTo: dateInput.optional(),
  overdueOnly: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  /** Student name, ID or roll number (office staff look a family up by name to record a payment). */
  search: z.string().trim().max(60).optional(),
  ...page,
});

// Instalments
export const installmentPlanSchema = z
  .object({
    count: z.number().int().min(2).max(24).optional(),
    firstDueDate: dateInput.optional(),
    intervalMonths: z.number().int().min(1).max(12).optional(),
    installments: z.array(z.object({ amount: positiveAmount, dueDate: dateInput })).min(2).max(24).optional(),
  })
  .refine((b) => b.count !== undefined || b.installments !== undefined, { message: "Give count (equal split) or an explicit installments list" });

// Payments
export const paymentSchema = z.object({
  amount: positiveAmount,
  method: paymentMethod,
  transactionId: z.string().trim().max(100).nullable().optional(),
  paidAt: dateInput.optional(),
  installmentId: uuid.nullable().optional(),
  remarks: z.string().trim().max(500).nullable().optional(),
});
export const paymentQuery = z.object({
  studentId: uuid.optional(),
  feeRecordId: uuid.optional(),
  method: paymentMethod.optional(),
  status: z.enum(["PENDING", "COMPLETED", "FAILED", "CANCELLED", "REVERSED"]).optional(),
  from: dateInput.optional(),
  to: dateInput.optional(),
  ...page,
});
export const onlinePaySchema = z.object({ amount: positiveAmount.optional(), method: onlineMethod, installmentId: uuid.nullable().optional() });
export const mockConfirmSchema = z.object({ success: z.boolean().default(true) });

// Discounts
export const discountSchema = z
  .object({
    studentId: uuid,
    feeStructureId: uuid.nullable().optional(),
    type: z.enum(["PERCENTAGE", "FIXED"]),
    value: positiveAmount,
    category: discountCategory.default("OTHER"),
    reason: z.string().trim().max(190).nullable().optional(),
    effectiveDate: dateInput.optional(),
    expiryDate: dateInput.nullable().optional(),
    applyToOpenRecords: z.boolean().optional(),
  })
  .refine((b) => b.type !== "PERCENTAGE" || b.value <= 100, { message: "Percentage cannot exceed 100", path: ["value"] });
export const siblingDiscountSchema = z
  .object({
    type: z.enum(["PERCENTAGE", "FIXED"]),
    value: positiveAmount,
    feeStructureId: uuid.nullable().optional(),
    effectiveDate: dateInput.optional(),
    expiryDate: dateInput.nullable().optional(),
    applyToOpenRecords: z.boolean().optional(),
  })
  .refine((b) => b.type !== "PERCENTAGE" || b.value <= 100, { message: "Percentage cannot exceed 100", path: ["value"] });
export const updateDiscountSchema = z
  .object({
    isActive: z.boolean().optional(),
    reason: z.string().trim().max(190).nullable().optional(),
    expiryDate: dateInput.nullable().optional(),
    value: positiveAmount.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });
export const discountQuery = z.object({
  studentId: uuid.optional(),
  feeStructureId: uuid.optional(),
  category: discountCategory.optional(),
  isActive: z.enum(["true", "false"]).transform((v) => v === "true").optional(),
  tenantId: uuid.optional(),
});

// Reports
export const defaultersQuery = z.object({
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  minAmount: z.coerce.number().nonnegative().optional(),
  minDaysOverdue: z.coerce.number().int().min(0).max(3650).optional(),
  feeType: feeType.optional(),
  asOf: dateInput.optional(),
  search: z.string().trim().max(60).optional(),
  ...page,
});
export const summaryQuery = z.object({ academicYear: year.optional(), from: dateInput.optional(), to: dateInput.optional(), classId: uuid.optional(), tenantId: uuid.optional() });
export const sendRemindersSchema = z.object({
  date: dateInput.optional(),
  classId: uuid.optional(),
  tenantId: uuid.optional(),
  /** By hand from the "Not paid" list: remind every late family now, with own words / SMS. */
  everyone: z.boolean().optional(),
  message: z.string().trim().min(2).max(1000).optional(),
  sms: z.boolean().optional(),
});
export const remindSchema = z.object({ message: z.string().trim().min(3).max(500).optional() });

export const idParam = z.object({ id: uuid });
export const studentIdParam = z.object({ studentId: uuid });
export const paymentIdParam = z.object({ paymentId: uuid });
