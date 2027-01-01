import { describe, expect, it } from "vitest";
import { changedIds, dayBefore, recordsToSend, startRows } from "./attendance-correction";

const saved = [
  { studentId: "a", status: "PRESENT", remarks: null },
  { studentId: "b", status: "ABSENT", remarks: "sick" },
  { studentId: "c", status: null, remarks: null },
];

describe("office attendance correction (C2)", () => {
  it("a marked day starts with what is saved, an unmarked one with everyone Present", () => {
    expect(startRows(saved, false).c!.status).toBe("");
    const fresh = startRows([{ studentId: "x", status: null, remarks: null }], true);
    expect(fresh.x!.status).toBe("PRESENT");
  });

  it("sends only the changed students of a marked day, with the reason as their remark", () => {
    const rows = startRows(saved, false);
    expect(changedIds(saved, rows)).toEqual([]);
    rows.a = { ...rows.a!, status: "LATE" };
    rows.b = { ...rows.b!, status: "PRESENT" };
    expect(changedIds(saved, rows)).toEqual(["a", "b"]);
    expect(recordsToSend(saved, rows, { freshDay: false, reason: " Register was wrong " })).toEqual([
      { studentId: "a", status: "LATE", remarks: "Register was wrong" },
      // The old remark belonged to the old mark: the reason takes its place.
      { studentId: "b", status: "PRESENT", remarks: "Register was wrong" },
    ]);
    // Without a reason the old remark stays; a remark typed now wins over the reason.
    expect(recordsToSend(saved, rows, { freshDay: false })[1]).toEqual({ studentId: "b", status: "PRESENT", remarks: "sick" });
    rows.b = { ...rows.b!, remarks: "came at 9:30" };
    expect(recordsToSend(saved, rows, { freshDay: false, reason: "Register was wrong" })[1]!.remarks).toBe("came at 9:30");
    // The reason is optional.
    expect(recordsToSend(saved, rows, { freshDay: false })[0]).toEqual({ studentId: "a", status: "LATE", remarks: undefined });
  });

  it("sends the whole register of a day nobody marked", () => {
    const students = [
      { studentId: "x", status: null, remarks: null },
      { studentId: "y", status: null, remarks: null },
    ];
    const rows = startRows(students, true);
    rows.y = { ...rows.y!, status: "ABSENT" };
    expect(recordsToSend(students, rows, { freshDay: true, reason: "Teacher forgot" })).toEqual([
      { studentId: "x", status: "PRESENT", remarks: undefined },
      { studentId: "y", status: "ABSENT", remarks: "Teacher forgot" },
    ]);
  });

  it("the day before, across a new year", () => {
    expect(dayBefore("2027-01-01")).toBe("2026-12-31");
  });
});
