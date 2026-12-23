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
