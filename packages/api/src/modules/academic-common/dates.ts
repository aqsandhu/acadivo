// ─────────────────────────────────────────────
// Academic date helpers — every "today" is the school's calendar day.
// School time zone: SCHOOL_TIMEZONE (default Asia/Karachi, UTC+5 all year, no DST).
// "Date-only" values (attendance day, fee due dates) are stored as UTC midnight
// of the calendar day in the school time zone, so they compare and group cleanly.
// Timestamps (createdAt, homework deadlines) are real instants; to count "today's"
// rows use schoolDayBounds(), which gives the instants of the school day's midnight.
// ─────────────────────────────────────────────

import { ApiError } from "../../utils/ApiError";
import { env } from "../../config/env";

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

/** The schools' time zone (IANA name). */
export const SCHOOL_TIMEZONE = env.SCHOOL_TIMEZONE;

let formatter: Intl.DateTimeFormat | null = null;
function parts(instant: Date): Record<string, number> {
  formatter ??= new Intl.DateTimeFormat("en-US", {
    timeZone: SCHOOL_TIMEZONE,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const out: Record<string, number> = {};
  for (const p of formatter.formatToParts(instant)) if (p.type !== "literal") out[p.type] = Number(p.value);
  return out;
}

/** Offset of the school time zone from UTC at an instant, in ms (Asia/Karachi: +5 h). */
export function schoolTzOffsetMs(instant: Date = new Date()): number {
  const p = parts(instant);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instant.getTime() / 1000) * 1000;
}

/** Calendar day (YYYY-MM-DD) in the school time zone for the given instant (default now). */
export function schoolDateKey(instant: Date = new Date()): string {
  const p = parts(instant);
  return `${p.year}-${String(p.month).padStart(2, "0")}-${String(p.day).padStart(2, "0")}`;
}

/** Back-compat name: calendar day in Pakistan (= the school time zone). */
export const pkDateKey = schoolDateKey;

/** The real instant at which a school calendar day (YYYY-MM-DD) starts, e.g. 2026-12-22 → 2026-12-21T19:00Z. */
export function schoolDayStart(key: string = schoolDateKey()): Date {
  const midnightUtc = dateFromKey(key).getTime();
  // Two passes handle a DST change on the day (none in Pakistan, but SCHOOL_TIMEZONE is configurable).
  let guess = midnightUtc - schoolTzOffsetMs(new Date(midnightUtc));
  guess = midnightUtc - schoolTzOffsetMs(new Date(guess));
  return new Date(guess);
}

/** [start, end) instants of a school day (default today) — for timestamp columns like createdAt. */
export function schoolDayBounds(key: string = schoolDateKey()): { start: Date; end: Date; key: string } {
  return { start: schoolDayStart(key), end: schoolDayStart(keyOf(addDays(dateFromKey(key), 1))), key };
}

/**
 * Parse a deadline. A bare date ("2026-12-25") means the END of that school day (23:59:59 school
 * time), not 05:00 in the morning; a full ISO date-time is taken as given.
 */
export function parseDeadline(input: string | Date): Date {
  if (input instanceof Date) return input;
  if (DATE_ONLY_RE.test(input)) return new Date(schoolDayBounds(input).end.getTime() - 1000);
  const d = new Date(input);
  if (isNaN(d.getTime())) throw ApiError.badRequest(`Invalid date '${input}'`, "INVALID_DATE");
  return d;
}

/** Month (1-12) and year of an instant in the school time zone. */
export function schoolYearMonth(instant: Date = new Date()): { year: number; month: number } {
  const p = parts(instant);
  return { year: p.year, month: p.month };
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
