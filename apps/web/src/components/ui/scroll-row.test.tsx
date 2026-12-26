import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { fadeMask, moreSides, ScrollRow } from "./scroll-row";

describe("ScrollRow", () => {
  it("knows which sides still hide content, also in RTL (negative scrollLeft)", () => {
    expect(moreSides(0, 300, 300)).toEqual({ start: false, end: false });
    expect(moreSides(0, 600, 300)).toEqual({ start: false, end: true });
    expect(moreSides(150, 600, 300)).toEqual({ start: true, end: true });
    expect(moreSides(300, 600, 300)).toEqual({ start: true, end: false });
    expect(moreSides(-300, 600, 300)).toEqual({ start: true, end: false });
  });

  it("fades only the side with more, mirrored for RTL, and nothing at rest", () => {
    expect(fadeMask({ start: false, end: false }, false)).toBeUndefined();
    const ltr = String(fadeMask({ start: false, end: true }, false)!.maskImage);
    expect(ltr).toMatch(/^linear-gradient\(to right, #000 0, .*transparent 100%\)$/);
    const rtl = String(fadeMask({ start: false, end: true }, true)!.maskImage);
    expect(rtl).toMatch(/^linear-gradient\(to right, transparent 0, .*#000 100%\)$/);
  });

  it("keeps the caller's role, label, classes and children", () => {
    render(
      <ScrollRow role="group" aria-label="Days" className="flex">
        <button aria-pressed="true">Mon</button>
      </ScrollRow>
    );
    const row = screen.getByRole("group", { name: "Days" });
    expect(row.className).toBe("flex");
    expect(row.style.maskImage ?? "").toBe("");
    expect(screen.getByRole("button", { name: "Mon" })).toBeTruthy();
  });
});
