import { describe, expect, it } from "vitest";
import { subjectCode } from "./school-setup";

describe("subjectCode", () => {
  it("takes the first four letters of a one-word subject", () => {
    expect(subjectCode("Mathematics")).toBe("MATH");
    expect(subjectCode("urdu")).toBe("URDU");
    expect(subjectCode("Art")).toBe("ART");
  });
  it("takes the initials of several words", () => {
    expect(subjectCode("Pakistan Studies")).toBe("PS");
    expect(subjectCode("  General   Science ")).toBe("GS");
    expect(subjectCode("Islamiat (Compulsory)")).toBe("IC");
  });
  it("keeps Urdu names and never exceeds the API limit", () => {
    expect(subjectCode("اردو")).toBe("اردو");
    expect(subjectCode("a b c d e f g h i")).toHaveLength(6);
    expect(subjectCode("")).toBe("");
  });
});
