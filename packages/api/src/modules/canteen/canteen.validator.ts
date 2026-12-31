/**
 * @file src/modules/canteen/canteen.validator.ts
 * @description Zod validators for /api/v1/canteen.
 */
import { z } from "zod";
import { isHttpUrl } from "../../utils/safeUrl";
import { CATEGORIES } from "./canteen.service";

const uuid = z.string().uuid();
const page = z.coerce.number().int().min(1).default(1);
const limit = z.coerce.number().int().min(1).max(100).default(20);
const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
// Canteen money is whole rupees: a paisa amount was kept but every screen rounded it, so the
// family saw one figure and paid another.
const WHOLE = "Use whole rupees, without paisa";
const amount = z.number().int(WHOLE).positive().max(100000);
const day = z.number().int().min(0).max(6);
const opt = (max: number) => z.string().trim().max(max).nullable().optional();

export const idParam = z.object({ id: uuid });
export const userIdParam = z.object({ userId: uuid });
export const studentIdParam = z.object({ studentId: uuid });
export const dateParam = z.object({ date: dateOnly });
export const txnIdParam = z.object({ txnId: uuid });

export const settingsSchema = z
  .object({
    isOpen: z.boolean(),
    orderCutoff: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm (24-hour)"),
    maxAdvanceDays: z.number().int().min(0).max(60),
    allowStudentOrders: z.boolean(),
    lowBalanceThreshold: z.number().int(WHOLE).min(0).max(100000),
    openDays: z.array(day).max(7),
  })
  .partial()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });

export const grantSchema = z.object({ userId: uuid.optional(), uniqueId: z.string().trim().max(40).optional() }).refine((b) => b.userId || b.uniqueId, { message: "userId or uniqueId is required" });

const itemFields = {
  nameEn: z.string().trim().min(1).max(120),
  nameUr: opt(120),
  description: opt(500),
  price: z.number().int(WHOLE).min(0).max(100000),
  category: z.enum(CATEGORIES),
  imageUrl: z.string().trim().url().max(2048).refine(isHttpUrl, "Must be an http(s) link").nullable().optional(),
  availableDays: z.array(day).max(7),
  dailyStock: z.number().int().min(0).max(100000).nullable(),
  dietaryTags: z.array(z.string().trim().min(1).max(30)).max(10),
  isAvailable: z.boolean(),
};

export const createItemSchema = z.object(itemFields).partial({ nameUr: true, description: true, category: true, imageUrl: true, availableDays: true, dailyStock: true, dietaryTags: true, isAvailable: true });
export const updateItemSchema = z
  .object(itemFields)
  .partial()
  .refine((b) => Object.keys(b).length > 0, { message: "Nothing to update" });
export const itemListQuery = z.object({ category: z.enum(CATEGORIES).optional(), q: z.string().trim().max(60).optional(), includeHidden: z.enum(["true", "false"]).optional() });

export const menuQuery = z.object({ date: dateOnly.optional() });
export const menuDaySchema = z.object({ itemIds: z.array(uuid).max(200), note: opt(300) });

export const walletListQuery = z.object({ q: z.string().trim().max(60).optional(), classId: uuid.optional(), sectionId: uuid.optional(), lowOnly: z.enum(["true", "false"]).optional(), page, limit });
export const txnListQuery = z.object({ type: z.enum(["TOPUP", "ORDER", "REFUND", "ADJUSTMENT"]).optional(), page, limit });
export const limitSchema = z.object({ dailyLimit: z.number().int(WHOLE).min(0).max(100000).nullable() });
export const topupSchema = z.object({
  amount,
  method: z.enum(["CASH", "BANK_TRANSFER", "CHEQUE", "JAZZCASH", "EASYPAYSA", "CARD"]).optional(),
  reference: opt(100),
  remarks: opt(300),
});
export const onlineTopupSchema = z.object({ amount: z.number().int(WHOLE).min(50).max(50000), method: z.enum(["JAZZCASH", "EASYPAYSA", "CARD", "ONLINE"]) });
export const confirmSchema = z.object({ success: z.boolean().default(true) });

export const placeOrderSchema = z.object({
  studentId: uuid.optional(),
  forDate: dateOnly.optional(),
  items: z.array(z.object({ itemId: uuid, quantity: z.number().int().min(1).max(10) })).min(1).max(20),
  notes: opt(300),
});
export const orderListQuery = z.object({
  date: dateOnly.optional(),
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  status: z.enum(["PLACED", "PREPARING", "READY", "COLLECTED", "CANCELLED"]).optional(),
  studentId: uuid.optional(),
  classId: uuid.optional(),
  sectionId: uuid.optional(),
  page,
  limit,
});
export const cancelSchema = z.object({ reason: opt(300) });
export const statusSchema = z.object({ status: z.enum(["PREPARING", "READY", "COLLECTED"]) });
export const bulkStatusSchema = z.object({ orderIds: z.array(uuid).min(1).max(500), status: z.enum(["PREPARING", "READY", "COLLECTED"]) });
export const prepQuery = z.object({ date: dateOnly.optional() });
export const rangeQuery = z.object({ from: dateOnly.optional(), to: dateOnly.optional() });
export const topItemsQuery = rangeQuery.extend({ limit: z.coerce.number().int().min(1).max(100).default(10) });
