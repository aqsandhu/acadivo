// ═══════════════════════════════════════════════
// Canteen Service — menu items (English + Urdu names, PKR price, category, image,
// weekdays served, daily stock, dietary tags), a daily menu (weekday rule, or a
// per-date menu set by the canteen), lunch pre-orders by parents (for a child) or
// students (for themselves) for today before a cutoff time or for upcoming days,
// paid from a per-student canteen wallet:
//   • staff record cash / bank top-ups; parents and students top up online through
//     the fee payment gateway interface (mock in dev, 501 when none is configured);
//   • a daily spend limit set by the parent;
//   • order states placed → preparing → ready → collected, or cancelled with the
//     amount refunded to the wallet.
// Canteen staff (PRINCIPAL / ADMIN, or a teacher / admin given the CANTEEN_MANAGER
// duty) see today's orders grouped by item and by class, mark them, and get reports.
// Parents are told when an order is ready and when the balance runs low.
// ═══════════════════════════════════════════════

import { CanteenOrderStatus, PaymentMethod, Prisma, UserRole } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { Actor, assertStudentAccess, fullName, getParentChildIds, getParentsByStudent } from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { addDays, dateFromKey, keyOf, schoolDayBounds, schoolDayStart, schoolTzOffsetMs, toDateOnly, todayDateOnly } from "../academic-common/dates";
import { canRun, requireDuty, requireSchoolStaff } from "../duties/staff-duties.service";
import { getPaymentGateway, OnlineMethod } from "../fee/payment.gateway";

const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const money = (x: number) => Math.round(x * 100) / 100;
const pkr = (x: number) => `Rs. ${money(x).toLocaleString("en-PK")}`;

export const CATEGORIES = ["MEAL", "SNACK", "DRINK", "DESSERT", "FRUIT", "OTHER"] as const;

export async function canManageCanteen(actor: Actor) {
  return canRun(actor, "CANTEEN_MANAGER");
}
async function requireManager(actor: Actor) {
  await requireDuty(actor, "CANTEEN_MANAGER", "Only the canteen manager, principal or administration can do this");
}

// ═══════════════ Settings ═══════════════

export const DEFAULT_CANTEEN_SETTINGS = {
  isOpen: true,
  orderCutoff: "09:30",
  maxAdvanceDays: 7,
  allowStudentOrders: true,
  lowBalanceThreshold: 200,
  openDays: [1, 2, 3, 4, 5, 6],
};
export type CanteenSettingsView = typeof DEFAULT_CANTEEN_SETTINGS;

export async function loadSettings(tenantId: string): Promise<CanteenSettingsView> {
  const s = await prisma.canteenSettings.findUnique({ where: { tenantId } });
  if (!s) return { ...DEFAULT_CANTEEN_SETTINGS, openDays: [...DEFAULT_CANTEEN_SETTINGS.openDays] };
  return { isOpen: s.isOpen, orderCutoff: s.orderCutoff, maxAdvanceDays: s.maxAdvanceDays, allowStudentOrders: s.allowStudentOrders, lowBalanceThreshold: num(s.lowBalanceThreshold), openDays: s.openDays };
}

export async function getSettings(actor: Actor) {
  const s = await loadSettings(actor.tenantId);
  return { ...s, canManage: await canManageCanteen(actor), canAdminister: ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"].includes(actor.role), onlineTopupAvailable: Boolean(getPaymentGateway()) };
}

export async function updateSettings(actor: Actor, input: Partial<CanteenSettingsView>) {
  requireSchoolStaff(actor, "Only the principal or administration can change canteen rules");
  const data: any = { ...input, updatedBy: actor.userId };
  if (data.openDays) data.openDays = [...new Set<number>(data.openDays)].sort();
  await prisma.canteenSettings.upsert({ where: { tenantId: actor.tenantId }, create: { ...data, tenantId: actor.tenantId }, update: data });
  return getSettings(actor);
}

// ── School clock ──

/** Minutes since midnight in the school time zone. */
export function schoolMinutesNow(now: Date = new Date()): number {
  const local = new Date(now.getTime() + schoolTzOffsetMs(now));
  return local.getUTCHours() * 60 + local.getUTCMinutes();
}
const toMinutes = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
};

/** Why ordering is closed, as a stable code the apps translate (the English `reason` stays for older clients). */
export type OrderingClosedCode = "NOT_TAKING_ORDERS" | "DAY_PASSED" | "TOO_FAR_AHEAD" | "CLOSED_DAY" | "PAST_CUTOFF";

/** May orders for `date` still be placed / changed by families right now? */
export function orderingOpenFor(settings: CanteenSettingsView, date: Date, now: Date = new Date()): { open: boolean; reason?: string; code?: OrderingClosedCode } {
  const today = toDateOnly(now);
  if (!settings.isOpen) return { open: false, code: "NOT_TAKING_ORDERS", reason: "The canteen is not taking orders" };
  if (date.getTime() < today.getTime()) return { open: false, code: "DAY_PASSED", reason: "This day has passed" };
  if (date.getTime() > addDays(today, settings.maxAdvanceDays).getTime()) return { open: false, code: "TOO_FAR_AHEAD", reason: `Orders open ${settings.maxAdvanceDays} days ahead` };
  if (!settings.openDays.includes(date.getUTCDay())) return { open: false, code: "CLOSED_DAY", reason: "The canteen is closed on this day" };
  if (date.getTime() === today.getTime() && schoolMinutesNow(now) >= toMinutes(settings.orderCutoff)) return { open: false, code: "PAST_CUTOFF", reason: `Today's orders closed at ${settings.orderCutoff}` };
  return { open: true };
}

// ═══════════════ Items + menu ═══════════════

export interface ItemInput {
  nameEn: string;
  nameUr?: string | null;
  description?: string | null;
  price: number;
  category?: string;
  imageUrl?: string | null;
  availableDays?: number[];
  dailyStock?: number | null;
  dietaryTags?: string[];
  isAvailable?: boolean;
}

