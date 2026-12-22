import { buildApp, makeSchool, School, auth, prisma } from "./fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let other: School;
let examId: string;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});
afterAll(async () => prisma.$disconnect());

describe("Exams", () => {
  it("principal creates a multi-subject term exam; teacher/student cannot", async () => {
    const body = { name: "Mid-Term 2026", type: "MIDTERM", term: "FIRST", classId: sc.class1.id, startDate: "2026-10-10", endDate: "2026-10-20", maxMarks: 100 };
    const res = await request(app).post("/api/v1/exams").set(auth(sc.principal)).send(body);
    expect(res.status).toBe(201);
    expect(res.body.data.passingMarks).toBe(33);
    expect(res.body.data.academicYear).toBe(sc.academicYear);
    examId = res.body.data.id;
    expect((await request(app).post("/api/v1/exams").set(auth(sc.classTeacher)).send(body)).status).toBe(403);
    expect((await request(app).post("/api/v1/exams").set(auth(sc.s1)).send(body)).status).toBe(403);
    expect((await request(app).post("/api/v1/exams").set(auth(sc.admin)).send({ ...body, passingMarks: 120 })).status).toBe(400);
    expect((await request(app).post("/api/v1/exams").set(auth(sc.admin)).send({ ...body, type: "PICNIC" })).status).toBe(400);
    expect((await request(app).post("/api/v1/exams").set(auth(other.admin)).send(body)).status).toBe(404);
    const quiz = await request(app).post("/api/v1/exams").set(auth(sc.admin)).send({ name: "Math Quiz 1", type: "QUIZ", classId: sc.class1.id, subjectId: sc.math.id, startDate: "2026-11-01", maxMarks: 20 });
    expect(quiz.status).toBe(201);
    expect(quiz.body.data.subject.name).toBe("Mathematics");
  });

  it("lists exams scoped by role", async () => {
    const student = await request(app).get("/api/v1/exams").set(auth(sc.s1));
    expect(student.status).toBe(200);
    expect(student.body.data.length).toBe(2);
    const teacher = await request(app).get("/api/v1/exams?term=FIRST").set(auth(sc.mathTeacher));
    expect(teacher.body.data.map((e: any) => e.id)).toEqual([examId]);
    const unassigned = await request(app).get("/api/v1/exams").set(auth(sc.otherTeacher));
    expect(unassigned.body.data).toHaveLength(0);
    const otherSchool = await request(app).get(`/api/v1/exams/${examId}`).set(auth(other.principal));
    expect(otherSchool.status).toBe(404);
    const parent = await request(app).get(`/api/v1/exams/${examId}`).set(auth(sc.parent1));
    expect(parent.status).toBe(200);
    const legacy = await request(app).get("/api/v1/exams/my-exams").set(auth(sc.s3));
    expect(legacy.body.data.length).toBe(2);
  });

  it("marks sheet for the subject teacher, statistics, and max-mark changes re-grade", async () => {
    const sheet = await request(app).get(`/api/v1/exams/${examId}/marks-sheet?sectionId=${sc.sectionA.id}&subjectId=${sc.math.id}`).set(auth(sc.mathTeacher));
    expect(sheet.status).toBe(200);
    expect(sheet.body.data.students).toHaveLength(2);
    expect(sheet.body.data.students[0].obtainedMarks).toBeNull();
    const noSubject = await request(app).get(`/api/v1/exams/${examId}/marks-sheet?sectionId=${sc.sectionA.id}`).set(auth(sc.mathTeacher));
    expect(noSubject.status).toBe(400);
    const wrong = await request(app).get(`/api/v1/exams/${examId}/marks-sheet?sectionId=${sc.sectionA.id}&subjectId=${sc.math.id}`).set(auth(sc.classTeacher));
    expect(wrong.status).toBe(403);

    const entered = await request(app)
      .post("/api/v1/marks/bulk")
      .set(auth(sc.mathTeacher))
      .send({ examId, subjectId: sc.math.id, sectionId: sc.sectionA.id, entries: [{ studentId: sc.s1.id, obtainedMarks: 80 }, { studentId: sc.s2.id, obtainedMarks: 30 }] });
    expect(entered.status).toBe(201);

    const stats = await request(app).get(`/api/v1/exams/${examId}/statistics`).set(auth(sc.principal));
    expect(stats.status).toBe(200);
    expect(stats.body.data.subjects[0]).toMatchObject({ entered: 2, average: 55, highest: 80, lowest: 30, passPercentage: 50 });

    const tooLow = await request(app).put(`/api/v1/exams/${examId}`).set(auth(sc.admin)).send({ maxMarks: 50 });
    expect(tooLow.status).toBe(400);
    const up = await request(app).put(`/api/v1/exams/${examId}`).set(auth(sc.admin)).send({ maxMarks: 160, passingMarks: 53 });
    expect(up.status).toBe(200);
    const m = await prisma.mark.findFirst({ where: { examId, studentId: sc.s1.id } });
    expect(m!.totalMarks).toBe(160);
    expect(m!.percentage).toBe(50);
    expect(m!.grade).toBe("C");
    const subj = await request(app).put(`/api/v1/exams/${examId}`).set(auth(sc.admin)).send({ subjectId: sc.english.id });
    expect(subj.status).toBe(409);
  });

  it("status change and delete", async () => {
    const st = await request(app).patch(`/api/v1/exams/${examId}/status`).set(auth(sc.admin)).send({ status: "ONGOING" });
    expect(st.status).toBe(200);
    expect(st.body.data.status).toBe("ONGOING");
    const del = await request(app).delete(`/api/v1/exams/${examId}`).set(auth(sc.principal));
    expect(del.status).toBe(200);
    expect((await request(app).get(`/api/v1/exams/${examId}`).set(auth(sc.principal))).status).toBe(404);
    expect(await prisma.mark.count({ where: { examId, isDeleted: false } })).toBe(0);
  });
});
