import { describe, expect, it } from "vitest";
import { gridDays, periodTime } from "../TimetableGrid";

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

describe("periodTime: when a period runs", () => {
  const entries = [
    { dayOfWeek: 1, periodNumber: 1, startTime: "08:00", endTime: "08:40" },
    { dayOfWeek: 1, periodNumber: 3, startTime: "09:20", endTime: "10:00" },
  ];
  it("reads the time of a taught period", () => {
    expect(periodTime(entries, 3)).toEqual({ startTime: "09:20", endTime: "10:00" });
  });
  it("gives a free period the gap between its neighbours, so 'Free' is never without a time", () => {
    expect(periodTime(entries, 2)).toEqual({ startTime: "08:40", endTime: "09:20" });
  });
  it("stays unknown when a neighbour is unknown", () => {
    expect(periodTime(entries, 5)).toBeNull();
    expect(periodTime([], 1)).toBeNull();
  });
});
