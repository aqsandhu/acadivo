import { describe, expect, it } from "vitest";
import { feePeriodFor } from "../FeesManager";

describe("feePeriodFor: the one way a period is written for each kind of fee", () => {
  it("follows the fee head's frequency and the due date", () => {
    expect(feePeriodFor("MONTHLY", "2026-12-10", "2026-2027")).toBe("2026-12");
    expect(feePeriodFor("QUARTERLY", "2027-01-10", "2026-2027")).toBe("2027-Q1");
    expect(feePeriodFor("QUARTERLY", "2026-12-31", "2026-2027")).toBe("2026-Q4");
    expect(feePeriodFor("SEMESTERLY", "2026-06-30", "2026-2027")).toBe("2026-H1");
    expect(feePeriodFor("SEMESTERLY", "2026-07-01", "2026-2027")).toBe("2026-H2");
    expect(feePeriodFor("YEARLY", "2027-01-15", "2026-2027")).toBe("2026-2027");
    // One-time fees have no fixed period: the box stays empty unless the office writes a label.
    expect(feePeriodFor("ONE_TIME", "2026-12-25", "2026-2027")).toBe("");
    expect(feePeriodFor("MONTHLY", "", "2026-2027")).toBe("");
  });
});
