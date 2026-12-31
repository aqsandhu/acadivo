// ═══════════════════════════════════════════════
// Fee Service (Pakistan) — fee structures (monthly / quarterly / annual / one-time,
// heads: tuition, admission, exam, transport …), per-student fee records per billing
// period, flexible discounts (percentage or fixed, sibling, scholarship …), instalments
// with their own due dates, payments (cash / bank / JazzCash / EasyPaisa labels; online
// through a gateway interface with a mock), receipts, due-date reminders, defaulters
// and collection summaries. Students and parents see only their own fees.
// Amounts are PKR, stored as Decimal(10,2), returned as numbers.
// ═══════════════════════════════════════════════

import { AuditAction, FeeFrequency, FeeStatus, FeeType, PaymentMethod, Prisma } from "@prisma/client";
import { prisma } from "../../lib/prisma";
import { ApiError } from "../../utils/ApiError";
import { logger } from "../../utils/logger";
import { audit } from "../auth/auth.audit";
import {
  Actor,
  assertClassSection,
  assertStudentAccess,
  fullName,
  getParentsByStudent,
  isStaff,
  scopedStudentIds,
} from "../academic-common/access";
import { academicNotify } from "../academic-common/notify";
import { tpl, TemplateRef } from "../../i18n/notificationTemplates";
import { addDays, addMonths, daysBetween, keyOf, pkDateKey, schoolDayStart, toDateOnly, todayDateOnly } from "../academic-common/dates";
import { renderReceiptPdf, ReceiptData } from "../academic-common/pdf";
import { loadLogo, schoolInfo } from "../academic-common/branding";
import { getPaymentGateway, OnlineMethod } from "./payment.gateway";
import { assertDrawerOpen, takeCash } from "../cash/drawer";
import { activeReversals } from "../cash/reversal.lookup";

// ── Money helpers ──

export const money = (x: number) => Math.round(x * 100) / 100;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));
const pkr = (x: number) => `Rs. ${money(x).toLocaleString("en-PK", { minimumFractionDigits: Number.isInteger(money(x)) ? 0 : 2 })}`;

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: "Cash",
  BANK_TRANSFER: "Bank transfer",
  EASYPAYSA: "EasyPaisa",
  JAZZCASH: "JazzCash",
  CHEQUE: "Cheque",
  CARD: "Card",
  ONLINE: "Online",
};

export const REMINDER_DAYS_BEFORE = Math.max(0, parseInt(process.env.FEE_REMINDER_DAYS_BEFORE || "3", 10) || 3);
export const OVERDUE_REMINDER_EVERY_DAYS = Math.max(1, parseInt(process.env.FEE_OVERDUE_REMINDER_EVERY_DAYS || "7", 10) || 7);

/** paid / partial / overdue / unpaid from amounts and due date (WAIVED is sticky). */
export function computeStatus(finalAmount: number, paidAmount: number, dueDate: Date, current?: FeeStatus, today: Date = todayDateOnly()): FeeStatus {
  if (current === "WAIVED") return "WAIVED";
  const balance = money(finalAmount - paidAmount);
  if (balance <= 0) return "PAID";
  if (toDateOnly(dueDate).getTime() < today.getTime()) return "OVERDUE";
  if (paidAmount > 0) return "PARTIAL";
  return "UNPAID";
}

function formatInstallment(i: any) {
  return {
    ...i,
    amount: num(i.amount),
    paidAmount: num(i.paidAmount),
    balance: money(num(i.amount) - num(i.paidAmount)),
    dueDate: i.dueDate,
  };
}

function formatPayment(p: any) {
  return { ...p, amount: num(p.amount), methodLabel: METHOD_LABEL[p.method as PaymentMethod] };
}

export function formatRecord(r: any) {
  const out: any = {
    ...r,
    amount: num(r.amount),
    discountAmount: num(r.discountAmount),
    fineAmount: num(r.fineAmount),
    finalAmount: num(r.finalAmount),
    paidAmount: num(r.paidAmount),
    balance: num(r.balance),
    isOverdue: num(r.balance) > 0 && r.status !== "WAIVED" && toDateOnly(r.dueDate).getTime() < todayDateOnly().getTime(),
  };
  if (r.feeStructure) out.feeStructure = { ...r.feeStructure, amount: num(r.feeStructure.amount), lateFeePerDay: r.feeStructure.lateFeePerDay == null ? null : num(r.feeStructure.lateFeePerDay) };
  if (r.installments) out.installments = r.installments.map(formatInstallment);
  if (r.payments) out.payments = r.payments.map(formatPayment);
  return out;
}

function formatStructure(s: any) {
  return { ...s, amount: num(s.amount), lateFeePerDay: s.lateFeePerDay == null ? null : num(s.lateFeePerDay) };
}

function formatDiscount(d: any) {
  return { ...d, amount: num(d.amount), type: d.percentage != null ? "PERCENTAGE" : "FIXED", value: d.percentage != null ? d.percentage : num(d.amount) };
}

const recordInclude = {
  feeStructure: { select: { id: true, name: true, feeType: true, frequency: true, amount: true, lateFeePerDay: true, academicYear: true } },
  student: {
    select: {
      userId: true,
      rollNumber: true,
      user: { select: { firstName: true, lastName: true, uniqueId: true } },
      class: { select: { id: true, name: true } },
      section: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.FeeRecordInclude;

const recordDetailInclude = {
  ...recordInclude,
  installments: { where: { isDeleted: false }, orderBy: { dueDate: "asc" as const } },
  payments: { where: { status: "COMPLETED" }, orderBy: { paidAt: "desc" as const } },
} satisfies Prisma.FeeRecordInclude;

function requireStaff(actor: Actor) {
  if (!isStaff(actor)) throw ApiError.forbidden("Only the principal/administration can manage fees", "RBAC_FORBIDDEN");
}

/** Collecting money, reminders and collection figures: the office and the school's cashier. */
function requireCollector(actor: Actor) {
  if (!isStaff(actor) && actor.role !== "CASHIER") throw ApiError.forbidden("Only the school office or the cashier can do this", "RBAC_FORBIDDEN");
}

function requireFeeViewer(actor: Actor) {
  if (actor.role === "TEACHER") throw ApiError.forbidden("Teachers do not have access to fee records", "RBAC_FORBIDDEN");
}

async function loadRecord(actor: Actor, id: string, include: Prisma.FeeRecordInclude = recordDetailInclude) {
  const r = await prisma.feeRecord.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false }, include });
  if (!r) throw ApiError.notFound("Fee record not found", "FEE_RECORD_NOT_FOUND");
  if (!isStaff(actor)) {
    requireFeeViewer(actor);
    await assertStudentAccess(actor, r.studentId);
  }
  return r;
}

/**
 * paidAt is a real instant: a [from, to] filter of school calendar days must use the instants at
 * which those days start in the school time zone (a payment at 02:00 PKT belongs to that PKT day).
 */
export function paidAtRange(from?: string, to?: string): Prisma.DateTimeFilter {
  return {
    ...(from ? { gte: schoolDayStart(keyOf(toDateOnly(from))) } : {}),
    ...(to ? { lt: schoolDayStart(keyOf(addDays(toDateOnly(to), 1))) } : {}),
  };
}

/** Keep stored statuses honest: unpaid/partial records past due become OVERDUE. */
export async function refreshOverdueStatuses(tenantId: string, date: Date | string = todayDateOnly()): Promise<number> {
  const today = toDateOnly(date);
  const res = await prisma.feeRecord.updateMany({
    where: { tenantId, isDeleted: false, status: { in: ["UNPAID", "PARTIAL"] }, dueDate: { lt: today }, balance: { gt: 0 } },
    data: { status: "OVERDUE" },
  });
  await prisma.installment.updateMany({
    where: { tenantId, isDeleted: false, status: { in: ["UNPAID", "PARTIAL"] }, dueDate: { lt: today } },
    data: { status: "OVERDUE" },
  });
  await accrueLateFees(tenantId, today);
  return res.count;
}

export const LATE_FEE_PREFIX = "Late fee";

/** Late fee owed on a bill: days late × the fee head's rate, never more than the fee itself. */
export function lateFeeFor(amount: number, perDay: number, dueDate: Date, today: Date): { days: number; fine: number } {
  const days = Math.max(0, daysBetween(toDateOnly(dueDate), today));
  if (!(perDay > 0) || days === 0) return { days, fine: 0 };
  return { days, fine: money(Math.min(amount, days * perDay)) };
}

/**
 * Add the fee head's "late fee per day" to bills that are past their due date and still have a
 * balance. The fine grows daily until the bill is paid (capped at the fee itself). A fine typed
 * in by hand (any other fine reason) is left alone, and so are bills on an instalment plan.
 */
export async function accrueLateFees(tenantId: string, date: Date | string = todayDateOnly()): Promise<number> {
  const today = toDateOnly(date);
  const rows = await prisma.feeRecord.findMany({
    where: {
      tenantId,
      isDeleted: false,
      status: { notIn: ["PAID", "WAIVED"] },
      balance: { gt: 0 },
      dueDate: { lt: today },
      feeStructure: { lateFeePerDay: { gt: 0 } },
      installments: { none: { isDeleted: false } },
    },
    select: { id: true, amount: true, discountAmount: true, fineAmount: true, fineReason: true, paidAmount: true, dueDate: true, status: true, feeStructure: { select: { lateFeePerDay: true } } },
  });
  let changed = 0;
  for (const r of rows) {
    if (num(r.fineAmount) > 0 && !(r.fineReason ?? "").startsWith(LATE_FEE_PREFIX)) continue; // manual fine
    const perDay = num(r.feeStructure.lateFeePerDay);
    const { days, fine } = lateFeeFor(num(r.amount), perDay, r.dueDate, today);
    if (fine === num(r.fineAmount)) continue;
    const finalAmount = money(num(r.amount) - num(r.discountAmount) + fine);
    const balance = money(finalAmount - num(r.paidAmount));
    if (balance <= 0) continue;
    await prisma.feeRecord.update({
      where: { id: r.id },
      data: { fineAmount: fine, fineReason: `${LATE_FEE_PREFIX}: ${days} days x Rs ${perDay}`, finalAmount, balance, status: computeStatus(finalAmount, num(r.paidAmount), r.dueDate, r.status, today) },
    });
    changed++;
  }
  return changed;
}

async function notifyStudentAndParents(tenantId: string, studentId: string, n: { template: TemplateRef; type: "FEE_DUE"; priority?: "LOW" | "NORMAL" | "HIGH"; senderId?: string; data: Record<string, unknown> }) {
  const parents = await getParentsByStudent(tenantId, [studentId]);
  return academicNotify({ tenantId, userIds: [studentId, ...(parents.get(studentId) ?? [])], ...n });
}

// ═══════════════ Fee structures ═══════════════

