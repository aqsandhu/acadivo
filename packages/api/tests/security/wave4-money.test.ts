/**
 * Wave 4 security review — money paths (billing, student AI plan, canteen wallet, library fines).
 * Double-spend by concurrent confirmation, confirming another person's payment, amount
 * tampering, stale checkouts, bad amounts, refund abuse, PKR precision, mock gateway in production.
 */
import "../setup/env";
import { app, request } from "../helpers";
import { makeSchool, School, FUser, prisma, auth } from "../communication.fixtures";
import { getPlatform, FUser as PUser, auth as pauth } from "../platform.fixtures";
import { setPaymentGateway, getPaymentGateway } from "../../src/modules/fee/payment.gateway";
import { addDays, keyOf, todayDateOnly } from "../../src/modules/academic-common/dates";

const B = "/api/v1/billing";
const C = "/api/v1/canteen";
const L = "/api/v1/library";
const SA = "/api/v1/super-admin";
const post = (u: FUser, url: string, body: object = {}) => request(app).post(url).set(auth(u)).send(body);

let S: School;
let O: School;
let owner: PUser;

beforeAll(async () => {
  await prisma.platformSetting.deleteMany({});
  setPaymentGateway(null);
  S = await makeSchool();
  O = await makeSchool();
  owner = (await getPlatform()).owner;
}, 60000);
afterAll(async () => {
  setPaymentGateway(null);
  await prisma.platformSetting.deleteMany({});
  await prisma.$disconnect();
});

describe("billing: institution plan", () => {
  it("the price comes from the server: a tampered amount / price in the body is ignored", async () => {
    const res = await post(S.principal, `${B}/subscription/checkout`, { tier: "BASIC", amount: 1, priceMonthly: 1, currency: "USD" });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ amount: 2999, currency: "PKR" });
    const row = await prisma.billingPayment.findUniqueOrThrow({ where: { id: res.body.data.paymentId } });
    expect(Number(row.amount)).toBe(2999);
    expect((await post(S.principal, `${B}/subscription/checkout`, { tier: "FREE" })).status).toBe(400);
    expect((await post(S.principal, `${B}/subscription/checkout`, { tier: "ENTERPRISE" })).status).toBe(400);
  });

  it("20 simultaneous confirmations activate the plan exactly once (one month, one subscription row)", async () => {
    const co = await post(S.admin, `${B}/subscription/checkout`, { tier: "STANDARD" });
    const before = await prisma.schoolSubscription.count({ where: { tenantId: S.tenantId } });
    const results = await Promise.all(Array.from({ length: 20 }, () => post(S.admin, `${B}/payments/${co.body.data.paymentId}/confirm`)));
    expect(results.map((r) => r.status).filter((st) => st !== 200)).toEqual([]); // W4-10: no 500s under a burst
    expect(results.filter((r) => r.body.data.alreadyConfirmed === false)).toHaveLength(1);
    expect(await prisma.schoolSubscription.count({ where: { tenantId: S.tenantId } })).toBe(before + 1);
    const tenant = await prisma.tenant.findUniqueOrThrow({ where: { id: S.tenantId } });
    expect(tenant.subscriptionPlan).toBe("STANDARD");
    const days = (tenant.subscriptionExpiry!.getTime() - Date.now()) / 86400000;
    expect(days).toBeGreaterThan(27);
    expect(days).toBeLessThan(32);
  });

  it("only the payer confirms; another school's user cannot even see the payment", async () => {
    const co = await post(S.principal, `${B}/subscription/checkout`, { tier: "BASIC" });
    const id = co.body.data.paymentId;
    const colleague = await post(S.admin, `${B}/payments/${id}/confirm`);
    expect([colleague.status, colleague.body.error.code]).toEqual([403, "NOT_YOUR_PAYMENT"]);
    const foreign = await post(O.principal, `${B}/payments/${id}/confirm`);
    expect(foreign.status).toBe(404);
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id } })).status).toBe("PENDING");
  });

  it("a stale checkout cannot be confirmed later (e.g. at an old price) — W4-5", async () => {
    const co = await post(S.principal, `${B}/subscription/checkout`, { tier: "BASIC" });
    const id = co.body.data.paymentId;
    await prisma.billingPayment.update({ where: { id }, data: { createdAt: new Date(Date.now() - 31 * 60 * 1000) } });
    const res = await post(S.principal, `${B}/payments/${id}/confirm`);
    expect([res.status, res.body.error.code]).toEqual([409, "PAYMENT_EXPIRED"]);
    expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id } })).status).toBe("FAILED");
  });

  it("a production server without a real gateway refuses checkout and mock confirmation (unless ALLOW_MOCK_PAYMENTS)", async () => {
    const co = await post(S.principal, `${B}/subscription/checkout`, { tier: "BASIC" });
    const saved = { env: process.env.NODE_ENV, allow: process.env.ALLOW_MOCK_PAYMENTS };
    try {
      process.env.NODE_ENV = "production";
      delete process.env.ALLOW_MOCK_PAYMENTS;
      setPaymentGateway(null);
      expect(getPaymentGateway()).toBeNull();
      const again = await post(S.principal, `${B}/subscription/checkout`, { tier: "BASIC" });
      expect([again.status, again.body.error.code]).toEqual([501, "GATEWAY_NOT_CONFIGURED"]);
      const confirm = await post(S.principal, `${B}/payments/${co.body.data.paymentId}/confirm`);
      expect(confirm.status).toBe(501);
      const topup = await post(S.parent1, `${C}/wallets/${S.s1.id}/topup-online`, { amount: 500, method: "JAZZCASH" });
      expect(topup.status).toBe(501);
      process.env.ALLOW_MOCK_PAYMENTS = "true";
      setPaymentGateway(null);
      expect(getPaymentGateway()?.isMock).toBe(true);
    } finally {
      process.env.NODE_ENV = saved.env;
      if (saved.allow === undefined) delete process.env.ALLOW_MOCK_PAYMENTS;
      else process.env.ALLOW_MOCK_PAYMENTS = saved.allow;
      setPaymentGateway(null);
    }
  });
});

