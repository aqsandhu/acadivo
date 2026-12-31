import { buildApp, makeSchool, School, auth, prisma, notificationsFor, FUser } from "./fixtures";
import request from "supertest";
import { randomUUID } from "crypto";
import { signToken } from "../../src/utils/jwt";

const app = buildApp();
let sc: School;
let other: School;
let examId: string;
let quizId: string;
let s4: FUser;

async function addStudent(school: School, sectionId: string, first: string): Promise<FUser> {
  const id = randomUUID();
  const uniqueId = `STD-${school.code}-${id.slice(0, 4).toUpperCase()}`;
  await prisma.user.create({ data: { id, uniqueId, email: `${uniqueId.toLowerCase()}@test.pk`, passwordHash: "x", role: "STUDENT", tenantId: school.tenantId, firstName: first, lastName: "Test", phone: "0300" } });
  await prisma.student.create({ data: { userId: id, tenantId: school.tenantId, rollNumber: `${school.code}-${first}`, classId: school.class1.id, sectionId } });
  return { id, uniqueId, role: "STUDENT", token: signToken({ userId: id, role: "STUDENT", tenantId: school.tenantId, uniqueId, type: "access" }) };
}

async function enter(teacher: FUser, subjectId: string, sectionId: string, entries: Array<[FUser, number | "ABS"]>, exam = examId) {
  const res = await request(app)
    .post("/api/v1/marks/bulk")
    .set(auth(teacher))
    .send({ examId: exam, subjectId, sectionId, entries: entries.map(([s, m]) => (m === "ABS" ? { studentId: s.id, isAbsent: true } : { studentId: s.id, obtainedMarks: m })) });
  expect(res.status).toBe(201);
}

const scope = () => ({ classId: sc.class1.id, academicYear: sc.academicYear, term: "FIRST" });

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  s4 = await addStudent(sc, sc.sectionB.id, "Usman");
  // math teacher also teaches section B
  await prisma.teacherSubject.create({ data: { tenantId: sc.tenantId, teacherId: sc.mathTeacher.id, subjectId: sc.math.id, classId: sc.class1.id, sectionId: sc.sectionB.id, academicYear: sc.academicYear } });
  await prisma.teacherSubject.create({ data: { tenantId: sc.tenantId, teacherId: sc.classTeacher.id, subjectId: sc.english.id, classId: sc.class1.id, sectionId: sc.sectionB.id, academicYear: sc.academicYear } });
  const mk = (data: any) => prisma.exam.create({ data: { tenantId: sc.tenantId, classId: sc.class1.id, academicYear: sc.academicYear, startDate: new Date("2026-10-01"), ...data } });
  examId = (await mk({ name: "First Term Exam", type: "MIDTERM", term: "FIRST", maxMarks: 100, passingMarks: 33 })).id;
  quizId = (await mk({ name: "Math Test 1", type: "QUIZ", term: "FIRST", subjectId: sc.math.id, maxMarks: 20, passingMarks: 7 })).id;
});
afterAll(async () => prisma.$disconnect());

