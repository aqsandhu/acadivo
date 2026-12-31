"use client";
/**
 * Cash office: API paths, data hooks and the small sums the screens share
 * (docs/CASH_OFFICE_CONTRACT.md). Used by the school cashier, the school office, the platform's
 * super cashier and the super admin: the API decides whose cash it is by the signed-in account.
 */
import { ApiError } from "@/lib/api/client";
import { invalidate, useApi } from "@/lib/api/hooks";
import type { CashDashboard, CurrentDrawer } from "@/components/feature/cash/types";
import { NOTES } from "@/components/feature/cash/types";

const id = (v: string) => encodeURIComponent(v);

export const CASH = {
  current: "/cash/session/current",
  open: "/cash/session/open",
  close: "/cash/session/close",
  sessions: "/cash/sessions",
  session: (sid: string) => `/cash/sessions/${id(sid)}`,
  sessionPdf: (sid: string) => `/cash/sessions/${id(sid)}/report.pdf`,
  confirm: (sid: string) => `/cash/sessions/${id(sid)}/confirm`,
  entries: "/cash/entries",
  daybook: "/cash/daybook",
  dashboard: "/cash/dashboard",
  reversals: "/cash/reversals",
  approve: (rid: string) => `/cash/reversals/${id(rid)}/approve`,
  reject: (rid: string) => `/cash/reversals/${id(rid)}/reject`,
  cashiers: "/cash/cashiers",
  cashier: (cid: string) => `/cash/cashiers/${id(cid)}`,
  wallets: "/cash/wallets",
  topup: (studentId: string) => `/cash/wallets/${id(studentId)}/topup`,
  fines: "/cash/fines",
  payFine: (loanId: string) => `/cash/fines/${id(loanId)}/pay`,
  students: "/cash/students",
  planReceiptPdf: (pid: string) => `/cash/plans/payments/${id(pid)}/receipt.pdf`,
} as const;

/** The signed-in cashier's drawer: open session (or null), its latest entries and the last closed one. */
export function useDrawer(enabled = true) {
  return useApi<CurrentDrawer>(enabled ? CASH.current : null);
}

export function useCashDashboard() {
  return useApi<CashDashboard>(CASH.dashboard);
}

/** After money moved: every cash list and every fee list is stale. */
export function refreshCash() {
  invalidate("/cash", "/fee");
}

/** Sum of a note-by-note count: { "5000": 2, "100": 3 } → 10,300. Bad or negative counts count as nothing. */
export function countTotal(notes: Record<string, number | string | undefined>): number {
  let sum = 0;
  for (const n of NOTES) {
    const c = Math.floor(Number(notes[String(n)]));
    if (Number.isFinite(c) && c > 0) sum += n * c;
  }
  return sum;
}

/** Only the notes that were counted, as whole numbers (what the API stores). */
export function cleanNotes(notes: Record<string, number | string | undefined>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const n of NOTES) {
    const c = Math.floor(Number(notes[String(n)]));
    if (Number.isFinite(c) && c > 0) out[String(n)] = c;
  }
  return out;
}

export type DifferenceKind = "exact" | "short" | "over";
/** counted − expected: negative = cash is missing, positive = there is more than there should be. */
export function differenceKind(difference: number | null | undefined): DifferenceKind {
  const d = Math.round((Number(difference) || 0) * 100) / 100;
  return d === 0 ? "exact" : d < 0 ? "short" : "over";
}

export const isCode = (e: unknown, code: string) => e instanceof ApiError && e.code === code;
export const isDrawerClosed = (e: unknown) => isCode(e, "CASH_DRAWER_CLOSED");

/** "12,500" / "12500.50" / " 1 000 " → number; anything that is not a positive amount → 0. */
export function parseAmount(v: string | number | null | undefined): number {
  const n = Number(String(v ?? "").replace(/[,\s]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

/**
 * Spread one amount over the chosen bills, oldest first, each at most its balance.
 * Bills that get nothing are left out. What does not fit in any bill is `left` (must be 0 to save).
 */
export function splitAmount<T extends { id: string; balance: number; dueDate?: string }>(bills: T[], amount: number): { parts: { bill: T; amount: number }[]; left: number } {
  let rest = Math.round(amount * 100);
  const parts: { bill: T; amount: number }[] = [];
  const sorted = [...bills].sort((a, b) => String(a.dueDate ?? "").localeCompare(String(b.dueDate ?? "")));
  for (const bill of sorted) {
    if (rest <= 0) break;
    const take = Math.min(rest, Math.round(bill.balance * 100));
    if (take > 0) {
      parts.push({ bill, amount: take / 100 });
      rest -= take;
    }
  }
  return { parts, left: Math.max(0, rest) / 100 };
}

/** Today in Pakistan as YYYY-MM-DD (the daybook's day). */
export function pkToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Karachi", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** A Pakistan day moved by `days`. */
export function shiftDay(day: string, days: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