export interface StructureInput {
  name: string;
  description?: string | null;
  classId?: string | null;
  feeType: FeeType;
  amount: number;
  frequency: FeeFrequency;
  dueDay?: number | null;
  lateFeePerDay?: number | null;
  academicYear: string;
  isActive?: boolean;
}

export async function createStructure(actor: Actor, input: StructureInput) {
  requireStaff(actor);
  if (input.classId) await assertClassSection(actor.tenantId, input.classId);
  // The same name for the same class and year would give two heads nobody can tell apart.
  const twin = await prisma.feeStructure.findFirst({
    where: { tenantId: actor.tenantId, isDeleted: false, classId: input.classId ?? null, academicYear: input.academicYear, name: { equals: input.name, mode: "insensitive" } },
    select: { id: true },
  });
  if (twin) throw ApiError.conflict("A fee head with this name already exists for this class and year", "FEE_STRUCTURE_EXISTS");
  const s = await prisma.feeStructure.create({
    data: {
      tenantId: actor.tenantId,
      name: input.name,
      description: input.description ?? null,
      classId: input.classId ?? null,
      feeType: input.feeType,
      amount: input.amount,
      frequency: input.frequency,
      dueDay: input.dueDay ?? null,
      lateFeePerDay: input.lateFeePerDay ?? null,
      academicYear: input.academicYear,
      isActive: input.isActive ?? true,
      createdBy: actor.userId,
    },
    include: { class: { select: { id: true, name: true } } },
  });
  return formatStructure(s);
}

export async function listStructures(actor: Actor, f: { classId?: string; academicYear?: string; feeType?: FeeType; isActive?: boolean; studentId?: string }) {
  requireFeeViewer(actor);
  const where: Prisma.FeeStructureWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.academicYear) where.academicYear = f.academicYear;
  if (f.feeType) where.feeType = f.feeType;
  if (f.isActive !== undefined) where.isActive = f.isActive;
  if (isStaff(actor) || actor.role === "CASHIER") {
    if (f.classId) where.OR = [{ classId: f.classId }, { classId: null }];
  } else {
    const ids = (await scopedStudentIds(actor, f.studentId)) ?? [];
    const classes = await prisma.student.findMany({ where: { tenantId: actor.tenantId, userId: { in: ids } }, select: { classId: true } });
    where.OR = [{ classId: { in: classes.map((c) => c.classId) } }, { classId: null }];
    where.isActive = true;
  }
  const rows = await prisma.feeStructure.findMany({ where, include: { class: { select: { id: true, name: true } } }, orderBy: [{ academicYear: "desc" }, { name: "asc" }] });
  return rows.map(formatStructure);
}

export async function getStructure(actor: Actor, id: string) {
  requireStaff(actor);
  const s = await prisma.feeStructure.findFirst({
    where: { id, tenantId: actor.tenantId, isDeleted: false },
    include: { class: { select: { id: true, name: true } }, _count: { select: { feeRecords: { where: { isDeleted: false } } } } },
  });
  if (!s) throw ApiError.notFound("Fee structure not found", "FEE_STRUCTURE_NOT_FOUND");
  return formatStructure(s);
}

export async function updateStructure(actor: Actor, id: string, input: Partial<StructureInput>) {
  await getStructure(actor, id);
  if (input.classId) await assertClassSection(actor.tenantId, input.classId);
  const s = await prisma.feeStructure.update({
    where: { id },
    data: {
      ...(input.name !== undefined ? { name: input.name } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.classId !== undefined ? { classId: input.classId } : {}),
      ...(input.feeType !== undefined ? { feeType: input.feeType } : {}),
      ...(input.amount !== undefined ? { amount: input.amount } : {}),
      ...(input.frequency !== undefined ? { frequency: input.frequency } : {}),
      ...(input.dueDay !== undefined ? { dueDay: input.dueDay } : {}),
      ...(input.lateFeePerDay !== undefined ? { lateFeePerDay: input.lateFeePerDay } : {}),
      ...(input.academicYear !== undefined ? { academicYear: input.academicYear } : {}),
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      updatedBy: actor.userId,
    },
    include: { class: { select: { id: true, name: true } } },
  });
  return formatStructure(s);
}

export async function deleteStructure(actor: Actor, id: string, opts: { force?: boolean } = {}) {
  await getStructure(actor, id);
  if (!opts.force) {
    const bills = await prisma.feeRecord.count({ where: { tenantId: actor.tenantId, feeStructureId: id, isDeleted: false } });
    if (bills > 0) throw new ApiError(`This fee head already has ${bills} fee bills`, 409, true, "FEE_STRUCTURE_IN_USE", { bills });
  }
  await prisma.feeStructure.update({ where: { id }, data: { isActive: false, isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } });
  return { id, deleted: true };
}

// ═══════════════ Discounts ═══════════════

type DiscountRow = { amount: Prisma.Decimal; percentage: number | null; reason: string | null; category: string | null };

function discountValue(d: DiscountRow, base: number): number {
  return money(d.percentage != null ? (base * d.percentage) / 100 : num(d.amount));
}

async function applicableDiscounts(tenantId: string, studentId: string, feeStructureId: string, on: Date) {
  // A bill made today for an earlier due date (late billing) still gets a discount that is
  // already in force today; the expiry is judged against the bill's own due date.
  const today = todayDateOnly();
  const startedBy = on.getTime() < today.getTime() ? today : on;
  return prisma.feeDiscount.findMany({
    where: {
      tenantId,
      studentId,
      isActive: true,
      isDeleted: false,
      OR: [{ feeStructureId }, { feeStructureId: null }],
      effectiveDate: { lte: startedBy },
      AND: [{ OR: [{ expiryDate: null }, { expiryDate: { gte: on } }] }],
    },
  });
}

export interface DiscountInput {
  studentId: string;
  feeStructureId?: string | null;
  type: "PERCENTAGE" | "FIXED";
  value: number;
  category?: string;
  reason?: string | null;
  effectiveDate?: string;
  expiryDate?: string | null;
  applyToOpenRecords?: boolean;
}

/** Add this discount to the student's open (unpaid/partial/overdue) records it applies to. */
async function applyDiscountToOpen(actor: Actor, d: { id: string; studentId: string; feeStructureId: string | null; amount: Prisma.Decimal; percentage: number | null; reason: string | null; category: string | null }) {
  const open = await prisma.feeRecord.findMany({
    where: { tenantId: actor.tenantId, studentId: d.studentId, isDeleted: false, status: { in: ["UNPAID", "PARTIAL", "OVERDUE"] }, ...(d.feeStructureId ? { feeStructureId: d.feeStructureId } : {}) },
  });
  let applied = 0;
  for (const r of open) {
    const value = Math.min(discountValue(d, num(r.amount)), money(num(r.finalAmount) - num(r.paidAmount)));
    if (value <= 0) continue;
    const discountAmount = money(num(r.discountAmount) + value);
    const finalAmount = money(num(r.amount) - discountAmount + num(r.fineAmount));
    const balance = money(finalAmount - num(r.paidAmount));
    await prisma.feeRecord.update({
      where: { id: r.id },
      data: {
        discountAmount,
        discountReason: [r.discountReason, d.reason || d.category].filter(Boolean).join("; ").slice(0, 190),
        finalAmount,
        balance,
        status: computeStatus(finalAmount, num(r.paidAmount), r.dueDate, r.status),
        updatedBy: actor.userId,
      },
    });
    await rebalanceInstallments(r.id);
    applied++;
  }
  return applied;
}

export async function createDiscount(actor: Actor, input: DiscountInput) {
  requireStaff(actor);
  await assertStudentAccess(actor, input.studentId);
  if (input.feeStructureId) await getStructure(actor, input.feeStructureId);
  if (input.type === "PERCENTAGE" && input.value > 100) throw ApiError.badRequest("Percentage cannot exceed 100", "INVALID_DISCOUNT");
  const d = await prisma.feeDiscount.create({
    data: {
      tenantId: actor.tenantId,
      studentId: input.studentId,
      feeStructureId: input.feeStructureId ?? null,
      amount: input.type === "FIXED" ? input.value : 0,
      percentage: input.type === "PERCENTAGE" ? input.value : null,
      category: input.category ?? "OTHER",
      reason: input.reason ?? null,
      approvedBy: actor.userId,
      effectiveDate: input.effectiveDate ? toDateOnly(input.effectiveDate) : todayDateOnly(),
      expiryDate: input.expiryDate ? toDateOnly(input.expiryDate) : null,
      createdBy: actor.userId,
    },
  });
  const appliedToRecords = input.applyToOpenRecords ? await applyDiscountToOpen(actor, d) : 0;
  return { ...formatDiscount(d), appliedToRecords };
}

export async function listDiscounts(actor: Actor, f: { studentId?: string; feeStructureId?: string; category?: string; isActive?: boolean }) {
  requireFeeViewer(actor);
  const where: Prisma.FeeDiscountWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.feeStructureId) where.feeStructureId = f.feeStructureId;
  if (f.category) where.category = f.category;
  if (f.isActive !== undefined) where.isActive = f.isActive;
  const scoped = await scopedStudentIds(actor, f.studentId);
  if (scoped) where.studentId = { in: scoped };
  const rows = await prisma.feeDiscount.findMany({
    where,
    include: {
      feeStructure: { select: { id: true, name: true } },
      student: { select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } } } },
    },
    orderBy: { createdAt: "desc" },
  });
  return rows.map(formatDiscount);
}

export async function updateDiscount(actor: Actor, id: string, input: { isActive?: boolean; reason?: string | null; expiryDate?: string | null; value?: number }) {
  requireStaff(actor);
  const d = await prisma.feeDiscount.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!d) throw ApiError.notFound("Discount not found", "DISCOUNT_NOT_FOUND");
  if (input.value !== undefined && d.percentage != null && input.value > 100) throw ApiError.badRequest("Percentage cannot exceed 100", "INVALID_DISCOUNT");
  const row = await prisma.feeDiscount.update({
    where: { id },
    data: {
      ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      ...(input.reason !== undefined ? { reason: input.reason } : {}),
      ...(input.expiryDate !== undefined ? { expiryDate: input.expiryDate ? toDateOnly(input.expiryDate) : null } : {}),
      ...(input.value !== undefined ? (d.percentage != null ? { percentage: input.value } : { amount: input.value }) : {}),
      updatedBy: actor.userId,
    },
  });
  return formatDiscount(row);
}

export async function deleteDiscount(actor: Actor, id: string) {
  requireStaff(actor);
  const d = await prisma.feeDiscount.findFirst({ where: { id, tenantId: actor.tenantId, isDeleted: false } });
  if (!d) throw ApiError.notFound("Discount not found", "DISCOUNT_NOT_FOUND");
  await prisma.feeDiscount.update({ where: { id }, data: { isActive: false, isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } });
  return { id, deleted: true };
}

/**
 * Sibling discount: for every family (shared parent) with 2+ active children, the
 * child admitted first pays in full; each younger sibling gets the discount
 * (skipped if they already have an active SIBLING discount for the same scope).
 */
