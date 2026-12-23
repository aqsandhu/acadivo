import { buildApp, makeSchool, School, auth, prisma, notificationsFor } from "./communication.fixtures";
import request from "supertest";

const app = buildApp();
let sc: School;
let other: School;

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Q&A — student asks, teacher answers, optional class sharing", () => {
  let qid: string;

  it("student lists own teachers with subjects", async () => {
    const res = await request(app).get("/api/v1/qa/teachers").set(auth(sc.s1));
    expect(res.status).toBe(200);
    const math = res.body.data.find((t: any) => t.id === sc.mathTeacher.id);
    expect(math.subjects.map((s: any) => s.name)).toEqual(["Mathematics"]);
    const ct = res.body.data.find((t: any) => t.id === sc.classTeacher.id);
    expect(ct.isClassTeacher).toBe(true);
    expect(res.body.data.find((t: any) => t.id === sc.otherTeacher.id)).toBeUndefined();
  });

  it("student asks one of their teachers; teacher is notified", async () => {
    const res = await request(app)
      .post("/api/v1/qa/questions")
      .set(auth(sc.s1))
      .send({ teacherId: sc.mathTeacher.id, subjectId: sc.math.id, title: "Fractions", content: "How do we add 1/2 and 1/3?" });
    expect(res.status).toBe(201);
    qid = res.body.data.id;
    expect(res.body.data).toMatchObject({ status: "OPEN", isSharedWithClass: false, isMine: true });
    expect(res.body.data.class.id).toBe(sc.class1.id);
    const notes = await notificationsFor(sc.mathTeacher.id);
    expect(notes.some((n) => (n.data as any)?.questionId === qid && (n.data as any)?.kind === "QA_QUESTION")).toBe(true);
  });

  it("cannot ask teachers who do not teach you", async () => {
    expect((await request(app).post("/api/v1/qa/questions").set(auth(sc.s1)).send({ teacherId: sc.otherTeacher.id, content: "Hello teacher?" })).status).toBe(403);
    expect((await request(app).post("/api/v1/qa/questions").set(auth(sc.s3)).send({ teacherId: sc.mathTeacher.id, content: "Section B question" })).status).toBe(403);
    expect((await request(app).post("/api/v1/qa/questions").set(auth(sc.s1)).send({ teacherId: other.mathTeacher.id, content: "Other school" })).status).toBe(404);
    expect((await request(app).post("/api/v1/qa/questions").set(auth(sc.parent1)).send({ teacherId: sc.mathTeacher.id, content: "Parent?" })).status).toBe(403);
    expect((await request(app).post("/api/v1/qa/questions").set(auth(sc.s1)).send({ teacherId: sc.mathTeacher.id, content: "a" })).status).toBe(400);
  });

  it("private question is visible only to asker, the teacher and staff", async () => {
    const teacherList = await request(app).get("/api/v1/qa/questions?status=OPEN").set(auth(sc.mathTeacher));
    expect(teacherList.body.data.map((q: any) => q.id)).toContain(qid);
    expect(teacherList.body.data[0].student.id).toBe(sc.s1.id);
    const otherList = await request(app).get("/api/v1/qa/questions").set(auth(sc.otherTeacher));
    expect(otherList.body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(sc.otherTeacher))).status).toBe(404);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(sc.s2))).status).toBe(404);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(sc.principal))).status).toBe(200);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(other.principal))).status).toBe(404);
  });

  it("a parent sees their own child's questions (read-only), never another child's", async () => {
    const own = await request(app).get(`/api/v1/qa/questions?studentId=${sc.s1.id}`).set(auth(sc.parent1));
    expect(own.status).toBe(200);
    const mine = own.body.data.find((q: any) => q.id === qid);
    expect(mine).toBeTruthy();
    expect(mine.student.id).toBe(sc.s1.id); // own child: not anonymised
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(sc.parent1))).status).toBe(200);
    // Classmate's parent (same section) and another school's parent: no access to this private question.
    expect((await request(app).get(`/api/v1/qa/questions?studentId=${sc.s1.id}`).set(auth(sc.parent2))).status).toBe(403);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(sc.parent2))).status).toBe(404);
    expect((await request(app).get(`/api/v1/qa/questions?studentId=${sc.s1.id}`).set(auth(other.parent1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(other.parent1))).status).toBe(404);
    // studentId is required for parents; parents still cannot ask, answer or delete.
    expect((await request(app).get("/api/v1/qa/questions").set(auth(sc.parent1))).status).toBe(400);
    expect((await request(app).post(`/api/v1/qa/questions/${qid}/answer`).set(auth(sc.parent1)).send({ answer: "x" })).status).toBe(403);
    expect((await request(app).delete(`/api/v1/qa/questions/${qid}`).set(auth(sc.parent1))).status).toBe(403);
    // Sibling filter: parent1's other child has no questions.
    const sib = await request(app).get(`/api/v1/qa/questions?studentId=${sc.s4.id}`).set(auth(sc.parent1));
    expect(sib.status).toBe(200);
    expect(sib.body.data).toHaveLength(0);
  });

  it("class feed never leaks private questions", async () => {
    const feed = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s2));
    expect(feed.status).toBe(200);
    expect(feed.body.data).toHaveLength(0);
  });

  it("only the addressed teacher answers; answering + sharing notifies student and class", async () => {
    expect((await request(app).post(`/api/v1/qa/questions/${qid}/answer`).set(auth(sc.classTeacher)).send({ answer: "x" })).status).toBe(403);
    const res = await request(app)
      .post(`/api/v1/qa/questions/${qid}/answer`)
      .set(auth(sc.mathTeacher))
      .send({ answer: "Take LCM 6: 3/6 + 2/6 = 5/6", shareWithClass: true });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ status: "ANSWERED", isSharedWithClass: true });
    expect(res.body.data.answeredAt).toBeTruthy();

    const s1Notes = await notificationsFor(sc.s1.id);
    expect(s1Notes.some((n) => (n.data as any)?.kind === "QA_ANSWERED")).toBe(true);
    const s2Notes = await notificationsFor(sc.s2.id);
    expect(s2Notes.some((n) => (n.data as any)?.kind === "QA_SHARED")).toBe(true);
    const s3Notes = await notificationsFor(sc.s3.id);
    expect(s3Notes.some((n) => (n.data as any)?.kind === "QA_SHARED")).toBe(false);
  });

  it("shared Q&A appears in the class feed anonymously, not in other sections", async () => {
    const feed = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s2));
    expect(feed.body.data.map((q: any) => q.id)).toEqual([qid]);
    expect(feed.body.data[0].student).toBeNull();
    expect(feed.body.data[0].answer).toContain("5/6");
    const own = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s1));
    expect(own.body.data[0]).toMatchObject({ isMine: true });
    expect(own.body.data[0].student.id).toBe(sc.s1.id);
    const sectionB = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s3));
    expect(sectionB.body.data).toHaveLength(0);
    expect((await request(app).get(`/api/v1/qa/questions/${qid}`).set(auth(sc.s2))).status).toBe(200);
  });

  it("teacher / parent / staff feeds are scoped", async () => {
    const t = await request(app).get(`/api/v1/qa/class-feed?classId=${sc.class1.id}&sectionId=${sc.sectionA.id}`).set(auth(sc.classTeacher));
    expect(t.body.data).toHaveLength(1);
    expect((await request(app).get(`/api/v1/qa/class-feed?classId=${sc.class1.id}&sectionId=${sc.sectionB.id}`).set(auth(sc.mathTeacher))).status).toBe(403);
    expect((await request(app).get("/api/v1/qa/class-feed").set(auth(sc.mathTeacher))).status).toBe(400);
    const p = await request(app).get(`/api/v1/qa/class-feed?studentId=${sc.s2.id}`).set(auth(sc.parent2));
    expect(p.body.data).toHaveLength(1);
    expect((await request(app).get(`/api/v1/qa/class-feed?studentId=${sc.s2.id}`).set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/qa/class-feed?classId=${sc.class1.id}`).set(auth(sc.admin))).body.data).toHaveLength(1);
  });

  it("teacher can hide it from the class again", async () => {
    const res = await request(app).put(`/api/v1/qa/questions/${qid}/share`).set(auth(sc.mathTeacher)).send({ shared: false });
    expect(res.body.data.isSharedWithClass).toBe(false);
    const feed = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s2));
    expect(feed.body.data).toHaveLength(0);
  });

  it("cannot share before answering; students may delete only open questions", async () => {
    const q2 = await request(app).post("/api/v1/qa/questions").set(auth(sc.s2)).send({ teacherId: sc.classTeacher.id, content: "What is a noun?" });
    expect((await request(app).put(`/api/v1/qa/questions/${q2.body.data.id}/share`).set(auth(sc.classTeacher)).send({ shared: true })).status).toBe(400);
    expect((await request(app).delete(`/api/v1/qa/questions/${q2.body.data.id}`).set(auth(sc.s1))).status).toBe(403);
    expect((await request(app).delete(`/api/v1/qa/questions/${q2.body.data.id}`).set(auth(sc.s2))).status).toBe(200);
    expect((await request(app).delete(`/api/v1/qa/questions/${qid}`).set(auth(sc.s1))).status).toBe(400);
  });

  it("teacher can close a question; closed questions cannot be answered", async () => {
    const q3 = await request(app).post("/api/v1/qa/questions").set(auth(sc.s5)).send({ teacherId: sc.mathTeacher.id, content: "Duplicate question" });
    const closed = await request(app).put(`/api/v1/qa/questions/${q3.body.data.id}/close`).set(auth(sc.mathTeacher));
    expect(closed.body.data.status).toBe("CLOSED");
    expect((await request(app).post(`/api/v1/qa/questions/${q3.body.data.id}/answer`).set(auth(sc.mathTeacher)).send({ answer: "late" })).status).toBe(400);
  });

  it("student's own list shows only their questions; filters work", async () => {
    const res = await request(app).get("/api/v1/qa/questions?status=ANSWERED").set(auth(sc.s1));
    expect(res.body.data.map((q: any) => q.id)).toEqual([qid]);
    const none = await request(app).get("/api/v1/qa/questions").set(auth(sc.s3));
    expect(none.body.data).toHaveLength(0);
  });
});
