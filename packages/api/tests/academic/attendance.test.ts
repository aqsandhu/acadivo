import { buildApp, makeSchool, School, auth, prisma, pkToday, pkDaysAgo, notificationsFor, addSibling } from "./fixtures";
import request from "supertest";
import {
  checkConsecutiveAbsences,
  generateMonthlyAttendanceSummary,
} from "../../src/modules/attendance/attendance.service";

const app = buildApp();
let sc: School;
let other: School;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  // Every weekday is a school day here, so "20 days ago" never falls on a rest day by accident.
  await prisma.setting.create({ data: { tenantId: sc.tenantId, key: "school_days", value: "SUN,MON,TUE,WED,THU,FRI,SAT", category: "ACADEMIC" } });
});

afterAll(async () => {
  await prisma.$disconnect();
});

const day = (k: string) => new Date(`${k}T00:00:00.000Z`);

describe("Attendance — marking", () => {
  it("class teacher sees own sections and the class sheet", async () => {
    const res = await request(app).get("/api/v1/attendance/my-classes").set(auth(sc.classTeacher));
    expect(res.status).toBe(200);
    expect(res.body.data.map((s: any) => s.sectionId)).toEqual([sc.sectionA.id]);

    const sheet = await request(app)
      .get(`/api/v1/attendance/class-sheet?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}`)
      .set(auth(sc.classTeacher));
    expect(sheet.status).toBe(200);
    expect(sheet.body.data.students).toHaveLength(2);
    expect(sheet.body.data.isMarked).toBe(false);
    expect(sheet.body.data.editable).toBe(true);
  });

  it("teacher marks bulk attendance for today, then edits the same day", async () => {
    const res = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({
        classId: sc.class1.id,
        sectionId: sc.sectionA.id,
        records: [
          { studentId: sc.s1.id, status: "PRESENT" },
          { studentId: sc.s2.id, status: "LATE", remarks: "Bus late" },
        ],
      });
    expect(res.status).toBe(201);
    expect(res.body.data.created).toBe(2);
    expect(res.body.data.date).toBe(pkToday());
    expect(res.body.data.summary.present).toBe(1);
    expect(res.body.data.summary.late).toBe(1);

    // Re-submit = edit (upsert), no duplicates
    const again = await request(app)
      .post("/api/v1/attendance/bulk")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s2.id, status: "PRESENT" }] });
    expect(again.status).toBe(201);
    expect(again.body.data.updated).toBe(1);
    expect(again.body.data.created).toBe(0);

    const rec = await prisma.attendance.findFirst({ where: { studentId: sc.s2.id, date: day(pkToday()) } });
    const put = await request(app).put(`/api/v1/attendance/${rec!.id}`).set(auth(sc.classTeacher)).send({ status: "LEAVE", remarks: "Sick" });
    expect(put.status).toBe(200);
    expect(put.body.data.status).toBe("LEAVE");
  });

  it("subject teacher of the section may mark; unassigned teacher may not", async () => {
    const ok = await request(app)
      .post("/api/v1/attendance/single")
      .set(auth(sc.mathTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, studentId: sc.s1.id, status: "PRESENT" });
    expect(ok.status).toBe(201);

    const denied = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.otherTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s1.id, status: "ABSENT" }] });
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe("NOT_ASSIGNED");

    const wrongSection = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionB.id, records: [{ studentId: sc.s3.id, status: "ABSENT" }] });
    expect(wrongSection.status).toBe(403);
  });

  it("rejects students from another section, past dates for teachers, future dates and bad input", async () => {
    const wrongStudent = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s3.id, status: "PRESENT" }] });
    expect(wrongStudent.status).toBe(400);
    expect(wrongStudent.body.error.code).toBe("STUDENT_NOT_IN_SECTION");

    const past = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, date: pkDaysAgo(2), records: [{ studentId: sc.s1.id, status: "PRESENT" }] });
    expect(past.status).toBe(403);
    expect(past.body.error.code).toBe("ATTENDANCE_LOCKED");

    const future = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.principal))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, date: "2999-01-01", records: [{ studentId: sc.s1.id, status: "PRESENT" }] });
    expect(future.status).toBe(400);

    const bad = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s1.id, status: "SLEEPING" }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("VALIDATION_ERROR");

    const studentTries = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.s1))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s1.id, status: "PRESENT" }] });
    expect(studentTries.status).toBe(403);
  });

  it("principal can correct a past day (recorded against the section's teacher)", async () => {
    const res = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.principal))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, date: pkDaysAgo(20), records: [{ studentId: sc.s1.id, status: "PRESENT" }] });
    expect(res.status).toBe(201);
    expect(res.body.data.records[0].markedBy).toBe(sc.classTeacher.id);
  });

  it("the office cannot start a register on an earlier day the school was closed; a marked one can be corrected (C2)", async () => {
    const closed = pkDaysAgo(9);
    await prisma.schoolHoliday.create({ data: { tenantId: sc.tenantId, name: "Winter break", startDate: day(pkDaysAgo(10)), endDate: day(pkDaysAgo(8)) } });
    const sheet = await request(app)
      .get(`/api/v1/attendance/class-sheet?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}&date=${closed}`)
      .set(auth(sc.admin));
    expect(sheet.status).toBe(200);
    expect(sheet.body.data.editable).toBe(false);
    expect(sheet.body.data.selectedDay.holidayName).toBe("Winter break");
    const body = { classId: sc.class1.id, sectionId: sc.sectionA.id, date: closed, records: [{ studentId: sc.s1.id, status: "ABSENT" }] };
    const res = await request(app).post("/api/v1/attendance/mark").set(auth(sc.admin)).send(body);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("NOT_A_SCHOOL_DAY");

    // The school opened on that day after all and a register exists: the office may correct it.
    const row = await prisma.attendance.create({
      data: { tenantId: sc.tenantId, studentId: sc.s2.id, classId: sc.class1.id, sectionId: sc.sectionA.id, date: day(closed), status: "PRESENT", markedBy: sc.classTeacher.id, periodNumber: 0, method: "MANUAL" },
    });
    const sheet2 = await request(app)
      .get(`/api/v1/attendance/class-sheet?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}&date=${closed}`)
      .set(auth(sc.admin));
    expect(sheet2.body.data.editable).toBe(true);
    const fix = await request(app).post("/api/v1/attendance/mark").set(auth(sc.admin)).send(body);
    expect(fix.status).toBe(201);
    const one = await request(app).put(`/api/v1/attendance/${row.id}`).set(auth(sc.admin)).send({ status: "LATE", remarks: "Came at 9" });
    expect(one.status).toBe(200);

    // An ordinary earlier school day is open to the admin, never the future.
    const open = await request(app)
      .get(`/api/v1/attendance/class-sheet?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}&date=${pkDaysAgo(3)}`)
      .set(auth(sc.admin));
    expect(open.body.data.editable).toBe(true);
  });

  it("other tenant's principal cannot touch this school's sections", async () => {
    const res = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(other.principal))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s1.id, status: "PRESENT" }] });
    expect(res.status).toBe(404);
  });
});