export async function applySiblingDiscount(actor: Actor, input: { type: "PERCENTAGE" | "FIXED"; value: number; feeStructureId?: string | null; effectiveDate?: string; expiryDate?: string | null; applyToOpenRecords?: boolean }) {
  requireStaff(actor);
  if (input.feeStructureId) await getStructure(actor, input.feeStructureId);
  const links = await prisma.studentParent.findMany({
    where: { tenantId: actor.tenantId, isDeleted: false, student: { status: "ACTIVE", isDeleted: false } },
    select: { parentId: true, studentId: true, student: { select: { admissionDate: true, createdAt: true } } },
  });
  const families = new Map<string, Array<{ studentId: string; admitted: Date }>>();
  for (const l of links) {
    if (!families.has(l.parentId)) families.set(l.parentId, []);
    families.get(l.parentId)!.push({ studentId: l.studentId, admitted: l.student.admissionDate ?? l.student.createdAt });
  }
  const eligible = new Set<string>();
  const firstChildren = new Set<string>();
  for (const kids of families.values()) {
    const uniq = [...new Map(kids.map((k) => [k.studentId, k])).values()].sort((a, b) => a.admitted.getTime() - b.admitted.getTime() || a.studentId.localeCompare(b.studentId));
    if (uniq.length < 2) continue;
    firstChildren.add(uniq[0].studentId);
    for (const k of uniq.slice(1)) eligible.add(k.studentId);
  }
  // A child who is the eldest in one family link but younger in another keeps the discount.
  const existing = await prisma.feeDiscount.findMany({
    where: { tenantId: actor.tenantId, category: "SIBLING", isActive: true, isDeleted: false, feeStructureId: input.feeStructureId ?? null, studentId: { in: [...eligible] } },
    select: { studentId: true },
  });
  const already = new Set(existing.map((e) => e.studentId));
  let created = 0;
  let appliedToRecords = 0;
  for (const studentId of eligible) {
    if (already.has(studentId)) continue;
    const r = await createDiscount(actor, {
      studentId,
      feeStructureId: input.feeStructureId ?? null,
      type: input.type,
      value: input.value,
      category: "SIBLING",
      reason: "Sibling discount",
      effectiveDate: input.effectiveDate,
      expiryDate: input.expiryDate ?? null,
      applyToOpenRecords: input.applyToOpenRecords,
    });
    created++;
    appliedToRecords += r.appliedToRecords;
  }
  return { families: [...families.values()].filter((k) => new Set(k.map((x) => x.studentId)).size > 1).length, eligible: eligible.size, created, skippedExisting: already.size, appliedToRecords };
}

// ═══════════════ Fee records ═══════════════

function defaultPeriod(frequency: FeeFrequency, due: Date, academicYear: string): string {
  const k = keyOf(due);
  switch (frequency) {
    case "MONTHLY": return k.slice(0, 7);
    case "QUARTERLY": return `${k.slice(0, 4)}-Q${Math.floor(due.getUTCMonth() / 3) + 1}`;
    case "SEMESTERLY": return `${k.slice(0, 4)}-H${due.getUTCMonth() < 6 ? 1 : 2}`;
    case "YEARLY": return academicYear;
    default: return "ONE_TIME";
  }
}

const PERIOD_FORMAT: Partial<Record<FeeFrequency, { re: RegExp; example: string }>> = {
  MONTHLY: { re: /^\d{4}-(0[1-9]|1[0-2])$/, example: "2026-12" },
  QUARTERLY: { re: /^\d{4}-Q[1-4]$/, example: "2026-Q4" },
  SEMESTERLY: { re: /^\d{4}-H[12]$/, example: "2026-H2" },
  YEARLY: { re: /^\d{4}-\d{4}$/, example: "2026-2027" },
};

/**
 * One bill per student, fee head and period: so the period must be written one way only
 * (a free-text period would let the same month be billed twice). One-time fees keep a free label.
 */
export function assertPeriod(frequency: FeeFrequency, period: string) {
  const f = PERIOD_FORMAT[frequency];
  if (f && !f.re.test(period)) {
    throw new ApiError(`Write the period like ${f.example}`, 400, true, "INVALID_PERIOD", { example: f.example, frequency });
  }
}

export interface GenerateInput {
  feeStructureId: string;
  dueDate: string;
  period?: string;
  classId?: string;
  sectionId?: string;
  studentIds?: string[];
  notify?: boolean;
}

/** Bill every targeted student for one structure + period (idempotent per student/structure/period). */
export async function generateRecords(actor: Actor, input: GenerateInput) {
  requireStaff(actor);
  const structure = await prisma.feeStructure.findFirst({ where: { id: input.feeStructureId, tenantId: actor.tenantId, isDeleted: false } });
  if (!structure) throw ApiError.notFound("Fee structure not found", "FEE_STRUCTURE_NOT_FOUND");
  if (!structure.isActive) throw ApiError.badRequest("This fee structure is inactive", "FEE_STRUCTURE_INACTIVE");
  const dueDate = toDateOnly(input.dueDate);
  const period = input.period ?? defaultPeriod(structure.frequency, dueDate, structure.academicYear);
  assertPeriod(structure.frequency, period);

  const classId = input.classId ?? structure.classId ?? undefined;
  if (input.classId && structure.classId && input.classId !== structure.classId) throw ApiError.badRequest("This fee structure belongs to another class", "CLASS_MISMATCH");
  if (classId) await assertClassSection(actor.tenantId, classId, input.sectionId);
  const students = await prisma.student.findMany({
    where: {
      tenantId: actor.tenantId,
      status: "ACTIVE",
      ...(input.studentIds?.length ? { userId: { in: input.studentIds } } : {}),
      ...(classId ? { classId } : {}),
      ...(input.sectionId ? { sectionId: input.sectionId } : {}),
    },
    select: { userId: true },
  });
  if (input.studentIds?.length && students.length !== new Set(input.studentIds).size) {
    const found = new Set(students.map((s) => s.userId));
    throw new ApiError("Some students were not found (or are not in this class)", 400, true, "STUDENT_NOT_FOUND", { studentIds: input.studentIds.filter((id) => !found.has(id)) });
  }
  const existing = await prisma.feeRecord.findMany({
    where: { tenantId: actor.tenantId, feeStructureId: structure.id, period, isDeleted: false, studentId: { in: students.map((s) => s.userId) } },
    select: { studentId: true },
  });
  const skip = new Set(existing.map((e) => e.studentId));
  const amount = num(structure.amount);
  const created: any[] = [];
  for (const s of students) {
    if (skip.has(s.userId)) continue;
    const discounts = await applicableDiscounts(actor.tenantId, s.userId, structure.id, dueDate);
    const discountAmount = Math.min(amount, money(discounts.reduce((sum, d) => sum + discountValue(d, amount), 0)));
    const finalAmount = money(amount - discountAmount);
    created.push(
      await prisma.feeRecord.create({
        data: {
          tenantId: actor.tenantId,
          studentId: s.userId,
          feeStructureId: structure.id,
          amount,
          discountAmount: discountAmount || null,
          discountReason: discounts.map((d) => d.reason || d.category).filter(Boolean).join("; ").slice(0, 190) || null,
          finalAmount,
          paidAmount: 0,
          balance: finalAmount,
          status: finalAmount <= 0 ? "WAIVED" : computeStatus(finalAmount, 0, dueDate),
          dueDate,
          period,
          createdBy: actor.userId,
        },
      })
    );
  }
  let notified = 0;
  if (input.notify !== false) {
    const due = keyOf(dueDate);
    for (const r of created) {
      if (num(r.balance) <= 0) continue;
      notified += await notifyStudentAndParents(actor.tenantId, r.studentId, {
        template: tpl("fee.issued", { fee: structure.name, period, amount: num(r.finalAmount), discount: num(r.discountAmount), dueDate: due }),
        type: "FEE_DUE",
        senderId: actor.userId,
        data: { kind: "fee-record", feeRecordId: r.id, studentId: r.studentId },
      });
    }
  }
  return { period, created: created.length, skippedExisting: skip.size, notified, records: created.map(formatRecord) };
}

export interface RecordInput {
  studentId: string;
  feeStructureId: string;
  amount?: number;
  dueDate: string;
  period?: string;
  discountAmount?: number;
  discountReason?: string | null;
  fineAmount?: number;
  fineReason?: string | null;
  remarks?: string | null;
}

export async function createRecord(actor: Actor, input: RecordInput) {
  requireStaff(actor);
  await assertStudentAccess(actor, input.studentId);
  const structure = await prisma.feeStructure.findFirst({ where: { id: input.feeStructureId, tenantId: actor.tenantId, isDeleted: false } });
  if (!structure) throw ApiError.notFound("Fee structure not found", "FEE_STRUCTURE_NOT_FOUND");
  const dueDate = toDateOnly(input.dueDate);
  const period = input.period ?? defaultPeriod(structure.frequency, dueDate, structure.academicYear);
  const dup = await prisma.feeRecord.findFirst({ where: { tenantId: actor.tenantId, studentId: input.studentId, feeStructureId: structure.id, period, isDeleted: false } });
  if (dup) throw ApiError.conflict(`This student already has a ${structure.name} record for ${period}`, "FEE_RECORD_EXISTS");
  const amount = input.amount ?? num(structure.amount);
  const discountAmount = money(input.discountAmount ?? 0);
  const fineAmount = money(input.fineAmount ?? 0);
  if (discountAmount > amount + fineAmount) throw ApiError.badRequest("Discount cannot exceed the fee", "INVALID_DISCOUNT");
  const finalAmount = money(amount - discountAmount + fineAmount);
  const r = await prisma.feeRecord.create({
    data: {
      tenantId: actor.tenantId,
      studentId: input.studentId,
      feeStructureId: structure.id,
      amount,
      discountAmount: discountAmount || null,
      discountReason: input.discountReason ?? null,
      fineAmount: fineAmount || null,
      fineReason: input.fineReason ?? null,
      finalAmount,
      paidAmount: 0,
      balance: finalAmount,
      status: finalAmount <= 0 ? "WAIVED" : computeStatus(finalAmount, 0, dueDate),
      dueDate,
      period,
      remarks: input.remarks ?? null,
      createdBy: actor.userId,
    },
    include: recordDetailInclude,
  });
  await notifyStudentAndParents(actor.tenantId, r.studentId, {
    template: tpl("fee.issued", { fee: structure.name, period, amount: finalAmount, discount: 0, dueDate: keyOf(dueDate) }),
    type: "FEE_DUE",
    senderId: actor.userId,
    data: { kind: "fee-record", feeRecordId: r.id, studentId: r.studentId },
  });
  return formatRecord(r);
}

export interface RecordFilters {
  studentId?: string;
  classId?: string;
  sectionId?: string;
  status?: FeeStatus;
  feeStructureId?: string;
  feeType?: FeeType;
  period?: string;
  dueFrom?: string;
  dueTo?: string;
  overdueOnly?: boolean;
  search?: string;
  page: number;
  limit: number;
}