describe("billing: student AI plan", () => {
  it("a parent pays only for an own, current child; never for another family's child or a child who left", async () => {
    expect((await post(S.parent1, `${B}/student-ai/checkout`, { studentId: S.s2.id })).status).toBe(403);
    expect((await post(S.parent1, `${B}/student-ai/checkout`, { studentId: O.s1.id })).status).toBe(404);
    expect((await post(S.s1, `${B}/student-ai/checkout`, { studentId: S.s2.id })).status).toBe(403);
    await prisma.student.update({ where: { userId: S.s4.id }, data: { status: "GRADUATED" } });
    try {
      const left = await post(S.parent1, `${B}/student-ai/checkout`, { studentId: S.s4.id });
      expect([left.status, left.body.error.code]).toEqual([400, "STUDENT_NOT_ACTIVE"]);
    } finally {
      await prisma.student.update({ where: { userId: S.s4.id }, data: { status: "ACTIVE" } });
    }
  });

  it("concurrent confirmations add one month, not several", async () => {
    const co = await post(S.parent2, `${B}/student-ai/checkout`, { studentId: S.s2.id });
    expect(co.status).toBe(201);
    expect(co.body.data.amount).toBe(199);
    const res = await Promise.all(Array.from({ length: 10 }, () => post(S.parent2, `${B}/payments/${co.body.data.paymentId}/confirm`)));
    expect(res.map((r) => r.status).filter((st) => st !== 200)).toEqual([]);
    expect(res.filter((r) => r.status === 200 && r.body.data.alreadyConfirmed === false)).toHaveLength(1);
    const sub = await prisma.studentAiSubscription.findUniqueOrThrow({ where: { studentId: S.s2.id } });
    const month = sub.periodEnd.getTime() - Date.now();
    expect(month).toBeGreaterThan(27 * 86400000);
    expect(month).toBeLessThan(32 * 86400000);
    // the student cannot confirm a payment their parent started
    const co2 = await post(S.parent2, `${B}/student-ai/checkout`, { studentId: S.s2.id });
    expect((await post(S.s2, `${B}/payments/${co2.body.data.paymentId}/confirm`)).status).toBe(403);
  });
});

