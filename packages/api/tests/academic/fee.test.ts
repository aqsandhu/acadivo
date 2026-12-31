import { buildApp, makeSchool, School, auth, prisma, notificationsFor, pkDaysAgo, addSibling, FUser } from "./fixtures";
import request from "supertest";
import { sendFeeDueReminders, computeStatus, lateFeeFor } from "../../src/modules/fee/fee.service";

const app = buildApp();
let sc: School;
let other: School;
let sib: FUser;
let tuitionId: string;
let transportId: string;
const rec: Record<string, any> = {};

const ahead = (n: number) => pkDaysAgo(-n);

beforeAll(async () => {
  sc = await makeSchool();
  other = await makeSchool();
  sib = await addSibling(sc, "Ali");
});
afterAll(async () => prisma.$disconnect());

describe("Fee structures", () => {
  it("administration sets monthly tuition and annual transport", async () => {
    const t = await request(app)
      .post("/api/v1/fee/structures")
      .set(auth(sc.admin))
      .send({ name: "Tuition Fee", feeType: "TUITION", amount: 5000, frequency: "MONTHLY", dueDay: 10, lateFeePerDay: 20, classId: sc.class1.id, academicYear: sc.academicYear });
    expect(t.status).toBe(201);
    expect(t.body.data.amount).toBe(5000);
    tuitionId = t.body.data.id;
    const tr = await request(app)
      .post("/api/v1/fee/structures")
      .set(auth(sc.principal))
      .send({ name: "Transport Fee", feeType: "TRANSPORT", amount: 12000, frequency: "YEARLY", academicYear: sc.academicYear });
    expect(tr.status).toBe(201);
    transportId = tr.body.data.id;
    expect((await request(app).post("/api/v1/fee/structures").set(auth(sc.admin)).send({ name: "Bad", feeType: "TUITION", amount: -5, frequency: "MONTHLY", academicYear: sc.academicYear })).status).toBe(400);
    expect((await request(app).post("/api/v1/fee/structures").set(auth(sc.classTeacher)).send({ name: "X", feeType: "TUITION", amount: 5, frequency: "MONTHLY", academicYear: sc.academicYear })).status).toBe(403);
    const studentView = await request(app).get("/api/v1/fee/structures").set(auth(sc.s1));
    expect(studentView.status).toBe(200);
    expect(studentView.body.data).toHaveLength(2);
    expect((await request(app).get("/api/v1/fee/structures").set(auth(sc.mathTeacher))).status).toBe(403);
  });
});

describe("Discounts", () => {
  it("scholarship (percentage) for one student and automatic sibling discount", async () => {
    const sch = await request(app)
      .post("/api/v1/fee/discounts")
      .set(auth(sc.admin))
      .send({ studentId: sc.s2.id, feeStructureId: tuitionId, type: "PERCENTAGE", value: 50, category: "SCHOLARSHIP", reason: "Merit scholarship", effectiveDate: pkDaysAgo(30) });
    expect(sch.status).toBe(201);
    expect(sch.body.data).toMatchObject({ type: "PERCENTAGE", value: 50, category: "SCHOLARSHIP" });
    expect((await request(app).post("/api/v1/fee/discounts").set(auth(sc.admin)).send({ studentId: sc.s2.id, type: "PERCENTAGE", value: 150 })).status).toBe(400);

    const sibling = await request(app).post("/api/v1/fee/discounts/sibling").set(auth(sc.admin)).send({ type: "PERCENTAGE", value: 10, feeStructureId: tuitionId, effectiveDate: pkDaysAgo(30) });
    expect(sibling.status).toBe(201);
    expect(sibling.body.data).toMatchObject({ families: 1, eligible: 1, created: 1 });
    const again = await request(app).post("/api/v1/fee/discounts/sibling").set(auth(sc.admin)).send({ type: "PERCENTAGE", value: 10, feeStructureId: tuitionId });
    expect(again.body.data.created).toBe(0);
    const d = await prisma.feeDiscount.findFirst({ where: { tenantId: sc.tenantId, category: "SIBLING" } });
    expect(d!.studentId).toBe(sib.id); // the elder (admitted first) pays full
    const parentView = await request(app).get("/api/v1/fee/discounts").set(auth(sc.parent1));
    expect(parentView.body.data.every((x: any) => [sc.s1.id, sib.id].includes(x.studentId))).toBe(true);
  });
});