describe("Attendance — viewing & ownership", () => {
  it("student sees own history only", async () => {
    const me = await request(app).get("/api/v1/attendance/me").set(auth(sc.s1));
    expect(me.status).toBe(200);
    expect(me.body.data.student.studentId).toBe(sc.s1.id);
    expect(me.body.data.summary.total).toBeGreaterThanOrEqual(1);

    const other = await request(app).get(`/api/v1/attendance/student/${sc.s2.id}`).set(auth(sc.s1));
    expect(other.status).toBe(403);

    const list = await request(app).get("/api/v1/attendance").set(auth(sc.s1));
    expect(list.status).toBe(200);
    expect(list.body.data.every((r: any) => r.studentId === sc.s1.id)).toBe(true);
    expect(list.body.meta.total).toBeGreaterThanOrEqual(1);
  });

  it("parent sees own child, not others", async () => {
    const ok = await request(app).get(`/api/v1/attendance/student/${sc.s1.id}`).set(auth(sc.parent1));
    expect(ok.status).toBe(200);
    const denied = await request(app).get(`/api/v1/attendance/student/${sc.s2.id}`).set(auth(sc.parent1));
    expect(denied.status).toBe(403);
    const me = await request(app).get("/api/v1/attendance/me").set(auth(sc.parent1));
    expect(me.status).toBe(200);
    expect(me.body.data.children).toHaveLength(1);
    const list = await request(app).get(`/api/v1/attendance?studentId=${sc.s2.id}`).set(auth(sc.parent1));
    expect(list.status).toBe(403);
  });

  it("teacher list is limited to assigned sections", async () => {
    const res = await request(app).get(`/api/v1/attendance?sectionId=${sc.sectionB.id}`).set(auth(sc.classTeacher));
    expect(res.status).toBe(403);
    const ok = await request(app).get("/api/v1/attendance").set(auth(sc.classTeacher));
    expect(ok.status).toBe(200);
    expect(ok.body.data.every((r: any) => r.sectionId === sc.sectionA.id)).toBe(true);
  });

  it("principal gets whole-school report by date range, class and student", async () => {
    const res = await request(app)
      .get(`/api/v1/attendance/report?startDate=${pkDaysAgo(30)}&endDate=${pkToday()}`)
      .set(auth(sc.principal));
    expect(res.status).toBe(200);
    expect(res.body.data.totals.total).toBeGreaterThanOrEqual(2);
    expect(res.body.data.bySection.length).toBeGreaterThanOrEqual(1);
    expect(res.body.data.byDate.length).toBeGreaterThanOrEqual(1);

    const byClass = await request(app).get(`/api/v1/attendance/report?classId=${sc.class1.id}`).set(auth(sc.admin));
    expect(byClass.status).toBe(200);
    expect(Array.isArray(byClass.body.data.students)).toBe(true);

    const studentDenied = await request(app).get("/api/v1/attendance/report").set(auth(sc.s1));
    expect(studentDenied.status).toBe(403);
  });
});

