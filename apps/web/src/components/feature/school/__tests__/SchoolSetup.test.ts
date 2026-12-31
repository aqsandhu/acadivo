import { describe, expect, it } from "vitest";
import { setupOpen, setupSteps } from "../SchoolSetup";

const empty = { counts: { classes: 0, sections: 0, subjects: 0, teachers: 0, students: 0 }, setup: { staff: 0, timetablePeriods: 0, feeStructures: 0, gradingSchemes: 0 } };
const full = { counts: { classes: 3, sections: 5, subjects: 6, teachers: 4, students: 80 }, setup: { staff: 0, timetablePeriods: 30, feeStructures: 2, gradingSchemes: 1 } };

describe("setupSteps", () => {
  it("lists the steps in the order a real school works", () => {
    expect(setupSteps(empty, "/admin").map((s) => s.key)).toEqual(["classes", "subjects", "teachers", "students", "timetable", "fees", "grading"]);
    expect(setupSteps(empty, "/principal").map((s) => s.key).at(-1)).toBe("staff");
  });

  it("is open for a brand-new school and every step leads to its own page", () => {
    const steps = setupSteps(empty, "/principal");
    expect(setupOpen(steps)).toBe(true);
    expect(steps.every((s) => !s.done)).toBe(true);
    expect(steps.find((s) => s.key === "classes")!.href).toBe("/principal/classes");
    expect(steps.find((s) => s.key === "fees")!.href).toBe("/principal/fees?tab=structures");
    // No class yet: the student step must not open a form that asks for a class.
    expect(steps.find((s) => s.key === "students")!.href).toBe("/principal/students");
    expect(steps.find((s) => s.key === "teachers")!.href).toBe("/principal/teachers?add=1");
  });

  it("opens the student form directly once a class exists", () => {
    const steps = setupSteps({ ...empty, counts: { ...empty.counts, classes: 1, sections: 1 } }, "/admin");
    expect(steps.find((s) => s.key === "classes")!.done).toBe(true);
    expect(steps.find((s) => s.key === "students")!.href).toBe("/admin/students?add=1");
  });

  it("closes when all needed steps are done; the optional office login never keeps it open", () => {
    const steps = setupSteps(full, "/principal");
    expect(steps.find((s) => s.key === "staff")).toMatchObject({ done: false, optional: true });
    expect(setupOpen(steps)).toBe(false);
    expect(setupOpen(setupSteps({ ...full, setup: { ...full.setup, feeStructures: 0 } }, "/admin"))).toBe(true);
  });

  it("treats a dashboard without numbers (older API, still loading) as nothing done, not as a crash", () => {
    expect(setupSteps(undefined, "/admin").every((s) => !s.done)).toBe(true);
  });
});
