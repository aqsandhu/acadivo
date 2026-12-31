/**
 * Acadivo's own cash desk (super cashier, and the super admin's cash page): the money for plans that
 * schools and students buy FROM Acadivo. Never a school's own fees.
 * Contract: docs/CASH_OFFICE_CONTRACT.md → "/api/v1/cash", "Plans sold by Acadivo".
 */
import type { ApiError } from "@/lib/api/client";
import { hasPermission } from "@/lib/auth/roles";
import { todayISODate } from "@/lib/utils";

const id = (v: string | number) => encodeURIComponent(String(v));

/** Paths under API_BASE_URL. */
export const PC = {
  dashboard: "/cash/dashboard",
  session: "/cash/session/current",
  reversals: "/cash/reversals",
  catalog: "/cash/plans/catalog",
  schools: "/cash/plans/schools",
  schoolPayments: "/cash/plans/school-payments",
  studentLookup: "/cash/plans/students/lookup",
  studentPayments: "/cash/plans/student-payments",
  payments: "/cash/plans/payments",
  receipt: (pid: string) => `/cash/plans/payments/${id(pid)}/receipt`,
  receiptPdf: (pid: string) => `/cash/plans/payments/${id(pid)}/receipt.pdf`,
  summary: "/cash/plans/summary",
} as const;

export const PLAN_METHODS = ["CASH", "BANK_TRANSFER", "JAZZCASH", "EASYPAISA", "CHEQUE", "OTHER"] as const;
export type PlanMethod = (typeof PLAN_METHODS)[number];
export type Cycle = "MONTHLY" | "YEARLY";
export type PlanKind = "INSTITUTION" | "STUDENT_AI";
export type PaymentStatus = "COMPLETED" | "PENDING" | "FAILED" | "REVERSED";
export type ReversalStatus = "PENDING" | "APPROVED" | "REJECTED";
export type SchoolFilter = "all" | "expiring" | "expired" | "paid" | "free";

export interface CatalogPlan {
  id: string;
  name: string;
  tier: string;
  priceMonthly: number;
  priceYearly: number;
}
export interface Catalog {
  plans: CatalogPlan[];
  studentAi: { priceMonthly: number; enabled: boolean };
}
export interface SchoolPlanRow {
  schoolId: string;
  name: string;
  code: string;
  city?: string | null;
  plan: { id: string; name: string; tier: string } | null;
  expiresAt: string | null;
  daysLeft: number | null;
  lastPayment: { amount: number; paidAt: string } | null;
}
export interface PlanPayment {
  id: string;
  receiptNumber: string | null;
  kind: PlanKind;
  school: { id: string; name: string; code: string } | null;
  student: { uniqueId: string; name: string } | null;
  tier: string | null;
  planName: string | null;
  /** English text from the API ("3 months"); show `sold` instead when it is there. */
  period: string | null;
  /** What was bought, as numbers, so the screen can say it in the reader's language. Null for older payments. */
  sold?: { unit: "MONTH" | "YEAR"; count: number } | null;
  amount: number;
  method: string;
  reference: string | null;
  note: string | null;
  status: PaymentStatus;
  gateway: string | null;
  paidAt: string;
  recordedBy: { id: string; name: string; uniqueId: string } | null;
  reversal: { id: string; status: ReversalStatus } | null;
}
export interface SchoolPaymentResult {
  payment: PlanPayment;
  subscription: { planName: string; tier: string; endDate: string };
  extended: boolean;
}
export interface StudentPaymentResult {
  payment: PlanPayment;
  periodEnd: string;
  extended: boolean;
}
export interface StudentLookup {
  student: { id: string; uniqueId: string; name: string; className?: string | null; sectionName?: string | null; isCurrent: boolean };
  school: { name: string; code: string };
  plan: { active: boolean; periodEnd: string } | null;
  priceMonthly: number;
  enabled: boolean;
}
export interface KeyAmount {
  key: string;
  amount: number;
  count: number;
}
export interface PlanSummary {
  from: string;
  to: string;
  total: number;
  count: number;
  byKind: KeyAmount[];
  byMethod: KeyAmount[];
  byTier: KeyAmount[];
  byMonth: { month: string; amount: number }[];
  expiring: { in7: number; in30: number };
  expired: number;
}
export interface CashSession {
  id: string;
  number: string;
  status: "OPEN" | "CLOSED" | "CONFIRMED";
  openedAt: string;
  closedAt: string | null;
  openingFloat: number;
  cashIn: number;
  cashOut: number;
  expected: number;
  counted: number | null;
  difference: number | null;
  receivedAmount: number | null;
  confirmedAt: string | null;
  confirmNote?: string | null;
}
export interface CashReceipt {
  id: string;
  source: string;
  receiptNumber: string | null;
  paidAt: string;
  amount: number;
  method: string;
  status: string;
  payer: { name: string; uniqueId: string } | null;
  detail: string | null;
}
export interface CashDashboard {
  session: CashSession | null;
  today: { received: number; cash: number; nonCash: number; count: number };
  month: { received: number; count: number };
  recent: CashReceipt[];
  pendingReversals: number;
  unconfirmedSessions: number;
  expiring?: { schools: number };
}
export interface CurrentSession {
  session: CashSession | null;
  lastClosed: CashSession | null;
}
export interface Reversal {
  id: string;
  kind: "FEE" | "PLAN";
  paymentId: string;
  receiptNumber: string | null;
  amount: number;
  method: string;
  paidAt: string;
  payer: { name: string; uniqueId: string } | null;
  detail: string | null;
  reason: string;
  status: ReversalStatus;
  requestedBy: { id: string; name: string } | null;
  createdAt: string;
  decidedBy: { id: string; name: string } | null;
  decidedAt: string | null;
  decisionNote: string | null;
  planRolledBack: boolean | null;
}

