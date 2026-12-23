/**
 * @file src/modules/library/library.validator.ts
 * @description Zod validators for /api/v1/library.
 */
import { z } from "zod";
import { isHttpUrl } from "../../utils/safeUrl";

const uuid = z.string().uuid();
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const httpUrl = z.string().trim().url().max(2048).refine(isHttpUrl, "Must be an http(s) link");
const text = (max: number) => z.string().trim().max(max);
const opt = (max: number) => text(max).nullable().optional();

export const idParam = z.object({ id: uuid });
export const userIdParam = z.object({ userId: uuid });
export const studentIdParam = z.object({ studentId: uuid });

export const settingsSchema = z
  .object({
    loanDaysStudent: z.number().int().min(1).max(365),
    loanDaysTeacher: z.number().int().min(1).max(365),
    loanDaysStaff: z.number().int().min(1).max(365),
    maxLoansStudent: z.number().int().min(0).max(50),
    maxLoansTeacher: z.number().int().min(0).max(100),
    maxLoansStaff: z.number().int().min(0).max(100),
    maxRenewals: z.number().int().min(0).max(10),
    finePerDay: z.number().min(0).max(10000),
    maxFinePerLoan: z.number().min(0).max(100000).nullable(),
    graceDays: z.number().int().min(0).max(30),
    lostBookCharge: z.number().min(0).max(1000000),
    holdPickupDays: z.number().int().min(1).max(30),
    chargeFinesToFee: z.boolean(),
    reminderDaysBefore: z.number().int().min(0).max(14),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const grantSchema = z.object({ userId: uuid.optional(), uniqueId: text(40).optional() }).refine((b) => b.userId || b.uniqueId, { message: "userId or uniqueId is required" });

const bookFields = {
  title: text(300).min(1),
  author: opt(200),
  isbn: z.string().trim().max(20).regex(/^[0-9Xx\- ]*$/, "ISBN: digits, X and dashes only").nullable().optional(),
  category: opt(100),
  language: text(50).min(1).optional(),
  publisher: opt(200),
  publishYear: z.number().int().min(1000).max(2100).nullable().optional(),
  edition: opt(50),
  description: opt(5000),
  coverImageUrl: httpUrl.nullable().optional(),
  shelfLocation: opt(100),
};

export const createBookSchema = z.object({
  ...bookFields,
  copies: z.number().int().min(0).max(500).optional(),
  accessionNumbers: z.array(text(40).min(1)).max(500).optional(),
  copyPrice: z.number().min(0).max(1000000).nullable().optional(),
});

export const updateBookSchema = z
  .object(bookFields)
  .partial()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const bookListQuery = z.object({
  q: text(100).optional(),
  category: text(100).optional(),
  language: text(50).optional(),
  available: z.enum(["true", "false"]).optional(),
  page,
  limit,
});

export const addCopiesSchema = z.object({
  count: z.number().int().min(1).max(500).optional(),
  accessionNumbers: z.array(text(40).min(1)).max(500).optional(),
  barcodes: z.array(text(60).min(1)).max(500).optional(),
  shelfLocation: opt(100),
  price: z.number().min(0).max(1000000).nullable().optional(),
  condition: opt(40),
});

export const updateCopySchema = z
  .object({
    status: z.enum(["AVAILABLE", "DAMAGED", "LOST", "WITHDRAWN"]),
    condition: opt(40),
    shelfLocation: opt(100),
    barcode: text(60).min(1).nullable(),
    price: z.number().min(0).max(1000000).nullable(),
    notes: opt(500),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const lookupQuery = z.object({ code: text(60).min(1) });

export const issueSchema = z
  .object({
    copyId: uuid.optional(),
    copyCode: text(60).min(1).optional(),
    borrowerId: uuid.optional(),
    borrowerCode: text(40).min(1).optional(),
    dueDate: dateOnly.optional(),
    remarks: opt(500),
  })
  .refine((b) => b.copyId || b.copyCode, { message: "copyId or copyCode (barcode / accession number) is required" })
  .refine((b) => b.borrowerId || b.borrowerCode, { message: "borrowerId or borrowerCode (ID like STD-LHR001-0001) is required" });

export const loanListQuery = z.object({
  status: z.enum(["ACTIVE", "RETURNED", "LOST", "OVERDUE"]).optional(),
  borrowerId: uuid.optional(),
  studentId: uuid.optional(),
  bookId: uuid.optional(),
  fineStatus: z.enum(["NONE", "UNPAID", "PAID", "WAIVED", "CHARGED_TO_FEE"]).optional(),
  q: text(100).optional(),
  page,
  limit,
});

export const returnSchema = z.object({
  condition: z.enum(["GOOD", "DAMAGED"]).optional(),
  remarks: opt(500),
  returnDate: dateOnly.optional(),
});

export const lostSchema = z.object({ charge: z.number().min(0).max(1000000).optional(), remarks: opt(500) });

export const fineSchema = z.object({ action: z.enum(["PAY", "WAIVE", "CHARGE_TO_FEE"]), remarks: opt(500) });

export const holdSchema = z.object({ bookId: uuid, studentId: uuid.optional() });

export const holdListQuery = z.object({
  status: z.enum(["WAITING", "READY", "FULFILLED", "CANCELLED", "EXPIRED"]).optional(),
  bookId: uuid.optional(),
  studentId: uuid.optional(),
  page,
  limit,
});

export const mostBorrowedQuery = z.object({ from: dateOnly.optional(), to: dateOnly.optional(), limit: z.coerce.number().int().min(1).max(100).default(20) });
export const pageQuery = z.object({ page, limit });
