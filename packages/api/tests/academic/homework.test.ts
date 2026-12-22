import { buildApp, makeSchool, School, auth, prisma, notificationsFor } from "./fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let other: School;
let hwId: string;

const inDays = (n: number) => new Date(Date.now() + n * 86400000).toISOString();

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});
afterAll(async () => prisma.$disconnect());

describe("Homework — posting", () => {
  it("subject teacher posts homework with attachments; students and parents are notified", async () => {
    const res = await request(app)
      .post("/api/v1/homework")
      .set(auth(sc.mathTeacher))
      .send({
        classId: sc.class1.id,
        sectionId: sc.sectionA.id,
        subjectId: sc.math.id,
        title: "Fractions worksheet",
        description: "Solve Q1-Q10 on page 42",
        attachments: [{ url: "https://cdn.example.com/hw/fractions.pdf", name: "fractions.pdf", mimeType: "application/pdf", size: 12000 }],
        dueDate: inDays(2),
        maxMarks: 10,
      });
    expect(res.status).toBe(201);
    expect(res.body.data.attachments).toHaveLength(1);
    expect(res.body.data.notified).toBe(3); // s1, s2, parent1
    hwId = res.body.data.id;
    const n = await notificationsFor(sc.parent1.id);
    expect(n.some((x) => x.type === "HOMEWORK" && x.title.includes("Mathematics"))).toBe(true);
    const s3n = await notificationsFor(sc.s3.id);
    expect(s3n.some((x) => x.type === "HOMEWORK")).toBe(false);
  });

  it("rejects teachers not teaching the subject/section, past deadlines, bad attachments and students", async () => {
    const base = { classId: sc.class1.id, sectionId: sc.sectionA.id, subjectId: sc.math.id, title: "X work", description: "d", dueDate: inDays(1) };
    expect((await request(app).post("/api/v1/homework").set(auth(sc.otherTeacher)).send(base)).status).toBe(403);
    expect((await request(app).post("/api/v1/homework").set(auth(sc.mathTeacher)).send({ ...base, sectionId: sc.sectionB.id })).status).toBe(403);
    expect((await request(app).post("/api/v1/homework").set(auth(sc.mathTeacher)).send({ ...base, dueDate: inDays(-1) })).status).toBe(400);
    expect((await request(app).post("/api/v1/homework").set(auth(sc.mathTeacher)).send({ ...base, attachments: [{ url: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await request(app).post("/api/v1/homework").set(auth(sc.s1)).send(base)).status).toBe(403);
    // class teacher may post for any subject of own section
    const ct = await request(app).post("/api/v1/homework").set(auth(sc.classTeacher)).send({ ...base, title: "Revision" });
    expect(ct.status).toBe(201);
  });
});

describe("Homework — viewing & submitting", () => {
  it("student sees homework of own class with status; other section does not", async () => {
    const res = await request(app).get("/api/v1/homework").set(auth(sc.s1));
    expect(res.status).toBe(200);
    const hw = res.body.data.find((h: any) => h.id === hwId);
    expect(hw.state).toBe("PENDING");
    const s3 = await request(app).get(`/api/v1/homework/${hwId}`).set(auth(sc.s3));
    expect(s3.status).toBe(403);
    const otherTenant = await request(app).get(`/api/v1/homework/${hwId}`).set(auth(other.s1));
    expect(otherTenant.status).toBe(404);
  });

  it("student submits text + files; resubmits before grading", async () => {
    const res = await request(app)
      .post(`/api/v1/homework/${hwId}/submit`)
      .set(auth(sc.s1))
      .send({ submissionText: "Answers attached", attachments: [{ url: "https://cdn.example.com/sub/s1.jpg", name: "s1.jpg" }] });
    expect(res.status).toBe(201);
    expect(res.body.data.isLate).toBe(false);
    expect(res.body.data.status).toBe("SUBMITTED");
    const again = await request(app).post(`/api/v1/homework/${hwId}/submit`).set(auth(sc.s1)).send({ submissionText: "Fixed Q3" });
    expect(again.status).toBe(201);
    expect(again.body.data.resubmitted).toBe(true);
    const empty = await request(app).post(`/api/v1/homework/${hwId}/submit`).set(auth(sc.s2)).send({});
    expect(empty.status).toBe(400);
    const parent = await request(app).post(`/api/v1/homework/${hwId}/submit`).set(auth(sc.parent1)).send({ submissionText: "x" });
    expect(parent.status).toBe(403);
  });

  it("late submission is flagged and the flag survives grading", async () => {
    await prisma.homework.update({ where: { id: hwId }, data: { dueDate: new Date(Date.now() - 3600_000) } });
    const res = await request(app).post(`/api/v1/homework/${hwId}/submit`).set(auth(sc.s2)).send({ submissionText: "Sorry, late" });
    expect(res.status).toBe(201);
    expect(res.body.data.isLate).toBe(true);
    expect(res.body.data.status).toBe("LATE");

    const grade = await request(app)
      .put(`/api/v1/homework/submissions/${res.body.data.id}/grade`)
      .set(auth(sc.mathTeacher))
      .send({ marks: 7, feedback: "Good, but submit on time" });
    expect(grade.status).toBe(200);
    expect(grade.body.data.status).toBe("GRADED");
    expect(grade.body.data.isLate).toBe(true);
    expect(grade.body.data.marks).toBe(7);
    const n = await notificationsFor(sc.s2.id);
    expect(n.some((x) => x.title.startsWith("Homework checked"))).toBe(true);
  });

  it("grading validates max marks, permissions, and legacy body form", async () => {
    const sub = await prisma.homeworkSubmission.findFirst({ where: { homeworkId: hwId, studentId: sc.s1.id } });
    const over = await request(app).put(`/api/v1/homework/submissions/${sub!.id}/grade`).set(auth(sc.mathTeacher)).send({ marks: 11 });
    expect(over.status).toBe(400);
    const notMine = await request(app).put(`/api/v1/homework/submissions/${sub!.id}/grade`).set(auth(sc.otherTeacher)).send({ marks: 5 });
    expect(notMine.status).toBe(403);
    const legacy = await request(app).put(`/api/v1/homework/${hwId}/grade`).set(auth(sc.mathTeacher)).send({ studentId: sc.s1.id, marks: 9, feedback: "Well done" });
    expect(legacy.status).toBe(200);
    expect(legacy.body.data.marks).toBe(9);
    expect(legacy.body.data.isLate).toBe(false);
    const resubmitAfterGrade = await request(app).post(`/api/v1/homework/${hwId}/submit`).set(auth(sc.s1)).send({ submissionText: "again" });
    expect(resubmitAfterGrade.status).toBe(409);
  });

  it("teacher sees every student's submission state", async () => {
    const res = await request(app).get(`/api/v1/homework/${hwId}/submissions`).set(auth(sc.mathTeacher));
    expect(res.status).toBe(200);
    expect(res.body.data.summary).toMatchObject({ students: 2, submitted: 2, late: 1, graded: 2 });
    const states = res.body.data.submissions.map((s: any) => s.state).sort();
    expect(states).toEqual(["GRADED", "GRADED_LATE"]);
    const studentTries = await request(app).get(`/api/v1/homework/${hwId}/submissions`).set(auth(sc.s1));
    expect(studentTries.status).toBe(403);
  });

  it("parent sees whether own child submitted, not other children", async () => {
    const res = await request(app).get(`/api/v1/homework/student/${sc.s1.id}`).set(auth(sc.parent1));
    expect(res.status).toBe(200);
    const row = res.body.data.find((h: any) => h.id === hwId);
    expect(row.state).toBe("GRADED");
    expect(row.submission.feedback).toBe("Well done");
    expect(res.body.meta.summary.submitted).toBeGreaterThanOrEqual(1);
    const list = await request(app).get("/api/v1/homework").set(auth(sc.parent1));
    expect(list.status).toBe(200);
    expect(list.body.data.find((h: any) => h.id === hwId).children[0].state).toBe("GRADED");
    const denied = await request(app).get(`/api/v1/homework/student/${sc.s2.id}`).set(auth(sc.parent1));
    expect(denied.status).toBe(403);
    const missing = await request(app).get(`/api/v1/homework/student/${sc.s3.id}`).set(auth(sc.parent3));
    expect(missing.status).toBe(200);
  });

  it("owner updates deadline (notifies) and deletes; others cannot", async () => {
    const upd = await request(app).put(`/api/v1/homework/${hwId}`).set(auth(sc.mathTeacher)).send({ dueDate: inDays(5), title: "Fractions worksheet (extended)" });
    expect(upd.status).toBe(200);
    expect(upd.body.data.title).toContain("extended");
    const n = await notificationsFor(sc.s1.id);
    expect(n.some((x) => x.title.startsWith("Homework deadline changed"))).toBe(true);
    expect((await request(app).put(`/api/v1/homework/${hwId}`).set(auth(sc.classTeacher)).send({ title: "Hijack" })).status).toBe(403);
    expect((await request(app).put(`/api/v1/homework/${hwId}`).set(auth(sc.mathTeacher)).send({ maxMarks: 5 })).status).toBe(400);
    const del = await request(app).delete(`/api/v1/homework/${hwId}`).set(auth(sc.mathTeacher));
    expect(del.status).toBe(200);
    expect((await request(app).get(`/api/v1/homework/${hwId}`).set(auth(sc.s1))).status).toBe(404);
  });
});
