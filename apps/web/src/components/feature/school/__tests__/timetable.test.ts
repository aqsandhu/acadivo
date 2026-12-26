import { describe, expect, it } from "vitest";
import { clashingPeriod, clashMessages, slotTimes } from "../TimetableBuilder";

describe("timetable builder helpers", () => {
  it("prefills a new period with times (never empty)", () => {
    expect(slotTimes(1)).toEqual({ startTime: "08:00", endTime: "08:40" });
    expect(slotTimes(8)).toEqual({ startTime: "12:40", endTime: "13:20" });
    expect(slotTimes(3, { startTime: "09:30", endTime: "10:10" })).toEqual({ startTime: "09:30", endTime: "10:10" });
  });

  it("reads only real clashes, not field validation errors", () => {
    expect(clashMessages({ startTime: ["Use HH:MM (24h)"], endTime: ["Use HH:MM (24h)"] })).toEqual([]);
    expect(clashMessages({ "entries.0": ["TEACHER_BUSY: Teacher already has Class 5-A on Monday 08:00-08:40"] })).toEqual([
      { type: "TEACHER_BUSY", text: "Teacher already has Class 5-A on Monday 08:00-08:40" },
    ]);
    expect(clashMessages({ clashes: [{ type: "ROOM_BUSY", message: "Room R-1 is booked" }] })).toEqual([{ type: "ROOM_BUSY", text: "Room R-1 is booked" }]);
  });

  it("prefills a free time on a day with a break (no clash with the period before)", () => {
    // Monday of 5-A: five 40-minute periods, a break, then period 6 at 11:50-12:30.
    const day = [
      { periodNumber: 1, startTime: "08:00", endTime: "08:40" },
      { periodNumber: 2, startTime: "08:40", endTime: "09:20" },
      { periodNumber: 5, startTime: "10:40", endTime: "11:20" },
      { periodNumber: 6, startTime: "11:50", endTime: "12:30" },
    ];
    expect(slotTimes(7, undefined, day)).toEqual({ startTime: "12:30", endTime: "13:10" });
    // The same period on another day is used when it is free here…
    expect(slotTimes(7, { startTime: "12:30", endTime: "13:15" }, day)).toEqual({ startTime: "12:30", endTime: "13:15" });
    // …and not when it would run into period 6; its length is kept.
    expect(slotTimes(7, { startTime: "12:00", endTime: "12:45" }, day)).toEqual({ startTime: "12:30", endTime: "13:15" });
    // A gap in the middle: fits before the next period.
    expect(slotTimes(3, undefined, day)).toEqual({ startTime: "09:20", endTime: "10:00" });
    expect(slotTimes(6, undefined, [...day.slice(0, 3), { periodNumber: 7, startTime: "11:40", endTime: "12:20" }])).toEqual({ startTime: "11:20", endTime: "11:40" });
  });

  it("names the period a chosen time runs into", () => {
    const siblings = [
      { id: "a", dayOfWeek: 1, periodNumber: 6, startTime: "11:50", endTime: "12:30" },
      { id: "b", dayOfWeek: 2, periodNumber: 6, startTime: "11:50", endTime: "12:30" },
    ];
    expect(clashingPeriod({ dayOfWeek: "1", startTime: "12:00", endTime: "12:40" }, siblings)?.id).toBe("a");
    expect(clashingPeriod({ dayOfWeek: "1", startTime: "12:30", endTime: "13:10" }, siblings)).toBeUndefined();
    expect(clashingPeriod({ dayOfWeek: "1", startTime: "12:00", endTime: "12:40" }, siblings, "a")).toBeUndefined();
  });
});