describe("Attendance — monthly summary & absence alerts", () => {
  it("on-demand and generated monthly summaries", async () => {
    const month = pkToday().slice(0, 7);
    const res = await request(app).get(`/api/v1/attendance/monthly-summary?month=${month}`).set(auth(sc.principal));
    expect(res.status).toBe(200);
    expect(res.body.data.month).toBe(month);
    expect(res.body.data.students.length).toBeGreaterThanOrEqual(1);

    const gen = await generateMonthlyAttendanceSummary(sc.tenantId, month);
    expect(gen.students).toBeGreaterThanOrEqual(1);
    const rows = await prisma.attendanceMonthlySummary.findMany({ where: { tenantId: sc.tenantId, month } });
    expect(rows.length).toBe(gen.students);
    // idempotent
    const again = await generateMonthlyAttendanceSummary(sc.tenantId, month, { notify: false });
    expect(again.students).toBe(gen.students);
    expect(await prisma.attendanceMonthlySummary.count({ where: { tenantId: sc.tenantId, month } })).toBe(gen.students);
    const notes = await notificationsFor(sc.parent1.id);
    expect(notes.some((n) => n.title === "Monthly attendance summary")).toBe(true);

    const viaApi = await request(app).post("/api/v1/attendance/monthly-summary/generate").set(auth(sc.admin)).send({ month, notify: false });
    expect(viaApi.status).toBe(201);
    const stored = await request(app).get(`/api/v1/attendance/monthly-summary/stored?month=${month}`).set(auth(sc.parent1));
    expect(stored.status).toBe(200);
    expect(stored.body.data.every((r: any) => r.studentId === sc.s1.id)).toBe(true);

    const teacherGen = await request(app).post("/api/v1/attendance/monthly-summary/generate").set(auth(sc.classTeacher)).send({ month });
    expect(teacherGen.status).toBe(403);
  });

  it("3 consecutive school-day absences alert the parent once per streak", async () => {
    // A sibling in section B gives us a clean student to work with.
    const kid = await addSibling(sc, "Zain");
    const st = await prisma.student.findUnique({ where: { userId: kid.id } });
    const mk = (d: string, status: any) =>
      prisma.attendance.create({
        data: { tenantId: sc.tenantId, studentId: kid.id, classId: st!.classId, sectionId: st!.sectionId, date: day(d), status, markedBy: sc.classTeacher.id, periodNumber: 0 },
      });
    await mk("2026-11-02", "PRESENT");
    await mk("2026-11-03", "ABSENT");
    await mk("2026-11-04", "ABSENT");
    // 5th–6th: weekend/holiday, no records → skipped
    const before = (await notificationsFor(sc.parent1.id)).filter((n) => n.type === "ATTENDANCE_ALERT" && n.title === "Attendance alert").length;
    const r0 = await checkConsecutiveAbsences(sc.tenantId, "2026-11-04");
    expect(r0.alertsCreated).toBe(0);
    await mk("2026-11-07", "ABSENT");
    const r1 = await checkConsecutiveAbsences(sc.tenantId, "2026-11-07");
    expect(r1.alertsCreated).toBe(1);
    const alert = await prisma.attendanceAlert.findFirst({ where: { studentId: kid.id } });
    expect(alert!.consecutiveDays).toBe(3);
    expect(alert!.startDate.toISOString().slice(0, 10)).toBe("2026-11-03");

    // Same streak: no new alert, no new notification; longer streak updates the alert
    const r2 = await checkConsecutiveAbsences(sc.tenantId, "2026-11-07");
    expect(r2.alertsCreated).toBe(0);
    await mk("2026-11-08", "ABSENT");
    const r3 = await checkConsecutiveAbsences(sc.tenantId, "2026-11-08");
    expect(r3.alertsCreated).toBe(0);
    expect(r3.alertsUpdated).toBe(1);
    const after = (await notificationsFor(sc.parent1.id)).filter((n) => n.type === "ATTENDANCE_ALERT" && n.title === "Attendance alert").length;
    expect(after - before).toBe(1);

    // Parent sees the alert, teacher of section B (none) / principal resolves it
    const pa = await request(app).get("/api/v1/attendance/alerts").set(auth(sc.parent1));
    expect(pa.status).toBe(200);
    expect(pa.body.data.some((a: any) => a.studentId === kid.id)).toBe(true);
    const p3 = await request(app).get("/api/v1/attendance/alerts").set(auth(sc.parent3));
    expect(p3.body.data.some((a: any) => a.studentId === kid.id)).toBe(false);
    const resolve = await request(app).put(`/api/v1/attendance/alerts/${alert!.id}/resolve`).set(auth(sc.principal));
    expect(resolve.status).toBe(200);
    expect(resolve.body.data.isResolved).toBe(true);
    const parentResolve = await request(app).put(`/api/v1/attendance/alerts/${alert!.id}/resolve`).set(auth(sc.parent1));
    expect(parentResolve.status).toBe(403);
  });

  it("marking today's third absence triggers the alert immediately", async () => {
    const st = await prisma.student.findUnique({ where: { userId: sc.s2.id } });
    for (const n of [2, 1]) {
      await prisma.attendance.upsert({
        where: { studentId_date_periodNumber: { studentId: sc.s2.id, date: day(pkDaysAgo(n)), periodNumber: 0 } },
        create: { tenantId: sc.tenantId, studentId: sc.s2.id, classId: st!.classId, sectionId: st!.sectionId, date: day(pkDaysAgo(n)), status: "ABSENT", markedBy: sc.classTeacher.id, periodNumber: 0 },
        update: { status: "ABSENT" },
      });
    }
    const res = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s2.id, status: "ABSENT" }] });
    expect(res.status).toBe(201);
    expect(res.body.data.absenceAlerts.alertsCreated).toBe(1);
    const teacherAlerts = await request(app).get("/api/v1/attendance/alerts?isResolved=false").set(auth(sc.classTeacher));
    expect(teacherAlerts.body.data.some((a: any) => a.studentId === sc.s2.id)).toBe(true);
  });

  it("marking a student absent today tells the parent the same day, once", async () => {
    const count = async () => (await notificationsFor(sc.parent1.id)).filter((n) => n.title === "Absent today").length;
    const before = await count();
    const mark = (status: string) =>
      request(app)
        .post("/api/v1/attendance/mark")
        .set(auth(sc.classTeacher))
        .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, records: [{ studentId: sc.s1.id, status }] });
    expect((await mark("PRESENT")).status).toBe(201);
    expect(await count()).toBe(before);
    expect((await mark("ABSENT")).status).toBe(201);
    expect(await count()).toBe(before + 1);
    // saving the same sheet again does not repeat the notice
    expect((await mark("ABSENT")).status).toBe(201);
    expect(await count()).toBe(before + 1);
    const n = (await notificationsFor(sc.parent1.id)).find((x) => x.title === "Absent today");
    expect(n!.type).toBe("ATTENDANCE_ALERT");
    expect(n!.body).toContain("was marked absent today");
  });
});