/** Every word must match the student's first/last name, ID or roll number. */
export function studentSearchWhere(search?: string): Prisma.StudentWhereInput | undefined {
  const words = (search ?? "").trim().split(/\s+/).filter(Boolean).slice(0, 4);
  if (!words.length) return undefined;
  return {
    AND: words.map((w) => ({
      OR: [
        { rollNumber: { contains: w, mode: "insensitive" as const } },
        { user: { OR: [{ firstName: { contains: w, mode: "insensitive" as const } }, { lastName: { contains: w, mode: "insensitive" as const } }, { uniqueId: { contains: w, mode: "insensitive" as const } }] } },
      ],
    })),
  };
}

export async function listRecords(actor: Actor, f: RecordFilters) {
  requireFeeViewer(actor);
  await refreshOverdueStatuses(actor.tenantId);
  const where: Prisma.FeeRecordWhereInput = { tenantId: actor.tenantId, isDeleted: false };
  if (f.status) where.status = f.status;
  if (f.feeStructureId) where.feeStructureId = f.feeStructureId;
  if (f.feeType) where.feeStructure = { feeType: f.feeType };
  if (f.period) where.period = f.period;
  if (f.dueFrom || f.dueTo) where.dueDate = { ...(f.dueFrom ? { gte: toDateOnly(f.dueFrom) } : {}), ...(f.dueTo ? { lte: toDateOnly(f.dueTo) } : {}) };
  if (f.overdueOnly) {
    where.balance = { gt: 0 };
    where.dueDate = { lt: todayDateOnly() };
    where.status = { not: "WAIVED" };
  }
  const scoped = await scopedStudentIds(actor, f.studentId);
  if (scoped) where.studentId = { in: scoped };
  const byName = studentSearchWhere(f.search);
  if (f.classId || f.sectionId || byName) where.student = { ...(f.classId ? { classId: f.classId } : {}), ...(f.sectionId ? { sectionId: f.sectionId } : {}), ...(byName ?? {}) };

  const [items, total, agg] = await Promise.all([
    prisma.feeRecord.findMany({ where, include: recordInclude, orderBy: [{ dueDate: "desc" }, { createdAt: "desc" }], skip: (f.page - 1) * f.limit, take: f.limit }),
    prisma.feeRecord.count({ where }),
    prisma.feeRecord.aggregate({ where, _sum: { finalAmount: true, paidAmount: true, balance: true } }),
  ]);
  return {
    items: items.map(formatRecord),
    total,
    totals: { billed: num(agg._sum.finalAmount), paid: num(agg._sum.paidAmount), balance: num(agg._sum.balance) },
  };
}

export async function getRecord(actor: Actor, id: string) {
  await refreshOverdueStatuses(actor.tenantId);
  return formatRecord(await loadRecord(actor, id));
}

export interface RecordCorrection {
  amount?: number;
  discountAmount?: number;
  discountReason?: string | null;
  fineAmount?: number;
  fineReason?: string | null;
  dueDate?: string;
  remarks?: string | null;
  /** Why the office corrected the bill: the family reads it, and it stays in the audit log. */
  reason?: string;
}

/** The office corrects a bill (fee, discount, fine, due date). Never below what is already paid. */
export async function updateRecord(actor: Actor, id: string, input: RecordCorrection) {
  requireStaff(actor);
  await loadRecord(actor, id, {});
  const { before, after } = await prisma.$transaction(async (tx) => {
    // The same lock as a payment: a fee being paid at the counter this second is seen here.
    await tx.$queryRaw`SELECT "id" FROM "FeeRecord" WHERE "id" = ${id} FOR UPDATE`;
    const r = await tx.feeRecord.findUniqueOrThrow({ where: { id }, include: { feeStructure: { select: { name: true, lateFeePerDay: true } } } });
    if (r.status === "WAIVED") throw ApiError.badRequest("This fee has been waived", "FEE_WAIVED");
    const amount = input.amount ?? num(r.amount);
    const discountAmount = input.discountAmount ?? num(r.discountAmount);
    const dueDate = input.dueDate ? toDateOnly(input.dueDate) : r.dueDate;
    let fineAmount = input.fineAmount ?? num(r.fineAmount);
    let fineReason = input.fineReason !== undefined ? input.fineReason : r.fineReason;
    // A late fee that was added by itself follows the corrected fee and date.
    if (input.fineAmount === undefined && fineAmount > 0 && (r.fineReason ?? "").startsWith(LATE_FEE_PREFIX) && (amount !== num(r.amount) || dueDate.getTime() !== r.dueDate.getTime())) {
      const perDay = num(r.feeStructure.lateFeePerDay);
      const late = lateFeeFor(amount, perDay, dueDate, todayDateOnly());
      fineAmount = late.fine;
      fineReason = late.fine > 0 ? `${LATE_FEE_PREFIX}: ${late.days} days x Rs ${perDay}` : null;
    }
    if (discountAmount > amount) throw ApiError.badRequest("Discount cannot exceed the fee", "INVALID_DISCOUNT");
    const finalAmount = money(amount - discountAmount + fineAmount);
    if (finalAmount < num(r.paidAmount)) throw ApiError.badRequest(`Payable amount cannot drop below what is already paid (${pkr(num(r.paidAmount))})`, "BELOW_PAID");
    const after = await tx.feeRecord.update({
      where: { id },
      data: {
        amount,
        discountAmount,
        fineAmount,
        fineReason,
        finalAmount,
        balance: money(finalAmount - num(r.paidAmount)),
        dueDate,
        status: computeStatus(finalAmount, num(r.paidAmount), dueDate, r.status),
        ...(input.discountReason !== undefined ? { discountReason: input.discountReason } : {}),
        ...(input.remarks !== undefined ? { remarks: input.remarks } : {}),
        updatedBy: actor.userId,
      },
    });
    if (dueDate.getTime() !== r.dueDate.getTime()) {
      // A bill in instalments is due when its next open instalment is due: the two dates move together.
      const next = await tx.installment.findFirst({ where: { feeRecordId: id, isDeleted: false, status: { notIn: ["PAID", "WAIVED"] } }, orderBy: { dueDate: "asc" } });
      if (next) await tx.installment.update({ where: { id: next.id }, data: { dueDate, status: computeStatus(num(next.amount), num(next.paidAmount), dueDate, next.status) } });
    }
    return { before: r, after };
  });
  await rebalanceInstallments(id);
  const figures = (r: { amount: unknown; discountAmount: unknown; fineAmount: unknown; finalAmount: unknown; dueDate: Date }) => ({
    amount: Number(r.amount), discount: Number(r.discountAmount), fine: Number(r.fineAmount), final: Number(r.finalAmount), dueDate: keyOf(r.dueDate),
  });
  const was = figures(before);
  const now = figures(after);
  await audit({ tenantId: actor.tenantId, userId: actor.userId, action: AuditAction.UPDATE, entityType: "FeeRecord", entityId: id, event: "FEE_BILL_CORRECTED", severity: "HIGH", meta: { reason: input.reason ?? null, before: was, after: now } });
  if (was.final !== now.final || was.dueDate !== now.dueDate) {
    await notifyStudentAndParents(actor.tenantId, before.studentId, {
      template: tpl("fee.corrected", { fee: before.feeStructure.name, period: before.period ?? null, amount: now.final, balance: num(after.balance), dueDate: now.dueDate, reason: input.reason ?? null }),
      type: "FEE_DUE",
      senderId: actor.userId,
      data: { kind: "fee-record", feeRecordId: id, studentId: before.studentId },
    });
  }
  return getRecord(actor, id);
}

export async function waiveRecord(actor: Actor, id: string, reason: string) {
  requireStaff(actor);
  const r = await loadRecord(actor, id, {});
  if (num(r.balance) <= 0) throw ApiError.badRequest("Nothing left to waive", "NOTHING_TO_WAIVE");
  const waived = num(r.balance);
  await prisma.$transaction([
    prisma.feeRecord.update({
      where: { id },
      data: {
        discountAmount: money(num(r.discountAmount) + waived),
        discountReason: [r.discountReason, `Waived: ${reason}`].filter(Boolean).join("; ").slice(0, 190),
        finalAmount: num(r.paidAmount),
        balance: 0,
        status: "WAIVED",
        updatedBy: actor.userId,
      },
    }),
    prisma.installment.updateMany({ where: { feeRecordId: id, isDeleted: false, status: { not: "PAID" } }, data: { status: "WAIVED" } }),
  ]);
  await notifyStudentAndParents(actor.tenantId, r.studentId, {
    template: tpl("fee.waived", { amount: waived, reason }),
    type: "FEE_DUE",
    senderId: actor.userId,
    data: { kind: "fee-record", feeRecordId: id, studentId: r.studentId },
  });
  return getRecord(actor, id);
}

export async function deleteRecord(actor: Actor, id: string) {
  requireStaff(actor);
  const r = await loadRecord(actor, id, {});
  if (num(r.paidAmount) > 0) throw ApiError.conflict("A fee with payments cannot be deleted; waive the balance instead", "FEE_HAS_PAYMENTS");
  await prisma.$transaction([
    prisma.installment.updateMany({ where: { feeRecordId: id }, data: { isDeleted: true, deletedAt: new Date() } }),
    prisma.feeRecord.update({ where: { id }, data: { isDeleted: true, deletedAt: new Date(), updatedBy: actor.userId } }),
  ]);
  return { id, deleted: true };
}

// ═══════════════ Instalments ═══════════════

/** Re-fit unpaid instalments to the record's balance after a discount/fine change (last open one absorbs the difference). */
async function rebalanceInstallments(feeRecordId: string) {
  const [r, inst] = await Promise.all([
    prisma.feeRecord.findUnique({ where: { id: feeRecordId } }),
    prisma.installment.findMany({ where: { feeRecordId, isDeleted: false }, orderBy: { dueDate: "asc" } }),
  ]);
  if (!r || inst.length === 0) return;
  const scheduled = money(inst.reduce((s, i) => s + num(i.amount), 0));
  const diff = money(num(r.finalAmount) - scheduled);
  if (diff === 0) return;
  const open = inst.filter((i) => num(i.amount) > num(i.paidAmount)).reverse();
  let remaining = diff;
  for (const i of open) {
    if (remaining === 0) break;
    const newAmount = Math.max(num(i.paidAmount), money(num(i.amount) + remaining));
    remaining = money(remaining - (newAmount - num(i.amount)));
    await prisma.installment.update({
      where: { id: i.id },
      data: { amount: newAmount, status: computeStatus(newAmount, num(i.paidAmount), i.dueDate, i.status) },
    });
  }
}

export interface InstallmentPlanInput {
  count?: number;
  firstDueDate?: string;
  intervalMonths?: number;
  installments?: Array<{ amount: number; dueDate: string }>;
}

