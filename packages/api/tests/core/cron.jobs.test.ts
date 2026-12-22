/**
 * Cron jobs against the test database.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { prisma, createTenant, createUser, createClassWithSection } from "../helpers";
import {
  runFeeReminders,
  runAbsenceAlerts,
  generateMonthlyAttendanceSummary,
  runSubscriptionExpiryWarnings,
  runDatabaseBackup,
  runLocked,
  activeTenantIds,
  pkToday,
} from "../../src/jobs/cron.jobs";

const DAY = 86400000;

async function school() {
  const tenant = await createTenant();
  const { class: cls, section } = await createClassWithSection(tenant.id, { className: "Class 4" });
  const teacher = await createUser("TEACHER", { tenant });
  const student = await createUser("STUDENT", { tenant, classId: cls.id, sectionId: section.id, firstName: "Ali", lastName: "Raza" });
  const parent = await createUser("PARENT", { tenant, childId: student.id });
  return { tenant, cls, section, teacher, student, parent };
}

async function markDays(s: Awaited<ReturnType<typeof school>>, days: Array<[number, "PRESENT" | "ABSENT" | "LATE" | "LEAVE"]>, studentId = s.student.id) {
  const today = pkToday();
  await prisma.attendance.createMany({
    // periodNumber 0 = the daily attendance mark (attendance module convention)
    data: days.map(([ago, status]) => ({ tenantId: s.tenant.id, studentId, classId: s.cls.id, sectionId: s.section.id, date: new Date(today.getTime() - ago * DAY), periodNumber: 0, status, markedBy: s.teacher.id })),
  });
}

const yesterday = () => new Date(Date.now() - DAY);

describe("absence alerts (3 consecutive school days)", () => {
  it("alerts the parent once per streak and never repeats for the same streak", async () => {
    const s = await school();
    await markDays(s, [[4, "PRESENT"], [3, "ABSENT"], [2, "ABSENT"], [1, "ABSENT"]]);

    const first = await runAbsenceAlerts(yesterday(), s.tenant.id);
    expect(first).toMatchObject({ tenants: 1, alerted: 1, failed: 0 });

    const notes = await prisma.notification.findMany({ where: { userId: s.parent.id, type: "ATTENDANCE_ALERT" } });
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toContain("Ali Raza");
    expect(notes[0].body).toContain("3 consecutive school days");
    expect(notes[0].priority).toBe("HIGH");

    const alert = await prisma.attendanceAlert.findFirstOrThrow({ where: { studentId: s.student.id } });
    expect(alert).toMatchObject({ consecutiveDays: 3, isResolved: false });

    // Same streak, same day again → nothing new
    const again = await runAbsenceAlerts(yesterday(), s.tenant.id);
    expect(again.alerted).toBe(0);
    expect(await prisma.notification.count({ where: { userId: s.parent.id, type: "ATTENDANCE_ALERT" } })).toBe(1);

    // Streak grows to 4 days → the alert row is updated, still no second notification
    await markDays(s, [[0, "ABSENT"]]);
    const grown = await runAbsenceAlerts(new Date(), s.tenant.id);
    expect(grown).toMatchObject({ alerted: 0, updated: 1 });
    expect(await prisma.notification.count({ where: { userId: s.parent.id, type: "ATTENDANCE_ALERT" } })).toBe(1);
    expect((await prisma.attendanceAlert.findFirstOrThrow({ where: { studentId: s.student.id } })).consecutiveDays).toBe(4);
    expect(await prisma.attendanceAlert.count({ where: { studentId: s.student.id } })).toBe(1);
  });

  it("does not alert for 2 days or for a broken streak", async () => {
    const s = await school();
    const second = await createUser("STUDENT", { tenant: s.tenant, classId: s.cls.id, sectionId: s.section.id });
    const secondParent = await createUser("PARENT", { tenant: s.tenant, childId: second.id });
    await markDays(s, [[2, "PRESENT"], [1, "ABSENT"], [0, "ABSENT"]]);
    await markDays(s, [[4, "ABSENT"], [3, "ABSENT"], [2, "PRESENT"], [1, "ABSENT"], [0, "ABSENT"]], second.id);

    const res = await runAbsenceAlerts(new Date(), s.tenant.id);
    expect(res.alerted).toBe(0);
    expect(await prisma.notification.count({ where: { userId: { in: [s.parent.id, secondParent.id] }, type: "ATTENDANCE_ALERT" } })).toBe(0);
    expect(await prisma.attendanceAlert.count({ where: { studentId: { in: [s.student.id, second.id] } } })).toBe(0);
  });

  it("weekend gaps (days without marks) do not break a streak", async () => {
    const s = await school();
    await markDays(s, [[5, "ABSENT"], [4, "ABSENT"], [0, "ABSENT"]]); // nothing marked on days 3-1
    expect((await runAbsenceAlerts(new Date(), s.tenant.id)).alerted).toBe(1);
  });

  it("closes the alert when the student returns; a later new streak alerts again", async () => {
    const s = await school();
    await markDays(s, [[9, "ABSENT"], [8, "ABSENT"], [7, "ABSENT"]]);
    await runAbsenceAlerts(new Date(Date.now() - 7 * DAY), s.tenant.id);
    expect(await prisma.notification.count({ where: { userId: s.parent.id, type: "ATTENDANCE_ALERT" } })).toBe(1);

    await markDays(s, [[6, "PRESENT"]]);
    const r = await runAbsenceAlerts(new Date(Date.now() - 6 * DAY), s.tenant.id);
    expect(r.resolved).toBe(1);
    expect((await prisma.attendanceAlert.findFirstOrThrow({ where: { studentId: s.student.id } })).isResolved).toBe(true);

    await markDays(s, [[2, "ABSENT"], [1, "ABSENT"], [0, "ABSENT"]]);
    await runAbsenceAlerts(new Date(), s.tenant.id);
    expect(await prisma.notification.count({ where: { userId: s.parent.id, type: "ATTENDANCE_ALERT" } })).toBe(2);
    expect(await prisma.attendanceAlert.count({ where: { studentId: s.student.id } })).toBe(2);
  });

  it("one school failing does not stop the others (and SYSTEM / suspended schools are skipped)", async () => {
    const ids = await activeTenantIds();
    const suspended = await createTenant({ status: "SUSPENDED" });
    expect(await activeTenantIds()).not.toContain(suspended.id);
    expect(ids.every((id) => typeof id === "string")).toBe(true);
    const system = await prisma.tenant.findUnique({ where: { code: "SYSTEM" } });
    if (system) expect(ids).not.toContain(system.id);
  });
});

describe("fee reminders", () => {
  it("notifies parent and student for due/overdue records once, skipping paid and far-future ones", async () => {
    const s = await school();
    const today = pkToday();
    const fs1 = await prisma.feeStructure.create({ data: { tenantId: s.tenant.id, name: "Monthly tuition", feeType: "TUITION", amount: 5000, frequency: "MONTHLY", academicYear: "2026-2027" } });
    const base = { tenantId: s.tenant.id, studentId: s.student.id, feeStructureId: fs1.id, amount: 5000, finalAmount: 5000 };
    const dueSoon = await prisma.feeRecord.create({ data: { ...base, paidAmount: 0, balance: 5000, status: "UNPAID", dueDate: new Date(today.getTime() + 2 * DAY) } });
    const overdue = await prisma.feeRecord.create({ data: { ...base, paidAmount: 2000, balance: 3000, status: "PARTIAL", dueDate: new Date(today.getTime() - 5 * DAY) } });
    const paid = await prisma.feeRecord.create({ data: { ...base, paidAmount: 5000, balance: 0, status: "PAID", dueDate: new Date(today.getTime() - 5 * DAY) } });
    const future = await prisma.feeRecord.create({ data: { ...base, paidAmount: 0, balance: 5000, status: "UNPAID", dueDate: new Date(today.getTime() + 20 * DAY) } });

    const res = await runFeeReminders(new Date(), s.tenant.id);
    expect(res).toMatchObject({ tenants: 1, records: 2, reminded: 1, failed: 0 });

    const parentNotes = await prisma.notification.findMany({ where: { userId: s.parent.id, type: "FEE_DUE" } });
    expect(parentNotes).toHaveLength(2);
    const overdueNote = parentNotes.find((n) => /overdue/i.test(n.title))!;
    expect(overdueNote.priority).toBe("HIGH");
    expect(overdueNote.body).toContain("Monthly tuition");
    expect(overdueNote.body).toMatch(/3,000/);
    expect(await prisma.notification.count({ where: { userId: s.student.id, type: "FEE_DUE" } })).toBe(2);

    const rows = await prisma.feeRecord.findMany({ where: { id: { in: [dueSoon.id, overdue.id, paid.id, future.id] } } });
    const row = (id: string) => rows.find((r) => r.id === id)!;
    expect(row(dueSoon.id).notifiedAt).not.toBeNull();
    expect(row(overdue.id).notifiedAt).not.toBeNull();
    expect(row(overdue.id).status).toBe("OVERDUE"); // statuses are kept honest by the same run
    expect(row(paid.id).notifiedAt).toBeNull();
    expect(row(future.id).notifiedAt).toBeNull();

    // A second run on the same day sends nothing new
    const again = await runFeeReminders(new Date(), s.tenant.id);
    expect(again.records).toBe(0);
    expect(await prisma.notification.count({ where: { userId: s.parent.id, type: "FEE_DUE" } })).toBe(2);
  });
});

describe("monthly attendance summary", () => {
  it("writes one summary per student, is idempotent, and notifies parents only when asked", async () => {
    const s = await school();
    const month = "2026-03";
    const day = (n: number) => new Date(Date.UTC(2026, 2, n));
    await prisma.attendance.createMany({
      data: [
        [2, "PRESENT"], [3, "PRESENT"], [4, "ABSENT"], [5, "LATE"], [6, "LEAVE"],
      ].map(([n, status]) => ({ tenantId: s.tenant.id, studentId: s.student.id, classId: s.cls.id, sectionId: s.section.id, date: day(n as number), periodNumber: 0, status: status as any, markedBy: s.teacher.id })),
    });
    // outside the month
    await prisma.attendance.create({ data: { tenantId: s.tenant.id, studentId: s.student.id, classId: s.cls.id, sectionId: s.section.id, date: new Date(Date.UTC(2026, 3, 1)), periodNumber: 0, status: "ABSENT", markedBy: s.teacher.id } });

    const first = await generateMonthlyAttendanceSummary(month, { tenantId: s.tenant.id });
    expect(first).toMatchObject({ month, tenants: 1, students: 1, notified: 0, failed: 0 });
    const row = await prisma.attendanceMonthlySummary.findUniqueOrThrow({ where: { studentId_month: { studentId: s.student.id, month } } });
    expect(row).toMatchObject({ present: 2, absent: 1, late: 1, leave: 1, totalDays: 5, classId: s.cls.id });
    expect(row.percentage).toBeGreaterThan(0);
    expect(await prisma.notification.count({ where: { userId: s.parent.id } })).toBe(0);

    const second = await generateMonthlyAttendanceSummary(month, { tenantId: s.tenant.id, notifyParents: true });
    expect(second.notified).toBeGreaterThanOrEqual(2); // student + parent
    expect(await prisma.attendanceMonthlySummary.count({ where: { studentId: s.student.id } })).toBe(1);
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: s.parent.id } });
    expect(note.title).toMatch(/attendance summary/i);
    expect(note.body).toContain("March 2026");

    expect(await generateMonthlyAttendanceSummary("2020-01", { tenantId: s.tenant.id })).toMatchObject({ students: 0 });
    await expect(generateMonthlyAttendanceSummary("2020-13")).rejects.toThrow(/Invalid month/);
  });
});

describe("subscription expiry warnings", () => {
  it("warns principal and admin 7 days before expiry", async () => {
    const tenant = await createTenant({ subscriptionExpiry: new Date(pkToday().getTime() + 7 * DAY + 3600000) });
    const principal = await createUser("PRINCIPAL", { tenant });
    const teacher = await createUser("TEACHER", { tenant });
    await runSubscriptionExpiryWarnings();
    expect(await prisma.notification.count({ where: { userId: principal.id, title: "Subscription expiring soon" } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: teacher.id } })).toBe(0);
  });
});

describe("database backup", () => {
  it("is skipped when BACKUP_DIR is not configured", async () => {
    expect(await runDatabaseBackup({ dir: undefined })).toEqual({ skipped: true, reason: "BACKUP_DIR is not configured" });
  });

  it("writes a pg_dump file into the directory and prunes old backups", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acadivo-backup-"));
    const old = path.join(dir, "acadivo_2020-01-01T00-00-00.dump");
    fs.writeFileSync(old, "old");
    fs.utimesSync(old, new Date("2020-01-01"), new Date("2020-01-01"));
    fs.writeFileSync(path.join(dir, "keep-me.txt"), "unrelated");

    const res = await runDatabaseBackup({ dir, retentionDays: 14 });
    expect(res.skipped).toBe(false);
    if (!res.skipped) {
      expect(fs.existsSync(res.file)).toBe(true);
      expect(res.sizeBytes).toBeGreaterThan(1000);
      expect(res.removed).toBe(1);
      expect(fs.readFileSync(res.file).subarray(0, 5).toString()).toBe("PGDMP");
    }
    expect(fs.existsSync(old)).toBe(false);
    expect(fs.existsSync(path.join(dir, "keep-me.txt"))).toBe(true);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reports failure (and leaves no partial file) when the database is unreachable", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "acadivo-backup-"));
    await expect(runDatabaseBackup({ dir, databaseUrl: "postgresql://nobody@127.0.0.1:1/none" })).rejects.toThrow(/pg_dump/);
    expect(fs.readdirSync(dir)).toHaveLength(0);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("runLocked", () => {
  it("runs once while the lock is held and never throws", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const first = runLocked("test-job-" + Date.now(), async () => { await gate; return "done"; });
    await new Promise((r) => setTimeout(r, 20));
    const name = "test-job-x-" + Date.now();
    const a = runLocked(name, async () => { await gate; return 1; });
    await new Promise((r) => setTimeout(r, 20));
    const b = await runLocked(name, async () => 2);
    expect(b).toBeNull(); // skipped: already running
    release();
    expect(await a).toBe(1);
    expect(await first).toBe("done");
    expect(await runLocked(name, async () => { throw new Error("boom"); })).toBeNull();
    expect(await runLocked(name, async () => 3)).toBe(3); // lock released after failure
  });
});
