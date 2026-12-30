// Dated holidays (Eid, 23 March, winter break): CRUD for ADMIN / PRINCIPAL, limits, tenant
// isolation, audit, and their effect on the "is there school today?" rule for every role.
import request from "supertest";
import express from "express";
import { makeSchool, School, auth, prisma } from "./communication.fixtures";
import { authMiddleware } from "../src/middleware/auth";
import { tenantGuard } from "../src/middleware/tenantGuard";
import { requestContextMiddleware } from "../src/lib/requestContext";
import { localizeErrorResponses } from "../src/middleware/localizeErrors";
import { globalErrorHandler } from "../src/middleware/errorHandler";
import schoolAdminRoutes from "../src/modules/school-admin/school-admin.routes";
import principalRoutes from "../src/modules/principal/principal.routes";
import attendanceRoutes from "../src/modules/attendance/attendance.routes";
import teacherRoutes from "../src/modules/teacher/teacher.routes";
import studentRoutes from "../src/modules/student/student.routes";
import parentRoutes from "../src/modules/parent/parent.routes";
import { DAY_CODES, holidayOn, NEXT_SCHOOL_DAY_HORIZON, schoolDayFor, schoolDayInfo } from "../src/modules/academic-common/school-day";
import { schoolDateKey } from "../src/modules/academic-common/dates";
import { MAX_HOLIDAY_DAYS } from "../src/modules/school-admin/holiday.service";
import { upcomingDemoHolidays } from "../prisma/seed";

// Like src/app.ts: request context (so the Prisma tenant guard is live), Urdu errors, auth + tenant guard.
const app = express();
app.use(express.json({ limit: "1mb" }));
app.use(requestContextMiddleware);
app.use(localizeErrorResponses);
const guard = [authMiddleware, tenantGuard()];
app.use("/api/v1/school-admin", ...guard, schoolAdminRoutes);
app.use("/api/v1/principal", ...guard, principalRoutes);
app.use("/api/v1/teacher", ...guard, teacherRoutes);
app.use("/api/v1/student", ...guard, studentRoutes);
app.use("/api/v1/parent", ...guard, parentRoutes);
app.use("/api/v1/attendance", attendanceRoutes); // carries its own auth + tenant guard
app.use(globalErrorHandler);

const H = "/api/v1/school-admin/holidays";
const plus = (key: string, n: number) => new Date(new Date(`${key}T00:00:00Z`).getTime() + n * 86400000).toISOString().slice(0, 10);
const today = schoolDateKey();

let a: School; // CRUD and limits
let b: School; // the other school (isolation)
let onHoliday: School; // every weekday works, but today is inside a holiday

