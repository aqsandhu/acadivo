import { describe, expect, it } from "vitest";
import { dirOf, joinList, ltrIsolate, makeFormatter, urduDayPart } from "./format";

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

describe("dirOf", () => {
  it("an Urdu line that starts with an English name still reads right to left", () => {
    expect(dirOf("\u2068Khalid Iqbal\u2069 نے مانگی")).toBe("rtl");
    expect(dirOf("AI تدریسی معاون")).toBe("rtl");
    expect(dirOf("Khalid Iqbal")).toBe("auto");
    expect(dirOf(null)).toBe("auto");
  });
});

describe("ltrIsolate", () => {
  it("wraps a Latin run in LRI…PDI and leaves empties alone", () => {
    expect(ltrIsolate("2026-2027")).toBe("\u20662026-2027\u2069");
    expect(ltrIsolate(null)).toBe("");
  });
});

describe("makeFormatter money", () => {
  const tr = ((k: string, vars?: Record<string, string | number>) => (k === "common.currency" ? `${vars?.amount} روپے` : k)) as never;
  const tEn = ((k: string, vars?: Record<string, string | number>) => (k === "common.currency" ? `Rs ${vars?.amount}` : k)) as never;
  it("keeps plain 'Rs 7,220' in English", () => {
    expect(makeFormatter("en", tEn).money(7220)).toBe("Rs 7,220");
  });
  it("writes Urdu money in one order, isolated from its surroundings", () => {
    // RLI [LRI 7,220 PDI] روپے PDI: number first, then the word, even inside a left-to-right box.
    expect(makeFormatter("ur", tr).money(7220)).toBe("\u2067\u20667,220\u2069 روپے\u2069");
  });
});

describe("Urdu part of the day", () => {
  it("says شام, not سہ پہر, for 5:30 pm", () => {
    const s = makeFormatter("ur", t).time(new Date(Date.UTC(2026, 11, 24, 12, 30)));
    expect(s).toContain("5:30");
    expect(s).toContain("شام");
    expect(s).not.toContain("سہ پہر");
  });
  it("names every part of the day", () => {
    expect([2, 8, 13, 17, 21].map(urduDayPart)).toEqual(["رات", "صبح", "دوپہر", "شام", "رات"]);
    expect(makeFormatter("ur", t).dateTime(new Date(Date.UTC(2026, 11, 24, 3, 0)))).toContain("صبح");
  });
});

describe("joinList", () => {
  it("writes a list with commas and one 'and'", () => {
    expect(joinList(["Teachers", "Students", "Parents", "Administration"], ", ", " and ")).toBe("Teachers, Students, Parents and Administration");
    expect(joinList(["اساتذہ", "طلبہ", "والدین"], "، ", " اور ")).toBe("اساتذہ، طلبہ اور والدین");
    expect(joinList(["Teachers", "Parents"], ", ", " and ")).toBe("Teachers and Parents");
    expect(joinList(["Teachers"], ", ", " and ")).toBe("Teachers");
    expect(joinList([], ", ", " and ")).toBe("");
  });
});
