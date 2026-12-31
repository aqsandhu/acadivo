import { describe, expect, it } from "vitest";
import { gridDays } from "../TimetableGrid";

describe("timetable grid days", () => {
  it("shows Monday to Friday when the school has said nothing else", () => {
    expect(gridDays([])).toEqual([1, 2, 3, 4, 5]);
  });
  it("shows the school's own working days, Monday first and Sunday last", () => {
    expect(gridDays([], [0, 1, 2, 3, 4, 6])).toEqual([1, 2, 3, 4, 6, 0]);
  });
  it("keeps a day outside the working days as long as it has a period", () => {
    expect(gridDays([{ dayOfWeek: 6, periodNumber: 1 }], [1, 2, 3, 4, 5])).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
