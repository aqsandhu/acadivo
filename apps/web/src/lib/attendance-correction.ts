/**
 * The office's "mark or correct an earlier day" sheet (admin / principal > Attendance).
 * Pure rules, kept apart from the screen so they can be tested.
 */

export interface SheetStudent {
  studentId: string;
  status: string | null;
  remarks: string | null;
}

export interface SheetRow {
  studentId: string;
  status: string;
  remarks: string;
}

/** The rows a fresh sheet starts with: what is saved, else everyone Present on a day nobody marked yet. */
export function startRows(students: SheetStudent[], freshDay: boolean): Record<string, SheetRow> {
  const out: Record<string, SheetRow> = {};
  for (const s of students) out[s.studentId] = { studentId: s.studentId, status: s.status || (freshDay ? "PRESENT" : ""), remarks: s.remarks ?? "" };
  return out;
}

/** Students whose status or remark differs from what is saved. */
export function changedIds(students: SheetStudent[], rows: Record<string, SheetRow>): string[] {
  return students
    .filter((s) => {
      const r = rows[s.studentId];
      return !!r && (r.status !== (s.status ?? "") || r.remarks.trim() !== (s.remarks ?? "").trim());
    })
    .map((s) => s.studentId);
}

/**
 * What goes to the server. A day nobody marked yet: every student with a status (the whole register).
 * A day already marked: only the students the office changed, so untouched rows keep who marked them.
 * The optional reason of the correction becomes the remark of every changed student, in place of an
 * older remark that belonged to the old mark; a remark the office typed for one student stays.
 */
export function recordsToSend(students: SheetStudent[], rows: Record<string, SheetRow>, opts: { freshDay: boolean; reason?: string }) {
  const changed = new Set(changedIds(students, rows));
  const reason = (opts.reason ?? "").trim().slice(0, 500);
  const before = new Map(students.map((s) => [s.studentId, (s.remarks ?? "").trim()]));
  return students
    .map((s) => rows[s.studentId])
    .filter((r): r is SheetRow => !!r && !!r.status && (opts.freshDay || changed.has(r.studentId)))
    .map((r) => {
      const typed = r.remarks.trim();
      const stale = !!reason && !opts.freshDay && changed.has(r.studentId) && typed === before.get(r.studentId);
      const own = stale ? "" : typed;
      const remarks = own || (changed.has(r.studentId) && !opts.freshDay ? reason : "") || (opts.freshDay && r.status !== "PRESENT" ? reason : "");
      return { studentId: r.studentId, status: r.status, remarks: remarks || undefined };
    });
}

/** yyyy-mm-dd of the day before `today` (yyyy-mm-dd). */
export function dayBefore(today: string): string {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
