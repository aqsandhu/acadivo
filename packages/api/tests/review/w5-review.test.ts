/**
 * W5 correctness review — regression tests for the bugs fixed in that review.
 */
import { buildApp, makeSchool, School, prisma, addSibling, notificationsFor } from "../academic/fixtures";
import { checkConsecutiveAbsences } from "../../src/modules/attendance/attendance.service";
import { paidAtRange } from "../../src/modules/fee/fee.service";
import { addMonths } from "../../src/modules/super-admin/subscriptions.service";
import { defaultRange } from "../../src/modules/report/report.service";

buildApp();
let sc: School;

beforeAll(async () => {
  sc = await makeSchool();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("subscription periods: calendar months never overflow", () => {
  it("31 Jan + 1 month = 28 Feb (not 3 Mar); leap year 29 Feb", () => {
    expect(addMonths(new Date("2027-01-31T10:00:00.000Z"), 1).toISOString()).toBe("2027-02-28T10:00:00.000Z");
    expect(addMonths(new Date("2028-01-31T10:00:00.000Z"), 1).toISOString()).toBe("2028-02-29T10:00:00.000Z");
    expect(addMonths(new Date("2026-03-31T00:00:00.000Z"), 1).toISOString()).toBe("2026-04-30T00:00:00.000Z");
    expect(addMonths(new Date("2026-12-15T05:00:00.000Z"), 1).toISOString()).toBe("2027-01-15T05:00:00.000Z");
    expect(addMonths(new Date("2026-08-31T00:00:00.000Z"), 12).toISOString()).toBe("2027-08-31T00:00:00.000Z");
  });
});

describe("fee payments: a from/to day filter uses the school day (Asia/Karachi)", () => {
  it("a payment at 03:00 PKT on 23 Dec belongs to 23 Dec, not 22 Dec", () => {
    const r = paidAtRange("2026-12-23", "2026-12-23");
    const paidAt = new Date("2026-12-22T22:00:00.000Z"); // 03:00 PKT on 23 Dec
    expect((r.gte as Date).toISOString()).toBe("2026-12-22T19:00:00.000Z");
    expect((r.lt as Date).toISOString()).toBe("2026-12-23T19:00:00.000Z");
    expect(paidAt >= (r.gte as Date) && paidAt < (r.lt as Date)).toBe(true);
    const lateNight = new Date("2026-12-23T20:00:00.000Z"); // 01:00 PKT on 24 Dec
    expect(lateNight < (r.lt as Date)).toBe(false);
  });
});

describe("progress report default range", () => {
  it("starts on the 1st of the month four months back, also at a month's end", () => {
    expect(defaultRange(undefined, "2026-06-30").from).toBe("2026-02-01");
    expect(defaultRange(undefined, "2026-07-31").from).toBe("2026-03-01");
    expect(defaultRange(undefined, "2026-12-23").from).toBe("2026-08-01");
  });
});

describe("absence alerts: two checks at the same moment", () => {
  it("create one alert and alert the parent once", async () => {
    const kid = await addSibling(sc, "Hamza");
    const st = await prisma.student.findUnique({ where: { userId: kid.id } });
    for (const d of ["2026-10-05", "2026-10-06", "2026-10-07"]) {
      await prisma.attendance.create({
        data: { tenantId: sc.tenantId, studentId: kid.id, classId: st!.classId, sectionId: st!.sectionId, date: new Date(`${d}T00:00:00.000Z`), status: "ABSENT", markedBy: sc.classTeacher.id, periodNumber: 0 },
      });
    }
    const count = async () => (await notificationsFor(sc.parent1.id)).filter((n) => n.type === "ATTENDANCE_ALERT" && n.body.includes("Hamza")).length;
    const before = await count();
    const runs = await Promise.all(Array.from({ length: 10 }).map(() => checkConsecutiveAbsences(sc.tenantId, "2026-10-07", [kid.id])));
    expect(runs.reduce((n, r) => n + r.alertsCreated, 0)).toBe(1);
    expect(await prisma.attendanceAlert.count({ where: { studentId: kid.id } })).toBe(1);
    expect((await count()) - before).toBe(1);
  });
});

describe("subscription expiry warnings count Pakistani days", () => {
  it("an expiry at 02:00 PKT is warned on the right day, with the PKT date", async () => {
    const { createTenant, createUser } = await import("../helpers");
    const { runSubscriptionExpiryWarnings } = await import("../../src/jobs/cron.jobs");
    const now = new Date("2026-12-23T06:00:00.000Z"); // 11:00 PKT, 23 Dec
    const sevenDays = await createTenant({ subscriptionExpiry: new Date("2026-12-29T21:00:00.000Z") }); // 02:00 PKT 30 Dec
    const eightDays = await createTenant({ subscriptionExpiry: new Date("2026-12-30T20:00:00.000Z") }); // 01:00 PKT 31 Dec
    const p7 = await createUser("PRINCIPAL", { tenant: sevenDays });
    const p8 = await createUser("PRINCIPAL", { tenant: eightDays });
    await runSubscriptionExpiryWarnings(now);
    const n7 = await prisma.notification.findMany({ where: { userId: p7.id, title: "Subscription expiring soon" } });
    expect(n7).toHaveLength(1);
    expect(n7[0].body).toContain("expires in 7 days (30 Dec 2026)");
    expect(await prisma.notification.count({ where: { userId: p8.id, title: "Subscription expiring soon" } })).toBe(0);
  });
});

describe("PTM slots: overlap check looks at every nearby slot", () => {
  it("refuses a new slot that overlaps one, even when another sits in the gap", async () => {
    const { createSlots } = await import("../../src/modules/ptm/ptm.service");
    const { schoolDateKey, addDays, dateFromKey, keyOf } = await import("../../src/modules/academic-common/dates");
    const day = keyOf(addDays(dateFromKey(schoolDateKey()), 3));
    const actor = { userId: sc.classTeacher.id, tenantId: sc.tenantId, role: "TEACHER" } as any;
    await createSlots(actor, { date: day, startTime: "09:20", durationMinutes: 5 }); // in the gap
    await createSlots(actor, { date: day, startTime: "09:30", durationMinutes: 15 }); // overlaps the 2nd new slot
    await expect(createSlots(actor, { date: day, startTime: "09:00", durationMinutes: 15, gapMinutes: 15, count: 2 })).rejects.toMatchObject({ statusCode: 409 });
    expect(await prisma.ptmSlot.count({ where: { teacherId: sc.classTeacher.id, status: "OPEN" } })).toBe(2);
  });
});
