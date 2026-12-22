// ─────────────────────────────────────────────
// Academic date helpers.
// Pakistan Standard Time is UTC+5 all year (no DST).
// "Date-only" values (attendance day, due dates) are stored as UTC midnight
// of the calendar day in Pakistan, so they compare and group cleanly.
// ─────────────────────────────────────────────

import { ApiError } from "../../utils/ApiError";

const PK_OFFSET_MS = 5 * 60 * 60 * 1000;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** Calendar day (YYYY-MM-DD) in Pakistan for the given instant (default now). */
export function pkDateKey(instant: Date = new Date()): string {
  return new Date(instant.getTime() + PK_OFFSET_MS).toISOString().slice(0, 10);
}

/** UTC-midnight Date for a YYYY-MM-DD key. */
export function dateFromKey(key: string): Date {
  if (!DATE_ONLY_RE.test(key)) throw ApiError.badRequest(`Invalid date '${key}', expected YYYY-MM-DD`, "INVALID_DATE");
  const d = new Date(`${key}T00:00:00.000Z`);
  if (isNaN(d.getTime())) throw ApiError.badRequest(`Invalid date '${key}'`, "INVALID_DATE");
  return d;
}

/**
 * Normalise any date input to a stored date-only value (UTC midnight of the Pakistani day).
 * - "YYYY-MM-DD" → that day
 * - full ISO datetime / Date → the Pakistani calendar day of that instant
 * - undefined → today in Pakistan
 */
export function toDateOnly(input?: string | Date | null): Date {
  if (input === undefined || input === null || input === "") return dateFromKey(pkDateKey());
  if (input instanceof Date) return dateFromKey(pkDateKey(input));
  if (DATE_ONLY_RE.test(input)) return dateFromKey(input);
  const d = new Date(input);
  if (isNaN(d.getTime())) throw ApiError.badRequest(`Invalid date '${input}'`, "INVALID_DATE");
  return dateFromKey(pkDateKey(d));
}

/** YYYY-MM-DD of a stored date-only value. */
export function keyOf(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function todayDateOnly(): Date {
  return toDateOnly();
}

export function addDays(d: Date, days: number): Date {
  return new Date(d.getTime() + days * 86400000);
}

/** Add calendar months keeping the day where possible (31 Jan + 1 → 28/29 Feb). */
export function addMonths(d: Date, months: number): Date {
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + months;
  const day = d.getUTCDate();
  const lastDay = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(day, lastDay)));
}

/** Current month in Pakistan as YYYY-MM. */
export function currentMonthKey(): string {
  return pkDateKey().slice(0, 7);
}

/** Previous month (YYYY-MM) of a given month or of the current month. */
export function previousMonthKey(month?: string): string {
  const base = month ? monthRange(month).start : dateFromKey(`${currentMonthKey()}-01`);
  return keyOf(addMonths(base, -1)).slice(0, 7);
}

/** [start, endExclusive) date-only range for YYYY-MM. */
export function monthRange(month: string): { start: Date; end: Date; days: number } {
  if (!MONTH_RE.test(month)) throw ApiError.badRequest(`Invalid month '${month}', expected YYYY-MM`, "INVALID_MONTH");
  const start = dateFromKey(`${month}-01`);
  const end = addMonths(start, 1);
  return { start, end, days: Math.round((end.getTime() - start.getTime()) / 86400000) };
}

export const MONTH_REGEX = MONTH_RE;
export const DATE_ONLY_REGEX = DATE_ONLY_RE;

/** Whole days between two date-only values (b - a). */
export function daysBetween(a: Date, b: Date): number {
  return Math.round((toDateOnly(b).getTime() - toDateOnly(a).getTime()) / 86400000);
}
