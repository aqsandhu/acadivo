/** Unit tests for faults found in the office (administration / principal) feature test, 31 Dec 2026. */
import { schoolDate } from "../../src/utils/export";
import { passedOverall } from "../../src/modules/school-admin/reports.service";
import { validateBands, PAKISTANI_DEFAULT_GRADES } from "../../src/modules/academic-common/grading";
import { firstBadSetting } from "../../src/modules/school-admin/structure.service";

describe("export dates are written in school (Pakistan) time", () => {
  it("keeps a birthday typed as 1 March on 1 March (stored as midnight PKT = 28 Feb 19:00 UTC)", () => {
    expect(schoolDate(new Date("2017-02-28T19:00:00.000Z"))).toBe("2017-03-01");
    expect(schoolDate(new Date("2024-03-31T19:00:00.000Z"))).toBe("2024-04-01");
  });
  it("leaves a date stored at UTC midnight (attendance day) on the same day", () => {
    expect(schoolDate(new Date("2026-12-31T00:00:00.000Z"))).toBe("2026-12-31");
  });
});

describe("pass rate follows 'must pass every subject'", () => {
  it("fails a student whose average passes but who failed one paper", () => {
    expect(passedOverall(34.7, true, 33)).toBe(false);
  });
  it("passes a student with a passing average and no failed paper", () => {
    expect(passedOverall(60, false, 33)).toBe(true);
  });
  it("fails a student below the pass mark, or with no marks", () => {
    expect(passedOverall(20, false, 33)).toBe(false);
    expect(passedOverall(null, false, 33)).toBe(false);
  });
});

describe("school settings refuse values that cannot be used", () => {
  it("names the first bad setting", () => {
    expect(firstBadSetting([{ key: "late_after_minutes", value: "-5" }])).toBe("late_after_minutes");
    expect(firstBadSetting([{ key: "passing_percentage", value: 150 }])).toBe("passing_percentage");
    expect(firstBadSetting([{ key: "fee_due_day", value: "45" }])).toBe("fee_due_day");
    expect(firstBadSetting([{ key: "fee_due_day", value: "" }])).toBe("fee_due_day");
  });
  it("lets good values and unknown keys through", () => {
    expect(firstBadSetting([{ key: "fee_due_day", value: "10" }, { key: "school_days", value: "MON,TUE" }, { key: "anything_else", value: "x" }])).toBeNull();
  });
});

describe("grade bands may not leave a gap", () => {
  it("accepts the Pakistan board bands", () => {
    expect(validateBands(PAKISTANI_DEFAULT_GRADES)).toBeNull();
  });
  it("refuses bands with grade E (33-39.99) removed", () => {
    const withoutE = PAKISTANI_DEFAULT_GRADES.filter((b) => b.grade !== "E");
    expect(validateBands(withoutE)).toBe("Grade bands 'F' and 'D' leave a gap");
  });
  it("accepts whole-number edges (79 then 80)", () => {
    expect(validateBands([{ grade: "F", minPercentage: 0, maxPercentage: 32, gpa: 0, remarks: "" }, { grade: "P", minPercentage: 33, maxPercentage: 100, gpa: 1, remarks: "" }])).toBeNull();
  });
});
