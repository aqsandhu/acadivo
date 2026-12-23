import { describe, expect, it } from "vitest";
import { ltrIsolate, makeFormatter } from "./format";

const t = ((k: string) => k) as never;

describe("makeFormatter clock", () => {
  // 11:00 in Pakistan (UTC+5): times are always shown in PKT, whatever the device zone.
  const at = new Date(Date.UTC(2026, 11, 24, 6, 0));
  it("keeps English AM/PM in English", () => {
    expect(makeFormatter("en", t).time(at)).toMatch(/am|AM/);
  });
  it("uses Urdu day periods, never English AM/PM, in Urdu", () => {
    const s = makeFormatter("ur", t).time(at);
    expect(s).not.toMatch(/AM|PM/i);
    expect(s).toContain("11:00");
    expect(makeFormatter("ur", t).dateTime(new Date(Date.UTC(2026, 11, 24, 14, 30)))).not.toMatch(/AM|PM/i);
  });
  it("shows school times in PKT", () => {
    expect(makeFormatter("en", t).time(at)).toMatch(/^11:00\s?am$/i);
    expect(makeFormatter("en", t).date(new Date(Date.UTC(2026, 11, 31, 20, 0)))).toMatch(/1 Jan/);
  });
});

describe("ltrIsolate", () => {
  it("wraps a Latin run in LRI…PDI and leaves empties alone", () => {
    expect(ltrIsolate("2026-2027")).toBe("\u20662026-2027\u2069");
    expect(ltrIsolate(null)).toBe("");
  });
});
