import { buildApp, makeSchool, seedAcademics, School, auth, prisma, notificationsFor } from "./communication.fixtures";
import request from "supertest";
import { todayInSchoolTz } from "../src/modules/communication/access";

const app = buildApp();
let sc: School;
let other: School;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  await seedAcademics(sc);
  // A pending question and a pending report request for the math teacher
  await prisma.question.create({
    data: { tenantId: sc.tenantId, studentId: sc.s1.id, teacherId: sc.mathTeacher.id, subjectId: sc.math.id, classId: sc.class1.id, sectionId: sc.sectionA.id, content: "What is a prime number?" },
  });
  await prisma.reportRequest.create({
    data: { tenantId: sc.tenantId, parentId: sc.parent2.id, studentId: sc.s2.id, teacherId: sc.mathTeacher.id, reportType: "PROGRESS" },
  });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Teacher dashboard & profile", () => {
  it("shows today's classes, pending questions, report requests and homework to grade", async () => {
    const res = await request(app).get("/api/v1/teacher/dashboard").set(auth(sc.mathTeacher));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.profile.id).toBe(sc.mathTeacher.id);
    expect(d.today.dayOfWeek).toBe(todayInSchoolTz().dayOfWeek);
    expect(d.today.classes).toHaveLength(1);
    expect(d.today.classes[0]).toMatchObject({ periodNumber: 1, attendanceMarked: true, subject: { name: "Mathematics" } });
    expect(d.stats).toMatchObject({ classes: 2, students: 4, pendingQuestions: 1, pendingReportRequests: 1, homeworkToGrade: 1 });
    expect(d.pendingQuestions[0].student.id).toBe(sc.s1.id);
    expect(d.pendingReportRequests[0].student.userId).toBe(sc.s2.id);
    expect(d.homeworkToGrade[0].homework.title).toBe("Tables 1-10");
  });

  it("is per-teacher (no data from other teachers)", async () => {
    const res = await request(app).get("/api/v1/teacher/dashboard").set(auth(sc.otherTeacher));
    expect(res.body.data.stats).toMatchObject({ classes: 0, students: 0, pendingQuestions: 0, pendingReportRequests: 0, homeworkToGrade: 0 });
    expect(res.body.data.today.classes).toHaveLength(0);
  });

  it("only teachers can use /teacher", async () => {
    for (const u of [sc.s1, sc.parent1, sc.principal]) {
      expect((await request(app).get("/api/v1/teacher/dashboard").set(auth(u))).status).toBe(403);
    }
    expect((await request(app).get("/api/v1/teacher/dashboard")).status).toBe(401);
  });

  it("profile", async () => {
    const res = await request(app).get("/api/v1/teacher/profile").set(auth(sc.classTeacher));
    expect(res.body.data).toMatchObject({ id: sc.classTeacher.id, isClassTeacher: true, assignedClass: { id: sc.class1.id } });
  });
});