/** Split the record's remaining balance into N instalments with their own due dates. */
export async function createInstallments(actor: Actor, recordId: string, input: InstallmentPlanInput) {
  requireStaff(actor);
  const r = await loadRecord(actor, recordId, { installments: { where: { isDeleted: false } } });
  const balance = num(r.balance);
  if (r.status === "WAIVED" || balance <= 0) throw ApiError.badRequest("Nothing left to split into instalments", "NOTHING_DUE");
  const current = (r as any).installments as Array<{ id: string; paidAmount: Prisma.Decimal }>;
  if (current.some((i) => num(i.paidAmount) > 0)) throw ApiError.conflict("Instalments already have payments; the plan cannot be replaced", "INSTALLMENTS_PAID");

  let plan: Array<{ amount: number; dueDate: Date }>;
  if (input.installments?.length) {
    plan = input.installments.map((i) => ({ amount: money(i.amount), dueDate: toDateOnly(i.dueDate) }));
    const sum = money(plan.reduce((s, i) => s + i.amount, 0));
    if (Math.abs(sum - balance) > 0.009) {
      throw new ApiError(`Instalments must add up to the balance ${pkr(balance)} (got ${pkr(sum)})`, 400, true, "INSTALLMENT_SUM_MISMATCH", { installments: [`sum ${sum} ≠ balance ${balance}`] });
    }
  } else {
    const count = input.count ?? 2;
    if (count < 2) throw ApiError.badRequest("Use at least 2 instalments", "INVALID_COUNT");
    const first = input.firstDueDate ? toDateOnly(input.firstDueDate) : toDateOnly(r.dueDate);
    const every = input.intervalMonths ?? 1;
    const base = Math.floor((balance / count) * 100) / 100;
    const whole = Math.floor(base); // whole rupees per instalment; the last one carries the remainder
    plan = Array.from({ length: count }, (_, i) => ({
      amount: i === count - 1 ? money(balance - whole * (count - 1)) : whole,
      dueDate: addMonths(first, i * every),
    }));
  }
  plan.sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  if (plan.some((p) => p.amount <= 0)) throw ApiError.badRequest("Every instalment must be more than zero", "INVALID_INSTALLMENT");

  const created = await prisma.$transaction(async (tx) => {
    if (current.length) await tx.installment.deleteMany({ where: { feeRecordId: recordId } });
    // Instalments cover the remaining balance; record.finalAmount minus balance (already paid) stays on the record.
    const paidBefore = num(r.paidAmount);
    const rows = [];
    for (let i = 0; i < plan.length; i++) {
      rows.push(
        await tx.installment.create({
          data: {
            tenantId: actor.tenantId,
            feeRecordId: recordId,
            studentId: r.studentId,
            feeStructureId: r.feeStructureId,
            amount: plan[i].amount,
            paidAmount: 0,
            dueDate: plan[i].dueDate,
            status: computeStatus(plan[i].amount, 0, plan[i].dueDate),
            installmentNumber: i + 1,
            remarks: paidBefore > 0 && i === 0 ? `Plan for remaining balance after ${pkr(paidBefore)} paid` : null,
            createdBy: actor.userId,
          },
        })
      );
    }
    await tx.feeRecord.update({
      where: { id: recordId },
      data: { dueDate: plan[0].dueDate, status: computeStatus(num(r.finalAmount), paidBefore, plan[0].dueDate, r.status), updatedBy: actor.userId },
    });
    return rows;
  });
  await notifyStudentAndParents(actor.tenantId, r.studentId, {
    template: tpl("fee.installmentPlan", { balance, installments: created.map((c) => ({ amount: num(c.amount), dueDate: keyOf(c.dueDate) })) }),
    type: "FEE_DUE",
    senderId: actor.userId,
    data: { kind: "fee-record", feeRecordId: recordId, studentId: r.studentId },
  });
  return created.map(formatInstallment);
}

export async function listInstallments(actor: Actor, recordId: string) {
  await loadRecord(actor, recordId, {});
  await refreshOverdueStatuses(actor.tenantId);
  const rows = await prisma.installment.findMany({ where: { feeRecordId: recordId, isDeleted: false }, orderBy: { dueDate: "asc" } });
  return rows.map(formatInstallment);
}

// ═══════════════ Payments ═══════════════

/**
 * One receipt format for office and online payments: RCP-<SCHOOLCODE>-<YYMMDD>-<NNNN>, numbered
 * 0001, 0002 … per school per Pakistan day (IdCounter, inside the payment's transaction so a
 * failed payment leaves no gap). Older receipts (RCP-CODE-YYMMDD-HEX, RCP-CODE-NNNNN) stay valid:
 * they are looked up by payment id, never parsed.
 */
export async function newReceiptNumber(tx: Prisma.TransactionClient, tenantId: string, at: Date = new Date()): Promise<string> {
  const t = await tx.tenant.findUnique({ where: { id: tenantId }, select: { code: true } });
  const ymd = pkDateKey(at).replace(/-/g, "").slice(2);
  const scope = `RCP:${tenantId}`;
  const c = await tx.idCounter.upsert({ where: { scope_prefix: { scope, prefix: ymd } }, create: { scope, prefix: ymd, lastValue: 1 }, update: { lastValue: { increment: 1 } } });
  return `RCP-${t?.code ?? "SCH"}-${ymd}-${String(c.lastValue).padStart(4, "0")}`;
}

/**
 * Apply a completed payment to a record (and its instalments, earliest due first,
 * optionally starting from a chosen instalment). Runs inside a transaction.
 */
async function applyPayment(tx: Prisma.TransactionClient, recordId: string, amount: number, info: { paidAt: Date; method: PaymentMethod; transactionId?: string | null; receiptNumber: string; installmentId?: string | null; userId: string }) {
  // One payment (or reversal) at a time per fee: both read the balance before they write it.
  await tx.$queryRaw`SELECT "id" FROM "FeeRecord" WHERE "id" = ${recordId} FOR UPDATE`;
  const r = await tx.feeRecord.findUnique({ where: { id: recordId } });
  if (!r) throw ApiError.notFound("Fee record not found", "FEE_RECORD_NOT_FOUND");
  const balance = num(r.balance);
  if (amount > balance + 0.009) throw ApiError.badRequest(`Amount exceeds the balance (${pkr(balance)})`, "OVERPAYMENT");
  const paidAmount = money(num(r.paidAmount) + amount);
  const newBalance = money(num(r.finalAmount) - paidAmount);

  const inst = await tx.installment.findMany({ where: { feeRecordId: recordId, isDeleted: false }, orderBy: { dueDate: "asc" } });
  let nextDue = r.dueDate;
  if (inst.length) {
    if (info.installmentId && !inst.some((i) => i.id === info.installmentId)) throw ApiError.badRequest("Instalment does not belong to this fee", "INSTALLMENT_MISMATCH");
    const ordered = info.installmentId ? [...inst.filter((i) => i.id === info.installmentId), ...inst.filter((i) => i.id !== info.installmentId)] : inst;
    let left = amount;
    for (const i of ordered) {
      if (left <= 0) break;
      const open = money(num(i.amount) - num(i.paidAmount));
      if (open <= 0) continue;
      const pay = Math.min(open, left);
      left = money(left - pay);
      const newPaid = money(num(i.paidAmount) + pay);
      await tx.installment.update({
        where: { id: i.id },
        data: {
          paidAmount: newPaid,
          status: computeStatus(num(i.amount), newPaid, i.dueDate),
          paidDate: newPaid >= num(i.amount) ? info.paidAt : i.paidDate,
          paymentMethod: info.method,
          transactionId: info.transactionId ?? i.transactionId,
          receiptNumber: info.receiptNumber,
          updatedBy: info.userId,
        },
      });
      i.paidAmount = new Prisma.Decimal(newPaid);
    }
    const firstOpen = inst.find((i) => num(i.amount) > num(i.paidAmount));
    if (firstOpen) nextDue = firstOpen.dueDate;
  }
  return tx.feeRecord.update({
    where: { id: recordId },
    data: {
      paidAmount,
      balance: newBalance,
      status: computeStatus(num(r.finalAmount), paidAmount, nextDue, r.status),
      dueDate: nextDue,
      paidDate: info.paidAt,
      paymentMethod: info.method,
      transactionId: info.transactionId ?? r.transactionId,
      receiptNumber: info.receiptNumber,
      updatedBy: info.userId,
    },
  });
}

/**
 * A receipt was taken back: its amount is owed again. Instalments give it back from the one the
 * payment was made for, then from the latest paid one. Runs inside the reversal's transaction.
 */
export async function unapplyPayment(tx: Prisma.TransactionClient, payment: { id: string; feeRecordId: string; installmentId: string | null; amount: Prisma.Decimal }, userId: string) {
  await tx.$queryRaw`SELECT "id" FROM "FeeRecord" WHERE "id" = ${payment.feeRecordId} FOR UPDATE`;
  const r = await tx.feeRecord.findUniqueOrThrow({ where: { id: payment.feeRecordId } });
  const amount = num(payment.amount);
  const paidAmount = Math.max(0, money(num(r.paidAmount) - amount));

  const inst = await tx.installment.findMany({ where: { feeRecordId: r.id, isDeleted: false }, orderBy: { dueDate: "asc" } });
  const latestFirst = [...inst].reverse();
  const ordered = payment.installmentId ? [...inst.filter((i) => i.id === payment.installmentId), ...latestFirst.filter((i) => i.id !== payment.installmentId)] : latestFirst;
  let left = amount;
  for (const i of ordered) {
    if (left <= 0) break;
    const back = Math.min(num(i.paidAmount), left);
    if (back <= 0) continue;
    left = money(left - back);
    const newPaid = money(num(i.paidAmount) - back);
    await tx.installment.update({
      where: { id: i.id },
      data: { paidAmount: newPaid, status: computeStatus(num(i.amount), newPaid, i.dueDate), paidDate: null, ...(newPaid === 0 ? { paymentMethod: null, transactionId: null, receiptNumber: null } : {}), updatedBy: userId },
    });
    i.paidAmount = new Prisma.Decimal(newPaid);
  }
  const dueDate = inst.find((i) => num(i.amount) > num(i.paidAmount))?.dueDate ?? r.dueDate;
  // The fee shows its latest receipt that still counts.
  const last = await tx.feePayment.findFirst({ where: { feeRecordId: r.id, status: "COMPLETED", id: { not: payment.id } }, orderBy: { paidAt: "desc" } });
  return tx.feeRecord.update({
    where: { id: r.id },
    data: {
      paidAmount,
      balance: money(num(r.finalAmount) - paidAmount),
      status: computeStatus(num(r.finalAmount), paidAmount, dueDate),
      dueDate,
      paidDate: last?.paidAt ?? null,
      paymentMethod: last?.method ?? null,
      transactionId: last?.transactionId ?? null,
      receiptNumber: last?.receiptNumber ?? null,
      updatedBy: userId,
    },
  });
}