function formatItem(i: any, remaining?: number | null) {
  return {
    id: i.id,
    nameEn: i.nameEn,
    nameUr: i.nameUr,
    description: i.description,
    price: num(i.price),
    category: i.category,
    imageUrl: i.imageUrl,
    availableDays: i.availableDays,
    dailyStock: i.dailyStock,
    dietaryTags: i.dietaryTags,
    isAvailable: i.isAvailable,
    ...(remaining !== undefined ? { remaining } : {}),
  };
}

export async function createItem(actor: Actor, input: ItemInput) {
  await requireManager(actor);
  const it = await prisma.canteenItem.create({
    data: {
      tenantId: actor.tenantId,
      nameEn: input.nameEn.trim(),
      nameUr: input.nameUr ?? null,
      description: input.description ?? null,
      price: input.price,
      category: input.category ?? "MEAL",
      imageUrl: input.imageUrl ?? null,
      availableDays: input.availableDays ? [...new Set(input.availableDays)].sort() : [1, 2, 3, 4, 5, 6],
      dailyStock: input.dailyStock ?? null,
      dietaryTags: input.dietaryTags ?? [],
      isAvailable: input.isAvailable ?? true,
      createdBy: actor.userId,
    },
  });
  return formatItem(it);
}

export async function listItems(actor: Actor, f: { category?: string; q?: string; includeHidden?: boolean }) {
  const manage = await canManageCanteen(actor);
  const where: Prisma.CanteenItemWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (!(manage && f.includeHidden)) where.isAvailable = true;
  if (f.category) where.category = f.category;
  if (f.q) where.OR = [{ nameEn: { contains: f.q, mode: "insensitive" } }, { nameUr: { contains: f.q } }];
  const items = await prisma.canteenItem.findMany({ where, orderBy: [{ category: "asc" }, { nameEn: "asc" }] });
  return items.map((i) => formatItem(i));
}

async function loadItem(actor: Actor, id: string) {
  const it = await prisma.canteenItem.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!it) throw ApiError.notFound("Menu item not found", "ITEM_NOT_FOUND");
  return it;
}

export async function updateItem(actor: Actor, id: string, input: Partial<ItemInput>) {
  await requireManager(actor);
  await loadItem(actor, id);
  const data: any = { ...input };
  if (data.availableDays) data.availableDays = [...new Set<number>(data.availableDays)].sort();
  return formatItem(await prisma.canteenItem.update({ where: { id }, data }));
}

export async function deleteItem(actor: Actor, id: string) {
  await requireManager(actor);
  await loadItem(actor, id);
  await prisma.canteenItem.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), isAvailable: false } });
  return { id, deleted: true };
}

/** Quantity already ordered per item for a date (cancelled orders excluded). */
async function orderedQty(db: Prisma.TransactionClient | typeof prisma, tenantId: string, date: Date, itemIds?: string[]) {
  const rows = await db.canteenOrderItem.groupBy({
    by: ["itemId"],
    where: { tenantId, ...(itemIds ? { itemId: { in: itemIds } } : {}), order: { forDate: date, status: { not: "CANCELLED" } } },
    _sum: { quantity: true },
  });
  return new Map(rows.map((r) => [r.itemId, r._sum.quantity ?? 0]));
}

/** Items served on a date: the per-date menu if one is set, else the weekday rule. */
async function menuItemsFor(db: Prisma.TransactionClient | typeof prisma, tenantId: string, date: Date) {
  const day = await db.canteenMenuDay.findUnique({ where: { tenantId_date: { tenantId, date } } });
  const where: Prisma.CanteenItemWhereInput = { tenantId, isDeleted: false, isAvailable: true };
  if (day) where.id = { in: day.itemIds };
  else where.availableDays = { has: date.getUTCDay() };
  const items = await db.canteenItem.findMany({ where, orderBy: [{ category: "asc" }, { nameEn: "asc" }] });
  return { items, day };
}

export async function getMenu(actor: Actor, dateKey?: string) {
  const settings = await loadSettings(actor.tenantId);
  const date = dateKey ? dateFromKey(dateKey) : todayDateOnly();
  const { items, day } = await menuItemsFor(prisma, actor.tenantId, date);
  const ordered = await orderedQty(prisma, actor.tenantId, date, items.map((i) => i.id));
  const state = orderingOpenFor(settings, date);
  // A school that never added a dish has no canteen on Acadivo yet: the family page says so instead of an empty wallet.
  const hasItems = items.length > 0 || (await prisma.canteenItem.count({ where: { tenantId: actor.tenantId, isDeleted: false } })) > 0;
  return {
    hasItems,
    date: keyOf(date),
    weekday: date.getUTCDay(),
    isOpenDay: settings.isOpen && settings.openDays.includes(date.getUTCDay()),
    cutoff: settings.orderCutoff,
    orderingOpen: state.open,
    closedReason: state.reason ?? null,
    closedCode: state.code ?? null,
    maxAdvanceDays: settings.maxAdvanceDays,
    note: day?.note ?? null,
    customMenu: Boolean(day),
    items: items.map((i) => formatItem(i, i.dailyStock == null ? null : Math.max(0, i.dailyStock - (ordered.get(i.id) ?? 0)))),
  };
}

export async function setMenuDay(actor: Actor, dateKey: string, input: { itemIds: string[]; note?: string | null }) {
  await requireManager(actor);
  const date = dateFromKey(dateKey);
  const ids = [...new Set(input.itemIds)];
  const found = await prisma.canteenItem.count({ where: { tenantId: actor.tenantId, id: { in: ids }, isDeleted: false } });
  if (found !== ids.length) throw ApiError.badRequest("Some menu items were not found", "ITEM_NOT_FOUND");
  await prisma.canteenMenuDay.upsert({
    where: { tenantId_date: { tenantId: actor.tenantId, date } },
    create: { tenantId: actor.tenantId, date, itemIds: ids, note: input.note ?? null, updatedBy: actor.userId },
    update: { itemIds: ids, note: input.note ?? null, updatedBy: actor.userId },
  });
  return getMenu(actor, dateKey);
}

