import { z } from "zod";
import { DATE_ONLY_REGEX } from "../academic-common/dates";
import { password } from "../super-admin/super-admin.validator";
import { DENOMINATIONS } from "./cash.service";

const uuid = z.string().uuid();
const day = z.string().regex(DATE_ONLY_REGEX, "Use YYYY-MM-DD");
const amount = z.number().positive().max(100_000_000).multipleOf(0.01);
const amountOrZero = z.number().nonnegative().max(100_000_000).multipleOf(0.01);
const text = (max: number) => z.string().trim().min(1).max(max);
/** Optional words: "" and null count as nothing written. */
const words = (max: number) => z.preprocess((v) => (typeof v === "string" && !v.trim() ? undefined : v ?? undefined), z.string().trim().max(max).optional());
const page = { page: z.coerce.number().int().min(1).default(1), limit: z.coerce.number().int().min(1).max(100).default(20) };
const range = { from: day.optional(), to: day.optional() };
const ordered = (v: { from?: string; to?: string }) => !v.from || !v.to || v.from <= v.to;
const order = { message: "from must be before to", path: ["from"] };

export const idParam = z.object({ id: uuid });
export const loanIdParam = z.object({ loanId: uuid });
export const studentIdParam = z.object({ studentId: uuid });

// ── Drawer ──
export const openSchema = z.object({ openingFloat: amountOrZero, note: words(300) });
const pieces = z.record(z.string(), z.number().int().min(0).max(100_000)).refine((d) => Object.keys(d).every((k) => (DENOMINATIONS as readonly number[]).includes(Number(k))), "Unknown note or coin");
export const closeSchema = z
  .object({ countedAmount: amountOrZero.optional(), denominations: pieces.optional(), note: words(500) })
  .refine((v) => v.countedAmount !== undefined || v.denominations !== undefined, { message: "Count the cash first", path: ["countedAmount"] });
export const confirmSchema = z.object({ receivedAmount: amountOrZero, note: words(500) });
export const sessionsQuery = z.object({ status: z.enum(["OPEN", "CLOSED", "CONFIRMED"]).optional(), cashierId: uuid.optional(), ...range, ...page }).refine(ordered, order);
export const entriesQuery = z
  .object({
    direction: z.enum(["IN", "OUT"]).optional(),
    source: z.enum(["FEE", "CANTEEN_TOPUP", "LIBRARY_FINE", "PLAN_PAYMENT", "OTHER_INCOME", "EXPENSE", "BANK_DEPOSIT", "REFUND", "REVERSAL"]).optional(),
    cashierId: uuid.optional(),
    sessionId: uuid.optional(),
    ...range,
    ...page,
  })
  .refine(ordered, order);
export const entrySchema = z.object({ source: z.enum(["OTHER_INCOME", "EXPENSE", "BANK_DEPOSIT", "REFUND"]), amount, description: text(300), partyName: words(120), reference: words(100) });
export const daybookQuery = z.object({ date: day.optional() });

// ── Reversals ──
export const reversalsQuery = z.object({ status: z.enum(["PENDING", "APPROVED", "REJECTED"]).optional(), ...page });
export const reversalSchema = z.object({ paymentId: uuid, reason: z.string().trim().min(3).max(300) });
export const approveSchema = z.object({ note: words(300) });
export const rejectSchema = z.object({ note: z.string().trim().min(3).max(300) });

// ── Accounts ──
const account = {
  firstName: text(100),
  lastName: z.string().trim().max(100),
  phone: z.string().trim().min(7).max(20),
  email: z.preprocess((v) => (v === "" ? null : v), z.string().trim().toLowerCase().email().max(200).nullable()),
  password: z.preprocess((v) => (v === "" ? undefined : v), password.optional()),
};
export const createCashierSchema = z.object({ ...account, lastName: account.lastName.optional(), email: account.email.optional() });
export const updateCashierSchema = z
  .object({ firstName: account.firstName.optional(), lastName: account.lastName.optional(), phone: account.phone.optional(), email: account.email.optional(), password: account.password, isActive: z.boolean().optional() })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { message: "Nothing to update" });

// ── Counter ──
export const studentsQuery = z.object({ search: text(80) });
export const deskQuery = z.object({ search: words(80), ...page });
/** The same limit as an online top-up: a slip of the finger must not put millions in a lunch wallet. */
export const TOPUP_MAX = 50_000;
export const topupSchema = z.object({
  // Canteen money is whole rupees everywhere (menu prices, other top-ups, the daily limit).
  amount: amount.max(TOPUP_MAX, "At most Rs 50,000 at once").multipleOf(1, "Use whole rupees, without paisa"),
  method: z.string().transform((v) => (v.toUpperCase() === "EASYPAISA" ? "EASYPAYSA" : v.toUpperCase())).pipe(z.enum(["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAYSA", "CHEQUE", "CARD"])).default("CASH"),
  reference: words(100),
  remarks: words(300),
});

// ── Plans ──
export const planSchoolsQuery = z.object({ q: words(100), filter: z.enum(["all", "expiring", "expired", "paid", "free"]).default("all"), ...page });
const method = z.enum(["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CHEQUE", "OTHER"]);
const payment = z
  .object({
    method,
    amount,
    reference: words(100),
    paidAt: z.coerce.date().refine((d) => d.getTime() <= Date.now() + 5 * 60_000, "The date cannot be in the future").optional(),
    note: words(500),
  })
  .refine((p) => p.method === "CASH" || (p.reference ?? "").length >= 2, { message: "The reference number of this payment is needed", path: ["reference"] });
export const schoolPaymentSchema = z
  .object({ schoolId: uuid, planId: uuid, billingCycle: z.enum(["MONTHLY", "YEARLY"]), periods: z.number().int().min(1).max(12), payment })
  .refine((v) => v.billingCycle === "MONTHLY" || v.periods <= 3, { message: "At most 3 years at once", path: ["periods"] });
export const studentPaymentSchema = z.object({ student: text(60), months: z.number().int().min(1).max(12), payment });
export const studentLookupQuery = z.object({ student: z.string().trim().min(3).max(60) });
export const planPaymentsQuery = z
  .object({ q: words(100), kind: z.enum(["INSTITUTION", "STUDENT_AI"]).optional(), method: method.optional(), status: z.enum(["COMPLETED", "PENDING", "FAILED", "REVERSED"]).optional(), schoolId: uuid.optional(), ...range, ...page })
  .refine(ordered, order);
export const planSummaryQuery = z.object(range).refine(ordered, order);
