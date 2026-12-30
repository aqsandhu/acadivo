import { describe, expect, it } from "vitest";
import { greetingKey } from "@/lib/greeting";
import { dayAtNoon, readSchoolDay, restDayToday } from "@/lib/school-day";
import { shell } from "@/lib/i18n/messages/shell";
import { todayISODate } from "@/lib/utils";

describe("greetingKey", () => {
  it("says Assalam-o-Alaikum from midnight to 4:59, never Good morning under a moon", () => {
    for (const h of [0, 1, 2, 3, 4]) expect(greetingKey(h)).toBe("shell.greetingSalam");
  });
  it("keeps the other hours as they were", () => {
    expect(greetingKey(5)).toBe("shell.greetingMorning");
    expect(greetingKey(11)).toBe("shell.greetingMorning");
    expect(greetingKey(12)).toBe("shell.greetingAfternoon");
    expect(greetingKey(16)).toBe("shell.greetingAfternoon");
    expect(greetingKey(17)).toBe("shell.greetingEvening");
    expect(greetingKey(23)).toBe("shell.greetingEvening");
  });
  it("has the words in both languages, with the name", () => {
    expect(shell.greetingSalam[0]).toBe("Assalam-o-Alaikum, {name}");
    expect(shell.greetingSalam[1]).toContain("السلام علیکم");
    expect(shell.greetingSalam[1]).toContain("{name}");
  });
});

describe("school day from the API payload", () => {
  const sunday = { schoolDay: { date: "2026-12-27", dayOfWeek: 0, isSchoolDay: false, workingDays: ["MON", "TUE", "WED", "THU", "FRI"], nextSchoolDay: "2026-12-28" } };

  it("reads the block and ignores payloads without one", () => {
    expect(readSchoolDay(sunday)).toEqual({ date: "2026-12-27", isSchoolDay: false, holidayName: null, nextSchoolDay: "2026-12-28" });
    expect(readSchoolDay(undefined)).toBeNull();
    expect(readSchoolDay({})).toBeNull();
    expect(readSchoolDay({ schoolDay: { date: "soon", isSchoolDay: false } })).toBeNull();
    expect(readSchoolDay({ schoolDay: { date: "2026-12-27", isSchoolDay: "no" } })).toBeNull();
  });

  it("is a rest day only when the API says so for today", () => {
    expect(restDayToday(sunday, "2026-12-27")?.nextSchoolDay).toBe("2026-12-28");
    // A payload cached before midnight must not call Monday a holiday.
    expect(restDayToday(sunday, "2026-12-28")).toBeNull();
    expect(restDayToday({ schoolDay: { ...sunday.schoolDay, isSchoolDay: true } }, "2026-12-27")).toBeNull();
    // Unknown (loading, older API) is treated as a school day: nothing is hidden.
    expect(restDayToday(undefined, "2026-12-27")).toBeNull();
  });

  it("carries the holiday's name on a dated holiday (Eid), and none on an ordinary rest day", () => {
    const eid = { schoolDay: { date: "2027-03-10", dayOfWeek: 3, isSchoolDay: false, holidayName: " Eid-ul-Fitr ", workingDays: ["MON", "TUE", "WED", "THU", "FRI"], nextSchoolDay: "2027-03-15" } };
    expect(readSchoolDay(eid)).toEqual({ date: "2027-03-10", isSchoolDay: false, holidayName: "Eid-ul-Fitr", nextSchoolDay: "2027-03-15" });
    expect(restDayToday(eid, "2027-03-10")).toMatchObject({ holidayName: "Eid-ul-Fitr", nextSchoolDay: "2027-03-15" });
    expect(restDayToday(eid, "2027-03-11")).toBeNull();
    expect(readSchoolDay({ schoolDay: { ...eid.schoolDay, holidayName: "" } })?.holidayName).toBeNull();
    expect(readSchoolDay({ schoolDay: { ...eid.schoolDay, holidayName: 7 } })?.holidayName).toBeNull();
  });

  it("dayAtNoon is that same day in Pakistan", () => {
    expect(todayISODate(dayAtNoon("2026-12-28"))).toBe("2026-12-28");
    expect(todayISODate(dayAtNoon("2027-01-01"))).toBe("2027-01-01");
  });
});
