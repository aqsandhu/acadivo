// "Is there school today?" — one rule for every role, from the school's own working days.
import request from "supertest";
import { buildApp, makeSchool, School, auth, prisma } from "./communication.fixtures";
import { DAY_CODES, parseSchoolDays, schoolDayFor, schoolDayInfo } from "../src/modules/academic-common/school-day";
import { schoolDateKey } from "../src/modules/academic-common/dates";
import attendanceRoutes from "../src/modules/attendance/attendance.routes";

const app = buildApp();
app.use("/api/v1/attendance", attendanceRoutes); // carries its own auth + tenant guard
let open: School; // every weekday is a working day: today is always a school day
let closed: School; // the only working day is tomorrow's weekday: today is always a rest day
let plain: School; // no setting: Monday to Friday

const today = schoolDateKey();
const todayDow = new Date(`${today}T00:00:00Z`).getUTCDay();
const tomorrow = new Date(new Date(`${today}T00:00:00Z`).getTime() + 86400000).toISOString().slice(0, 10);

beforeAll(async () => {
  [open, closed, plain] = await Promise.all([makeSchool(), makeSchool(), makeSchool()]);
  await prisma.setting.createMany({
    data: [
      { tenantId: open.tenantId, key: "school_days", value: DAY_CODES.join(","), category: "ACADEMIC" },
      { tenantId: closed.tenantId, key: "school_days", value: DAY_CODES[(todayDow + 1) % 7], category: "ACADEMIC" },
    ],
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("school-day rule (pure)", () => {
  it("parses the setting, Sunday first, and falls back to Monday-Friday", () => {
    expect(parseSchoolDays("sat, mon ,TUE")).toEqual(["MON", "TUE", "SAT"]);
    expect(parseSchoolDays("")).toEqual(["MON", "TUE", "WED", "THU", "FRI"]);
    expect(parseSchoolDays(null)).toEqual(["MON", "TUE", "WED", "THU", "FRI"]);
    expect(parseSchoolDays("holiday,??")).toEqual(["MON", "TUE", "WED", "THU", "FRI"]);
  });

  it("Sunday 27 Dec 2026 is a rest day in a Monday-Friday school; school is back on Monday", () => {
    expect(schoolDayFor("2026-12-27", "MON,TUE,WED,THU,FRI")).toMatchObject({ date: "2026-12-27", dayOfWeek: 0, isSchoolDay: false, nextSchoolDay: "2026-12-28" });
  });

  it("the same Sunday is a school day where the school opens on Sundays", () => {
    expect(schoolDayFor("2026-12-27", "SUN,MON,TUE,WED,THU")).toMatchObject({ isSchoolDay: true, nextSchoolDay: "2026-12-28" });
  });

  it("the next school day skips the weekend (Friday -> Monday, Saturday -> Monday)", () => {
    expect(schoolDayFor("2026-12-25", undefined)).toMatchObject({ isSchoolDay: true, nextSchoolDay: "2026-12-28" });
    expect(schoolDayFor("2026-12-26", undefined)).toMatchObject({ isSchoolDay: false, nextSchoolDay: "2026-12-28" });
    expect(schoolDayFor("2026-12-28", "MON")).toMatchObject({ isSchoolDay: true, nextSchoolDay: "2027-01-04" });
  });

  it("the day is the calendar day in Pakistan, not UTC", async () => {
    // 2026-12-27T20:00Z is already Monday 28 Dec, 01:00 in Pakistan.
    const info = await schoolDayInfo(plain.tenantId, new Date("2026-12-27T20:00:00Z"));
    expect(info).toMatchObject({ date: "2026-12-28", dayOfWeek: 1, isSchoolDay: true, workingDays: ["MON", "TUE", "WED", "THU", "FRI"] });
    // 2026-12-26T19:30Z is Sunday 27 Dec, 00:30 in Pakistan.
    expect(await schoolDayInfo(plain.tenantId, new Date("2026-12-26T19:30:00Z"))).toMatchObject({ date: "2026-12-27", isSchoolDay: false, nextSchoolDay: "2026-12-28" });
  });
});

describe("school day in the payloads parents, students and teachers already load", () => {
  const paths = (sc: School): [string, School["s1"]][] => [
    ["/api/v1/student/dashboard", sc.s1],
    ["/api/v1/student/attendance", sc.s1],
    ["/api/v1/parent/dashboard", sc.parent1],
    [`/api/v1/parent/children/${sc.s1.id}/attendance`, sc.parent1],
    ["/api/v1/teacher/dashboard", sc.classTeacher],
    [`/api/v1/attendance/class-sheet?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}`, sc.classTeacher],
  ];

  it("every role of a school gets the same answer, from that school's own working days (tenant-safe)", async () => {
    for (const [path, user] of paths(open)) {
      const res = await request(app).get(path).set(auth(user));
      expect([path, res.status]).toEqual([path, 200]);
      expect(res.body.data.schoolDay).toMatchObject({ date: today, dayOfWeek: todayDow, isSchoolDay: true, nextSchoolDay: tomorrow });
      expect(res.body.data.schoolDay.workingDays).toHaveLength(7);
    }
    for (const [path, user] of paths(closed)) {
      const res = await request(app).get(path).set(auth(user));
      expect([path, res.status]).toEqual([path, 200]);
      expect(res.body.data.schoolDay).toMatchObject({ date: today, isSchoolDay: false, nextSchoolDay: tomorrow, workingDays: [DAY_CODES[(todayDow + 1) % 7]] });
    }
  });

  it("a school with no setting works Monday to Friday", async () => {
    const res = await request(app).get("/api/v1/student/dashboard").set(auth(plain.s1));
    expect(res.body.data.schoolDay).toMatchObject({ workingDays: ["MON", "TUE", "WED", "THU", "FRI"], isSchoolDay: todayDow >= 1 && todayDow <= 5 });
  });

  it("a rest day never blocks the teacher: attendance can still be marked", async () => {
    const res = await request(app)
      .post("/api/v1/attendance/mark")
      .set(auth(closed.classTeacher))
      .send({ classId: closed.class1.id, sectionId: closed.sectionA.id, records: [{ studentId: closed.s1.id, status: "PRESENT" }] });
    expect(res.status).toBeLessThan(300);
    const sheet = await request(app).get(`/api/v1/attendance/class-sheet?classId=${closed.class1.id}&sectionId=${closed.sectionA.id}`).set(auth(closed.classTeacher));
    expect(sheet.body.data).toMatchObject({ isMarked: true, editable: true, schoolDay: { isSchoolDay: false } });
  });
});
