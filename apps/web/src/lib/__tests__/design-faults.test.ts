import { describe, expect, it } from "vitest";
import { classBadge, initials } from "../utils";

describe("initials", () => {
  it("takes the first and last word", () => {
    expect(initials("Ayesha Khan")).toBe("AK");
    expect(initials("City School")).toBe("CS");
  });
  it("ignores a note in brackets and stray punctuation: never 'D('", () => {
    expect(initials("Dummy Super College Karachi (edited)")).toBe("DK");
    expect(initials("(Old) Bright School")).toBe("BS");
    expect(initials("Al-Noor School - Lahore")).toBe("AL");
    expect(initials('"Star" Academy')).toBe("SA");
  });
  it("still answers for a name that is only a bracket, and for nothing", () => {
    expect(initials("(edited)")).toBe("E");
    expect(initials("")).toBe("?");
    expect(initials(null)).toBe("?");
  });
});

describe("classBadge", () => {
  it("shows the class number", () => {
    expect(classBadge("Class 5")).toBe("5");
    expect(classBadge("10th")).toBe("10");
  });
  it("uses the grade when the name is not a number, never the first letters", () => {
    expect(classBadge("Dummy Class 3", "3")).toBe("3");
    expect(classBadge("Dummy Class 3", "Dummy Class 3")).toBeNull();
    expect(classBadge("Nursery")).toBeNull();
  });
});