export async function clearMenuDay(actor: Actor, dateKey: string) {
  await requireManager(actor);
  const date = dateFromKey(dateKey);
  const res = await prisma.canteenMenuDay.deleteMany({ where: { tenantId: actor.tenantId, date } });
  if (res.count === 0) throw ApiError.notFound("No special menu is set for this day", "MENU_NOT_FOUND");
  return getMenu(actor, dateKey);
}

// ═══════════════ Wallets ═══════════════

async function ensureWallet(db: Prisma.TransactionClient | typeof prisma, tenantId: string, studentId: string) {
  return db.canteenWallet.upsert({ where: { tenantId_studentId: { tenantId, studentId } }, create: { tenantId, studentId }, update: {} });
}

/** Managers see any student; parents their children; a student themself. */
async function assertWalletAccess(actor: Actor, studentId: string) {
  if (await canManageCanteen(actor)) {
    const st = await prisma.student.findFirst({ where: { userId: studentId, tenantId: actor.tenantId, isDeleted: false }, select: { userId: true } });
    if (!st) throw ApiError.notFound("Student not found", "STUDENT_NOT_FOUND");
    return;
  }
  if (actor.role !== "PARENT" && actor.role !== "STUDENT") throw ApiError.forbidden("Only the canteen manager can see a student's wallet", "DUTY_REQUIRED");
  await assertStudentAccess(actor, studentId);
}

async function spentOn(db: Prisma.TransactionClient | typeof prisma, tenantId: string, studentId: string, date: Date) {
  const agg = await db.canteenOrder.aggregate({ where: { tenantId, studentId, forDate: date, status: { not: "CANCELLED" } }, _sum: { total: true } });
  return num(agg._sum.total);
}

function formatTxn(t: any) {
  return {
    id: t.id,
    type: t.type,
    amount: num(t.amount),
    balanceAfter: t.balanceAfter == null ? null : num(t.balanceAfter),
    status: t.status,
    method: t.method,
    orderId: t.orderId,
    gateway: t.gateway,
    transactionId: t.transactionId,
    remarks: t.remarks,
    createdAt: t.createdAt,
  };
}

export async function getWallet(actor: Actor, studentId: string) {
  await assertWalletAccess(actor, studentId);
  const w = await ensureWallet(prisma, actor.tenantId, studentId);
  const settings = await loadSettings(actor.tenantId);
  const today = todayDateOnly();
  const [recent, todaySpent, user] = await Promise.all([
    prisma.canteenWalletTxn.findMany({ where: { tenantId: actor.tenantId, walletId: w.id }, orderBy: { createdAt: "desc" }, take: 10 }),
    spentOn(prisma, actor.tenantId, studentId, today),
    prisma.user.findFirst({ where: { id: studentId, tenantId: actor.tenantId }, select: { firstName: true, lastName: true, uniqueId: true } }),
  ]);
  const balance = num(w.balance);
  return {
    studentId,
    student: { id: studentId, name: fullName(user), uniqueId: user?.uniqueId },
    balance,
    dailyLimit: w.dailyLimit == null ? null : num(w.dailyLimit),
    todaySpent,
    lowBalance: balance < settings.lowBalanceThreshold,
    lowBalanceThreshold: settings.lowBalanceThreshold,
    recent: recent.map(formatTxn),
  };
}

export async function myWallets(actor: Actor) {
  if (actor.role === "STUDENT") return [await getWallet(actor, actor.userId)];
  if (actor.role !== "PARENT") throw ApiError.forbidden("For parents and students", "RBAC_FORBIDDEN");
  const children = await getParentChildIds(actor.tenantId, actor.userId);
  const out = [];
  for (const c of children) out.push(await getWallet(actor, c));
  return out;
}

export async function listTransactions(actor: Actor, studentId: string, f: { type?: string; page: number; limit: number }) {
  await assertWalletAccess(actor, studentId);
  const where: Prisma.CanteenWalletTxnWhereInput = { tenantId: actor.tenantId, studentId, ...(f.type ? { type: f.type as any } : {}) };
  const [rows, total] = await Promise.all([
    prisma.canteenWalletTxn.findMany({ where, orderBy: { createdAt: "desc" }, skip: (f.page - 1) * f.limit, take: f.limit }),
    prisma.canteenWalletTxn.count({ where }),
  ]);
  return { items: rows.map(formatTxn), total };
}

export async function setDailyLimit(actor: Actor, studentId: string, dailyLimit: number | null) {
  if (actor.role === "STUDENT") throw ApiError.forbidden("A parent sets the daily limit", "RBAC_FORBIDDEN");
  if (actor.role === "PARENT") await assertStudentAccess(actor, studentId);
  else {
    requireSchoolStaff(actor, "Only a parent or the school administration can set the daily limit");
    await assertWalletAccess(actor, studentId);
  }
  const w = await ensureWallet(prisma, actor.tenantId, studentId);
  await prisma.canteenWallet.update({ where: { id: w.id }, data: { dailyLimit } });
  return getWallet(actor, studentId);
}

export async function listWallets(actor: Actor, f: { q?: string; classId?: string; sectionId?: string; lowOnly?: boolean; page: number; limit: number }) {
  await requireManager(actor);
  const settings = await loadSettings(actor.tenantId);
  const sWhere: Prisma.StudentWhereInput = { tenantId: actor.tenantId, isDeleted: false, status: "ACTIVE" };
  if (f.classId) sWhere.classId = f.classId;
  if (f.sectionId) sWhere.sectionId = f.sectionId;
  if (f.q) sWhere.user = { OR: [{ firstName: { contains: f.q, mode: "insensitive" } }, { lastName: { contains: f.q, mode: "insensitive" } }, { uniqueId: { contains: f.q, mode: "insensitive" } }] };
  const students = await prisma.student.findMany({
    where: sWhere,
    select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } }, class: { select: { name: true } }, section: { select: { name: true } } },
    orderBy: [{ class: { name: "asc" } }, { rollNumber: "asc" }],
    take: 5000,
  });
  const wallets = await prisma.canteenWallet.findMany({ where: { tenantId: actor.tenantId, studentId: { in: students.map((s) => s.userId) } } });
  const wBy = new Map(wallets.map((w) => [w.studentId, w]));
  let rows = students.map((s) => {
    const w = wBy.get(s.userId);
    const balance = w ? num(w.balance) : 0;
    return {
      studentId: s.userId,
      name: fullName(s.user),
      uniqueId: s.user.uniqueId,
      rollNumber: s.rollNumber,
      className: `${s.class.name} ${s.section.name}`.trim(),
      balance,
      dailyLimit: w?.dailyLimit == null ? null : num(w.dailyLimit),
      lowBalance: balance < settings.lowBalanceThreshold,
    };
  });
  if (f.lowOnly) rows = rows.filter((r) => r.lowBalance);
  const total = rows.length;
  return { items: rows.slice((f.page - 1) * f.limit, f.page * f.limit), total };
}

