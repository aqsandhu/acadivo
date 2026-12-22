/**
 * Cron scheduling and helpers — no database.
 * (Attendance-streak and fee-reminder rules are tested with their modules in tests/academic.)
 */
import {
  monthRange,
  previousMonth,
  pkToday,
  pgDumpUrl,
  backupFileName,
  JOBS,
  startCronJobs,
} from "../../src/jobs/cron.jobs";
import cron from "node-cron";

const d = (s: string) => new Date(`${s}T00:00:00.000Z`);

describe("date and backup helpers", () => {
  it("monthRange / previousMonth / pkToday", () => {
    expect(monthRange("2026-02")).toEqual({ start: d("2026-02-01"), end: d("2026-03-01") });
    expect(monthRange("2026-12").end).toEqual(d("2027-01-01"));
    expect(() => monthRange("2026-13")).toThrow();
    expect(previousMonth(new Date("2027-01-05T10:00:00Z"))).toBe("2026-12");
    // 20:30 UTC on the 31st is already 1 January in Pakistan (UTC+5)
    expect(pkToday(new Date("2026-12-31T20:30:00Z"))).toEqual(d("2027-01-01"));
    expect(pkToday(new Date("2026-12-31T18:59:00Z"))).toEqual(d("2026-12-31"));
  });

  it("pg_dump URL drops Prisma's query string; backup files are timestamped", () => {
    expect(pgDumpUrl("postgresql://u:p@host:5432/acadivo?schema=public")).toBe("postgresql://u:p@host:5432/acadivo");
    expect(backupFileName(new Date("2026-12-22T02:00:00.000Z"))).toBe("acadivo_2026-12-22T02-00-00.dump");
  });
});

describe("scheduling", () => {
  it("every job has a valid cron expression and a unique name", () => {
    expect(new Set(JOBS.map((j) => j.name)).size).toBe(JOBS.length);
    for (const job of JOBS) expect([job.name, cron.validate(job.schedule)]).toEqual([job.name, true]);
    expect(JOBS.map((j) => j.name)).toEqual(expect.arrayContaining(["fee-reminders", "absence-alerts", "attendance-summary-monthly", "database-backup", "subscriptions-expire", "ads-dispatch", "ads-expire", "notices-archive"]));
  });

  it("does not start any job under NODE_ENV=test", () => {
    const spy = jest.spyOn(cron, "schedule");
    expect(startCronJobs()).toBe(0);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