// ── Amounts ───────────────────────────────────────────────────────────────

/** A school pays for up to 12 months, or up to 3 years, in one go. */
export const maxPeriods = (cycle: Cycle) => (cycle === "YEARLY" ? 3 : 12);

export const clampPeriods = (n: number, cycle: Cycle) => Math.min(maxPeriods(cycle), Math.max(1, Math.floor(Number(n) || 1)));

export const priceOf = (plan: Pick<CatalogPlan, "priceMonthly" | "priceYearly">, cycle: Cycle) => Number(cycle === "YEARLY" ? plan.priceYearly : plan.priceMonthly) || 0;

/** What the school owes: the plan's price × how many months / years. The cashier cannot change it. */
export const amountDue = (plan: Pick<CatalogPlan, "priceMonthly" | "priceYearly">, cycle: Cycle, periods: number) => priceOf(plan, cycle) * clampPeriods(periods, cycle);

/** What a student owes for the AI plan: the monthly price × months (1–12). */
export const studentAmountDue = (priceMonthly: number, months: number) => (Number(priceMonthly) || 0) * clampPeriods(months, "MONTHLY");

/** What paying by the year saves against twelve monthly payments (0 when it saves nothing). */
export const yearlySaving = (plan: Pick<CatalogPlan, "priceMonthly" | "priceYearly">) => Math.max(0, plan.priceMonthly * 12 - plan.priceYearly);

// ── What stops a payment ──────────────────────────────────────────────────

/** Everything but cash leaves a trace at a bank or a wallet: its number must be written down. */
export const needsReference = (method: string) => method !== "CASH";

export type PaymentProblem = "drawerClosed" | "reference" | "amount";

/**
 * Why this payment cannot be recorded yet, or null when it can. Cash needs an open drawer; other
 * methods need their reference. Asked before the button is pressed, so nobody fails at the end.
 */
export function paymentProblem(p: { method: string; reference: string; due: number; drawerOpen: boolean | undefined }): PaymentProblem | null {
  if (!(p.due > 0)) return "amount";
  if (p.method === "CASH") return p.drawerOpen === false ? "drawerClosed" : null;
  return p.reference.trim().length < 2 ? "reference" : null;
}

const TIER_RANK: Record<string, number> = { FREE: 0, BASIC: 1, STANDARD: 2, PREMIUM: 3 };

/**
 * True when the school still runs a dearer plan than the one chosen: the API refuses that
 * (PLAN_DOWNGRADE_NEEDS_ADMIN), so the card says so before any money is counted.
 */
export function isDowngrade(row: Pick<SchoolPlanRow, "plan" | "daysLeft"> | null | undefined, plan: CatalogPlan, catalog: CatalogPlan[] = []): boolean {
  const cur = row?.plan;
  if (!cur || cur.tier === "FREE") return false;
  if (row?.daysLeft != null && row.daysLeft < 0) return false;
  if (cur.id === plan.id) return false;
  const known = catalog.find((c) => c.id === cur.id);
  if (known) return known.priceMonthly > plan.priceMonthly;
  return (TIER_RANK[cur.tier] ?? 0) > (TIER_RANK[plan.tier] ?? 0);
}