async function notifyFamily(tenantId: string, studentId: string, msg: { template: TemplateRef; data: Record<string, unknown>; priority?: "LOW" | "NORMAL" | "HIGH" }) {
  const parents = (await getParentsByStudent(tenantId, [studentId])).get(studentId) ?? [];
  await academicNotify({ tenantId, userIds: [...parents, studentId], template: msg.template, type: "FEE_DUE", priority: msg.priority, data: msg.data });
}

async function afterBalanceChange(tenantId: string, walletId: string) {
  try {
    const w = await prisma.canteenWallet.findUnique({ where: { id: walletId } });
    if (!w) return;
    const settings = await loadSettings(tenantId);
    const balance = num(w.balance);
    if (balance < settings.lowBalanceThreshold) {
      if (!w.lowBalanceNotifiedAt) {
        await prisma.canteenWallet.update({ where: { id: w.id }, data: { lowBalanceNotifiedAt: new Date() } });
        await notifyFamily(tenantId, w.studentId, {
          template: tpl("canteen.lowBalance", { balance }),
          data: { kind: "canteen-wallet", studentId: w.studentId },
          priority: "HIGH",
        });
      }
    } else if (w.lowBalanceNotifiedAt) {
      await prisma.canteenWallet.update({ where: { id: w.id }, data: { lowBalanceNotifiedAt: null } });
    }
  } catch (err: any) {
    logger.error(`[canteen] balance notify failed: ${err?.message}`);
  }
}

const CASH_METHODS: PaymentMethod[] = ["CASH", "BANK_TRANSFER", "CHEQUE", "JAZZCASH", "EASYPAYSA", "CARD"];

/**
 * Book a top-up received at a counter (canteen desk or cashier) and tell the family. The caller has
 * checked who may do it; `inTx` runs in the same transaction (the cashier's drawer entry).
 */
export async function recordTopUp(
  by: { tenantId: string; userId: string },
  studentId: string,
  input: { amount: number; method: PaymentMethod; remarks?: string | null; reference?: string | null },
  inTx?: (tx: Prisma.TransactionClient, txn: { id: string }) => Promise<void>
) {
  const amount = money(input.amount);
  const txn = await prisma.$transaction(async (tx) => {
    const w = await ensureWallet(tx, by.tenantId, studentId);
    const updated = await tx.canteenWallet.update({ where: { id: w.id }, data: { balance: { increment: amount } } });
    const row = await tx.canteenWalletTxn.create({
      data: { tenantId: by.tenantId, walletId: w.id, studentId, type: "TOPUP", amount, balanceAfter: updated.balance, method: input.method, recordedBy: by.userId, transactionId: input.reference ?? null, remarks: input.remarks ?? null },
    });
    await inTx?.(tx, row);
    return row;
  });
  await afterBalanceChange(by.tenantId, txn.walletId);
  await notifyFamily(by.tenantId, studentId, {
    template: tpl("canteen.topUp", { amount, balance: num(txn.balanceAfter), online: false }),
    data: { kind: "canteen-wallet", studentId },
    priority: "LOW",
  });
  return txn;
}

export async function topUpCash(actor: Actor, studentId: string, input: { amount: number; method?: PaymentMethod; remarks?: string | null; reference?: string | null }) {
  await requireManager(actor);
  await assertWalletAccess(actor, studentId);
  const method = input.method ?? "CASH";
  if (!CASH_METHODS.includes(method)) throw ApiError.badRequest("Use an online top-up for this method", "INVALID_METHOD");
  const txn = await recordTopUp(actor, studentId, { ...input, method });
  return { transaction: formatTxn(txn), wallet: await getWallet(actor, studentId) };
}

export async function topUpOnline(actor: Actor, studentId: string, input: { amount: number; method: OnlineMethod }) {
  if (actor.role !== "PARENT" && actor.role !== "STUDENT") throw ApiError.forbidden("Online top-up is for parents and students", "RBAC_FORBIDDEN");
  await assertStudentAccess(actor, studentId);
  const gateway = getPaymentGateway();
  if (!gateway) throw new ApiError("Online payments are not enabled for this school yet", 501, true, "GATEWAY_NOT_CONFIGURED");
  const amount = money(input.amount);
  const w = await ensureWallet(prisma, actor.tenantId, studentId);
  const payer = await prisma.user.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, phone: true, email: true } });
  const pending = await prisma.canteenWalletTxn.create({
    data: { tenantId: actor.tenantId, walletId: w.id, studentId, type: "TOPUP", amount, status: "PENDING", method: input.method, gateway: gateway.name, initiatedBy: actor.userId },
  });
  const session = await gateway.initiate({
    amount,
    currency: "PKR",
    reference: pending.id,
    method: input.method,
    description: "Canteen wallet top-up",
    item: { kind: "CANTEEN" },
    customer: { name: fullName(payer), phone: payer?.phone, email: payer?.email },
  });
  await prisma.canteenWalletTxn.update({ where: { id: pending.id }, data: { gatewayRef: session.gatewayRef } });
  return { transactionId: pending.id, gateway: gateway.name, isTestMode: gateway.isMock, amount, ...session };
}