describe("Teacher classes, students, timetable", () => {
  it("lists assigned classes with subjects and counts", async () => {
    const res = await request(app).get("/api/v1/teacher/classes").set(auth(sc.mathTeacher));
    expect(res.body.data).toEqual([
      expect.objectContaining({ classId: sc.class1.id, sectionId: sc.sectionA.id, studentCount: 3, subjects: [expect.objectContaining({ name: "Mathematics" })] }),
      expect.objectContaining({ classId: sc.class2.id, sectionId: sc.class2A.id, studentCount: 1 }),
    ]);
    const ct = await request(app).get("/api/v1/teacher/classes").set(auth(sc.classTeacher));
    expect(ct.body.data).toHaveLength(1);
    expect(ct.body.data[0]).toMatchObject({ isClassTeacher: true, sectionName: "A" });
  });

  it("lists students of an assigned class with their parents", async () => {
    const res = await request(app).get(`/api/v1/teacher/classes/${sc.class1.id}/students`).set(auth(sc.mathTeacher));
    expect(res.status).toBe(200);
    const list = res.body.data;
    expect(list.map((s: any) => s.id).sort()).toEqual([sc.s1.id, sc.s2.id, sc.s5.id].sort());
    expect(list.find((s: any) => s.id === sc.s1.id).parents[0]).toMatchObject({ id: sc.parent1.id, relation: "FATHER" });
    expect(res.body.meta.total).toBe(3);
    const search = await request(app).get(`/api/v1/teacher/classes/${sc.class1.id}/students?search=sara`).set(auth(sc.mathTeacher));
    expect(search.body.data.map((s: any) => s.id)).toEqual([sc.s1.id]);
  });

  it("denies classes/sections the teacher does not teach", async () => {
    expect((await request(app).get(`/api/v1/teacher/classes/${sc.class1.id}/students?sectionId=${sc.sectionB.id}`).set(auth(sc.mathTeacher))).status).toBe(403);
    expect((await request(app).get(`/api/v1/teacher/classes/${sc.class2.id}/students`).set(auth(sc.classTeacher))).status).toBe(403);
    expect((await request(app).get(`/api/v1/teacher/classes/${other.class1.id}/students`).set(auth(sc.mathTeacher))).status).toBe(403);
    expect((await request(app).get(`/api/v1/teacher/classes/not-a-uuid/students`).set(auth(sc.mathTeacher))).status).toBe(400);
  });

  it("student detail only for own students", async () => {
    const ok = await request(app).get(`/api/v1/teacher/students/${sc.s1.id}`).set(auth(sc.mathTeacher));
    expect(ok.status).toBe(200);
    expect(ok.body.data).toMatchObject({ id: sc.s1.id, homework: { submitted: 1 } });
    expect(ok.body.data.recentMarks.every((m: any) => m.subject.name === "Mathematics")).toBe(true);
    expect((await request(app).get(`/api/v1/teacher/students/${sc.s3.id}`).set(auth(sc.mathTeacher))).status).toBe(403);
  });

  it("weekly timetable grouped by day", async () => {
    const res = await request(app).get("/api/v1/teacher/timetable").set(auth(sc.mathTeacher));
    expect(res.body.data.totalPeriods).toBe(2);
    expect(res.body.data.days).toHaveLength(2);
    expect(res.body.data.days.flatMap((d: any) => d.periods).every((p: any) => p.subject.name === "Mathematics")).toBe(true);
  });

  it("homework waiting for grading", async () => {
    const res = await request(app).get("/api/v1/teacher/homework/pending-grading").set(auth(sc.mathTeacher));
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].student.userId).toBe(sc.s1.id);
    const none = await request(app).get("/api/v1/teacher/homework/pending-grading").set(auth(sc.classTeacher));
    expect(none.body.data).toHaveLength(0);
  });
});

describe("Teacher notifications to own students and parents", () => {
  it("collective: whole class (students + parents)", async () => {
    const res = await request(app)
      .post("/api/v1/teacher/notify")
      .set(auth(sc.mathTeacher))
      .send({ title: "Maths quiz tomorrow", body: "Chapter 3", audience: "BOTH", classId: sc.class1.id, sectionId: sc.sectionA.id });
    expect(res.status).toBe(201);
    expect(res.body.data.recipients).toBe(5); // s1, s2, s5 + parent1, parent2
    expect((await notificationsFor(sc.s4.id)).some((n) => n.title === "Maths quiz tomorrow")).toBe(false);
  });

  it("collective: all own students' parents across classes", async () => {
    const res = await request(app).post("/api/v1/teacher/notify").set(auth(sc.mathTeacher)).send({ title: "Fee reminder", body: "x", audience: "PARENTS" });
    expect(res.body.data.recipients).toBe(2); // parent1 (s1 + s4), parent2
  });

  it("individual: one student and their parents", async () => {
    const res = await request(app)
      .post("/api/v1/teacher/notify")
      .set(auth(sc.mathTeacher))
      .send({ title: "Well done", body: "Great work today", studentIds: [sc.s2.id], includeParents: true, priority: "LOW" });
    expect(res.body.data.recipients).toBe(2);
    const n = (await notificationsFor(sc.parent2.id)).find((x) => x.title === "Well done");
    expect(n?.senderId).toBe(sc.mathTeacher.id);
  });

  it("denies students outside own classes", async () => {
    const res = await request(app).post("/api/v1/teacher/notify").set(auth(sc.mathTeacher)).send({ title: "x", body: "y", studentIds: [sc.s3.id] });
    expect(res.status).toBe(403);
    const cls = await request(app).post("/api/v1/teacher/notify").set(auth(sc.classTeacher)).send({ title: "x", body: "y", audience: "STUDENTS", classId: sc.class2.id });
    expect(cls.status).toBe(403);
    expect((await request(app).post("/api/v1/teacher/notify").set(auth(sc.mathTeacher)).send({ title: "x", body: "y" })).status).toBe(400);
  });
});