beforeAll(async () => {
  [a, b, onHoliday] = await Promise.all([makeSchool(), makeSchool(), makeSchool()]);
  await prisma.setting.create({ data: { tenantId: onHoliday.tenantId, key: "school_days", value: DAY_CODES.join(","), category: "ACADEMIC" } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("school-day rule with holidays (pure)", () => {
  const eid = { name: "Eid-ul-Fitr", startDate: "2027-03-10", endDate: "2027-03-12" }; // Wed to Fri
  const pakDay = { name: "Pakistan Day", startDate: "2027-03-23", endDate: "2027-03-23" }; // Tue

  it("a holiday is not a school day and carries its name; other days have holidayName null", () => {
    expect(schoolDayFor("2027-03-23", undefined, [eid, pakDay])).toMatchObject({ isSchoolDay: false, holidayName: "Pakistan Day", nextSchoolDay: "2027-03-24" });
    expect(schoolDayFor("2027-03-22", undefined, [eid, pakDay])).toMatchObject({ isSchoolDay: true, holidayName: null, nextSchoolDay: "2027-03-24" });
    expect(schoolDayFor("2027-03-24", undefined, [eid, pakDay])).toMatchObject({ isSchoolDay: true, holidayName: null, nextSchoolDay: "2027-03-25" });
    expect(schoolDayFor("2027-03-24", undefined)).toMatchObject({ holidayName: null });
  });

  it("the next school day skips a holiday and the weekly rest days after it; both ends of a holiday count", () => {
    expect(schoolDayFor("2027-03-09", undefined, [eid])).toMatchObject({ isSchoolDay: true, nextSchoolDay: "2027-03-15" });
    expect(schoolDayFor("2027-03-10", undefined, [eid])).toMatchObject({ isSchoolDay: false, holidayName: "Eid-ul-Fitr", nextSchoolDay: "2027-03-15" });
    expect(schoolDayFor("2027-03-12", undefined, [eid])).toMatchObject({ isSchoolDay: false, holidayName: "Eid-ul-Fitr", nextSchoolDay: "2027-03-15" });
    // A weekly rest day inside a holiday still names the holiday.
    expect(schoolDayFor("2027-03-13", undefined, [{ ...eid, endDate: "2027-03-14" }])).toMatchObject({ isSchoolDay: false, holidayName: "Eid-ul-Fitr", nextSchoolDay: "2027-03-15" });
    // Back-to-back holidays are skipped together.
    expect(schoolDayFor("2027-03-09", undefined, [eid, { name: "Spring break", startDate: "2027-03-15", endDate: "2027-03-19" }])).toMatchObject({ nextSchoolDay: "2027-03-22" });
  });

  it("the search for the next school day is bounded: endless holidays fall back to the next working weekday", () => {
    const forever = [{ name: "Closed", startDate: "2027-01-01", endDate: "2037-01-01" }];
    const info = schoolDayFor("2027-03-09", undefined, forever);
    expect(info).toMatchObject({ isSchoolDay: false, holidayName: "Closed", nextSchoolDay: "2027-03-10" });
    expect(NEXT_SCHOOL_DAY_HORIZON).toBeGreaterThan(MAX_HOLIDAY_DAYS * 2);
    expect(holidayOn("2027-03-09", [])).toBeUndefined();
  });
});

describe("holidays: add, list, change, delete (ADMIN and PRINCIPAL)", () => {
  const far = plus(today, 200); // away from today so the dashboards of school `a` stay ordinary
  let eidId: string;

  it("an admin adds a holiday; one day by default; it is listed earliest first with its length", async () => {
    const one = await request(app).post(H).set(auth(a.admin)).send({ name: "  Pakistan Day ", startDate: plus(far, 20) });
    expect(one.status).toBe(201);
    expect(one.body.data).toMatchObject({ name: "Pakistan Day", startDate: plus(far, 20), endDate: plus(far, 20), days: 1, createdBy: a.admin.id });

    const eid = await request(app).post(H).set(auth(a.principal)).send({ name: "عید الفطر", startDate: far, endDate: plus(far, 2) });
    expect(eid.status).toBe(201);
    expect(eid.body.data).toMatchObject({ name: "عید الفطر", days: 3 });
    eidId = eid.body.data.id;

    const list = await request(app).get(H).set(auth(a.admin));
    expect(list.status).toBe(200);
    expect(list.body.data.map((h: { name: string }) => h.name)).toEqual(["عید الفطر", "Pakistan Day"]);

    const windowed = await request(app).get(`${H}?from=${plus(far, 2)}&to=${plus(far, 5)}`).set(auth(a.principal));
    expect(windowed.body.data.map((h: { name: string }) => h.name)).toEqual(["عید الفطر"]);
  });

  it("refuses bad input with clear messages", async () => {
    const send = (body: object) => request(app).post(H).set(auth(a.admin)).send(body);
    const backwards = await send({ name: "Break", startDate: plus(far, 40), endDate: plus(far, 39) });
    expect(backwards.status).toBe(400);
    expect(JSON.stringify(backwards.body)).toContain("The last day of a holiday cannot be before its first day");
    expect((await send({ name: "", startDate: plus(far, 40) })).status).toBe(400);
    expect((await send({ name: "x".repeat(81), startDate: plus(far, 40) })).status).toBe(400);
    expect((await send({ name: "Break", startDate: "2027-02-31" })).status).toBe(400); // not rolled into March
    expect((await send({ name: "Break", startDate: "23/03/2027" })).status).toBe(400);
    expect((await send({ name: "Break" })).status).toBe(400);

    const tooLong = await send({ name: "Break", startDate: plus(far, 40), endDate: plus(far, 40 + MAX_HOLIDAY_DAYS) });
    expect(tooLong.status).toBe(400);
    expect(tooLong.body.error.code).toBe("HOLIDAY_TOO_LONG");
    const longest = await send({ name: "Summer vacation", startDate: plus(far, 40), endDate: plus(far, 39 + MAX_HOLIDAY_DAYS) });
    expect(longest.status).toBe(201);
    expect(longest.body.data.days).toBe(MAX_HOLIDAY_DAYS);
    expect((await request(app).delete(`${H}/${longest.body.data.id}`).set(auth(a.admin))).status).toBe(200);
  });

  it("refuses a duplicate or an overlap and names the holiday in the way, in English and Urdu", async () => {
    const dup = await request(app).post(H).set(auth(a.admin)).send({ name: "Eid again", startDate: far, endDate: plus(far, 2) });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("HOLIDAY_OVERLAP");
    expect(dup.body.message).toContain('These dates overlap the holiday "عید الفطر"');
    expect(dup.body.error.details.holiday).toMatchObject({ id: eidId, startDate: far, endDate: plus(far, 2) });

    const touching = await request(app).post(H).set(auth(a.admin)).set("Accept-Language", "ur").send({ name: "Break", startDate: plus(far, 2), endDate: plus(far, 6) });
    expect(touching.status).toBe(409);
    expect(touching.body.error.code).toBe("HOLIDAY_OVERLAP");
    expect(touching.body.message).toMatch(/^یہ تاریخیں چھٹی ”عید الفطر“ \(.+ سے .+\) سے ٹکرا رہی ہیں/);

    // The day after it ends is free.
    const next = await request(app).post(H).set(auth(a.admin)).send({ name: "Break", startDate: plus(far, 3) });
    expect(next.status).toBe(201);
    expect((await request(app).delete(`${H}/${next.body.data.id}`).set(auth(a.admin))).status).toBe(200);
  });

  it("changes a holiday: name only, dates only, and never onto another holiday", async () => {
    const renamed = await request(app).patch(`${H}/${eidId}`).set(auth(a.admin)).send({ name: "Eid-ul-Fitr" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.data).toMatchObject({ name: "Eid-ul-Fitr", startDate: far, endDate: plus(far, 2) });

    const longer = await request(app).put(`${H}/${eidId}`).set(auth(a.principal)).send({ endDate: plus(far, 3) }); // overlaps only itself: fine
    expect(longer.status).toBe(200);
    expect(longer.body.data).toMatchObject({ startDate: far, endDate: plus(far, 3), days: 4 });

    const clash = await request(app).patch(`${H}/${eidId}`).set(auth(a.admin)).send({ endDate: plus(far, 20) });
    expect(clash.status).toBe(409);
    expect(clash.body.message).toContain('"Pakistan Day"');

    const backwards = await request(app).patch(`${H}/${eidId}`).set(auth(a.admin)).send({ startDate: plus(far, 10) }); // the stored last day is now before it
    expect(backwards.status).toBe(400);
    expect(backwards.body.error.code).toBe("HOLIDAY_INVALID_RANGE");
    expect((await request(app).patch(`${H}/${eidId}`).set(auth(a.admin)).send({})).status).toBe(400);

    // A one-day holiday moves as one day when only its first day changes.
    const day = (await request(app).get(H).set(auth(a.admin))).body.data.find((h: { name: string }) => h.name === "Pakistan Day");
    const moved = await request(app).patch(`${H}/${day.id}`).set(auth(a.admin)).send({ startDate: plus(far, 30) });
    expect(moved.body.data).toMatchObject({ startDate: plus(far, 30), endDate: plus(far, 30), days: 1 });
  });

  it("only ADMIN and PRINCIPAL may use it", async () => {
    for (const u of [a.classTeacher, a.s1, a.parent1]) {
      expect((await request(app).get(H).set(auth(u))).status).toBe(403);
      expect((await request(app).post(H).set(auth(u)).send({ name: "Free day", startDate: plus(far, 60) })).status).toBe(403);
      expect((await request(app).patch(`${H}/${eidId}`).set(auth(u)).send({ name: "Mine" })).status).toBe(403);
      expect((await request(app).delete(`${H}/${eidId}`).set(auth(u))).status).toBe(403);
    }
    expect((await request(app).get(H)).status).toBe(401);
    expect((await prisma.schoolHoliday.findUnique({ where: { id: eidId } }))?.name).toBe("Eid-ul-Fitr");
  });

  it("a school never sees, changes or deletes another school's holidays, and they never clash", async () => {
    expect((await request(app).get(H).set(auth(b.admin))).body.data).toEqual([]);
    const patch = await request(app).patch(`${H}/${eidId}`).set(auth(b.admin)).send({ name: "Taken over" });
    expect(patch.status).toBe(404);
    expect(patch.body.error.code).toBe("HOLIDAY_NOT_FOUND");
    expect((await request(app).delete(`${H}/${eidId}`).set(auth(b.principal))).status).toBe(404);
    // The same dates are free in the other school.
    const same = await request(app).post(H).set(auth(b.admin)).send({ name: "Eid-ul-Fitr", startDate: far, endDate: plus(far, 3) });
    expect(same.status).toBe(201);
    expect((await request(app).get(H).set(auth(a.admin))).body.data.every((h: { id: string }) => h.id !== same.body.data.id)).toBe(true);
    expect((await prisma.schoolHoliday.findUnique({ where: { id: eidId } }))?.name).toBe("Eid-ul-Fitr");
  });

  it("deletes a holiday and writes the audit trail", async () => {
    const del = await request(app).delete(`${H}/${eidId}`).set(auth(a.principal));
    expect(del.status).toBe(200);
    expect(await prisma.schoolHoliday.findUnique({ where: { id: eidId } })).toBeNull();
    expect((await request(app).delete(`${H}/${eidId}`).set(auth(a.principal))).status).toBe(404);
    const logs = await prisma.auditLog.findMany({ where: { tenantId: a.tenantId, entityType: "SchoolHoliday", entityId: eidId }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => (l.newValues as { event: string }).event)).toEqual(["HOLIDAY_CREATED", "HOLIDAY_UPDATED", "HOLIDAY_UPDATED", "HOLIDAY_DELETED"]);
    expect(logs[3]).toMatchObject({ action: "DELETE", userId: a.principal.id });
  });
});

describe("a holiday today: every role hears the same thing, with the holiday's name", () => {
  let holidayId: string;
  let afterHoliday: string;

  beforeAll(async () => {
    const res = await request(app).post(H).set(auth(onHoliday.principal)).send({ name: "Eid-ul-Fitr", startDate: plus(today, -1), endDate: plus(today, 2) });
    holidayId = res.body.data.id;
    afterHoliday = plus(today, 3); // every weekday is a working day in this school
  });

  const paths = (sc: School): [string, School["s1"]][] => [
    ["/api/v1/student/dashboard", sc.s1],
    ["/api/v1/student/attendance", sc.s1],
    ["/api/v1/parent/dashboard", sc.parent1],
    [`/api/v1/parent/children/${sc.s1.id}/attendance`, sc.parent1],
    ["/api/v1/teacher/dashboard", sc.classTeacher],
    [`/api/v1/attendance/class-sheet?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}`, sc.classTeacher],
    ["/api/v1/school-admin/dashboard", sc.admin],
    ["/api/v1/principal/dashboard", sc.principal],
  ];

  it("dashboards, attendance month and class sheet: not a school day, holidayName set, next school day after the holiday", async () => {
    for (const [path, user] of paths(onHoliday)) {
      const res = await request(app).get(path).set(auth(user));
      expect([path, res.status]).toEqual([path, 200]);
      expect([path, res.body.data.schoolDay]).toEqual([path, expect.objectContaining({ date: today, isSchoolDay: false, holidayName: "Eid-ul-Fitr", nextSchoolDay: afterHoliday })]);
    }
  });

  it("another school is not on holiday because of it", async () => {
    for (const [path, user] of paths(b)) {
      const res = await request(app).get(path).set(auth(user));
      expect([path, res.body.data.schoolDay.holidayName]).toEqual([path, null]);
    }
    expect((await schoolDayInfo(b.tenantId)).holidayName).toBeNull();
  });

  it("a holiday never blocks the teacher: attendance can still be marked", async () => {
    const res = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(onHoliday.classTeacher))
      .send({ classId: onHoliday.class1.id, sectionId: onHoliday.sectionA.id, records: [{ studentId: onHoliday.s1.id, status: "PRESENT" }] });
    expect(res.status).toBeLessThan(300);
    const sheet = await request(app).get(`/api/v1/attendance/class-sheet?classId=${onHoliday.class1.id}&sectionId=${onHoliday.sectionA.id}`).set(auth(onHoliday.classTeacher));
    expect(sheet.body.data).toMatchObject({ isMarked: true, editable: true, schoolDay: { isSchoolDay: false, holidayName: "Eid-ul-Fitr" } });
  });

  it("ended holidays are ignored; deleting the holiday makes today a school day again", async () => {
    await prisma.schoolHoliday.create({ data: { tenantId: onHoliday.tenantId, name: "Last week", startDate: new Date(`${plus(today, -9)}T00:00:00Z`), endDate: new Date(`${plus(today, -5)}T00:00:00Z`) } });
    expect(await schoolDayInfo(onHoliday.tenantId)).toMatchObject({ isSchoolDay: false, holidayName: "Eid-ul-Fitr" });
    expect((await request(app).delete(`${H}/${holidayId}`).set(auth(onHoliday.admin))).status).toBe(200);
    const res = await request(app).get("/api/v1/teacher/dashboard").set(auth(onHoliday.classTeacher));
    expect(res.body.data.schoolDay).toMatchObject({ isSchoolDay: true, holidayName: null, nextSchoolDay: plus(today, 1) });
  });
});

describe("demo data", () => {
  it("seeded holidays are upcoming, never today or tomorrow, and never overlap", () => {
    for (const start of ["2026-12-30", "2027-01-24", "2027-02-04", "2027-03-22", "2027-04-30", "2027-08-13", "2027-12-24"]) {
      const from = new Date(`${start}T00:00:00Z`);
      const rows = upcomingDemoHolidays(from);
      expect(rows.length).toBeGreaterThanOrEqual(3);
      rows.forEach((h, i) => {
        expect(h.startDate.getTime()).toBeGreaterThanOrEqual(from.getTime() + 2 * 86400000);
        expect(h.endDate.getTime()).toBeGreaterThanOrEqual(h.startDate.getTime());
        if (i) expect(h.startDate.getTime()).toBeGreaterThan(rows[i - 1].endDate.getTime());
      });
    }
  });
});
