/** Tests for faults found in the office (administration / principal) feature test, 31 Dec 2026. */
import { describe, expect, it } from "vitest";
import { weekColumns } from "@/components/feature/TimetableGrid";
import { presentCount } from "@/components/feature/school/SchoolToday";
import { specialStatus } from "@/components/feature/admin/People";
import { wantsManage } from "@/components/feature/PrincipalPeople";

describe("timetable columns follow the school's working days", () => {
  it("draws Monday to Saturday when the setting is unknown", () => {
    expect(weekColumns(undefined, [])).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it("draws only the chosen days, Sunday last", () => {
    expect(weekColumns([0, 1, 2, 3, 4], [])).toEqual([1, 2, 3, 4, 0]);
    expect(weekColumns([1, 2, 3, 4, 5], [])).toEqual([1, 2, 3, 4, 5]);
  });
  it("keeps a day off visible while it still has a period", () => {
    expect(weekColumns([1, 2, 3, 4, 5], [{ dayOfWeek: 6 }])).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("today's present count", () => {
  it("does not count students on leave as present", () => {
    // 5 marked: 3 present, 1 absent, 1 on leave = 60 %
    expect(presentCount({ records: 5, absences: 1, attended: 3, attendancePercentage: 60 }, 5)).toBe(3);
    expect(presentCount({ records: 5, absences: 1, attendancePercentage: 60 }, 5)).toBe(3);
  });
  it("is zero for a section with no record", () => {
    expect(presentCount(undefined, 0)).toBe(0);
  });
});

describe("people list", () => {
  it("shows On leave / Resigned / Graduated as a special status, not plain Active", () => {
    expect(specialStatus({ status: "ON_LEAVE" })).toBe("ON_LEAVE");
    expect(specialStatus({ teacher: { status: "RESIGNED" } })).toBe("RESIGNED");
    expect(specialStatus({ status: "ACTIVE" })).toBe("");
    expect(specialStatus({})).toBe("");
  });
});

describe("principal's people pages", () => {
  it("open the add / edit screen with ?add=1 or ?manage=1, the read-only list otherwise", () => {
    expect(wantsManage("?add=1")).toBe(true);
    expect(wantsManage("?manage=1")).toBe(true);
    expect(wantsManage("?pending=1")).toBe(false);
    expect(wantsManage("")).toBe(false);
  });
});
