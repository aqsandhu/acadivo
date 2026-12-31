import { describe, expect, it } from "vitest";
import { isAcademicYear, settingProblems, type SettingLimit } from "./school-settings-rules";

const ITEMS: SettingLimit[] = [
  { key: "academic_year", type: "text" },
  { key: "school_start_time", type: "time" },
  { key: "school_end_time", type: "time" },
  { key: "late_after_minutes", type: "number", min: 0, max: 120 },
  { key: "passing_percentage", type: "number", min: 0, max: 100 },
  { key: "fee_due_day", type: "number", min: 1, max: 28 },
  { key: "late_fee_per_day", type: "number", min: 0 },
];
const GOOD = { academic_year: "2026-2027", school_start_time: "08:00", school_end_time: "13:30", late_after_minutes: "10", passing_percentage: "33", fee_due_day: "10", late_fee_per_day: "0" };

describe("school settings rules", () => {
  it("accepts ordinary values", () => {
    expect(settingProblems(ITEMS, GOOD, ["MON", "TUE"])).toEqual([]);
  });
  it("refuses what the feature test managed to save", () => {
    const bad = { ...GOOD, academic_year: "abc", school_start_time: "14:00", late_after_minutes: "-5", passing_percentage: "150", fee_due_day: "45", late_fee_per_day: "-10" };
    const keys = settingProblems(ITEMS, bad, []).map((p) => `${p.key}:${p.kind}`);
    expect(keys).toEqual(["academic_year:year", "late_after_minutes:range", "passing_percentage:range", "fee_due_day:range", "late_fee_per_day:range", "school_end_time:endBeforeStart", "school_days:noDays"]);
  });
  it("refuses an empty or non-number value", () => {
    expect(settingProblems(ITEMS, { ...GOOD, fee_due_day: "" }, ["MON"])[0]).toMatchObject({ key: "fee_due_day", kind: "number" });
    expect(settingProblems(ITEMS, { ...GOOD, fee_due_day: "1.5" }, ["MON"])[0]).toMatchObject({ key: "fee_due_day", kind: "number" });
  });
  it("knows an academic year", () => {
    expect(isAcademicYear("2026-2027")).toBe(true);
    expect(isAcademicYear("2026-27")).toBe(true);
    expect(isAcademicYear("2026")).toBe(true);
    expect(isAcademicYear("2026-2029")).toBe(false);
    expect(isAcademicYear("abc")).toBe(false);
  });
});