describe("canteen wallet", () => {
  beforeAll(async () => {
    await request(app).put(`${C}/settings`).set(auth(S.principal)).send({ openDays: [0, 1, 2, 3, 4, 5, 6], orderCutoff: "23:59", maxAdvanceDays: 7 });
  });

  it("rejects zero, negative, sub-minimum, huge and non-numeric amounts", async () => {
    for (const amount of [0, -100, 10, 50001, 1e12, "500", null]) {
      const res = await post(S.parent1, `${C}/wallets/${S.s1.id}/topup-online`, { amount, method: "JAZZCASH" });
      expect([amount, res.status]).toEqual([amount, 400]);
    }
    for (const amount of [0, -5, 100001]) expect((await post(S.admin, `${C}/wallets/${S.s1.id}/topup`, { amount })).status).toBe(400);
  });

  it("PKR amounts are kept to the paisa (2 decimals), never more", async () => {
    const res = await post(S.parent1, `${C}/wallets/${S.s1.id}/topup-online`, { amount: 100.005, method: "JAZZCASH" });
    expect(res.status).toBe(201);
    const t = await prisma.canteenWalletTxn.findUniqueOrThrow({ where: { id: res.body.data.transactionId } });
    expect(t.amount.toString()).toMatch(/^100(\.0+|\.01)?$/);
  });

  it("15 simultaneous confirmations credit the wallet once", async () => {
    const w0 = Number((await prisma.canteenWallet.findFirst({ where: { tenantId: S.tenantId, studentId: S.s1.id } }))?.balance ?? 0);
    const start = await post(S.parent1, `${C}/wallets/${S.s1.id}/topup-online`, { amount: 700, method: "JAZZCASH" });
    const txn = start.body.data.transactionId;
    const res = await Promise.all(Array.from({ length: 15 }, () => post(S.parent1, `${C}/topups/${txn}/confirm`, { success: true })));
    expect(res.filter((r) => r.status === 200 && r.body.data.alreadyProcessed === false)).toHaveLength(1);
    const w1 = Number((await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s1.id } })).balance);
    expect(w1 - w0).toBe(700);
    expect(await prisma.canteenWalletTxn.count({ where: { id: txn, status: "COMPLETED" } })).toBe(1);
  });

  it("a 'failed' verdict racing a successful one never relabels money already credited — W4-3", async () => {
    const start = await post(S.parent1, `${C}/wallets/${S.s1.id}/topup-online`, { amount: 400, method: "CARD" });
    const txn = start.body.data.transactionId;
    const w0 = Number((await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s1.id } })).balance);
    await Promise.all(Array.from({ length: 10 }, (_v, i) => post(S.parent1, `${C}/topups/${txn}/confirm`, { success: i % 2 === 0 })));
    const t = await prisma.canteenWalletTxn.findUniqueOrThrow({ where: { id: txn } });
    const credited = Number((await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s1.id } })).balance) - w0;
    // Either it completed and was credited once, or it failed and nothing was credited — never a mix.
    expect([t.status, credited]).toEqual(t.status === "COMPLETED" ? ["COMPLETED", 400] : ["FAILED", 0]);
  });

  it("nobody but the payer confirms a top-up; a real-gateway top-up cannot be confirmed through the mock", async () => {
    const start = await post(S.parent1, `${C}/wallets/${S.s1.id}/topup-online`, { amount: 300, method: "JAZZCASH" });
    const txn = start.body.data.transactionId;
    expect((await post(S.s1, `${C}/topups/${txn}/confirm`, { success: true })).status).toBe(403);
    expect((await post(S.parent2, `${C}/topups/${txn}/confirm`, { success: true })).status).toBe(403);
    expect((await post(O.parent1, `${C}/topups/${txn}/confirm`, { success: true })).status).toBe(404);
    await prisma.canteenWalletTxn.update({ where: { id: txn }, data: { gateway: "jazzcash" } });
    const res = await post(S.parent1, `${C}/topups/${txn}/confirm`, { success: true });
    expect([res.status, res.body.error.code]).toEqual([400, "CONFIRM_NOT_ALLOWED"]);
    expect((await prisma.canteenWalletTxn.findUniqueOrThrow({ where: { id: txn } })).status).toBe("PENDING");
  });

  it("a parent cannot top up, order for or read another family's child", async () => {
    expect((await post(S.parent2, `${C}/wallets/${S.s1.id}/topup-online`, { amount: 300, method: "JAZZCASH" })).status).toBe(403);
    expect((await request(app).get(`${C}/wallets/${S.s1.id}`).set(auth(S.parent2))).status).toBe(403);
    expect((await post(S.parent2, `${C}/orders`, { studentId: S.s1.id, items: [{ itemId: "00000000-0000-4000-8000-000000000000", quantity: 1 }] })).status).toBe(403);
    expect((await post(S.s2, `${C}/orders`, { studentId: S.s1.id, items: [{ itemId: "00000000-0000-4000-8000-000000000000", quantity: 1 }] })).status).toBe(403);
  });

  it("parallel orders can never overdraw the wallet; a family cannot cancel once the kitchen started", async () => {
    const item = await post(S.admin, `${C}/items`, { nameEn: "Plate", price: 300, availableDays: [0, 1, 2, 3, 4, 5, 6] });
    expect(item.status).toBe(201);
    const date = keyOf(addDays(todayDateOnly(), 1));
    expect((await request(app).put(`${C}/menu/${date}`).set(auth(S.admin)).send({ itemIds: [item.body.data.id] })).status).toBe(200);
    // s2's wallet: exactly Rs 900
    await post(S.admin, `${C}/wallets/${S.s2.id}/topup`, { amount: 900 });
    const res = await Promise.all(Array.from({ length: 8 }, () => post(S.parent2, `${C}/orders`, { studentId: S.s2.id, forDate: date, items: [{ itemId: item.body.data.id, quantity: 1 }] })));
    expect(res.filter((r) => r.status === 201)).toHaveLength(3);
    const w = await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s2.id } });
    expect(Number(w.balance)).toBe(0);

    const orderId = res.find((r) => r.status === 201)!.body.data.id;
    await request(app).patch(`${C}/orders/${orderId}/status`).set(auth(S.admin)).send({ status: "PREPARING" }).expect(200);
    const cancel = await post(S.parent2, `${C}/orders/${orderId}/cancel`, {});
    expect(cancel.status).toBe(409);
    // repeated cancellation by staff refunds only once
    const two = await Promise.all([post(S.admin, `${C}/orders/${orderId}/cancel`, {}), post(S.admin, `${C}/orders/${orderId}/cancel`, {})]);
    expect(two.filter((r) => r.status === 200)).toHaveLength(1);
    expect(Number((await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s2.id } })).balance)).toBe(300);
    expect(await prisma.canteenWalletTxn.count({ where: { orderId, type: "REFUND" } })).toBe(1);
  });
});