describe("Grading schemes", () => {
  it("lists the built-in Pakistani default until the school sets its own", async () => {
    const res = await request(app).get("/api/v1/result/grading-schemes").set(auth(sc.s1));
    expect(res.status).toBe(200);
    expect(res.body.data.active.id).toBeNull();
    expect(res.body.data.active.grades.map((g: any) => g.grade)).toEqual(["A1", "A", "B", "C", "D", "E", "F"]);
  });

  it("validates bands and permissions; manages default", async () => {
    const overlap = await request(app)
      .post("/api/v1/result/grading-schemes")
      .set(auth(sc.admin))
      .send({ name: "Bad", academicYear: sc.academicYear, grades: [{ grade: "A", minPercentage: 50, maxPercentage: 100 }, { grade: "B", minPercentage: 0, maxPercentage: 60 }] });
    expect(overlap.status).toBe(400);
    expect(overlap.body.error.code).toBe("INVALID_GRADE_BANDS");
    expect(overlap.body.message).toMatch(/overlap/); // the office sees which grades, not "Invalid grade bands"
    const gap0 = await request(app)
      .post("/api/v1/result/grading-schemes")
      .set(auth(sc.admin))
      .send({ name: "Bad2", academicYear: sc.academicYear, grades: [{ grade: "A", minPercentage: 50, maxPercentage: 100 }, { grade: "B", minPercentage: 10, maxPercentage: 49.99 }] });
    expect(gap0.status).toBe(400);
    const teacher = await request(app).post("/api/v1/result/grading-schemes").set(auth(sc.classTeacher)).send({});
    expect(teacher.status).toBe(403);

    const a = await request(app)
      .post("/api/v1/result/grading-schemes")
      .set(auth(sc.principal))
      .send({
        name: "School scheme",
        academicYear: sc.academicYear,
        passPercentage: 40,
        requirePassInEachSubject: true,
        grades: [
          { grade: "A+", minPercentage: 90, maxPercentage: 100, gpa: 4 },
          { grade: "A", minPercentage: 80, maxPercentage: 89.99, gpa: 3.7 },
          { grade: "B", minPercentage: 65, maxPercentage: 79.99, gpa: 3 },
          { grade: "C", minPercentage: 50, maxPercentage: 64.99, gpa: 2 },
          { grade: "D", minPercentage: 40, maxPercentage: 49.99, gpa: 1 },
          { grade: "F", minPercentage: 0, maxPercentage: 39.99, gpa: 0 },
        ],
      });
    expect(a.status).toBe(201);
    expect(a.body.data.isDefault).toBe(true);
    const b = await request(app)
      .post("/api/v1/result/grading-schemes")
      .set(auth(sc.principal))
      .send({ name: "Alt", academicYear: sc.academicYear, grades: [{ grade: "P", minPercentage: 33, maxPercentage: 100 }, { grade: "F", minPercentage: 0, maxPercentage: 32.99 }] });
    expect(b.body.data.isDefault).toBe(false);
    expect((await request(app).delete(`/api/v1/result/grading-schemes/${a.body.data.id}`).set(auth(sc.admin))).status).toBe(409);
    expect((await request(app).put(`/api/v1/result/grading-schemes/${b.body.data.id}/default`).set(auth(sc.admin))).body.data.isDefault).toBe(true);
    expect((await request(app).put(`/api/v1/result/grading-schemes/${a.body.data.id}/default`).set(auth(sc.admin))).status).toBe(200);
    expect((await request(app).delete(`/api/v1/result/grading-schemes/${b.body.data.id}`).set(auth(sc.admin))).status).toBe(200);
    const active = await request(app).get(`/api/v1/result/grading-schemes/active?academicYear=${sc.academicYear}`).set(auth(sc.s1));
    expect(active.body.data.name).toBe("School scheme");
  });
});

