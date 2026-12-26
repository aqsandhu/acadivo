import { describe, expect, it } from "vitest";
import { niceMax } from "./charts";

describe("niceMax", () => {
  it("gives whole, distinct grid steps for small counts", () => {
    expect(niceMax(1, 4)).toBe(4);
    expect(niceMax(1, 2)).toBe(2);
    expect(niceMax(0, 4)).toBe(4);
  });
  it("rounds to a readable top", () => {
    expect(niceMax(50, 4)).toBe(60);
    expect(niceMax(44, 4)).toBe(60);
    expect(niceMax(200, 2)).toBe(200);
    expect(niceMax(118, 4)).toBe(120);
  });
  it("keeps fractional steps for fractional data", () => {
    expect(niceMax(0.3, 2, false)).toBeCloseTo(0.3);
  });
});

import { compactLabel, compactNumber, monthLabel, shades, smoothPath, statusColor } from "./charts";

describe("compact axis labels", () => {
  it("shortens thousands and millions", () => {
    expect(compactNumber(20000)).toBe("20k");
    expect(compactNumber(16500)).toBe("16.5k");
    expect(compactNumber(1250000)).toBe("1.3M");
    expect(compactNumber(950)).toBe("950");
  });
  it("keeps a Latin unit and drops one in another script", () => {
    expect(compactLabel((n) => `Rs ${n.toLocaleString("en-PK")}`, 20000)).toBe("Rs 20k");
    expect(compactLabel((n) => `${n}%`, 75)).toBe("75%");
    expect(compactLabel((n) => `${n.toLocaleString("en-PK")} روپے`, 20000)).toBe("20k");
    expect(compactLabel((n) => `${n} روپے`, 500)).toBe("500");
  });
});

describe("colour by meaning", () => {
  it("maps states to the state colours, not to a rainbow", () => {
    expect(statusColor("PAID")).toBe("hsl(var(--success))");
    expect(statusColor("present")).toBe("hsl(var(--success))");
    expect(statusColor("LATE")).toBe("hsl(var(--warning))");
    expect(statusColor("OVERDUE")).toBe("hsl(var(--destructive))");
    expect(statusColor("ABSENT")).toBe("hsl(var(--destructive))");
    expect(statusColor("UNPAID")).not.toBe(statusColor("OVERDUE"));
    expect(statusColor("whatever")).toContain("--muted-foreground");
  });
  it("gives steps of one hue for plain categories", () => {
    const s = shades("indigo", 3);
    expect(s).toHaveLength(3);
    expect(s.every((c) => c.includes("--area-indigo"))).toBe(true);
    expect(new Set(s).size).toBe(3);
  });
});

describe("smoothPath / monthLabel", () => {
  it("passes through every point", () => {
    const d = smoothPath([[0, 10], [10, 0], [20, 10]]);
    expect(d.startsWith("M0.0,10.0")).toBe(true);
    expect(d).toContain("10.0,0.0");
    expect(d.endsWith("20.0,10.0")).toBe(true);
    expect(smoothPath([])).toBe("");
  });
  it("names the month", () => {
    expect(monthLabel("2026-11")).toMatch(/Nov/);
    expect(monthLabel("n/a")).toBe("n/a");
  });
});