export type RefusalKind = "downgrade" | "drawerClosed" | "amountChanged" | "duplicateReference" | "reference" | "other";

/** Sort an API refusal into the few cases the receive screen explains with its own next step. */
export function refusalKind(e: Pick<ApiError, "code"> | undefined | null): RefusalKind | null {
  if (!e) return null;
  switch (e.code) {
    case "PLAN_DOWNGRADE_NEEDS_ADMIN":
      return "downgrade";
    case "CASH_DRAWER_CLOSED":
      return "drawerClosed";
    case "AMOUNT_MISMATCH":
      return "amountChanged";
    case "DUPLICATE_PAYMENT_REFERENCE":
      return "duplicateReference";
    case "REFERENCE_REQUIRED":
      return "reference";
    default:
      return "other";
  }
}

/** The right amount the API sends back with AMOUNT_MISMATCH (details.due). */
export function dueFromError(e: Pick<ApiError, "details"> | undefined | null): number | null {
  const d = (e?.details ?? null) as { due?: unknown } | null;
  const n = Number(d?.due);
  return d && d.due != null && Number.isFinite(n) ? n : null;
}

// ── A school's plan at a glance ───────────────────────────────────────────

export type PlanState = "free" | "ended" | "endingSoon" | "paid";

/** Ending soon = 30 days or less, the same window the list's filter uses. */
export const SOON_DAYS = 30;

export function planState(row: Pick<SchoolPlanRow, "plan" | "daysLeft">): PlanState {
  if (!row.plan || row.plan.tier === "FREE") return "free";
  if (row.daysLeft == null) return "paid";
  if (row.daysLeft < 0) return "ended";
  return row.daysLeft <= SOON_DAYS ? "endingSoon" : "paid";
}

/** A student ID as typed at the counter ("std-lhr001-0001 ") → what the API looks up. */
export const cleanStudentId = (v: string) => v.trim().toUpperCase().replace(/\s+/g, "");

/** Loose check before asking the API: STD-<school>-<number>. */
export const looksLikeStudentId = (v: string) => /^STD-[A-Z0-9]{2,}-\d{1,}$/.test(cleanStudentId(v));

// ── Dates ─────────────────────────────────────────────────────────────────

export type Period = "today" | "month" | "last" | "year" | "all" | "custom";

/** First and last day (YYYY-MM-DD, Pakistan days) of a period chip; empty strings = no limit. */
export function periodRange(p: Period, today: string = todayISODate()): { from: string; to: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const pad = (n: number) => String(n).padStart(2, "0");
  if (p === "today") return { from: today, to: today };
  if (p === "month") return { from: `${y}-${pad(m)}-01`, to: today };
  if (p === "last") {
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    return { from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(new Date(ly, lm, 0).getDate())}` };
  }
  if (p === "year") return { from: `${y}-01-01`, to: today };
  return { from: "", to: "" };
}

// ── Who may do what ───────────────────────────────────────────────────────

/** Super cashier accounts are people of the platform team: only who may manage the team sees them. */
export const canManageSuperCashiers = (permissions: readonly string[] | null | undefined) => hasPermission(permissions, "SUPER_ADMINS_MANAGE");

export type CashOfficeTab = "sales" | "today" | "drawers" | "reversals" | "cashiers";
export const PLATFORM_CASH_TABS: CashOfficeTab[] = ["sales", "today", "drawers", "reversals", "cashiers"];

/** The tabs of the super admin's cash page this person may open: the accounts tab only for who manages the team. */
export function cashTabsFor(permissions: readonly string[] | null | undefined): CashOfficeTab[] {
  return canManageSuperCashiers(permissions) ? PLATFORM_CASH_TABS : PLATFORM_CASH_TABS.filter((x) => x !== "cashiers");
}

/** A payment the cashier may still ask to take back: recorded by hand, finished, nothing asked yet (a refused request may be asked again). */
export function canAskReversal(p: Pick<PlanPayment, "status" | "gateway" | "reversal">): boolean {
  if (p.status !== "COMPLETED") return false;
  if (p.gateway && p.gateway !== "OFFLINE") return false;
  return !p.reversal || p.reversal.status === "REJECTED";
}

export const amountOf = (rows: KeyAmount[] | undefined, key: string) => rows?.find((r) => r.key === key)?.amount ?? 0;