/** Apply a gateway verdict to a pending top-up. Idempotent. */
export async function completeTopup(tenantId: string, gatewayRef: string, verdict: { status: "COMPLETED" | "FAILED"; transactionId: string | null }) {
  const t = await prisma.canteenWalletTxn.findFirst({ where: { tenantId, gatewayRef } });
  if (!t) throw ApiError.notFound("Top-up not found", "TOPUP_NOT_FOUND");
  if (t.status !== "PENDING") return { transaction: formatTxn(t), alreadyProcessed: true };
  if (verdict.status === "FAILED") {
    // Guarded on PENDING: a "failed" verdict racing a completed one must never relabel money
    // that was already credited (security review W4-3).
    const failed = await prisma.canteenWalletTxn.updateMany({ where: { id: t.id, status: "PENDING" }, data: { status: "FAILED" } });
    const now = await prisma.canteenWalletTxn.findUniqueOrThrow({ where: { id: t.id } });
    return { transaction: formatTxn(now), alreadyProcessed: failed.count !== 1 };
  }
  const done = await prisma.$transaction(async (tx) => {
    const claimed = await tx.canteenWalletTxn.updateMany({ where: { id: t.id, status: "PENDING" }, data: { status: "COMPLETED", transactionId: verdict.transactionId } });
    if (claimed.count !== 1) throw ApiError.conflict("Top-up already processed", "ALREADY_PROCESSED");
    const w = await tx.canteenWallet.update({ where: { id: t.walletId }, data: { balance: { increment: t.amount } } });
    return tx.canteenWalletTxn.update({ where: { id: t.id }, data: { balanceAfter: w.balance } });
  });
  await afterBalanceChange(tenantId, t.walletId);
  await notifyFamily(tenantId, t.studentId, {
    template: tpl("canteen.topUp", { amount: num(t.amount), balance: num(done.balanceAfter), online: true }),
    data: { kind: "canteen-wallet", studentId: t.studentId },
    priority: "LOW",
  });
  return { transaction: formatTxn(done), alreadyProcessed: false };
}

/** Mock gateway only: the payer confirms (or cancels) the simulated checkout. */
export async function confirmMockTopup(actor: Actor, txnId: string, success: boolean) {
  const gateway = getPaymentGateway();
  if (!gateway?.isMock) throw ApiError.notFound("Not available", "NOT_FOUND");
  const t = await prisma.canteenWalletTxn.findFirst({ where: { id: txnId, tenantId: actor.tenantId } });
  if (!t || !t.gatewayRef) throw ApiError.notFound("Top-up not found", "TOPUP_NOT_FOUND");
  if (t.initiatedBy !== actor.userId) throw ApiError.forbidden("Only the person who started this top-up can confirm it", "NOT_OWNER");
  // A top-up started through a real gateway is confirmed by that gateway only.
  if (t.gateway !== gateway.name) throw ApiError.badRequest("This top-up is confirmed by the payment provider, not here", "CONFIRM_NOT_ALLOWED");
  const verdict = await gateway.verify({ gatewayRef: t.gatewayRef, success });
  return completeTopup(actor.tenantId, t.gatewayRef, verdict);
}

// ═══════════════ Orders ═══════════════

async function formatOrders(tenantId: string, orders: any[]) {
  const ids = [...new Set(orders.map((o) => o.studentId))];
  const users = ids.length ? await prisma.user.findMany({ where: { tenantId, id: { in: ids } }, select: { id: true, firstName: true, lastName: true, uniqueId: true } }) : [];
  const uBy = new Map(users.map((u) => [u.id, u]));
  const classIds = [...new Set(orders.map((o) => o.classId).filter(Boolean))] as string[];
  const sectionIds = [...new Set(orders.map((o) => o.sectionId).filter(Boolean))] as string[];
  const [classes, sections] = await Promise.all([
    classIds.length ? prisma.class.findMany({ where: { tenantId, id: { in: classIds } }, select: { id: true, name: true } }) : [],
    sectionIds.length ? prisma.section.findMany({ where: { tenantId, id: { in: sectionIds } }, select: { id: true, name: true } }) : [],
  ]);
  const cBy = new Map(classes.map((c) => [c.id, c.name]));
  const sBy = new Map(sections.map((s) => [s.id, s.name]));
  return orders.map((o) => {
    const u = uBy.get(o.studentId);
    return {
      id: o.id,
      orderNumber: o.orderNumber,
      status: o.status as CanteenOrderStatus,
      forDate: keyOf(o.forDate),
      student: { id: o.studentId, name: fullName(u), uniqueId: u?.uniqueId },
      className: o.classId ? `${cBy.get(o.classId) ?? ""} ${o.sectionId ? sBy.get(o.sectionId) ?? "" : ""}`.trim() : null,
      classId: o.classId,
      sectionId: o.sectionId,
      placedByRole: o.placedByRole,
      total: num(o.total),
      refundedAmount: num(o.refundedAmount),
      notes: o.notes,
      items: (o.items ?? []).map((i: any) => ({ itemId: i.itemId, nameEn: i.nameEn, nameUr: i.nameUr, unitPrice: num(i.unitPrice), quantity: i.quantity, lineTotal: num(i.lineTotal) })),
      createdAt: o.createdAt,
      preparingAt: o.preparingAt,
      readyAt: o.readyAt,
      collectedAt: o.collectedAt,
      cancelledAt: o.cancelledAt,
      cancelReason: o.cancelReason,
    };
  });
}

export interface PlaceOrderInput {
  studentId?: string;
  forDate?: string;
  items: Array<{ itemId: string; quantity: number }>;
  notes?: string | null;
}

async function orderNumber(tx: Prisma.TransactionClient, tenantId: string, date: Date) {
  const key = keyOf(date).replace(/-/g, "").slice(2);
  const scope = `CNT:${tenantId}`;
  const c = await tx.idCounter.upsert({ where: { scope_prefix: { scope, prefix: key } }, create: { scope, prefix: key, lastValue: 1 }, update: { lastValue: { increment: 1 } } });
  return `L${key}-${String(c.lastValue).padStart(4, "0")}`;
}