async function notifyPayment(tenantId: string, payment: { id: string; amount: Prisma.Decimal | number; receiptNumber: string | null; studentId: string; feeRecordId: string }, balance: number, feeName: string, senderId?: string) {
  return notifyStudentAndParents(tenantId, payment.studentId, {
    template: tpl("fee.paymentReceived", { amount: num(payment.amount), fee: feeName, receipt: payment.receiptNumber, balance }),
    type: "FEE_DUE",
    priority: "LOW",
    senderId,
    data: { kind: "fee-payment", paymentId: payment.id, feeRecordId: payment.feeRecordId, studentId: payment.studentId, receiptNumber: payment.receiptNumber },
  });
}

export interface PaymentInput {
  amount: number;
  method: PaymentMethod;
  transactionId?: string | null;
  paidAt?: string;
  installmentId?: string | null;
  remarks?: string | null;
}

/** Administration records a payment received at the counter / bank / mobile wallet. */
export async function recordPayment(actor: Actor, recordId: string, input: PaymentInput) {
  requireCollector(actor);
  const cashier = actor.role === "CASHIER";
  if (cashier) {
    if (input.method === "CASH") await assertDrawerOpen(actor);
    else if (input.method === "ONLINE") throw ApiError.badRequest("Online payments are recorded by the payment company", "INVALID_METHOD");
    else if (!input.transactionId) throw ApiError.badRequest("Write the transaction or slip number of this payment", "REFERENCE_REQUIRED");
  }
  const r = await loadRecord(actor, recordId, { feeStructure: { select: { name: true } }, student: { select: { user: { select: { firstName: true, lastName: true } } } } });
  if (r.status === "WAIVED") throw ApiError.badRequest("This fee has been waived", "FEE_WAIVED");
  if (num(r.balance) <= 0) throw ApiError.badRequest("This fee is already fully paid", "ALREADY_PAID");
  // Cash at a cashier's counter is always taken now: a drawer cannot be back-dated.
  // The office picks a day, not a time: "today" is this moment, so lists stay in the order money came in.
  const now = new Date();
  const chosen = input.paidAt && !(cashier && input.method === "CASH") ? new Date(input.paidAt) : now;
  const paidAt = pkDateKey(chosen) === pkDateKey(now) ? now : chosen;
  if (paidAt.getTime() > Date.now() + 60_000) throw ApiError.badRequest("Payment date cannot be in the future", "FUTURE_DATE");

  let attempt = 0;
  for (;;) {
    try {
      const { payment, record } = await prisma.$transaction(async (tx) => {
        const receiptNumber = await newReceiptNumber(tx, actor.tenantId);
        const record = await applyPayment(tx, recordId, money(input.amount), {
          paidAt,
          method: input.method,
          transactionId: input.transactionId,
          receiptNumber,
          installmentId: input.installmentId,
          userId: actor.userId,
        });
        const payment = await tx.feePayment.create({
          data: {
            tenantId: actor.tenantId,
            feeRecordId: recordId,
            installmentId: input.installmentId ?? null,
            studentId: r.studentId,
            amount: money(input.amount),
            method: input.method,
            status: "COMPLETED",
            transactionId: input.transactionId ?? null,
            receiptNumber,
            paidAt,
            receivedBy: actor.userId,
            remarks: input.remarks ?? null,
          },
        });
        if (input.method === "CASH") {
          await takeCash(tx, actor, { source: "FEE", sourceId: payment.id, amount: money(input.amount), description: receiptNumber, partyName: fullName((r as any).student?.user) });
        }
        return { payment, record };
      });
      await notifyPayment(actor.tenantId, payment, num(record.balance), (r as any).feeStructure?.name ?? "fee", actor.userId);
      return { payment: formatPayment(payment), record: formatRecord(record) };
    } catch (err: any) {
      if (err?.code === "P2002" && attempt++ < 3) continue; // receipt number collision → retry
      throw err;
    }
  }
}

export async function listPayments(actor: Actor, f: { studentId?: string; feeRecordId?: string; method?: PaymentMethod; from?: string; to?: string; status?: string; page: number; limit: number }) {
  requireFeeViewer(actor);
  // The office and the cashier also see receipts that were taken back (marked REVERSED, never in the total).
  const desk = isStaff(actor) || actor.role === "CASHIER";
  const where: Prisma.FeePaymentWhereInput = { tenantId: actor.tenantId, status: f.status ?? (desk ? { in: ["COMPLETED", "REVERSED"] } : "COMPLETED") };
  if (f.feeRecordId) where.feeRecordId = f.feeRecordId;
  if (f.method) where.method = f.method;
  if (f.from || f.to) where.paidAt = paidAtRange(f.from, f.to);
  const scoped = await scopedStudentIds(actor, f.studentId);
  if (scoped) where.studentId = { in: scoped };
  const [items, total, agg] = await Promise.all([
    prisma.feePayment.findMany({
      where,
      include: { feeRecord: { select: { id: true, period: true, feeStructure: { select: { name: true, feeType: true } }, student: recordInclude.student } } },
      orderBy: [{ paidAt: "desc" }, { createdAt: "desc" }],
      skip: (f.page - 1) * f.limit,
      take: f.limit,
    }),
    prisma.feePayment.count({ where }),
    prisma.feePayment.aggregate({ where: { AND: [where, { status: f.status ?? "COMPLETED" }] }, _sum: { amount: true }, _count: { _all: true } }),
  ]);
  const reversals = desk ? await activeReversals(items.map((p) => p.id)) : null;
  return { items: items.map((p) => ({ ...formatPayment(p), ...(reversals ? { reversal: reversals.get(p.id) ?? null } : {}) })), total, totalAmount: num(agg._sum.amount), counted: agg._count._all };
}

async function loadPayment(actor: Actor, id: string) {
  const p = await prisma.feePayment.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!p) throw ApiError.notFound("Payment not found", "PAYMENT_NOT_FOUND");
  if (!isStaff(actor)) {
    requireFeeViewer(actor);
    await assertStudentAccess(actor, p.studentId);
  }
  return p;
}

export async function getReceipt(actor: Actor, paymentId: string): Promise<ReceiptData & { paymentId: string }> {
  const p = await loadPayment(actor, paymentId);
  if (p.status !== "COMPLETED" || !p.receiptNumber) throw ApiError.badRequest("No receipt: this payment is not completed", "PAYMENT_NOT_COMPLETED");
  const [r, school, receiver] = await Promise.all([
    prisma.feeRecord.findUnique({ where: { id: p.feeRecordId }, include: recordInclude }),
    schoolInfo(actor.tenantId),
    p.receivedBy ? prisma.user.findUnique({ where: { id: p.receivedBy }, select: { firstName: true, lastName: true } }) : null,
  ]);
  if (!r) throw ApiError.notFound("Fee record not found", "FEE_RECORD_NOT_FOUND");
  return {
    paymentId: p.id,
    school,
    receiptNumber: p.receiptNumber,
    paidAt: p.paidAt ?? p.createdAt,
    student: { name: fullName(r.student.user), uniqueId: r.student.user.uniqueId, className: r.student.class.name, sectionName: r.student.section.name },
    feeName: r.feeStructure.name,
    period: r.period,
    method: METHOD_LABEL[p.method],
    transactionId: p.transactionId,
    amount: num(p.amount),
    feeAmount: num(r.amount),
    discount: num(r.discountAmount),
    fine: num(r.fineAmount),
    feeTotal: num(r.finalAmount),
    paidToDate: num(r.paidAmount),
    balance: num(r.balance),
    status: r.status,
    receivedBy: receiver ? fullName(receiver) : p.gateway ? `Online (${p.gateway})` : null,
  };
}

export async function getReceiptPdf(actor: Actor, paymentId: string) {
  const data = await getReceipt(actor, paymentId);
  return { filename: `${data.receiptNumber}.pdf`, buffer: await renderReceiptPdf(data, await loadLogo(data.school.logoUrl)) };
}

// ── Online payments (parent / student) ──

export async function initiateOnlinePayment(actor: Actor, recordId: string, input: { amount?: number; method: OnlineMethod; installmentId?: string | null }) {
  if (actor.role !== "PARENT" && actor.role !== "STUDENT") throw ApiError.forbidden("Online payment is for students and parents", "RBAC_FORBIDDEN");
  const gateway = getPaymentGateway();
  if (!gateway) throw new ApiError("Online payments are not enabled for this school yet", 501, true, "GATEWAY_NOT_CONFIGURED");
  const r = await loadRecord(actor, recordId, { feeStructure: { select: { name: true } } });
  if (r.status === "WAIVED" || num(r.balance) <= 0) throw ApiError.badRequest("Nothing to pay", "NOTHING_DUE");
  const amount = money(input.amount ?? num(r.balance));
  if (amount > num(r.balance) + 0.009) throw ApiError.badRequest(`Amount exceeds the balance (${pkr(num(r.balance))})`, "OVERPAYMENT");
  const payer = await prisma.user.findUnique({ where: { id: actor.userId }, select: { firstName: true, lastName: true, phone: true, email: true } });
  const pending = await prisma.feePayment.create({
    data: {
      tenantId: actor.tenantId,
      feeRecordId: recordId,
      installmentId: input.installmentId ?? null,
      studentId: r.studentId,
      amount,
      method: input.method,
      status: "PENDING",
      gateway: gateway.name,
      initiatedBy: actor.userId,
    },
  });
  const session = await gateway.initiate({
    amount,
    currency: "PKR",
    reference: pending.id,
    method: input.method,
    description: `${(r as any).feeStructure?.name ?? "Fee"} ${r.period ?? ""}`.trim(),
    item: { kind: "FEE", name: `${(r as any).feeStructure?.name ?? "Fee"} ${r.period ?? ""}`.trim() },
    customer: { name: fullName(payer), phone: payer?.phone, email: payer?.email },
  });
  await prisma.feePayment.update({ where: { id: pending.id }, data: { gatewayRef: session.gatewayRef } });
  return { paymentId: pending.id, gateway: gateway.name, isTestMode: gateway.isMock, amount, ...session };
}