describe("Fee records", () => {
  it("generates the month's tuition for the class with discounts applied (idempotent)", async () => {
    const res = await request(app).post("/api/v1/fee/records/generate").set(auth(sc.admin)).send({ feeStructureId: tuitionId, dueDate: ahead(2) });
    expect(res.status).toBe(201);
    expect(res.body.data.created).toBe(4);
    expect(res.body.data.period).toBe(ahead(2).slice(0, 7));
    const by = (id: string) => res.body.data.records.find((r: any) => r.studentId === id);
    expect(by(sc.s1.id)).toMatchObject({ amount: 5000, finalAmount: 5000, balance: 5000, status: "UNPAID" });
    expect(by(sc.s2.id)).toMatchObject({ discountAmount: 2500, finalAmount: 2500 });
    expect(by(sib.id)).toMatchObject({ discountAmount: 500, finalAmount: 4500 });
    for (const [k, u] of [["s1", sc.s1], ["s2", sc.s2], ["s3", sc.s3], ["sib", sib]] as const) rec[k] = by(u.id).id;
    const n = await notificationsFor(sc.parent1.id);
    expect(n.filter((x) => x.type === "FEE_DUE" && x.title.startsWith("Fee issued")).length).toBe(2);
    const again = await request(app).post("/api/v1/fee/records/generate").set(auth(sc.admin)).send({ feeStructureId: tuitionId, dueDate: ahead(2) });
    expect(again.body.data).toMatchObject({ created: 0, skippedExisting: 4 });
  });

  it("office staff find a student's bill by name, ID or roll number", async () => {
    const ids = async (search: string) => (await request(app).get(`/api/v1/fee/records?search=${encodeURIComponent(search)}`).set(auth(sc.admin))).body.data.map((r: any) => r.studentId);
    expect(await ids("sara")).toEqual([sc.s1.id]);
    expect(await ids(sc.s2.uniqueId)).toEqual([sc.s2.id]);
    expect(await ids("nobody-here")).toEqual([]);
  });

  it("parents/students see only their own fees; teachers none", async () => {
    const my = await request(app).get("/api/v1/fee/my").set(auth(sc.parent1));
    expect(my.status).toBe(200);
    expect(my.body.data.children.map((c: any) => c.student.studentId).sort()).toEqual([sc.s1.id, sib.id].sort());
    expect(my.body.data.totals.balance).toBe(9500);
    const list = await request(app).get("/api/v1/fee/records").set(auth(sc.parent1));
    expect(list.body.data).toHaveLength(2);
    expect(list.body.meta.totals.balance).toBe(9500);
    expect((await request(app).get(`/api/v1/fee/records/${rec.s2}`).set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/fee/student/${sc.s2.id}`).set(auth(sc.parent1))).status).toBe(403);
    expect((await request(app).get(`/api/v1/fee/records?studentId=${sc.s2.id}`).set(auth(sc.s1))).status).toBe(403);
    const s3 = await request(app).get("/api/v1/fee/records").set(auth(sc.s3));
    expect(s3.body.data.map((r: any) => r.studentId)).toEqual([sc.s3.id]);
    expect((await request(app).get("/api/v1/fee/records").set(auth(sc.classTeacher))).status).toBe(403);
    expect((await request(app).get(`/api/v1/fee/records/${rec.s1}`).set(auth(other.admin))).status).toBe(404);
    const staff = await request(app).get(`/api/v1/fee/records?classId=${sc.class1.id}`).set(auth(sc.principal));
    expect(staff.body.meta.total).toBe(4);
  });

  it("records a partial counter payment with a receipt; student and parent are notified", async () => {
    const res = await request(app).post(`/api/v1/fee/records/${rec.s1}/payments`).set(auth(sc.admin)).send({ amount: 2000, method: "CASH" });
    expect(res.status).toBe(201);
    // One format for office and online receipts: RCP-<CODE>-<YYMMDD>-<NNNN>, sequential per school per day.
    expect(res.body.data.payment.receiptNumber).toMatch(new RegExp(`^RCP-${sc.code}-\\d{6}-\\d{4}$`));
    expect(res.body.data.record).toMatchObject({ paidAmount: 2000, balance: 3000, status: "PARTIAL" });
    for (const u of [sc.s1, sc.parent1]) {
      const n = await notificationsFor(u.id);
      expect(n.some((x) => x.title === "Fee payment received" && x.body.includes("Rs 2,000"))).toBe(true);
    }
    const over = await request(app).post(`/api/v1/fee/records/${rec.s1}/payments`).set(auth(sc.admin)).send({ amount: 3000.5, method: "CASH" });
    expect(over.status).toBe(400);
    expect(over.body.error.code).toBe("OVERPAYMENT");
    expect((await request(app).post(`/api/v1/fee/records/${rec.s1}/payments`).set(auth(sc.parent1)).send({ amount: 10, method: "CASH" })).status).toBe(403);
    const jazz = await request(app).post(`/api/v1/fee/records/${rec.s1}/payments`).set(auth(sc.admin)).send({ amount: 1000, method: "jazzcash", transactionId: "JC123" });
    expect(jazz.status).toBe(201);
    expect(jazz.body.data.payment.methodLabel).toBe("JazzCash");
    const seq = (n: string) => Number(n.split("-").pop());
    const day = (n: string) => n.split("-")[2];
    expect(day(jazz.body.data.payment.receiptNumber)).toBe(day(res.body.data.payment.receiptNumber));
    expect(seq(jazz.body.data.payment.receiptNumber)).toBe(seq(res.body.data.payment.receiptNumber) + 1);

    // receipt visible to parent and student, as data and PDF
    const pid = res.body.data.payment.id;
    const receipt = await request(app).get(`/api/v1/fee/payments/${pid}/receipt`).set(auth(sc.parent1));
    expect(receipt.status).toBe(200);
    expect(receipt.body.data).toMatchObject({ amount: 2000, feeName: "Tuition Fee", method: "Cash" });
    const pdf = await request(app).get(`/api/v1/fee/payments/${pid}/receipt.pdf`).set(auth(sc.s1));
    expect(pdf.status).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect((await request(app).get(`/api/v1/fee/payments/${pid}/receipt`).set(auth(sc.parent3))).status).toBe(403);
    const page = await request(app).get("/api/v1/fee/my").set(auth(sc.s1));
    expect(page.body.data.payments).toHaveLength(2);
    expect(page.body.data.totals).toMatchObject({ paid: 3000, balance: 2000 });
  });

  it("instalments: split the balance, pay across instalments, due date follows the next open one", async () => {
    const bad = await request(app)
      .post(`/api/v1/fee/records/${rec.s3}/installments`)
      .set(auth(sc.admin))
      .send({ installments: [{ amount: 1000, dueDate: ahead(5) }, { amount: 1000, dueDate: ahead(35) }] });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INSTALLMENT_SUM_MISMATCH");
    const plan = await request(app).post(`/api/v1/fee/records/${rec.s3}/installments`).set(auth(sc.admin)).send({ count: 3, firstDueDate: ahead(5), intervalMonths: 1 });
    expect(plan.status).toBe(201);
    expect(plan.body.data.map((i: any) => i.amount)).toEqual([1666, 1666, 1668]);
    const list = await request(app).get(`/api/v1/fee/records/${rec.s3}/installments`).set(auth(sc.parent3));
    expect(list.status).toBe(200);
    expect(list.body.data).toHaveLength(3);

    const pay = await request(app).post(`/api/v1/fee/records/${rec.s3}/payments`).set(auth(sc.admin)).send({ amount: 2000, method: "BANK_TRANSFER" });
    expect(pay.status).toBe(201);
    const inst = await prisma.installment.findMany({ where: { feeRecordId: rec.s3 }, orderBy: { dueDate: "asc" } });
    expect(inst.map((i) => [Number(i.paidAmount), i.status])).toEqual([[1666, "PAID"], [334, "PARTIAL"], [0, "UNPAID"]]);
    const r = await prisma.feeRecord.findUnique({ where: { id: rec.s3 } });
    expect(r!.dueDate.toISOString().slice(0, 10)).toBe(inst[1].dueDate.toISOString().slice(0, 10));
    expect(r!.status).toBe("PARTIAL");
    const replace = await request(app).post(`/api/v1/fee/records/${rec.s3}/installments`).set(auth(sc.admin)).send({ count: 2 });
    expect(replace.status).toBe(409);
  });

  it("online payment through the mock gateway (EasyPaisa)", async () => {
    const init = await request(app).post(`/api/v1/fee/records/${rec.s3}/pay-online`).set(auth(sc.parent3)).send({ method: "EASYPAISA" });
    expect(init.status).toBe(201);
    expect(init.body.data).toMatchObject({ gateway: "mock", isTestMode: true, amount: 3000 });
    expect(init.body.data.checkoutUrl).toContain("/payments/mock/");
    // The test checkout screen shows what is being paid for and how much.
    const q = new URL(init.body.data.checkoutUrl).searchParams;
    expect(q.get("amount")).toBe("3000");
    expect(q.get("kind")).toBe("fee");
    expect(q.get("item")).toBeTruthy();
    const pid = init.body.data.paymentId;
    expect((await request(app).post(`/api/v1/fee/online/${pid}/confirm`).set(auth(sc.s3)).send({ success: true })).status).toBe(403);
    expect((await request(app).post(`/api/v1/fee/records/${rec.s1}/pay-online`).set(auth(sc.parent3)).send({ method: "JAZZCASH" })).status).toBe(403);
    expect((await request(app).post(`/api/v1/fee/records/${rec.s3}/pay-online`).set(auth(sc.admin)).send({ method: "JAZZCASH" })).status).toBe(403);
    const done = await request(app).post(`/api/v1/fee/online/${pid}/confirm`).set(auth(sc.parent3)).send({ success: true });
    expect(done.status).toBe(200);
    expect(done.body.data.payment).toMatchObject({ status: "COMPLETED", method: "EASYPAYSA", methodLabel: "EasyPaisa" });
    expect(done.body.data.record).toMatchObject({ balance: 0, status: "PAID" });
    const twice = await request(app).post(`/api/v1/fee/online/${pid}/confirm`).set(auth(sc.parent3)).send({ success: true });
    expect(twice.body.data.alreadyProcessed).toBe(true);
    const inst = await prisma.installment.findMany({ where: { feeRecordId: rec.s3 } });
    expect(inst.every((i) => i.status === "PAID")).toBe(true);

    const fail = await request(app).post(`/api/v1/fee/records/${rec.s2}/pay-online`).set(auth(sc.s2)).send({ method: "JAZZCASH", amount: 100 });
    const failed = await request(app).post(`/api/v1/fee/online/${fail.body.data.paymentId}/confirm`).set(auth(sc.s2)).send({ success: false });
    expect(failed.body.data.payment.status).toBe("FAILED");
    expect((await prisma.feeRecord.findUnique({ where: { id: rec.s2 } }))!.status).toBe("UNPAID");
  });

  it("adjust, waive and delete rules", async () => {
    const fine = await request(app).put(`/api/v1/fee/records/${rec.s2}`).set(auth(sc.admin)).send({ fineAmount: 200, fineReason: "Late" });
    expect(fine.status).toBe(200);
    expect(fine.body.data).toMatchObject({ finalAmount: 2700, balance: 2700 });
    const tooMuch = await request(app).put(`/api/v1/fee/records/${rec.s1}`).set(auth(sc.admin)).send({ discountAmount: 4000 });
    expect(tooMuch.status).toBe(400);
    const waive = await request(app).post(`/api/v1/fee/records/${rec.sib}/waive`).set(auth(sc.principal)).send({ reason: "Flood relief" });
    expect(waive.status).toBe(200);
    expect(waive.body.data).toMatchObject({ status: "WAIVED", balance: 0 });
    expect((await request(app).delete(`/api/v1/fee/records/${rec.s1}`).set(auth(sc.admin))).status).toBe(409);
  });
});

describe("Overdue, defaulters, reminders, summary", () => {
  it("overdue fees show in the defaulters list with parent contacts", async () => {
    const created = await request(app).post("/api/v1/fee/records").set(auth(sc.admin)).send({ studentId: sc.s2.id, feeStructureId: transportId, dueDate: pkDaysAgo(10) });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe("OVERDUE");
    expect(created.body.data.isOverdue).toBe(true);
    const dup = await request(app).post("/api/v1/fee/records").set(auth(sc.admin)).send({ studentId: sc.s2.id, feeStructureId: transportId, dueDate: pkDaysAgo(10) });
    expect(dup.status).toBe(409);

    const res = await request(app).get("/api/v1/fee/defaulters").set(auth(sc.principal));
    expect(res.status).toBe(200);
    expect(res.body.data.map((d: any) => d.studentId)).toEqual([sc.s2.id]);
    expect(res.body.data[0]).toMatchObject({ amountDue: 12000, records: 1, daysOverdue: 10 });
    expect(res.body.meta.totalOutstanding).toBe(12000);
    const filtered = await request(app).get(`/api/v1/fee/defaulters?sectionId=${sc.sectionB.id}`).set(auth(sc.admin));
    expect(filtered.body.data).toHaveLength(0);
    const big = await request(app).get("/api/v1/fee/defaulters?minAmount=20000").set(auth(sc.admin));
    expect(big.body.data).toHaveLength(0);
    expect((await request(app).get("/api/v1/fee/defaulters").set(auth(sc.classTeacher))).status).toBe(403);
    expect((await request(app).get("/api/v1/fee/defaulters").set(auth(sc.parent1))).status).toBe(403);
  });

  it("due-date reminders go to student + parents once per day (overdue weekly)", async () => {
    const r1 = await sendFeeDueReminders(sc.tenantId);
    // s1 tuition (due in 2 days, partial), s2 tuition (due in 2 days), s2 transport (overdue)
    expect(r1).toMatchObject({ records: 3, reminded: 2 });
    const n = await notificationsFor(sc.parent1.id);
    expect(n.some((x) => x.title === "Fee reminder" && x.body.includes("Rs 2,000"))).toBe(true);
    const s2n = await notificationsFor(sc.s2.id);
    expect(s2n.some((x) => x.title === "Fee overdue")).toBe(true);
    const r2 = await sendFeeDueReminders(sc.tenantId);
    expect(r2.records).toBe(0);
    const manual = await request(app).post(`/api/v1/fee/records/${rec.s1}/remind`).set(auth(sc.admin)).send({});
    expect(manual.status).toBe(200);
    expect(manual.body.data.notified).toBe(2);
    const viaApi = await request(app).post("/api/v1/fee/reminders/send").set(auth(sc.admin)).send({});
    expect(viaApi.status).toBe(200);
  });

  it("collection summary for the principal", async () => {
    const res = await request(app).get("/api/v1/fee/summary").set(auth(sc.principal));
    expect(res.status).toBe(200);
    // billed: s1 5000 + s2 2700 + s3 5000 + sib (waived → 0 payable) + transport 12000
    expect(res.body.data.billed).toBe(24700);
    expect(res.body.data.collected).toBe(8000);
    expect(res.body.data.outstanding).toBe(16700);
    expect(res.body.data.overdue).toBe(12000);
    expect(res.body.data.byMethod).toMatchObject({ Cash: 2000, JazzCash: 1000, "Bank transfer": 2000, EasyPaisa: 3000 });
    expect(res.body.data.defaulters).toBe(1);
  });

  it("status maths", () => {
    const future = new Date(Date.now() + 5 * 86400000);
    const past = new Date(Date.now() - 5 * 86400000);
    expect(computeStatus(100, 100, past)).toBe("PAID");
    expect(computeStatus(100, 40, future)).toBe("PARTIAL");
    expect(computeStatus(100, 40, past)).toBe("OVERDUE");
    expect(computeStatus(100, 0, future)).toBe("UNPAID");
    expect(computeStatus(100, 0, past, "WAIVED")).toBe("WAIVED");
  });
});

// Faults met while using the fee screens (31 Dec 2026 feature test).
describe("Fee screens: faults found by hand", () => {
  let s: School;
  let headId: string;
  const post = (path: string, body: object, as?: FUser) => request(app).post(`/api/v1/fee${path}`).set(auth(as ?? s.admin)).send(body);

  beforeAll(async () => {
    s = await makeSchool();
    const h = await post("/structures", { name: "Monthly Tuition", feeType: "TUITION", amount: 3000, frequency: "MONTHLY", lateFeePerDay: 50, classId: s.class1.id, academicYear: s.academicYear });
    expect(h.status).toBe(201);
    headId = h.body.data.id;
  });

  it("a second fee head with the same name, class and year is refused", async () => {
    const twin = await post("/structures", { name: "monthly tuition", feeType: "TUITION", amount: 10, frequency: "MONTHLY", classId: s.class1.id, academicYear: s.academicYear });
    expect(twin.status).toBe(409);
    expect(twin.body.error.code).toBe("FEE_STRUCTURE_EXISTS");
  });

  it("the period must be written the one way its fee head allows (no second bill for the same month)", async () => {
    const bad = await post("/records/generate", { feeStructureId: headId, dueDate: ahead(5), period: "garbage period!!" });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe("INVALID_PERIOD");
  });

  it("a discount given today is taken off a bill made today for an earlier due date; the late fee is added per day and capped", async () => {
    const d = await post("/discounts", { studentId: s.s1.id, type: "FIXED", value: 500, category: "NEED_BASED" });
    expect(d.status).toBe(201);
    const g = await post("/records/generate", { feeStructureId: headId, dueDate: pkDaysAgo(10), notify: false });
    expect(g.status).toBe(201);
    const mine = g.body.data.records.find((r: any) => r.studentId === s.s1.id);
    expect(mine).toMatchObject({ amount: 3000, discountAmount: 500, finalAmount: 2500 });

    // Listing the bills (what the office screen does) brings the late fee up to date: 10 days x Rs 50.
    const list = await request(app).get("/api/v1/fee/records").set(auth(s.admin));
    const r1 = list.body.data.find((r: any) => r.id === mine.id);
    expect(r1).toMatchObject({ fineAmount: 500, finalAmount: 3000, balance: 3000, status: "OVERDUE" });
    const other2 = list.body.data.find((r: any) => r.studentId === s.s2.id && r.feeStructure.id === headId);
    expect(other2).toMatchObject({ fineAmount: 500, finalAmount: 3500, balance: 3500 });
    // Asking again the same day changes nothing.
    const again = (await request(app).get("/api/v1/fee/records").set(auth(s.admin))).body.data.find((r: any) => r.id === mine.id);
    expect(again.finalAmount).toBe(3000);

    // Paid in full: the fine stops growing.
    const pay = await post(`/records/${mine.id}/payments`, { amount: 3000, method: "CASH" });
    expect(pay.status).toBe(201);
    expect(pay.body.data.record).toMatchObject({ balance: 0, status: "PAID" });
  });

  it("late fee maths: nothing before the due date, never more than the fee", () => {
    const due = new Date("2026-11-10T00:00:00Z");
    expect(lateFeeFor(3000, 50, due, new Date("2026-11-10T00:00:00Z"))).toEqual({ days: 0, fine: 0 });
    expect(lateFeeFor(3000, 50, due, new Date("2026-11-13T00:00:00Z"))).toEqual({ days: 3, fine: 150 });
    expect(lateFeeFor(3000, 50, due, new Date("2027-11-10T00:00:00Z")).fine).toBe(3000);
    expect(lateFeeFor(3000, 0, due, new Date("2026-12-31T00:00:00Z")).fine).toBe(0);
  });

  it("'Remind everyone' by hand reaches every late family with the office's own words", async () => {
    const before = (await notificationsFor(s.parent3.id)).length;
    const res = await post("/reminders/send", { everyone: true, message: "Please pay before Monday." });
    expect(res.status).toBe(200);
    expect(res.body.data.reminded).toBeGreaterThanOrEqual(1);
    const after = await notificationsFor(s.parent3.id);
    expect(after.length).toBe(before + 1);
    expect(after.some((n) => n.body === "Please pay before Monday.")).toBe(true);
  });

  it("a fee head that already has bills is not deleted without a clear second yes", async () => {
    const no = await request(app).delete(`/api/v1/fee/structures/${headId}`).set(auth(s.admin));
    expect(no.status).toBe(409);
    expect(no.body.error).toMatchObject({ code: "FEE_STRUCTURE_IN_USE" });
    const yes = await request(app).delete(`/api/v1/fee/structures/${headId}?force=true`).set(auth(s.admin));
    expect(yes.status).toBe(200);
    // The bills stay.
    expect(await prisma.feeRecord.count({ where: { tenantId: s.tenantId, feeStructureId: headId } })).toBeGreaterThan(0);
  });
});