describe("Compile, rank, publish", () => {
  beforeAll(async () => {
    // Section A: s1, s2. Section B: s3, s4.
    await enter(sc.mathTeacher, sc.math.id, sc.sectionA.id, [[sc.s1, 90], [sc.s2, 70]]);
    await enter(sc.mathTeacher, sc.math.id, sc.sectionA.id, [[sc.s1, 18], [sc.s2, 14]], quizId);
    await enter(sc.classTeacher, sc.english.id, sc.sectionA.id, [[sc.s1, 80], [sc.s2, 35]]); // s2 fails English (<40%)
    await enter(sc.mathTeacher, sc.math.id, sc.sectionB.id, [[sc.s3, 90], [s4, 60]]);
    await enter(sc.mathTeacher, sc.math.id, sc.sectionB.id, [[sc.s3, 18], [s4, 12]], quizId);
    await enter(sc.classTeacher, sc.english.id, sc.sectionB.id, [[sc.s3, 80]]); // s4 English missing → INCOMPLETE
  });

  it("only staff or the class teacher of the section can compile", async () => {
    expect((await request(app).post("/api/v1/result/compile").set(auth(sc.mathTeacher)).send({ ...scope(), sectionId: sc.sectionA.id })).status).toBe(403);
    expect((await request(app).post("/api/v1/result/compile").set(auth(sc.s1)).send(scope())).status).toBe(403);
    expect((await request(app).post("/api/v1/result/compile").set(auth(sc.admin)).send({ ...scope(), term: "SECOND" })).status).toBe(400);
  });

  it("compiles totals, %, grade, pass/fail per the scheme and positions", async () => {
    const res = await request(app).post("/api/v1/result/compile").set(auth(sc.admin)).send(scope());
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ compiled: 4, passed: 2, failed: 1, incomplete: 1 });

    const rows = await prisma.result.findMany({ where: { tenantId: sc.tenantId }, include: { resultDetails: true } });
    const by = (u: FUser) => rows.find((r) => r.studentId === u.id)!;
    // s1: math 90+18=108/120, english 80/100 → 188/220 = 85.45% → A
    expect(by(sc.s1)).toMatchObject({ totalMarks: 220, obtainedMarks: 188, percentage: 85.45, grade: "A", status: "PASS", rank: 1, sectionRank: 1, gpa: 3.7 });
    // s3: same marks → shares position 1? (s3 = s1 = 85.45) → tie, both rank 1
    expect(by(sc.s3).percentage).toBe(85.45);
    expect(by(sc.s1).rank).toBe(by(sc.s3).rank);
    // s2: 84/120 math, 35/100 english → 119/220 = 54.09% (C) but FAIL (English below 40%)
    expect(by(sc.s2)).toMatchObject({ percentage: 54.09, grade: "C", status: "FAIL", rank: 3 });
    expect(by(sc.s2).resultDetails.find((d) => d.subjectId === sc.english.id)!.remarks).toBe("Below pass mark");
    expect(by(s4)).toMatchObject({ status: "INCOMPLETE", rank: null });
  });

  it("ties share a position (1224 ranking)", async () => {
    const rows = await prisma.result.findMany({ where: { tenantId: sc.tenantId, status: { in: ["PASS", "FAIL"] } }, orderBy: { rank: "asc" } });
    expect(rows.map((r) => r.rank)).toEqual([1, 1, 3]);
  });

  it("students/parents cannot see unpublished results; staff can", async () => {
    expect((await request(app).get("/api/v1/result/me").set(auth(sc.s1))).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/result/student/${sc.s1.id}`).set(auth(sc.parent1))).body.data).toHaveLength(0);
    const staff = await request(app).get(`/api/v1/result?classId=${sc.class1.id}`).set(auth(sc.principal));
    expect(staff.body.meta.total).toBe(4);
    const r = await prisma.result.findFirst({ where: { studentId: sc.s1.id } });
    expect((await request(app).get(`/api/v1/result/${r!.id}`).set(auth(sc.s1))).status).toBe(404);
  });

  it("publish notifies students and parents; marks become visible and locked", async () => {
    const pub = await request(app).post("/api/v1/result/publish").set(auth(sc.principal)).send(scope());
    expect(pub.status).toBe(200);
    expect(pub.body.data.updated).toBe(4);
    const n = await notificationsFor(sc.parent1.id);
    expect(n.some((x) => x.type === "RESULT" && x.body.includes("85.45%"))).toBe(true);
    expect((await notificationsFor(sc.s2.id)).some((x) => x.type === "RESULT")).toBe(true);
    const exam = await prisma.exam.findUnique({ where: { id: examId } });
    expect(exam!.status).toBe("COMPLETED");

    const locked = await request(app).post("/api/v1/marks/bulk").set(auth(sc.mathTeacher)).send({ examId, subjectId: sc.math.id, sectionId: sc.sectionA.id, entries: [{ studentId: sc.s1.id, obtainedMarks: 10 }] });
    expect(locked.status).toBe(409);
    expect(locked.body.error.code).toBe("RESULT_PUBLISHED");

    // The marks sheet says so up front, so the teacher is not surprised on save.
    const sheet = await request(app).get(`/api/v1/exams/${examId}/marks-sheet`).query({ sectionId: sc.sectionA.id, subjectId: sc.math.id }).set(auth(sc.mathTeacher));
    expect(sheet.status).toBe(200);
    const s1row = sheet.body.data.students.find((x: any) => x.studentId === sc.s1.id);
    expect(s1row.locked).toBe(true);
    expect(sheet.body.data.lockedCount).toBeGreaterThan(0);
  });

  it("ownership on /result/student/:id and /result/:id", async () => {
    const mine = await request(app).get("/api/v1/result/me").set(auth(sc.s1));
    expect(mine.body.data).toHaveLength(1);
    expect(mine.body.data[0].resultDetails).toHaveLength(2);
    expect((await request(app).get(`/api/v1/result/student/${sc.s2.id}`).set(auth(sc.s1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/result/student/${sc.s2.id}`).set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/result/student/${sc.s1.id}`).set(auth(sc.parent1))).body.data).toHaveLength(1);
    expect((await request(app).get(`/api/v1/result/student/${sc.s1.id}`).set(auth(other.principal))).status).toBe(404);
    const r2 = await prisma.result.findFirst({ where: { studentId: sc.s2.id } });
    expect((await request(app).get(`/api/v1/result/${r2!.id}`).set(auth(sc.parent1))).status).toBe(403);
    const list = await request(app).get("/api/v1/result").set(auth(sc.parent3));
    expect(list.body.data.every((x: any) => x.studentId === sc.s3.id)).toBe(true);
  });

  it("result card (data + PDF) and remarks", async () => {
    const r = await prisma.result.findFirst({ where: { studentId: sc.s1.id } });
    const card = await request(app).get(`/api/v1/result/${r!.id}/card`).set(auth(sc.parent1));
    expect(card.status).toBe(200);
    expect(card.body.data).toMatchObject({ term: "First", percentage: 85.45, grade: "A", classSize: 3 });
    expect(card.body.data.subjects.map((s: any) => s.name).sort()).toEqual(["English", "Mathematics"]);
    const pdf = await request(app).get(`/api/v1/result/${r!.id}/card.pdf`).set(auth(sc.s1)).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => cb(null, Buffer.concat(chunks)));
    });
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect((pdf.body as Buffer).subarray(0, 5).toString()).toBe("%PDF-");

    const tr = await request(app).put(`/api/v1/result/${r!.id}/remarks`).set(auth(sc.classTeacher)).send({ teacherRemarks: "Hard-working student" });
    expect(tr.status).toBe(200);
    expect((await request(app).put(`/api/v1/result/${r!.id}/remarks`).set(auth(sc.classTeacher)).send({ principalRemarks: "x" })).status).toBe(403);
    expect((await request(app).put(`/api/v1/result/${r!.id}/remarks`).set(auth(sc.mathTeacher)).send({ teacherRemarks: "x" })).status).toBe(403);
    const pr = await request(app).put(`/api/v1/result/${r!.id}/remarks`).set(auth(sc.principal)).send({ principalRemarks: "Keep it up" });
    expect(pr.body.data.principalRemarks).toBe("Keep it up");
  });

  it("principal's whole-school academic performance", async () => {
    const res = await request(app).get(`/api/v1/result/analytics?academicYear=${sc.academicYear}&term=FIRST`).set(auth(sc.principal));
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.overall).toMatchObject({ results: 4, graded: 3, incomplete: 1, passPercentage: 66.67 });
    expect(d.classes[0]).toMatchObject({ className: "Class 5", students: 3 });
    expect(d.classes[0].sections).toHaveLength(2);
    expect(d.subjects.map((s: any) => s.subjectName).sort()).toEqual(["English", "Mathematics"]);
    expect(d.toppers[0].percentage).toBe(85.45);
    expect(d.gradeDistribution).toMatchObject({ A: 2, C: 1 });
    const latest = await request(app).get("/api/v1/result/analytics").set(auth(sc.admin));
    expect(latest.body.data.term).toBe("FIRST");
    expect((await request(app).get("/api/v1/result/analytics").set(auth(sc.classTeacher))).status).toBe(403);
    const ranks = await request(app).get(`/api/v1/result/class/${sc.class1.id}/rankings?academicYear=${sc.academicYear}&term=FIRST`).set(auth(sc.classTeacher));
    expect(ranks.status).toBe(200);
    expect(ranks.body.data[0].rank).toBe(1);
  });

  it("unpublish hides results again and unlocks marks", async () => {
    const res = await request(app).post("/api/v1/result/unpublish").set(auth(sc.admin)).send({ ...scope(), sectionId: sc.sectionA.id });
    expect(res.body.data.updated).toBe(2);
    expect((await request(app).get("/api/v1/result/me").set(auth(sc.s1))).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/result/student/${sc.s3.id}`).set(auth(sc.parent3))).body.data).toHaveLength(1);
    const r = await prisma.result.findFirst({ where: { studentId: sc.s1.id } });
    expect((await request(app).delete(`/api/v1/result/${r!.id}`).set(auth(sc.admin))).status).toBe(200);
    const r3 = await prisma.result.findFirst({ where: { studentId: sc.s3.id } });
    expect((await request(app).delete(`/api/v1/result/${r3!.id}`).set(auth(sc.admin))).status).toBe(409);
  });
});