/** Finish an online payment from the gateway's verdict. Idempotent. */
export async function completeOnlinePayment(tenantId: string, gatewayRef: string, verdict: { status: "COMPLETED" | "FAILED"; transactionId: string | null }) {
  const p = await prisma.feePayment.findFirst({ where: { tenantId, gatewayRef } });
  if (!p) throw ApiError.notFound("Payment session not found", "PAYMENT_NOT_FOUND");
  if (p.status !== "PENDING") return { payment: formatPayment(p), alreadyProcessed: true };
  if (verdict.status === "FAILED") {
    const failed = await prisma.feePayment.update({ where: { id: p.id }, data: { status: "FAILED" } });
    return { payment: formatPayment(failed), alreadyProcessed: false };
  }
  let attempt = 0;
  for (;;) {
    try {
      const { payment, record } = await prisma.$transaction(async (tx) => {
        const receiptNumber = await newReceiptNumber(tx, tenantId);
        const fresh = await tx.feePayment.findUnique({ where: { id: p.id } });
        if (!fresh || fresh.status !== "PENDING") throw ApiError.conflict("Payment already processed", "ALREADY_PROCESSED");
        const record = await applyPayment(tx, p.feeRecordId, num(p.amount), {
          paidAt: new Date(),
          method: p.method,
          transactionId: verdict.transactionId,
          receiptNumber,
          installmentId: p.installmentId,
          userId: p.initiatedBy ?? p.studentId,
        });
        const payment = await tx.feePayment.update({
          where: { id: p.id },
          data: { status: "COMPLETED", transactionId: verdict.transactionId, receiptNumber, paidAt: new Date() },
        });
        return { payment, record };
      });
      const s = await prisma.feeRecord.findUnique({ where: { id: p.feeRecordId }, select: { feeStructure: { select: { name: true } } } });
      await notifyPayment(tenantId, payment, num(record.balance), s?.feeStructure.name ?? "fee");
      await notifyStaffOfOnlinePayment(tenantId, payment);
      return { payment: formatPayment(payment), record: formatRecord(record), alreadyProcessed: false };
    } catch (err: any) {
      if (err?.code === "P2002" && attempt++ < 3) continue;
      if (err instanceof ApiError && err.code === "OVERPAYMENT") {
        await prisma.feePayment.update({ where: { id: p.id }, data: { status: "FAILED", remarks: "Balance changed before confirmation" } });
      }
      throw err;
    }
  }
}

async function notifyStaffOfOnlinePayment(tenantId: string, payment: { amount: Prisma.Decimal; receiptNumber: string | null; studentId: string; id: string }) {
  try {
    const staff = await prisma.user.findMany({ where: { tenantId, role: { in: ["ADMIN", "CASHIER"] }, isActive: true, isDeleted: false }, select: { id: true } });
    const student = await prisma.user.findUnique({ where: { id: payment.studentId }, select: { firstName: true, lastName: true, uniqueId: true } });
    await academicNotify({
      tenantId,
      userIds: staff.map((s) => s.id),
      template: tpl("fee.onlinePaymentStaff", { amount: num(payment.amount), name: fullName(student), uniqueId: student?.uniqueId ?? "", receipt: payment.receiptNumber }),
      type: "FEE_DUE",
      priority: "LOW",
      data: { kind: "fee-payment", paymentId: payment.id },
    });
  } catch (err: any) {
    logger.error(`[fee] staff notify failed: ${err?.message}`);
  }
}

/** Mock gateway only: the payer confirms (or cancels) the simulated checkout. */
export async function confirmMockPayment(actor: Actor, paymentId: string, success: boolean) {
  const gateway = getPaymentGateway();
  if (!gateway?.isMock) throw ApiError.notFound("Not available", "NOT_FOUND");
  const p = await prisma.feePayment.findFirst({ where: { id: paymentId, tenantId: actor.tenantId } });
  if (!p || !p.gatewayRef) throw ApiError.notFound("Payment session not found", "PAYMENT_NOT_FOUND");
  if (p.initiatedBy !== actor.userId) throw ApiError.forbidden("Only the person who started this payment can confirm it", "NOT_OWNER");
  const verdict = await gateway.verify({ gatewayRef: p.gatewayRef, success });
  return completeOnlinePayment(actor.tenantId, p.gatewayRef, verdict);
}

export async function getOnlinePayment(actor: Actor, paymentId: string) {
  return formatPayment(await loadPayment(actor, paymentId));
}

// ═══════════════ Student fee page ═══════════════

export async function getStudentFees(actor: Actor, studentId: string) {
  requireFeeViewer(actor);
  await assertStudentAccess(actor, studentId);
  await refreshOverdueStatuses(actor.tenantId);
  const [student, records, payments, discounts] = await Promise.all([
    prisma.student.findFirst({
      where: { userId: studentId, tenantId: actor.tenantId },
      select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true } }, class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } } },
    }),
    prisma.feeRecord.findMany({
      where: { tenantId: actor.tenantId, studentId, isDeleted: false },
      include: { feeStructure: recordInclude.feeStructure, installments: { where: { isDeleted: false }, orderBy: { dueDate: "asc" } } },
      orderBy: { dueDate: "desc" },
    }),
    prisma.feePayment.findMany({ where: { tenantId: actor.tenantId, studentId, status: "COMPLETED" }, orderBy: { paidAt: "desc" }, take: 100 }),
    prisma.feeDiscount.findMany({ where: { tenantId: actor.tenantId, studentId, isActive: true, isDeleted: false }, include: { feeStructure: { select: { id: true, name: true } } } }),
  ]);
  const today = todayDateOnly();
  const open = records.filter((r) => num(r.balance) > 0 && r.status !== "WAIVED");
  const overdue = open.filter((r) => r.dueDate.getTime() < today.getTime());
  const next = [...open].sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime())[0];
  return {
    student: student && { studentId: student.userId, name: fullName(student.user), uniqueId: student.user.uniqueId, rollNumber: student.rollNumber, class: student.class, section: student.section },
    totals: {
      billed: money(records.reduce((s, r) => s + num(r.finalAmount), 0)),
      paid: money(records.reduce((s, r) => s + num(r.paidAmount), 0)),
      balance: money(open.reduce((s, r) => s + num(r.balance), 0)),
      overdue: money(overdue.reduce((s, r) => s + num(r.balance), 0)),
      discounts: money(records.reduce((s, r) => s + num(r.discountAmount), 0)),
    },
    nextDue: next ? { feeRecordId: next.id, name: next.feeStructure.name, period: next.period, dueDate: keyOf(next.dueDate), balance: num(next.balance) } : null,
    records: records.map(formatRecord),
    payments: payments.map(formatPayment),
    discounts: discounts.map(formatDiscount),
  };
}

export async function getMyFees(actor: Actor) {
  if (actor.role === "STUDENT") return getStudentFees(actor, actor.userId);
  if (actor.role === "PARENT") {
    const ids = (await scopedStudentIds(actor)) ?? [];
    const children = [];
    for (const id of ids) children.push(await getStudentFees(actor, id));
    return {
      children,
      totals: {
        balance: money(children.reduce((s, c) => s + c.totals.balance, 0)),
        overdue: money(children.reduce((s, c) => s + c.totals.overdue, 0)),
      },
    };
  }
  throw ApiError.forbidden("Only students and parents have a personal fee page", "RBAC_FORBIDDEN");
}

// ═══════════════ Defaulters & summary ═══════════════

export async function getDefaulters(actor: Actor, f: { classId?: string; sectionId?: string; minAmount?: number; minDaysOverdue?: number; feeType?: FeeType; asOf?: string; search?: string; page: number; limit: number }) {
  requireCollector(actor);
  const asOf = toDateOnly(f.asOf);
  await refreshOverdueStatuses(actor.tenantId, asOf);
  const minDays = f.minDaysOverdue ?? 1;
  const where: Prisma.FeeRecordWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    status: { notIn: ["WAIVED", "PAID"] },
    balance: { gt: 0 },
    dueDate: { lte: addDays(asOf, -minDays) },
    ...(f.feeType ? { feeStructure: { feeType: f.feeType } } : {}),
    student: {
      ...(f.classId ? { classId: f.classId } : {}),
      ...(f.sectionId ? { sectionId: f.sectionId } : {}),
      ...(f.search
        ? { OR: [{ rollNumber: { contains: f.search, mode: "insensitive" } }, { user: { OR: [{ firstName: { contains: f.search, mode: "insensitive" } }, { lastName: { contains: f.search, mode: "insensitive" } }, { uniqueId: { contains: f.search, mode: "insensitive" } }] } }] }
        : {}),
    },
  };
  const records = await prisma.feeRecord.findMany({
    where,
    select: { id: true, studentId: true, balance: true, dueDate: true, period: true, feeStructure: { select: { name: true, feeType: true } } },
    orderBy: { dueDate: "asc" },
  });
  const byStudent = new Map<string, { amount: number; records: number; oldestDue: Date; items: Array<{ feeRecordId: string; name: string; period: string | null; dueDate: string; balance: number }> }>();
  for (const r of records) {
    if (!byStudent.has(r.studentId)) byStudent.set(r.studentId, { amount: 0, records: 0, oldestDue: r.dueDate, items: [] });
    const s = byStudent.get(r.studentId)!;
    s.amount = money(s.amount + num(r.balance));
    s.records++;
    if (r.dueDate < s.oldestDue) s.oldestDue = r.dueDate;
    s.items.push({ feeRecordId: r.id, name: r.feeStructure.name, period: r.period, dueDate: keyOf(r.dueDate), balance: num(r.balance) });
  }
  let rows = [...byStudent.entries()].filter(([, s]) => s.amount >= (f.minAmount ?? 0));
  rows.sort((a, b) => b[1].amount - a[1].amount);
  const total = rows.length;
  const totalOutstanding = money(rows.reduce((s, [, v]) => s + v.amount, 0));
  rows = rows.slice((f.page - 1) * f.limit, f.page * f.limit);

  const ids = rows.map(([id]) => id);
  const [students, parentLinks] = await Promise.all([
    prisma.student.findMany({
      where: { userId: { in: ids } },
      select: { userId: true, rollNumber: true, user: { select: { firstName: true, lastName: true, uniqueId: true, phone: true } }, class: { select: { id: true, name: true } }, section: { select: { id: true, name: true } } },
    }),
    prisma.studentParent.findMany({
      where: { tenantId: actor.tenantId, studentId: { in: ids }, isDeleted: false },
      select: { studentId: true, relation: true, isPrimary: true, parent: { select: { user: { select: { id: true, firstName: true, lastName: true, phone: true, uniqueId: true } } } } },
    }),
  ]);
  const info = new Map(students.map((s) => [s.userId, s]));
  return {
    asOf: keyOf(asOf),
    total,
    totalOutstanding,
    items: rows.map(([studentId, v]) => {
      const s = info.get(studentId);
      return {
        studentId,
        name: fullName(s?.user),
        uniqueId: s?.user.uniqueId,
        rollNumber: s?.rollNumber,
        class: s?.class,
        section: s?.section,
        amountDue: v.amount,
        records: v.records,
        oldestDueDate: keyOf(v.oldestDue),
        daysOverdue: daysBetween(v.oldestDue, asOf),
        fees: v.items,
        parents: parentLinks
          .filter((l) => l.studentId === studentId)
          .map((l) => ({ userId: l.parent.user.id, name: fullName(l.parent.user), phone: l.parent.user.phone, uniqueId: l.parent.user.uniqueId, relation: l.relation, isPrimary: l.isPrimary })),
      };
    }),
  };
}

