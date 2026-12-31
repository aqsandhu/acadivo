/**
 * Rules for the school settings form (timings, academics, fees). Pure, so the screen and its test share them.
 * Found in the 31 Dec 2026 feature test: start after end, -5 minutes, 150 %, due day 45 and "abc" as the
 * academic year were all saved.
 */
export interface SettingLimit {
  key: string;
  type: "text" | "number" | "time";
  min?: number;
  max?: number;
}

export type SettingProblem =
  | { key: string; kind: "number" | "range"; min?: number; max?: number }
  | { key: "academic_year"; kind: "year" }
  | { key: "school_end_time"; kind: "endBeforeStart" }
  | { key: "school_days"; kind: "noDays" };

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** "2026-2027" or "2026-27" (the second year must follow the first), or a single year "2026". */
export function isAcademicYear(v: string): boolean {
  const m = /^(\d{4})(?:\s*[-–/]\s*(\d{2}|\d{4}))?$/.exec(v.trim());
  if (!m) return false;
  const a = Number(m[1]);
  if (a < 2000 || a > 2100) return false;
  if (!m[2]) return true;
  const b = m[2].length === 2 ? Math.floor(a / 100) * 100 + Number(m[2]) : Number(m[2]);
  return b === a + 1;
}

/** Every problem in the values about to be saved; empty when all is fine. */
export function settingProblems(items: SettingLimit[], values: Record<string, string>, days: string[]): SettingProblem[] {
  const out: SettingProblem[] = [];
  for (const it of items) {
    const raw = (values[it.key] ?? "").trim();
    if (it.type === "number") {
      const n = Number(raw);
      if (raw === "" || !Number.isFinite(n) || !Number.isInteger(n)) out.push({ key: it.key, kind: "number", min: it.min, max: it.max });
      else if ((it.min !== undefined && n < it.min) || (it.max !== undefined && n > it.max)) out.push({ key: it.key, kind: "range", min: it.min, max: it.max });
    } else if (it.type === "time") {
      if (!TIME.test(raw)) out.push({ key: it.key, kind: "number" });
    } else if (it.key === "academic_year" && !isAcademicYear(raw)) out.push({ key: "academic_year", kind: "year" });
  }
  const start = (values.school_start_time ?? "").trim();
  const end = (values.school_end_time ?? "").trim();
  if (TIME.test(start) && TIME.test(end) && end <= start) out.push({ key: "school_end_time", kind: "endBeforeStart" });
  if (days.length === 0) out.push({ key: "school_days", kind: "noDays" });
  return out;
}
