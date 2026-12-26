import { describe, expect, it } from "vitest";
import { dropUrlParams } from "../urlParams";

describe("dropUrlParams", () => {
  it("removes the one-time parameters and keeps the rest of the address", () => {
    window.history.replaceState({ keep: 1 }, "", "/teacher/homework?new=1&classId=c1&sectionId=s1#top");
    dropUrlParams("new", "open");
    expect(window.location.pathname + window.location.search + window.location.hash).toBe("/teacher/homework?classId=c1&sectionId=s1#top");
    expect(window.history.state).toEqual({ keep: 1 });
    dropUrlParams("new");
    expect(window.location.search).toBe("?classId=c1&sectionId=s1");
  });
});
