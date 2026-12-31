import { describe, expect, it } from "vitest";
import { planText } from "../planText";

describe("planText", () => {
  it("shows a readable name for the built-in plans' code words, in both languages", () => {
    expect(planText("report_pdf", "en")).toBe("Report cards (PDF)");
    expect(planText("qa", "en")).toBe("Questions to teachers");
    expect(planText("ai_teacher_basic", "ur")).toContain("AI");
    expect(planText("attendance", "ur")).toBe("حاضری");
  });
  it("leaves what the super admin wrote as written", () => {
    expect(planText("Dummy feature one", "en")).toBe("Dummy feature one");
    expect(planText("Dummy feature one", "ur")).toBe("Dummy feature one");
  });
});