describe("duties: no self-escalation", () => {
  it("a teacher cannot grant themselves (or a colleague) LIBRARIAN or CANTEEN_MANAGER; a duty holder cannot grant either", async () => {
    for (const path of [`${L}/librarians`, `${C}/managers`]) {
      expect((await post(S.otherTeacher, path, { userId: S.otherTeacher.id })).status).toBe(403);
      expect((await post(S.otherTeacher, path, { uniqueId: S.otherTeacher.uniqueId })).status).toBe(403);
    }
    expect((await post(S.principal, `${L}/librarians`, { userId: S.mathTeacher.id })).status).toBe(201);
    expect((await post(S.mathTeacher, `${L}/librarians`, { userId: S.otherTeacher.id })).status).toBe(403);
    expect((await post(S.mathTeacher, `${C}/managers`, { userId: S.mathTeacher.id })).status).toBe(403);
    // another school's people cannot be given a duty here
    expect((await post(S.principal, `${L}/librarians`, { userId: O.mathTeacher.id })).status).toBe(404);
    expect(await prisma.staffModuleGrant.count({ where: { userId: S.otherTeacher.id } })).toBe(0);
  });
});

describe("library fines → fees", () => {
  async function lateLoan(student: FUser) {
    const book = await post(S.admin, `${L}/books`, { title: `Fine book ${Math.random()}`, copies: 1 });
    const copyId = book.body.data.copies[0].id;
    const loan = await post(S.admin, `${L}/loans`, { copyId, borrowerId: student.id });
    expect(loan.status).toBe(201);
    await prisma.libraryLoan.update({ where: { id: loan.body.data.id }, data: { dueDate: addDays(todayDateOnly(), -6), issuedAt: addDays(todayDateOnly(), -20) } });
    const ret = await post(S.admin, `${L}/loans/${loan.body.data.id}/return`, {});
    expect(ret.status).toBe(200);
    expect(ret.body.data.fineStatus).toBe("UNPAID");
    return ret.body.data.id as string;
  }

  it("10 simultaneous 'add to fees' requests create ONE fee record — W4-1", async () => {
    const loanId = await lateLoan(S.s3);
    const res = await Promise.all(Array.from({ length: 10 }, () => post(S.admin, `${L}/loans/${loanId}/fine`, { action: "CHARGE_TO_FEE" })));
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    expect(res.filter((r) => r.status !== 200).every((r) => r.status === 409)).toBe(true);
    const loan = await prisma.libraryLoan.findUniqueOrThrow({ where: { id: loanId } });
    expect(loan.fineStatus).toBe("CHARGED_TO_FEE");
    const records = await prisma.feeRecord.findMany({ where: { tenantId: S.tenantId, studentId: S.s3.id, period: `LIB-${loanId.slice(0, 8).toUpperCase()}` } });
    expect(records).toHaveLength(1);
    expect(loan.feeRecordId).toBe(records[0].id);
    expect(Number(records[0].finalAmount)).toBe(Number(loan.fineAmount));
  });

  it("'paid at the desk' and 'add to fees' at the same time: exactly one wins", async () => {
    const loanId = await lateLoan(S.s5);
    const res = await Promise.all([
      post(S.admin, `${L}/loans/${loanId}/fine`, { action: "PAY" }),
      post(S.principal, `${L}/loans/${loanId}/fine`, { action: "CHARGE_TO_FEE" }),
      post(S.admin, `${L}/loans/${loanId}/fine`, { action: "PAY" }),
      post(S.principal, `${L}/loans/${loanId}/fine`, { action: "CHARGE_TO_FEE" }),
    ]);
    expect(res.filter((r) => r.status === 200)).toHaveLength(1);
    const loan = await prisma.libraryLoan.findUniqueOrThrow({ where: { id: loanId } });
    const records = await prisma.feeRecord.count({ where: { tenantId: S.tenantId, studentId: S.s5.id, period: `LIB-${loanId.slice(0, 8).toUpperCase()}` } });
    expect(records).toBe(loan.fineStatus === "CHARGED_TO_FEE" ? 1 : 0);
  });

  it("a fine cannot be settled twice, nor by another school", async () => {
    const loanId = await lateLoan(S.s1);
    expect((await post(O.admin, `${L}/loans/${loanId}/fine`, { action: "WAIVE" })).status).toBe(404);
    expect((await post(S.admin, `${L}/loans/${loanId}/fine`, { action: "PAY" })).status).toBe(200);
    expect((await post(S.admin, `${L}/loans/${loanId}/fine`, { action: "CHARGE_TO_FEE" })).status).toBe(409);
    expect((await post(S.principal, `${L}/loans/${loanId}/fine`, { action: "WAIVE" })).status).toBe(409);
  });

  it("lost-book charges are bounded and never negative", async () => {
    const book = await post(S.admin, `${L}/books`, { title: "Lost one", copies: 1 });
    const loan = await post(S.admin, `${L}/loans`, { copyId: book.body.data.copies[0].id, borrowerId: S.s2.id });
    for (const charge of [-1, 1_000_001, "abc"]) expect((await post(S.admin, `${L}/loans/${loan.body.data.id}/lost`, { charge })).status).toBe(400);
  });
});

describe("super-admin price settings", () => {
  it("prices cannot be negative or absurd", async () => {
    for (const student of [{ priceMonthly: -1 }, { priceMonthly: 10_000_000 }, { dailySoftLimit: 0 }, { dailySoftLimit: 50, dailyHardCap: 10 }, { dailyHardCap: 10_000_000 }]) {
      expect((await request(app).put(`${SA}/ai/settings`).set(pauth(owner)).send({ student })).status).toBe(400);
    }
  });
});
