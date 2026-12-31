/** Tests for faults found in the office (administration / principal) feature test, 31 Dec 2026. */
import { describe, expect, it } from "vitest";
import { presentCount } from "@/components/feature/school/SchoolToday";
import { specialStatus } from "@/components/feature/admin/People";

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
