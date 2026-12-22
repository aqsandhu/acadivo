import { describe, expect, it } from "vitest";
import { asList, fullName, pickNum, pickStr, userIdOf } from "./normalize";

describe("normalize helpers", () => {
  it("finds the list in common response shapes", () => {
    expect(asList([1, 2])).toEqual([1, 2]);
    expect(asList({ items: [1] })).toEqual([1]);
    expect(asList({ teachers: [3] }, "teachers")).toEqual([3]);
    expect(asList(null)).toEqual([]);
  });
  it("builds names from flat or nested user records", () => {
    expect(fullName({ firstName: "Ali", lastName: "Khan" })).toBe("Ali Khan");
    expect(fullName({ user: { firstName: "Sara", lastName: "Ahmed" } })).toBe("Sara Ahmed");
  });
  it("reads nested numbers and strings by path with fallbacks", () => {
    const d = { stats: { classes: "4" }, profile: { class: { name: "Grade 5" } } };
    expect(pickNum(d, "stats.classes")).toBe(4);
    expect(pickNum(d, "missing", "stats.classes")).toBe(4);
    expect(pickNum(d, "nothing")).toBe(0);
    expect(pickStr(d, "profile.class.name")).toBe("Grade 5");
  });
  it("prefers the user id for people records", () => {
    expect(userIdOf({ id: "teacher-row", userId: "user-1" })).toBe("user-1");
  });
});
