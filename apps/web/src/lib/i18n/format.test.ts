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

describe("makeFormatter money", () => {
  // The test translator returns the key; a real one puts the amount into "Rs {amount}".
  const amounts: string[] = [];
  const spy = ((_k: string, p?: { amount?: string }) => {
    amounts.push(String(p?.amount));
    return `Rs ${p?.amount}`;
  }) as never;
  it("shows whole rupees without decimals and keeps paisa when there are some", () => {
    const f = makeFormatter("en", spy);
    expect(f.money(3000)).toBe("Rs 3,000");
    expect(f.money("83601")).toBe("Rs 83,601");
    // Rs 800.50 was shown as "Rs 801" and a balance of Rs 0.50 as "Rs 1".
    expect(f.money(800.5)).toBe("Rs 800.50");
    expect(f.money(0.5)).toBe("Rs 0.50");
    expect(f.money(null)).toBe("Rs 0");
  });
});