export async function placeOrder(actor: Actor, input: PlaceOrderInput) {
  const settings = await loadSettings(actor.tenantId);
  let studentId: string;
  if (actor.role === "STUDENT") {
    if (input.studentId && input.studentId !== actor.userId) throw ApiError.forbidden("You can only order for yourself", "NOT_OWNER");
    if (!settings.allowStudentOrders) throw ApiError.forbidden("Lunch is ordered by parents at this school", "STUDENT_ORDERS_OFF");
    studentId = actor.userId;
  } else if (actor.role === "PARENT") {
    if (!input.studentId) throw ApiError.badRequest("Choose which child the order is for (studentId)", "STUDENT_REQUIRED");
    await assertStudentAccess(actor, input.studentId);
    studentId = input.studentId;
  } else throw ApiError.forbidden("Lunch is ordered by parents or students", "RBAC_FORBIDDEN");

  const student = await prisma.student.findFirst({ where: { userId: studentId, tenantId: actor.tenantId, isDeleted: false }, select: { status: true, classId: true, sectionId: true } });
  if (!student || student.status !== "ACTIVE") throw ApiError.badRequest("This student is not active", "STUDENT_INACTIVE");

  const date = input.forDate ? dateFromKey(input.forDate) : todayDateOnly();
  const state = orderingOpenFor(settings, date);
  if (!state.open) throw ApiError.conflict(state.reason!, "ORDERING_CLOSED");

  // Merge duplicate lines.
  const qty = new Map<string, number>();
  for (const l of input.items) qty.set(l.itemId, (qty.get(l.itemId) ?? 0) + l.quantity);
  if ([...qty.values()].some((q) => q > 10)) throw ApiError.badRequest("At most 10 of one item per order", "TOO_MANY");

  const order = await prisma.$transaction(async (tx) => {
    // One order at a time per school day (daily stock) and per student (wallet + limit).
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`cnt:${actor.tenantId}:${keyOf(date)}`}))`;
    const { items } = await menuItemsFor(tx, actor.tenantId, date);
    const byId = new Map(items.map((i) => [i.id, i]));
    const ordered = await orderedQty(tx, actor.tenantId, date, [...qty.keys()]);
    let total = 0;
    const lines = [];
    for (const [itemId, q] of qty) {
      const it = byId.get(itemId);
      if (!it) throw ApiError.badRequest("An item is not on the menu for this day", "ITEM_NOT_ON_MENU");
      if (it.dailyStock != null && (ordered.get(itemId) ?? 0) + q > it.dailyStock) {
        const left = Math.max(0, it.dailyStock - (ordered.get(itemId) ?? 0));
        throw ApiError.conflict(left === 0 ? `${it.nameEn} is sold out` : `Only ${left} ${it.nameEn} left`, "OUT_OF_STOCK");
      }
      const lineTotal = money(num(it.price) * q);
      total = money(total + lineTotal);
      lines.push({ tenantId: actor.tenantId, itemId, nameEn: it.nameEn, nameUr: it.nameUr, unitPrice: it.price, quantity: q, lineTotal });
    }
    if (total <= 0) throw ApiError.badRequest("The order is empty", "EMPTY_ORDER");
    const wallet = await ensureWallet(tx, actor.tenantId, studentId);
    if (wallet.dailyLimit != null) {
      const spent = await spentOn(tx, actor.tenantId, studentId, date);
      if (spent + total > num(wallet.dailyLimit) + 0.001) {
        throw ApiError.conflict(`Daily limit ${pkr(num(wallet.dailyLimit))} reached (${pkr(spent)} already ordered for this day)`, "DAILY_LIMIT_EXCEEDED");
      }
    }
    const debited = await tx.canteenWallet.updateMany({ where: { id: wallet.id, balance: { gte: total } }, data: { balance: { decrement: total } } });
    if (debited.count !== 1) throw ApiError.conflict(`Not enough balance (${pkr(num(wallet.balance))}) for this order (${pkr(total)}). Please top up.`, "INSUFFICIENT_BALANCE");
    const after = await tx.canteenWallet.findUniqueOrThrow({ where: { id: wallet.id } });
    const o = await tx.canteenOrder.create({
      data: {
        tenantId: actor.tenantId,
        orderNumber: await orderNumber(tx, actor.tenantId, date),
        studentId,
        classId: student.classId,
        sectionId: student.sectionId,
        placedBy: actor.userId,
        placedByRole: actor.role as UserRole,
        forDate: date,
        total,
        notes: input.notes ?? null,
        items: { create: lines },
      },
      include: { items: true },
    });
    await tx.canteenWalletTxn.create({ data: { tenantId: actor.tenantId, walletId: wallet.id, studentId, type: "ORDER", amount: -total, balanceAfter: after.balance, orderId: o.id, initiatedBy: actor.userId, remarks: `Order ${o.orderNumber}` } });
    return o;
  });
  await afterBalanceChange(actor.tenantId, (await ensureWallet(prisma, actor.tenantId, studentId)).id);
  return (await formatOrders(actor.tenantId, [order]))[0];
}

async function loadOrder(actor: Actor, id: string) {
  const o = await prisma.canteenOrder.findFirst({ where: { id, tenantId: actor.tenantId }, include: { items: true } });
  if (!o) throw ApiError.notFound("Order not found", "ORDER_NOT_FOUND");
  return o;
}

async function assertOrderVisible(actor: Actor, o: { studentId: string }) {
  if (await canManageCanteen(actor)) return;
  if (actor.role === "STUDENT" && o.studentId === actor.userId) return;
  if (actor.role === "PARENT" && (await getParentChildIds(actor.tenantId, actor.userId)).includes(o.studentId)) return;
  throw ApiError.forbidden("You can only see your own orders", "NOT_OWNER");
}

export async function getOrder(actor: Actor, id: string) {
  const o = await loadOrder(actor, id);
  await assertOrderVisible(actor, o);
  return (await formatOrders(actor.tenantId, [o]))[0];
}

export async function listOrders(actor: Actor, f: { date?: string; from?: string; to?: string; status?: CanteenOrderStatus; studentId?: string; classId?: string; sectionId?: string; page: number; limit: number }) {
  const where: Prisma.CanteenOrderWhereInput = { tenantId: actor.tenantId };
  if (!(await canManageCanteen(actor))) {
    if (actor.role === "STUDENT") {
      if (f.studentId && f.studentId !== actor.userId) throw ApiError.forbidden("You can only see your own orders", "NOT_OWNER");
      where.studentId = actor.userId;
    } else if (actor.role === "PARENT") {
      const children = await getParentChildIds(actor.tenantId, actor.userId);
      if (f.studentId && !children.includes(f.studentId)) throw ApiError.forbidden("You can only see your own children's orders", "NOT_OWNER");
      where.studentId = f.studentId ?? { in: children };
    } else throw ApiError.forbidden("Only the canteen manager can see orders", "DUTY_REQUIRED");
  } else {
    if (f.studentId) where.studentId = f.studentId;
    if (f.classId) where.classId = f.classId;
    if (f.sectionId) where.sectionId = f.sectionId;
  }
  if (f.date) where.forDate = dateFromKey(f.date);
  else if (f.from || f.to) where.forDate = { ...(f.from ? { gte: dateFromKey(f.from) } : {}), ...(f.to ? { lte: dateFromKey(f.to) } : {}) };
  if (f.status) where.status = f.status;
  const [rows, total] = await Promise.all([
    prisma.canteenOrder.findMany({ where, include: { items: true }, orderBy: [{ forDate: "desc" }, { createdAt: "desc" }], skip: (f.page - 1) * f.limit, take: f.limit }),
    prisma.canteenOrder.count({ where }),
  ]);
  return { items: await formatOrders(actor.tenantId, rows), total };
}

export async function cancelOrder(actor: Actor, id: string, reason?: string | null) {
  const o = await loadOrder(actor, id);
  await assertOrderVisible(actor, o);
  const manage = await canManageCanteen(actor);
  if (o.status === "CANCELLED") throw ApiError.conflict("This order is already cancelled", "ORDER_CLOSED");
  if (o.status === "COLLECTED") throw ApiError.conflict("This order was already collected", "ORDER_CLOSED");
  if (!manage) {
    if (o.status !== "PLACED") throw ApiError.conflict("The canteen has started preparing this order", "ORDER_IN_PROGRESS");
    const settings = await loadSettings(actor.tenantId);
    const state = orderingOpenFor({ ...settings, isOpen: true, openDays: [0, 1, 2, 3, 4, 5, 6], maxAdvanceDays: 3650 }, o.forDate);
    if (!state.open) throw ApiError.conflict("Orders can only be cancelled before the cutoff time", "ORDERING_CLOSED");
  }
  const refund = num(o.total);
  await prisma.$transaction(async (tx) => {
    // A family may cancel only while the kitchen has not started (re-checked atomically, W4-4).
    const res = await tx.canteenOrder.updateMany({
      where: { id, tenantId: actor.tenantId, status: manage ? { notIn: ["CANCELLED", "COLLECTED"] } : "PLACED" },
      data: { status: "CANCELLED", cancelledAt: new Date(), cancelledBy: actor.userId, cancelReason: reason ?? null, refundedAmount: refund },
    });
    if (res.count !== 1) throw ApiError.conflict("This order just changed, try again", "CONFLICT");
    if (refund > 0) {
      const w = await ensureWallet(tx, actor.tenantId, o.studentId);
      const after = await tx.canteenWallet.update({ where: { id: w.id }, data: { balance: { increment: refund } } });
      await tx.canteenWalletTxn.create({ data: { tenantId: actor.tenantId, walletId: w.id, studentId: o.studentId, type: "REFUND", amount: refund, balanceAfter: after.balance, orderId: o.id, initiatedBy: actor.userId, remarks: `Refund for order ${o.orderNumber}` } });
    }
  });
  const w = await ensureWallet(prisma, actor.tenantId, o.studentId);
  await afterBalanceChange(actor.tenantId, w.id);
  if (manage && o.placedBy !== actor.userId) {
    await notifyFamily(actor.tenantId, o.studentId, {
      template: tpl("canteen.orderCancelled", { order: o.orderNumber, forDate: keyOf(o.forDate), reason: reason ?? null, refund }),
      data: { kind: "canteen-order", orderId: o.id },
    });
  }
  return getOrder(actor, id);
}

const FLOW: CanteenOrderStatus[] = ["PLACED", "PREPARING", "READY", "COLLECTED"];

async function moveOrder(actor: Actor, o: { id: string; status: CanteenOrderStatus; studentId: string; orderNumber: string }, status: "PREPARING" | "READY" | "COLLECTED") {
  if (o.status === "CANCELLED") throw ApiError.conflict(`Order ${o.orderNumber} is cancelled`, "ORDER_CLOSED");
  if (FLOW.indexOf(status) <= FLOW.indexOf(o.status)) throw ApiError.conflict(`Order ${o.orderNumber} is already ${o.status.toLowerCase()}`, "INVALID_TRANSITION");
  const now = new Date();
  const data: Prisma.CanteenOrderUpdateManyMutationInput = { status, handledBy: actor.userId };
  if (status === "PREPARING") data.preparingAt = now;
  if (status === "READY") data.readyAt = now;
  if (status === "COLLECTED") data.collectedAt = now;
  const res = await prisma.canteenOrder.updateMany({ where: { id: o.id, status: o.status }, data });
  if (res.count !== 1) throw ApiError.conflict("This order just changed, try again", "CONFLICT");
  if (status === "READY") {
    await notifyFamily(actor.tenantId, o.studentId, { template: tpl("canteen.orderReady", { order: o.orderNumber }), data: { kind: "canteen-order", orderId: o.id } });
  }
}

export async function updateOrderStatus(actor: Actor, id: string, status: "PREPARING" | "READY" | "COLLECTED") {
  await requireManager(actor);
  const o = await loadOrder(actor, id);
  await moveOrder(actor, o, status);
  return getOrder(actor, id);
}

export async function bulkStatus(actor: Actor, input: { orderIds: string[]; status: "PREPARING" | "READY" | "COLLECTED" }) {
  await requireManager(actor);
  const orders = await prisma.canteenOrder.findMany({ where: { tenantId: actor.tenantId, id: { in: input.orderIds } } });
  if (orders.length !== new Set(input.orderIds).size) throw ApiError.notFound("Some orders were not found", "ORDER_NOT_FOUND");
  const results: Array<{ id: string; ok: boolean; message?: string }> = [];
  for (const o of orders) {
    try {
      await moveOrder(actor, o, input.status);
      results.push({ id: o.id, ok: true });
    } catch (err: any) {
      results.push({ id: o.id, ok: false, message: err?.message });
    }
  }
  return { updated: results.filter((r) => r.ok).length, results };
}

/** Kitchen view: a day's live orders grouped by item (with class split) and by class. */
export async function prepView(actor: Actor, dateKey?: string) {
  await requireManager(actor);
  const date = dateKey ? dateFromKey(dateKey) : todayDateOnly();
  const orders = await prisma.canteenOrder.findMany({ where: { tenantId: actor.tenantId, forDate: date, status: { not: "CANCELLED" } }, include: { items: true }, orderBy: { orderNumber: "asc" } });
  const formatted = await formatOrders(actor.tenantId, orders);
  type PrepRow = { itemId: string; nameEn: string; nameUr: string | null; quantity: number; pending: number; byClass: Record<string, number> };
  const byItem = new Map<string, PrepRow>();
  const byClass = new Map<string, { className: string; orders: typeof formatted }>();
  for (const o of formatted) {
    const cls = o.className || "—";
    if (!byClass.has(cls)) byClass.set(cls, { className: cls, orders: [] });
    byClass.get(cls)!.orders.push(o);
    for (const i of o.items) {
      const row: PrepRow = byItem.get(i.itemId) ?? { itemId: i.itemId, nameEn: i.nameEn, nameUr: i.nameUr, quantity: 0, pending: 0, byClass: {} };
      row.quantity += i.quantity;
      if (o.status !== "COLLECTED") row.pending += i.quantity;
      row.byClass[cls] = (row.byClass[cls] ?? 0) + i.quantity;
      byItem.set(i.itemId, row);
    }
  }
  const counts = Object.fromEntries(FLOW.map((s) => [s, formatted.filter((o) => o.status === s).length]));
  return {
    date: keyOf(date),
    totals: { orders: formatted.length, revenue: money(formatted.reduce((a, o) => a + o.total, 0)), ...counts },
    byItem: [...byItem.values()].sort((a, b) => b.quantity - a.quantity),
    byClass: [...byClass.values()].sort((a, b) => a.className.localeCompare(b.className)),
  };
}

// ═══════════════ Reports ═══════════════

function rangeOf(f: { from?: string; to?: string }) {
  const to = f.to ? dateFromKey(f.to) : todayDateOnly();
  const from = f.from ? dateFromKey(f.from) : addDays(to, -29);
  if (from.getTime() > to.getTime()) throw ApiError.badRequest("'from' is after 'to'", "INVALID_RANGE");
  if ((to.getTime() - from.getTime()) / 86400000 > 366) throw ApiError.badRequest("Choose at most one year", "INVALID_RANGE");
  return { from, to };
}

export async function salesReport(actor: Actor, f: { from?: string; to?: string }) {
  await requireManager(actor);
  const { from, to } = rangeOf(f);
  const orders = await prisma.canteenOrder.findMany({ where: { tenantId: actor.tenantId, forDate: { gte: from, lte: to } }, select: { forDate: true, total: true, status: true } });
  const days = new Map<string, { date: string; orders: number; revenue: number; cancelled: number }>();
  for (let d = from; d.getTime() <= to.getTime(); d = addDays(d, 1)) days.set(keyOf(d), { date: keyOf(d), orders: 0, revenue: 0, cancelled: 0 });
  for (const o of orders) {
    const row = days.get(keyOf(o.forDate))!;
    if (o.status === "CANCELLED") row.cancelled++;
    else {
      row.orders++;
      row.revenue = money(row.revenue + num(o.total));
    }
  }
  const list = [...days.values()];
  const topups = await prisma.canteenWalletTxn.aggregate({ where: { tenantId: actor.tenantId, type: "TOPUP", status: "COMPLETED", createdAt: { gte: schoolDayStart(keyOf(from)), lt: schoolDayBounds(keyOf(to)).end } }, _sum: { amount: true } });
  return {
    from: keyOf(from),
    to: keyOf(to),
    totals: { orders: list.reduce((a, r) => a + r.orders, 0), revenue: money(list.reduce((a, r) => a + r.revenue, 0)), cancelled: list.reduce((a, r) => a + r.cancelled, 0), topUps: num(topups._sum.amount) },
    days: list,
  };
}

export async function topItemsReport(actor: Actor, f: { from?: string; to?: string; limit: number }) {
  await requireManager(actor);
  const { from, to } = rangeOf(f);
  const rows = await prisma.canteenOrderItem.groupBy({
    by: ["itemId"],
    where: { tenantId: actor.tenantId, order: { forDate: { gte: from, lte: to }, status: { not: "CANCELLED" } } },
    _sum: { quantity: true, lineTotal: true },
    orderBy: { _sum: { quantity: "desc" } },
    take: f.limit,
  });
  const items = await prisma.canteenItem.findMany({ where: { tenantId: actor.tenantId, id: { in: rows.map((r) => r.itemId) } }, select: { id: true, nameEn: true, nameUr: true, category: true } });
  const byId = new Map(items.map((i) => [i.id, i]));
  return rows.map((r, i) => ({ rank: i + 1, item: byId.get(r.itemId) ?? { id: r.itemId }, quantity: r._sum.quantity ?? 0, revenue: num(r._sum.lineTotal) }));
}

export async function walletReport(actor: Actor) {
  await requireManager(actor);
  const settings = await loadSettings(actor.tenantId);
  const agg = await prisma.canteenWallet.aggregate({ where: { tenantId: actor.tenantId }, _sum: { balance: true }, _count: { _all: true } });
  // Same count as the wallet list with "Low balance only": every current pupil, also one who never topped up (Rs 0).
  const { total: low } = await listWallets(actor, { lowOnly: true, page: 1, limit: 1 });
  const pending = await prisma.canteenWalletTxn.count({ where: { tenantId: actor.tenantId, status: "PENDING" } });
  return { wallets: agg._count._all, totalBalance: num(agg._sum.balance), lowBalance: low, lowBalanceThreshold: settings.lowBalanceThreshold, pendingOnlineTopups: pending };
}
