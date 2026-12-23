import { describe, expect, it } from "vitest";
import { clashMessages, slotTimes } from "../TimetableBuilder";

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
});
