// ─────────────────────────────────────────────
// "Is there school today?" — one rule for every role.
// A day is a school day when its weekday is among the school's own working days
// (setting `school_days`, e.g. "MON,TUE,WED,THU,FRI,SAT"; Monday to Friday until the
// school says otherwise). The day is the calendar day in the school time zone (Pakistan).
// The staff dashboards, the parent/student screens and the teacher's register all read
// this, so they can never disagree. It only informs: marking attendance is never blocked.
// ─────────────────────────────────────────────

import { prisma } from "../../lib/prisma";
import { addDays, dateFromKey, keyOf, schoolDateKey } from "./dates";

export const DAY_CODES = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"] as const;
export type DayCode = (typeof DAY_CODES)[number];
export const DEFAULT_SCHOOL_DAYS: DayCode[] = ["MON", "TUE", "WED", "THU", "FRI"];
export const SCHOOL_DAYS_KEY = "school_days";

export interface SchoolDayInfo {
  /** Today in the school time zone, YYYY-MM-DD. */
  date: string;
  /** Weekday of `date`, 0 = Sunday. */
  dayOfWeek: number;
  /** False on the school's weekly rest days. */
  isSchoolDay: boolean;
  /** The school's working days, Sunday first. */
  workingDays: DayCode[];
  /** The first school day after `date` (YYYY-MM-DD). */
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

/** Pure rule: the school-day facts for a calendar day (YYYY-MM-DD) and a `school_days` value. */
export function schoolDayFor(dateKey: string, rawSchoolDays?: string | null): SchoolDayInfo {
  const workingDays = parseSchoolDays(rawSchoolDays);
  const works = (d: Date) => workingDays.includes(DAY_CODES[d.getUTCDay()]);
  const day = dateFromKey(dateKey);
  let next = addDays(day, 1);
  while (!works(next)) next = addDays(next, 1); // at most 6 steps: there is always one working day
  return { date: dateKey, dayOfWeek: day.getUTCDay(), isSchoolDay: works(day), workingDays, nextSchoolDay: keyOf(next) };
}

/** Today's school-day facts for one school (tenant), from that school's own setting. */
export async function schoolDayInfo(tenantId: string, now: Date = new Date()): Promise<SchoolDayInfo> {
  const setting = await prisma.setting.findFirst({
    where: { tenantId, key: SCHOOL_DAYS_KEY, isDeleted: false },
    select: { value: true },
  });
  return schoolDayFor(schoolDateKey(now), setting?.value);
}
