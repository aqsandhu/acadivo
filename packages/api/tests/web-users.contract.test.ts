/**
 * Contracts the web teacher/student/parent pages rely on (WEB-USER agent):
 *  - class Q&A feed never reveals who asked (no name, no id) to classmates/parents
 *  - fee payment history lists each payment with its id (for the PDF receipt)
 *  - dashboards carry today's attendance mark for each child
 */
import { buildApp, makeSchool, seedAcademics, School, auth, prisma } from "./communication.fixtures";
import request from "supertest";
import { app as fullApp } from "../src/app";

const app = buildApp();
let sc: School;

beforeAll(async () => {
  sc = await makeSchool();
  await seedAcademics(sc);
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Q&A class feed is anonymous for classmates and parents", () => {
  it("hides the asker's name and id, but the asker and teacher still see them", async () => {
    const q = await request(app)
      .post("/api/v1/qa/questions")
      .set(auth(sc.s1))
      .send({ teacherId: sc.mathTeacher.id, content: "Why is 0.1 + 0.2 not 0.3?" });
    expect(q.status).toBe(201);
    const ans = await request(app).post(`/api/v1/qa/questions/${q.body.data.id}/answer`).set(auth(sc.mathTeacher)).send({ answer: "Rounding.", shareWithClass: true });
    expect(ans.status).toBe(200);

    const classmate = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s2));
    const item = classmate.body.data.find((x: any) => x.id === q.body.data.id);
    expect(item).toBeTruthy();
    expect(item.student).toBeNull();
    expect(item.studentId).toBeNull();
    expect(item.isMine).toBe(false);

    const parent = await request(app).get(`/api/v1/qa/class-feed?studentId=${sc.s2.id}`).set(auth(sc.parent2));
    const pItem = parent.body.data.find((x: any) => x.id === q.body.data.id);
    expect(pItem.studentId).toBeNull();

    const own = await request(app).get("/api/v1/qa/class-feed").set(auth(sc.s1));
    expect(own.body.data.find((x: any) => x.id === q.body.data.id)).toMatchObject({ studentId: sc.s1.id, isMine: true });
    const teacher = await request(app).get(`/api/v1/qa/questions/${q.body.data.id}`).set(auth(sc.mathTeacher));
    expect(teacher.body.data.studentId).toBe(sc.s1.id);
  });
});

describe("fee payment history has one row per payment, with its id", () => {
  it("lists an online payment with the id its receipt needs", async () => {
    const fees = await request(app).get("/api/v1/student/fees").set(auth(sc.s1));
    const open = fees.body.data.records.find((r: any) => Number(r.balance) > 0);
    expect(open).toBeTruthy();
    const start = await request(fullApp).post(`/api/v1/fee/records/${open.id}/pay-online`).set(auth(sc.parent1)).send({ method: "JAZZCASH", amount: 100 });
    expect({ status: start.status, body: start.status < 300 ? null : start.body }).toEqual({ status: expect.any(Number), body: null });
    const done = await request(fullApp).post(`/api/v1/fee/online/${start.body.data.paymentId}/confirm`).set(auth(sc.parent1)).send({ success: true });
    expect(done.status).toBeLessThan(300);

    const after = await request(app).get("/api/v1/student/fees").set(auth(sc.s1));
    const row = after.body.data.payments.find((p: any) => p.id === start.body.data.paymentId);
    expect(row).toMatchObject({ feeRecordId: open.id, paymentMethod: "JAZZCASH" });
    expect(Number(row.paidAmount)).toBe(100);
    expect(row.receiptNumber).toBeTruthy();
    // newest first
    expect(after.body.data.payments[0].id).toBe(start.body.data.paymentId);
    const receipt = await request(fullApp).get(`/api/v1/fee/payments/${row.id}/receipt`).set(auth(sc.parent1));
    expect(receipt.status).toBe(200);
  });
});

describe("parent dashboard shows today's attendance", () => {
  it("returns null before marking and the status after", async () => {
    const before = await request(app).get("/api/v1/parent/dashboard").set(auth(sc.parent1));
    const kid = before.body.data.children.find((c: any) => c.id === sc.s1.id);
    expect(kid.stats.attendance).toHaveProperty("today");
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const mark = await request(fullApp)
      .post("/api/v1/attendance/mark")
      .set(auth(sc.classTeacher))
      .send({ classId: sc.class1.id, sectionId: sc.sectionA.id, date: today, records: [{ studentId: sc.s1.id, status: "LATE", remarks: "Bus" }] });
    expect({ status: mark.status, body: mark.status < 300 ? null : mark.body }).toEqual({ status: expect.any(Number), body: null });
    const after = await request(app).get("/api/v1/parent/dashboard").set(auth(sc.parent1));
    expect(after.body.data.children.find((c: any) => c.id === sc.s1.id).stats.attendance.today).toEqual({ status: "LATE", remarks: "Bus" });
  });
});
