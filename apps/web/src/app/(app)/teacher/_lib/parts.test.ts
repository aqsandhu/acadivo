import { describe, expect, it } from "vitest";
import { classOnNow } from "./parts";

describe("classOnNow", () => {
  const today = [
    { sectionId: "a", startTime: "08:00", endTime: "08:40" },
    { sectionId: "b", startTime: "08:40:00", endTime: "09:20:00" },
    { sectionId: "c" },
  ];
  it("finds the period that is running", () => {
    expect(classOnNow(today, "08:00")?.sectionId).toBe("a");
    expect(classOnNow(today, "08:40")?.sectionId).toBe("b");
    expect(classOnNow(today, "09:19")?.sectionId).toBe("b");
  });
  it("is empty before school, in a gap and after school", () => {
    expect(classOnNow(today, "07:59")).toBeUndefined();
    expect(classOnNow(today, "09:20")).toBeUndefined();
    expect(classOnNow([], "10:00")).toBeUndefined();
  });
});
