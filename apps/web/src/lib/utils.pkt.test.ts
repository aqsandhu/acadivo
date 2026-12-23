import { describe, expect, it } from "vitest";
import { currentAcademicYear, dateInputToISO, isoToDateInput, isoToDateTimeInput, isoToTimeInput, pktToISO, todayISODate } from "./utils";

// Typed dates are Pakistan time (UTC+5) whatever the device zone is.
describe("PKT form dates", () => {
  it("today is the Pakistan date, also between 00:00 and 05:00 PKT", () => {
    expect(todayISODate(new Date("2026-12-22T20:30:00Z"))).toBe("2026-12-23"); // 01:30 PKT on the 23rd
    expect(todayISODate(new Date("2026-12-23T18:59:00Z"))).toBe("2026-12-23"); // 23:59 PKT
  });
  it("reads date and datetime inputs as PKT", () => {
    expect(dateInputToISO("2026-12-23")).toBe("2026-12-22T19:00:00.000Z");
    expect(dateInputToISO("2026-12-23T14:00")).toBe("2026-12-23T09:00:00.000Z");
    expect(dateInputToISO("2026-12-23T23:59:59")).toBe("2026-12-23T18:59:59.000Z");
    expect(pktToISO("2027-01-10", "09:30")).toBe("2027-01-10T04:30:00.000Z");
    expect(dateInputToISO("")).toBeUndefined();
  });
  it("fills inputs from an instant in PKT", () => {
    expect(isoToDateInput("2026-12-22T20:30:00Z")).toBe("2026-12-23");
    expect(isoToTimeInput("2026-12-23T09:00:00Z")).toBe("14:00");
    expect(isoToDateTimeInput("2026-12-23T09:00:00Z")).toBe("2026-12-23T14:00");
  });
  it("academic year turns over on 1 April PKT", () => {
    expect(currentAcademicYear(new Date("2027-03-31T19:30:00Z"))).toBe("2027-2028"); // 00:30 on 1 April PKT
    expect(currentAcademicYear(new Date("2027-03-31T18:00:00Z"))).toBe("2026-2027");
  });
});
