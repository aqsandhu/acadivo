// ─────────────────────────────────────────────
// "Is there school today?" — one rule for every role.
// A day is a school day when its weekday is among the school's own working days
// (setting `school_days`, e.g. "MON,TUE,WED,THU,FRI,SAT"; Monday to Friday until the
// school says otherwise) AND it is not inside one of the school's dated holidays
// (table SchoolHoliday: Eid, 23 March, winter break; see school-admin/holiday.service.ts).
// The day is the calendar day in the school time zone (Pakistan).
// The staff dashboards, the parent/student screens and the teacher's register all read
// this, so they can never disagree. It only informs: marking attendance is never blocked.
// ─────────────────────────────────────────────

import { prisma } from "../../lib/prisma";
import { addDays, dateFromKey, keyOf, schoolDateKey } from "./dates";

export const DAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;
export type DayCode = (typeof DAY_CODES)[number];
export const DEFAULT_SCHOOL_DAYS: DayCode[] = ["MON", "TUE", "WED", "THU", "FRI"];
export const SCHOOL_DAYS_KEY = "school_days";
/** How far ahead "the next school day" is searched (longer than any break a school can enter). */
export const NEXT_SCHOOL_DAY_HORIZON = 370;

/** A dated holiday as the rule needs it: calendar days (YYYY-MM-DD), both ends included. */
export interface HolidaySpan {
  name: string;
  startDate: string;
  endDate: string;
}

export interface SchoolDayInfo {
  /** Today in the school time zone, YYYY-MM-DD. */
  date: string;
  /** Weekday of `date`, 0 = Sunday. */
  dayOfWeek: number;
  /** False on the school's weekly rest days and on its dated holidays. */
  isSchoolDay: boolean;
  /** The holiday `date` falls in ("Eid-ul-Fitr"), else null. Set even when the day is a weekly rest day too. */
  holidayName: string | null;
  /** The school's working days, Sunday first. */
  workingDays: DayCode[];
  /** The first school day after `date` (YYYY-MM-DD): a working weekday outside every holiday. */
  nextSchoolDay: string;
}

/** Parse the `school_days` setting; anything unusable falls back to Monday-Friday. */
export function parseSchoolDays(raw?: string | null): DayCode[] {
  const wanted = new Set(
    String(raw ?? "")
      .split(",")
      .map((c) => c.trim().toUpperCase())
  );
  const days = DAY_CODES.filter((d) => wanted.has(d));
  return days.length ? days : [...DEFAULT_SCHOOL_DAYS];
}

/** The holiday a calendar day falls in, or undefined. With several (never saved, but tolerated) the earliest wins. */
export function holidayOn(dateKey: string, holidays: readonly HolidaySpan[]): HolidaySpan | undefined {
  let found: HolidaySpan | undefined;
  for (const h of holidays) {
    // YYYY-MM-DD keys compare correctly as text.
    if (h.startDate <= dateKey && dateKey <= h.endDate && (!found || h.startDate < found.startDate)) found = h;
  }
  return found;
}

/**
 * Pure rule: the school-day facts for a calendar day (YYYY-MM-DD), a `school_days` value and the
 * school's dated holidays.
 */
export function schoolDayFor(dateKey: string, rawSchoolDays?: string | null, holidays: readonly HolidaySpan[] = []): SchoolDayInfo {
  const workingDays = parseSchoolDays(rawSchoolDays);
  const works = (d: Date) => workingDays.includes(DAY_CODES[d.getUTCDay()]);
  const day = dateFromKey(dateKey);
  const holiday = holidayOn(dateKey, holidays);

  // The next working weekday that is not a holiday. Bounded: if holidays cover the whole horizon
  // (bad data), fall back to the next working weekday so the answer is always a real date.
  let next = addDays(day, 1);
  while (!works(next)) next = addDays(next, 1); // at most 6 steps: there is always one working day
  const fallback = next;
  let steps = 0;
  while (!works(next) || holidayOn(keyOf(next), holidays)) {
    next = addDays(next, 1);
    if (++steps > NEXT_SCHOOL_DAY_HORIZON) {
      next = fallback;
      break;
    }
  }

  return {
    date: dateKey,
    dayOfWeek: day.getUTCDay(),
    isSchoolDay: works(day) && !holiday,
    holidayName: holiday?.name ?? null,
    workingDays,
    nextSchoolDay: keyOf(next),
  };
}

/** The school-day facts of any calendar day (YYYY-MM-DD), past days included: for "why is this day empty?". */
export async function schoolDayInfoOn(tenantId: string, dateKey: string): Promise<SchoolDayInfo> {
  const [setting, holidays] = await Promise.all([
    prisma.setting.findFirst({ where: { tenantId, key: SCHOOL_DAYS_KEY, isDeleted: false }, select: { value: true } }),
    upcomingHolidays(tenantId, dateKey),
  ]);
  return schoolDayFor(dateKey, setting?.value, holidays);
}

/** A school's holidays that can still matter on or after `fromKey` (ended ones are left out). */
export async function upcomingHolidays(tenantId: string, fromKey: string = schoolDateKey()): Promise<HolidaySpan[]> {
  const from = dateFromKey(fromKey);
  const rows = await prisma.schoolHoliday.findMany({
    where: { tenantId, endDate: { gte: from }, startDate: { lte: addDays(from, NEXT_SCHOOL_DAY_HORIZON) } },
    orderBy: [{ startDate: "asc" }, { createdAt: "asc" }],
    select: { name: true, startDate: true, endDate: true },
  });
  return rows.map((r) => ({ name: r.name, startDate: keyOf(r.startDate), endDate: keyOf(r.endDate) }));
}

/** Today's school-day facts for one school (tenant), from that school's own setting and holidays. */
export async function schoolDayInfo(tenantId: string, now: Date = new Date()): Promise<SchoolDayInfo> {
  const today = schoolDateKey(now);
  const [setting, holidays] = await Promise.all([
    prisma.setting.findFirst({
      where: { tenantId, key: SCHOOL_DAYS_KEY, isDeleted: false },
      select: { value: true },
    }),
    upcomingHolidays(tenantId, today),
  ]);
  return schoolDayFor(today, setting?.value, holidays);
}
