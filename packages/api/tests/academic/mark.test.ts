import { buildApp, makeSchool, School, auth, prisma } from "./fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let examId: string;

beforeAll(async () => {
  sc = await makeSchool();
  const exam = await prisma.exam.create({
    data: { tenantId: sc.tenantId, name: "First Term", type: "MIDTERM", term: "FIRST", classId: sc.class1.id, startDate: new Date("2026-10-01"), maxMarks: 100, passingMarks: 33, academicYear: sc.academicYear },
  });
  examId = exam.id;
});
afterAll(async () => prisma.$disconnect());

const bulk = (entries: any[], subjectId?: string, sectionId?: string) => ({ examId, subjectId: subjectId ?? sc.math.id, sectionId: sectionId ?? sc.sectionA.id, entries });

describe("Marks entry", () => {
  it("subject teacher enters marks; grades come from the default Pakistani scheme", async () => {
    const res = await request(app)
      .post("/api/v1/marks/bulk")
      .set(auth(sc.mathTeacher))
      .send(bulk([{ studentId: sc.s1.id, obtainedMarks: 85 }, { studentId: sc.s2.id, isAbsent: true }]));
    expect(res.status).toBe(201);
    expect(res.body.data.created).toBe(2);
    expect(res.body.data.gradingScheme.name).toContain("Pakistani");
    const s1 = res.body.data.marks.find((m: any) => m.studentId === sc.s1.id);
    expect(s1).toMatchObject({ obtainedMarks: 85, totalMarks: 100, percentage: 85, grade: "A1" });
    const s2 = res.body.data.marks.find((m: any) => m.studentId === sc.s2.id);
    expect(s2).toMatchObject({ isAbsent: true, obtainedMarks: 0, grade: "ABS" });

    // re-entry updates in place
    const again = await request(app).post("/api/v1/marks/bulk").set(auth(sc.mathTeacher)).send(bulk([{ studentId: sc.s2.id, obtainedMarks: 35, remarks: "Retest" }]));
    expect(again.status).toBe(201);
    expect(again.body.data.updated).toBe(1);
    expect(again.body.data.marks[0].grade).toBe("E");
  });

  it("only the subject teacher of that section; validates marks and students", async () => {
    expect((await request(app).post("/api/v1/marks/bulk").set(auth(sc.classTeacher)).send(bulk([{ studentId: sc.s1.id, obtainedMarks: 10 }]))).status).toBe(403);
    expect((await request(app).post("/api/v1/marks/bulk").set(auth(sc.principal)).send(bulk([{ studentId: sc.s1.id, obtainedMarks: 10 }]))).status).toBe(403);
    const over = await request(app).post("/api/v1/marks/bulk").set(auth(sc.mathTeacher)).send(bulk([{ studentId: sc.s1.id, obtainedMarks: 101 }]));
    expect(over.status).toBe(400);
    const missing = await request(app).post("/api/v1/marks/bulk").set(auth(sc.mathTeacher)).send(bulk([{ studentId: sc.s1.id }]));
    expect(missing.status).toBe(400);
    const wrongStudent = await request(app).post("/api/v1/marks/bulk").set(auth(sc.mathTeacher)).send(bulk([{ studentId: sc.s3.id, obtainedMarks: 50 }]));
    expect(wrongStudent.status).toBe(400);
    const noSubject = await request(app).post("/api/v1/marks/bulk").set(auth(sc.mathTeacher)).send({ examId, sectionId: sc.sectionA.id, entries: [{ studentId: sc.s1.id, obtainedMarks: 5 }] });
    expect(noSubject.status).toBe(400);
    // class teacher enters English for section A
    const eng = await request(app).post("/api/v1/marks/bulk").set(auth(sc.classTeacher)).send(bulk([{ studentId: sc.s1.id, obtainedMarks: 72 }, { studentId: sc.s2.id, obtainedMarks: 64 }], sc.english.id));
    expect(eng.status).toBe(201);
  });

  it("students/parents see marks only after the exam is released", async () => {
    const hidden = await request(app).get("/api/v1/marks/me").set(auth(sc.s1));
    expect(hidden.status).toBe(200);
    expect(hidden.body.data).toHaveLength(0);
    await prisma.exam.update({ where: { id: examId }, data: { status: "COMPLETED" } });
    const shown = await request(app).get("/api/v1/marks/me").set(auth(sc.s1));
    expect(shown.body.data).toHaveLength(1);
    expect(shown.body.data[0].subjects).toHaveLength(2);
    expect(shown.body.data[0]).toMatchObject({ obtainedMarks: 157, totalMarks: 200, percentage: 78.5, grade: "A" });
    const parent = await request(app).get(`/api/v1/marks/student/${sc.s1.id}`).set(auth(sc.parent1));
    expect(parent.status).toBe(200);
    expect((await request(app).get(`/api/v1/marks/student/${sc.s2.id}`).set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/marks/student/${sc.s1.id}`).set(auth(sc.otherTeacher))).status).toBe(403);
    const list = await request(app).get("/api/v1/marks").set(auth(sc.s2));
    expect(list.body.data.every((m: any) => m.studentId === sc.s2.id)).toBe(true);
    const teacherList = await request(app).get(`/api/v1/marks?examId=${examId}`).set(auth(sc.mathTeacher));
    expect(teacherList.body.meta.total).toBe(4);
  });

  it("the administration's grading formula drives grades (custom scheme + re-grade)", async () => {
    const scheme = await request(app)
      .post("/api/v1/result/grading-schemes")
      .set(auth(sc.admin))
      .send({
        name: "Simple 4-band",
        academicYear: sc.academicYear,
        passPercentage: 40,
        grades: [
          { grade: "Distinction", minPercentage: 75, maxPercentage: 100, gpa: 4 },
          { grade: "Merit", minPercentage: 60, maxPercentage: 74.99, gpa: 3 },
          { grade: "Pass", minPercentage: 40, maxPercentage: 59.99, gpa: 2 },
          { grade: "Fail", minPercentage: 0, maxPercentage: 39.99, gpa: 0 },
        ],
      });
    expect(scheme.status).toBe(201);
    expect(scheme.body.data.isDefault).toBe(true);
    const recalc = await request(app).post("/api/v1/marks/recalculate-grades").set(auth(sc.admin)).send({ examId });
    expect(recalc.status).toBe(200);
    expect(recalc.body.data.regraded).toBe(4);
    const m = await prisma.mark.findFirst({ where: { examId, studentId: sc.s1.id, subjectId: sc.math.id } });
    expect(m!.grade).toBe("Distinction");
    const m2 = await prisma.mark.findFirst({ where: { examId, studentId: sc.s2.id, subjectId: sc.math.id } });
    expect(m2!.grade).toBe("Fail");
    expect((await request(app).post("/api/v1/marks/recalculate-grades").set(auth(sc.mathTeacher)).send({})).status).toBe(403);
  });

  it("update & delete a mark", async () => {
    const m = await prisma.mark.findFirst({ where: { examId, studentId: sc.s2.id, subjectId: sc.math.id } });
    const up = await request(app).put(`/api/v1/marks/${m!.id}`).set(auth(sc.mathTeacher)).send({ obtainedMarks: 62 });
    expect(up.status).toBe(200);
    expect(up.body.data).toMatchObject({ obtainedMarks: 62, percentage: 62, grade: "Merit" });
    expect((await request(app).put(`/api/v1/marks/${m!.id}`).set(auth(sc.mathTeacher)).send({ obtainedMarks: 150 })).status).toBe(400);
    expect((await request(app).put(`/api/v1/marks/${m!.id}`).set(auth(sc.classTeacher)).send({ obtainedMarks: 10 })).status).toBe(403);
    const adminFix = await request(app).put(`/api/v1/marks/${m!.id}`).set(auth(sc.principal)).send({ isAbsent: true });
    expect(adminFix.body.data.grade).toBe("ABS");
    const del = await request(app).delete(`/api/v1/marks/${m!.id}`).set(auth(sc.mathTeacher));
    expect(del.status).toBe(200);
    expect((await request(app).put(`/api/v1/marks/${m!.id}`).set(auth(sc.mathTeacher)).send({ obtainedMarks: 1 })).status).toBe(404);
  });
});
