/**
 * School time zone helpers: every "today" is the school's calendar day (SCHOOL_TIMEZONE,
 * default Asia/Karachi = UTC+5), not the server's.
 */
import {
  SCHOOL_TIMEZONE,
  schoolDateKey,
  schoolDayBounds,
  schoolDayStart,
  schoolTzOffsetMs,
  parseDeadline,
  schoolYearMonth,
  toDateOnly,
  pkDateKey,
} from "../../src/modules/academic-common/dates";
import { pkToday } from "../../src/jobs/cron.jobs";
import { currentAcademicYear } from "../../src/modules/school-admin/structure.service";

describe("school time zone dates", () => {
  it("defaults to Asia/Karachi (UTC+5, no DST)", () => {
    expect(SCHOOL_TIMEZONE).toBe("Asia/Karachi");
    expect(schoolTzOffsetMs(new Date("2026-01-15T12:00:00Z"))).toBe(5 * 3600000);
    expect(schoolTzOffsetMs(new Date("2026-07-15T12:00:00Z"))).toBe(5 * 3600000);
  });

  it("'today' rolls over at midnight Pakistan time, not UTC midnight", () => {
    // 21 Dec 19:30 UTC = 22 Dec 00:30 in Lahore
    expect(schoolDateKey(new Date("2026-12-21T19:30:00Z"))).toBe("2026-12-22");
    expect(schoolDateKey(new Date("2026-12-21T18:59:59Z"))).toBe("2026-12-21");
    expect(pkDateKey(new Date("2026-12-21T19:30:00Z"))).toBe("2026-12-22");
    expect(pkToday(new Date("2026-12-21T19:30:00Z")).toISOString()).toBe("2026-12-22T00:00:00.000Z");
    expect(toDateOnly(new Date("2026-12-21T19:30:00Z")).toISOString()).toBe("2026-12-22T00:00:00.000Z");
  });

  it("gives the instants of a school day for timestamp columns", () => {
    expect(schoolDayStart("2026-12-22").toISOString()).toBe("2026-12-21T19:00:00.000Z");
    const b = schoolDayBounds("2026-12-22");
    expect(b.start.toISOString()).toBe("2026-12-21T19:00:00.000Z");
    expect(b.end.toISOString()).toBe("2026-12-22T19:00:00.000Z");
    // Month end
    expect(schoolDayBounds("2026-12-31").end.toISOString()).toBe("2026-12-31T19:00:00.000Z");
  });

  it("a bare due date means the end of that school day", () => {
    expect(parseDeadline("2026-12-25").toISOString()).toBe("2026-12-25T18:59:59.000Z"); // 23:59:59 PKT
    expect(parseDeadline("2026-12-25T10:00:00+05:00").toISOString()).toBe("2026-12-25T05:00:00.000Z");
    expect(() => parseDeadline("not-a-date")).toThrow();
  });

  it("academic year follows the school calendar (session starts in April)", () => {
    // 31 Mar 20:00 UTC is already 1 April in Pakistan
    expect(schoolYearMonth(new Date("2026-03-31T20:00:00Z"))).toEqual({ year: 2026, month: 4 });
    expect(currentAcademicYear(new Date("2026-03-31T20:00:00Z"))).toBe("2026-27");
    expect(currentAcademicYear(new Date("2026-03-31T18:00:00Z"))).toBe("2025-26");
  });
});
