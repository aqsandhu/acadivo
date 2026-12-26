/**
 * "Is there school today?": one rule for every role.
 * The API works it out from the school's own working days (Pakistan calendar day) and sends it as
 * `schoolDay` with the payloads parents, students and teachers already load (dashboard, attendance,
 * class sheet). The staff home screens apply the same rule to the same setting (feature/school/SchoolToday).
 * A rest day only changes what the screen says; it never blocks marking attendance.
 */
import type { Rec } from "@/lib/api/types";
import { todayISODate } from "@/lib/utils";

export interface SchoolDay {
  /** The school's today, yyyy-mm-dd (Pakistan). */
  date: string;
  isSchoolDay: boolean;
  /** First school day after `date`, yyyy-mm-dd. */
  nextSchoolDay: string | null;
}

const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/** The `schoolDay` block of an API payload; null while loading or from an older API. */
export function readSchoolDay(data: Rec | null | undefined): SchoolDay | null {
  const s = data?.schoolDay as Rec | undefined;
  if (!s || typeof s.isSchoolDay !== "boolean" || !DAY_RE.test(String(s.date))) return null;
  const next = String(s.nextSchoolDay ?? "");
  return { date: String(s.date), isSchoolDay: s.isSchoolDay, nextSchoolDay: DAY_RE.test(next) ? next : null };
}

/**
 * The rest day to tell the person about: only when the API says so for the day the device also calls
 * today (a payload cached before midnight must not call Monday a holiday). Unknown means "school day".
 */
export function restDayToday(data: Rec | null | undefined, today: string = todayISODate()): SchoolDay | null {
  const s = readSchoolDay(data);
  return s && !s.isSchoolDay && s.date === today ? s : null;
}

/** A yyyy-mm-dd day as an instant that is that same day in Pakistan (noon there), for the date formatters. */
export function dayAtNoon(key: string): Date {
  return new Date(`${key}T07:00:00.000Z`);
}