export async function getFeeSummary(actor: Actor, f: { academicYear?: string; from?: string; to?: string; classId?: string }) {
  requireCollector(actor);
  await refreshOverdueStatuses(actor.tenantId);
  const recordWhere: Prisma.FeeRecordWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    ...(f.academicYear ? { feeStructure: { academicYear: f.academicYear } } : {}),
    ...(f.classId ? { student: { classId: f.classId } } : {}),
    ...(f.from || f.to ? { dueDate: { ...(f.from ? { gte: toDateOnly(f.from) } : {}), ...(f.to ? { lte: toDateOnly(f.to) } : {}) } } : {}),
  };
  const records = await prisma.feeRecord.findMany({
    where: recordWhere,
    select: { finalAmount: true, paidAmount: true, balance: true, discountAmount: true, status: true, dueDate: true, studentId: true, feeStructure: { select: { feeType: true } }, student: { select: { class: { select: { id: true, name: true } } } } },
  });
  const today = todayDateOnly();
  const billed = money(records.reduce((s, r) => s + num(r.finalAmount), 0));
  const collected = money(records.reduce((s, r) => s + num(r.paidAmount), 0));
  const outstanding = money(records.filter((r) => r.status !== "WAIVED").reduce((s, r) => s + num(r.balance), 0));
  const overdue = money(records.filter((r) => r.status !== "WAIVED" && num(r.balance) > 0 && r.dueDate < today).reduce((s, r) => s + num(r.balance), 0));
  const byStatus: Record<string, number> = {};
  for (const r of records) byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;

  const byType = new Map<string, { billed: number; collected: number }>();
  const byClass = new Map<string, { className: string; billed: number; collected: number; outstanding: number }>();
  for (const r of records) {
    const t = byType.get(r.feeStructure.feeType) ?? { billed: 0, collected: 0 };
    t.billed = money(t.billed + num(r.finalAmount));
    t.collected = money(t.collected + num(r.paidAmount));
    byType.set(r.feeStructure.feeType, t);
    const c = byClass.get(r.student.class.id) ?? { className: r.student.class.name, billed: 0, collected: 0, outstanding: 0 };
    c.billed = money(c.billed + num(r.finalAmount));
    c.collected = money(c.collected + num(r.paidAmount));
    c.outstanding = money(c.outstanding + (r.status === "WAIVED" ? 0 : num(r.balance)));
    byClass.set(r.student.class.id, c);
  }

  const payWhere: Prisma.FeePaymentWhereInput = {
    tenantId: actor.tenantId,
    status: "COMPLETED",
    ...(f.from || f.to ? { paidAt: paidAtRange(f.from, f.to) } : {}),
    ...(f.classId || f.academicYear
      ? { feeRecord: { ...(f.classId ? { student: { classId: f.classId } } : {}), ...(f.academicYear ? { feeStructure: { academicYear: f.academicYear } } : {}) } }
      : {}),
  };
  const payments = await prisma.feePayment.findMany({ where: payWhere, select: { amount: true, method: true, paidAt: true } });
  const byMethod: Record<string, number> = {};
  const byMonth = new Map<string, number>();
  for (const p of payments) {
    byMethod[METHOD_LABEL[p.method]] = money((byMethod[METHOD_LABEL[p.method]] ?? 0) + num(p.amount));
    const m = pkDateKey(p.paidAt ?? new Date()).slice(0, 7);
    byMonth.set(m, money((byMonth.get(m) ?? 0) + num(p.amount)));
  }
  return {
    billed,
    collected,
    outstanding,
    overdue,
    discountsGiven: money(records.reduce((s, r) => s + num(r.discountAmount), 0)),
    collectionRate: billed > 0 ? Math.round((collected / billed) * 10000) / 100 : 0,
    records: records.length,
    students: new Set(records.map((r) => r.studentId)).size,
    defaulters: new Set(records.filter((r) => r.status !== "WAIVED" && num(r.balance) > 0 && r.dueDate < today).map((r) => r.studentId)).size,
    byStatus,
    byFeeType: [...byType.entries()].map(([feeType, v]) => ({ feeType, ...v })),
    byClass: [...byClass.entries()].map(([classId, v]) => ({ classId, ...v })).sort((a, b) => a.className.localeCompare(b.className, undefined, { numeric: true })),
    byMethod,
    collectionsByMonth: [...byMonth.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([month, amount]) => ({ month, amount })),
  };
}

// ═══════════════ Reminders ═══════════════

/**
 * Due-date reminders (in-app notification to student + parents).
 * - fees due today or within FEE_REMINDER_DAYS_BEFORE days (default 3): one reminder per day at most
 * - overdue fees: one reminder every FEE_OVERDUE_REMINDER_EVERY_DAYS days (default 7)
 * Uses FeeRecord.notifiedAt for de-duplication. Used by CORE's daily cron.
 */
export async function sendFeeDueReminders(tenantId: string, date: Date | string = todayDateOnly(), opts: { classId?: string; senderId?: string } = {}): Promise<{ reminded: number; records: number; notifications: number }> {
  const day = toDateOnly(date);
  await refreshOverdueStatuses(tenantId, day);
  const horizon = addDays(day, REMINDER_DAYS_BEFORE);
  const startOfDayUtc = schoolDayStart(keyOf(day)); // school-day midnight as an instant
  const overdueCutoff = addDays(startOfDayUtc, -(OVERDUE_REMINDER_EVERY_DAYS - 1));
  const records = await prisma.feeRecord.findMany({
    where: {
      tenantId,
      isDeleted: false,
      status: { notIn: ["PAID", "WAIVED"] },
      balance: { gt: 0 },
      ...(opts.classId ? { student: { classId: opts.classId } } : {}),
      OR: [
        { dueDate: { gte: day, lte: horizon }, OR: [{ notifiedAt: null }, { notifiedAt: { lt: startOfDayUtc } }] },
        { dueDate: { lt: day }, OR: [{ notifiedAt: null }, { notifiedAt: { lt: overdueCutoff } }] },
      ],
    },
    include: { feeStructure: { select: { name: true } }, installments: { where: { isDeleted: false }, orderBy: { dueDate: "asc" } } },
  });
  if (!records.length) return { reminded: 0, records: 0, notifications: 0 };

  const parents = await getParentsByStudent(tenantId, [...new Set(records.map((r) => r.studentId))]);
  const students = new Set<string>();
  let notifications = 0;
  for (const r of records) {
    const overdue = r.dueDate < day;
    const openInst = r.installments.filter((i) => num(i.amount) > num(i.paidAmount));
    const dueNow = openInst.length
      ? money(openInst.filter((i) => i.dueDate <= horizon).reduce((s, i) => s + num(i.amount) - num(i.paidAmount), 0)) || num(r.balance)
      : num(r.balance);
    const daysLeft = daysBetween(day, r.dueDate);
    notifications += await academicNotify({
      tenantId,
      userIds: [r.studentId, ...(parents.get(r.studentId) ?? [])],
      template: tpl("fee.reminder", { fee: r.feeStructure.name, period: r.period ?? null, amount: dueNow, dueDate: keyOf(r.dueDate), daysLeft, overdue }),
      type: "FEE_DUE",
      priority: overdue ? "HIGH" : "NORMAL",
      senderId: opts.senderId,
      data: { kind: "fee-reminder", feeRecordId: r.id, studentId: r.studentId, overdue },
    });
    students.add(r.studentId);
  }
  await prisma.feeRecord.updateMany({ where: { id: { in: records.map((r) => r.id) } }, data: { notifiedAt: new Date() } });
  return { reminded: students.size, records: records.length, notifications };
}

/**
 * "Remind everyone" pressed by the office: one notice per family that is late with a fee
 * (optionally one class), with the amount that is overdue, the office's own words if they
 * wrote some, and an SMS when asked for. Unlike the daily job it never skips a family
 * because it was reminded recently: the office decided to send it now.
 */
export async function remindDefaultersNow(actor: Actor, input: { classId?: string; message?: string; sms?: boolean }): Promise<{ reminded: number; records: number; notifications: number }> {
  requireStaff(actor);
  const today = todayDateOnly();
  await refreshOverdueStatuses(actor.tenantId, today);
  const where: Prisma.FeeRecordWhereInput = {
    tenantId: actor.tenantId,
    isDeleted: false,
    status: { notIn: ["PAID", "WAIVED"] },
    balance: { gt: 0 },
    dueDate: { lt: today },
    ...(input.classId ? { student: { classId: input.classId } } : {}),
  };
  const groups = await prisma.feeRecord.groupBy({ by: ["studentId"], where, _sum: { balance: true }, _count: { _all: true } });
  if (!groups.length) return { reminded: 0, records: 0, notifications: 0 };
  const studentIds = groups.map((g) => g.studentId);
  const [parents, names] = await Promise.all([
    getParentsByStudent(actor.tenantId, studentIds),
    prisma.user.findMany({ where: { tenantId: actor.tenantId, id: { in: studentIds } }, select: { id: true, firstName: true, lastName: true } }),
  ]);
  const nameOf = new Map(names.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim()]));
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { sendNotification } = require("../school-admin/notify.adapter") as typeof import("../school-admin/notify.adapter");
  let notifications = 0;
  let records = 0;
  // The office's own words name no child: a phone shared by brothers and sisters gets them once.
  const texted = input.message ? new Set<string>() : undefined;
  for (const g of groups) {
    const amount = money(num(g._sum.balance));
    records += g._count._all;
    const res = await sendNotification({
      tenantId: actor.tenantId,
      userIds: [g.studentId, ...(parents.get(g.studentId) ?? [])],
      template: tpl("fee.overdueNotice", { amount, child: nameOf.get(g.studentId) ?? null, message: input.message || null }),
      type: "FEE_DUE",
      priority: "HIGH",
      senderId: actor.userId,
      sms: !!input.sms,
      smsSentTo: texted,
      data: { kind: "fee-reminder", studentId: g.studentId, outstanding: amount, overdue: true },
    });
    notifications += res.delivered;
  }
  await prisma.feeRecord.updateMany({ where, data: { notifiedAt: new Date() } });
  return { reminded: groups.length, records, notifications };
}

/** Administration nudges one student/parent about a specific fee right now. */
export async function remindRecord(actor: Actor, id: string, message?: string) {
  requireCollector(actor);
  const r = await loadRecord(actor, id, { feeStructure: { select: { name: true } } });
  if (num(r.balance) <= 0 || r.status === "WAIVED") throw ApiError.badRequest("Nothing is due on this fee", "NOTHING_DUE");
  const n = await notifyStudentAndParents(actor.tenantId, r.studentId, {
    template: tpl("fee.manualReminder", { message: message || null, fee: (r as any).feeStructure?.name ?? null, period: r.period ?? null, amount: num(r.balance), dueDate: keyOf(r.dueDate) }),
    type: "FEE_DUE",
    priority: "HIGH",
    senderId: actor.userId,
    data: { kind: "fee-reminder", feeRecordId: id, studentId: r.studentId },
  });
  await prisma.feeRecord.update({ where: { id }, data: { notifiedAt: new Date() } });
  return { notified: n };
}
