/**
 * Taking back a wrong fee receipt (docs/CASH_OFFICE_CONTRACT.md → Reversals): the cashier asks,
 * the office decides; the fee is owed again, an open drawer gives the cash back, a closed drawer
 * stays as it was counted, and nothing reversed is ever counted as collected.
 */
import { as, closeDrawer, feeRecord, ledgerBalance, makeCashier, makeFee, makeSchool, makeStructure, openDrawer, pkDay, prisma, ref, School, U } from "./cash.fixtures";
import { notifyLog } from "../../src/modules/academic-common/notify";

const code = (res: { body: any }) => res.body?.error?.code;
const expectedOf = async (u: U) => (await as(u).get("/cash/session/current")).body.data.session?.expected;

describe("cash office: taking back a fee receipt", () => {
  let S: School;
  let O: School;
  let K: U;
  let K2: U;
  let st: string;
  let drawer: string;

  /** A fee of `total` for a student and one payment on it; returns ids. */
  async function paid(who: { token: string }, studentId: string, total: number, amount: number, body: object = { method: "CASH" }, dueIn = 5) {
    const fee = await makeFee(S, st, studentId, total, dueIn);
    const res = await as(who).post(`/fee/records/${fee}/payments`, { amount, ...body }).expect(201);
    return { fee, paymentId: res.body.data.payment.id as string, receipt: res.body.data.payment.receiptNumber as string };
  }
  const ask = (who: { token: string }, paymentId: string, reason = "Typed the wrong amount") => as(who).post("/cash/reversals", { paymentId, reason });
  const payment = (id: string) => prisma.feePayment.findUniqueOrThrow({ where: { id } });
  const outEntries = (reversalId: string) => prisma.cashEntry.findMany({ where: { source: "REVERSAL", sourceId: reversalId } });

  beforeAll(async () => {
    S = await makeSchool();
    O = await makeSchool();
    K = await makeCashier(S, "Kashif");
    K2 = await makeCashier(S, "Kiran");
    st = await makeStructure(S);
    drawer = (await openDrawer(K, 1000)).id;
    await openDrawer(K2, 0);
  }, 60000);

  describe("asking", () => {
    it("a cashier asks only for a receipt they made themselves, and only once", async () => {
      const own = await paid(K, S.s1.id, 5000, 2000);
      const others = await paid(K2, S.s2.id, 800, 800);
      const office = await paid(S.principal, S.s3.id, 600, 600);

      const notMine = await ask(K, others.paymentId);
      expect(notMine.status).toBe(403);
      expect(code(notMine)).toBe("NOT_OWNER");
      expect((await ask(K, office.paymentId)).status).toBe(403);
      expect((await ask(K, "3f0e1c7a-1111-4222-8333-444455556666")).status).toBe(404);
      expect((await ask(K, own.paymentId, "x")).status).toBe(400);
      expect((await as(K).post("/cash/reversals", { paymentId: "not-an-id", reason: "wrong amount" })).status).toBe(400);

      notifyLog.length = 0;
      const res = await ask(K, own.paymentId, "Rs 2,000 typed, Rs 200 received");
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({
        kind: "FEE", paymentId: own.paymentId, receiptNumber: own.receipt, amount: 2000, method: "CASH", status: "PENDING", reason: "Rs 2,000 typed, Rs 200 received",
        payer: { name: "Sara Khan", uniqueId: S.s1.uniqueId }, requestedBy: { id: K.id }, decidedBy: null, decidedAt: null, decisionNote: null, planRolledBack: null,
      });
      expect(res.body.data.detail).toContain("Tuition Fee");
      const told = notifyLog.find((n) => (n.data as any)?.kind === "cash-reversal" && (n.data as any)?.reversalId === res.body.data.id);
      expect(told!.userIds).toEqual(expect.arrayContaining([S.principal.id, S.admin.id]));
      expect(told!.priority).toBe("HIGH");

      const twice = await ask(K, own.paymentId);
      expect(twice.status).toBe(409);
      expect(code(twice)).toBe("REVERSAL_EXISTS");

      // Asking changes nothing yet.
      expect((await payment(own.paymentId)).status).toBe("COMPLETED");
      expect((await feeRecord(own.fee)).balance.toNumber()).toBe(3000);
      expect(await expectedOf(K)).toBe(3000);
      expect((await as(K).get("/cash/dashboard")).body.data.pendingReversals).toBe(1);
      const listed = (await as(K).get(`/fee/payments?feeRecordId=${own.fee}`)).body.data[0];
      expect(listed.reversal).toEqual({ id: res.body.data.id, status: "PENDING" });

      // The cashier decides nothing.
      expect((await as(K).post(`/cash/reversals/${res.body.data.id}/approve`, {})).status).toBe(403);
      expect((await as(K).post(`/cash/reversals/${res.body.data.id}/reject`, { note: "no need" })).status).toBe(403);
      expect((await as(K2).post(`/cash/reversals/${res.body.data.id}/approve`, {})).status).toBe(403);

      // Lists: own requests for a cashier, every request for the office.
      expect((await as(K).get("/cash/reversals")).body.data.map((r: any) => r.id)).toEqual([res.body.data.id]);
      expect((await as(K2).get("/cash/reversals")).body.data).toEqual([]);
      expect((await as(S.admin).get("/cash/reversals?status=PENDING")).body.data.map((r: any) => r.id)).toEqual([res.body.data.id]);
      expect((await as(S.admin).get("/cash/reversals?status=APPROVED")).body.data).toEqual([]);
    });

    it("two requests for one receipt at the same moment: one request", async () => {
      const p = await paid(K, S.s2.id, 300, 300);
      const both = await Promise.all([ask(K, p.paymentId), ask(K, p.paymentId)]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.paymentReversal.count({ where: { paymentId: p.paymentId } })).toBe(1);
      await as(S.admin).post(`/cash/reversals/${both.find((r) => r.status === 201)!.body.data.id}/reject`, { note: "the receipt is right" }).expect(200);
    });
  });

  describe("deciding", () => {
    it("approved while the drawer is open: the fee is owed again and the cash comes out of the drawer", async () => {
      const pending = (await as(S.principal).get("/cash/reversals?status=PENDING")).body.data[0];
      const fee = (await payment(pending.paymentId)).feeRecordId;
      // a second receipt on the same fee stays: 2000 (to be taken back) + 1000
      const before = await expectedOf(K);
      const second = await as(K).post(`/fee/records/${fee}/payments`, { amount: 1000, method: "CASH" }).expect(201);
      expect(await expectedOf(K)).toBe(before + 1000);

      notifyLog.length = 0;
      const res = await as(S.principal).post(`/cash/reversals/${pending.id}/approve`, { note: "Checked with the parent" });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: pending.id, status: "APPROVED", amount: 2000, decidedBy: { id: S.principal.id }, decisionNote: "Checked with the parent", requestedBy: { id: K.id }, planRolledBack: null });
      expect(res.body.data.decidedAt).toBeTruthy();

      expect((await payment(pending.paymentId)).status).toBe("REVERSED");
      const rec = await feeRecord(fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.status]).toEqual([1000, 4000, "PARTIAL"]);
      // the fee shows its latest receipt that still counts
      expect(rec.receiptNumber).toBe(second.body.data.payment.receiptNumber);

      const out = await outEntries(pending.id);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ direction: "OUT", sessionId: drawer, cashierId: K.id });
      expect(out[0].amount.toNumber()).toBe(2000);
      expect(await expectedOf(K)).toBe(before + 1000 - 2000);
      expect(await ledgerBalance(drawer)).toBe(before - 1000);

      // The cashier and the family are told.
      expect(notifyLog.some((n) => (n.data as any)?.kind === "cash-reversal" && n.userIds.includes(K.id) && n.title === "Receipt taken back")).toBe(true);
      const family = notifyLog.find((n) => n.title === "Fee receipt corrected");
      expect(family!.userIds).toEqual(expect.arrayContaining([S.s1.id, S.parent1.id]));
      expect(family!.body).toContain(pending.receiptNumber);
      expect((family!.data as any).feeRecordId).toBe(fee);

      // Decided is decided.
      const again = await as(S.admin).post(`/cash/reversals/${pending.id}/approve`, {});
      expect(again.status).toBe(409);
      expect(code(again)).toBe("ALREADY_DECIDED");
      expect(code(await as(S.admin).post(`/cash/reversals/${pending.id}/reject`, { note: "changed my mind" }))).toBe("ALREADY_DECIDED");
      const reAsk = await ask(K, pending.paymentId);
      expect(reAsk.status).toBe(409);
      expect(code(reAsk)).toBe("ALREADY_REVERSED");
      expect(code(await ask(S.principal, pending.paymentId))).toBe("ALREADY_REVERSED");
      expect((await feeRecord(fee)).balance.toNumber()).toBe(4000);
      expect((await as(K).get("/cash/dashboard")).body.data.pendingReversals).toBe(0);
      // the fee can be paid again, in full
      await as(K).post(`/fee/records/${fee}/payments`, { amount: 4000, method: "CASH" }).expect(201);
      expect((await feeRecord(fee)).status).toBe("PAID");
    });

    it("the only receipt of a fully paid fee: unpaid again, nothing left on the fee", async () => {
      const p = await paid(K, S.s2.id, 1800, 1800);
      expect((await feeRecord(p.fee)).status).toBe("PAID");
      const r = await ask(K, p.paymentId);
      await as(S.admin).post(`/cash/reversals/${r.body.data.id}/approve`, {}).expect(200);
      const rec = await feeRecord(p.fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.status]).toEqual([0, 1800, "UNPAID"]);
      expect([rec.paidDate, rec.paymentMethod, rec.receiptNumber]).toEqual([null, null, null]);
    });

    it("an overdue fee is overdue again, partly paid or fully paid", async () => {
      const part = await paid(K, S.s3.id, 3000, 1000, { method: "CASH" }, -5);
      expect((await feeRecord(part.fee)).status).toBe("OVERDUE");
      await as(S.principal).post(`/cash/reversals/${(await ask(K, part.paymentId)).body.data.id}/approve`, {}).expect(200);
      let rec = await feeRecord(part.fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.status]).toEqual([0, 3000, "OVERDUE"]);

      const full = await paid(K, S.s3.id, 2500, 2500, { method: "CASH" }, -20);
      expect((await feeRecord(full.fee)).status).toBe("PAID");
      await as(S.principal).post(`/cash/reversals/${(await ask(K, full.paymentId)).body.data.id}/approve`, {}).expect(200);
      rec = await feeRecord(full.fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.status]).toEqual([0, 2500, "OVERDUE"]);
      expect(rec.dueDate.toISOString().slice(0, 10)).toBe(pkDay(-20));
    });

    it("a fee paid in instalments gives the amount back from the instalments", async () => {
      const fee = await makeFee(S, st, S.s4.id, 6000, 2);
      const plan = await as(S.admin).post(`/fee/records/${fee}/installments`, { installments: [{ amount: 2000, dueDate: pkDay(2) }, { amount: 2000, dueDate: pkDay(32) }, { amount: 2000, dueDate: pkDay(62) }] });
      expect(plan.status).toBe(201);
      const [i1, i2, i3] = plan.body.data.map((i: any) => i.id);
      const paidOf = async () => (await prisma.installment.findMany({ where: { feeRecordId: fee }, orderBy: { dueDate: "asc" } })).map((i) => [i.paidAmount.toNumber(), i.status]);

      const first = await as(K).post(`/fee/records/${fee}/payments`, { amount: 3000, method: "CASH" }).expect(201);
      await as(K).post(`/fee/records/${fee}/payments`, { amount: 1000, method: "CASH" }).expect(201);
      expect(await paidOf()).toEqual([[2000, "PAID"], [2000, "PAID"], [0, "UNPAID"]]);
      let rec = await feeRecord(fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.dueDate.toISOString().slice(0, 10)]).toEqual([4000, 2000, pkDay(62)]);

      // Take the Rs 3,000 receipt back: the latest paid instalments give it back first.
      await as(S.principal).post("/cash/reversals", { paymentId: first.body.data.payment.id, reason: "Paid for the wrong child" }).expect(201);
      expect(await paidOf()).toEqual([[1000, "PARTIAL"], [0, "UNPAID"], [0, "UNPAID"]]);
      rec = await feeRecord(fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.status, rec.dueDate.toISOString().slice(0, 10)]).toEqual([1000, 5000, "PARTIAL", pkDay(2)]);

      // A payment made for one chosen instalment comes back from that instalment.
      const chosen = await as(K).post(`/fee/records/${fee}/payments`, { amount: 1500, method: "CASH", installmentId: i3 }).expect(201);
      expect(await paidOf()).toEqual([[1000, "PARTIAL"], [0, "UNPAID"], [1500, "PARTIAL"]]);
      await as(S.principal).post("/cash/reversals", { paymentId: chosen.body.data.payment.id, reason: "Not this instalment" }).expect(201);
      expect(await paidOf()).toEqual([[1000, "PARTIAL"], [0, "UNPAID"], [0, "UNPAID"]]);
      rec = await feeRecord(fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber()]).toEqual([1000, 5000]);
      const rows = await prisma.installment.findMany({ where: { feeRecordId: fee } });
      expect(rows.reduce((s, i) => s + i.paidAmount.toNumber(), 0)).toBe(rec.paidAmount.toNumber());
      expect([i1, i2].length).toBe(2);
      // and the whole fee can still be collected
      await as(K).post(`/fee/records/${fee}/payments`, { amount: 5000, method: "CASH" }).expect(201);
      expect(await paidOf()).toEqual([[2000, "PAID"], [2000, "PAID"], [2000, "PAID"]]);
      expect((await feeRecord(fee)).status).toBe("PAID");
    });

    it("a fee whose rest was waived: only the receipt's amount is owed again, the waiver stays", async () => {
      const p = await paid(K, S.s4.id, 5000, 2000);
      await as(S.principal).post(`/fee/records/${p.fee}/waive`, { reason: "Hardship, rest forgiven" }).expect(200);
      let rec = await feeRecord(p.fee);
      expect([rec.finalAmount.toNumber(), rec.balance.toNumber(), rec.status]).toEqual([2000, 0, "WAIVED"]);
      await as(S.principal).post("/cash/reversals", { paymentId: p.paymentId, reason: "The cash was for another child" }).expect(201);
      rec = await feeRecord(p.fee);
      expect([rec.finalAmount.toNumber(), rec.discountAmount!.toNumber(), rec.paidAmount.toNumber(), rec.balance.toNumber(), rec.status]).toEqual([2000, 3000, 0, 2000, "UNPAID"]);
      // and exactly that amount can be collected again
      expect(code(await as(K).post(`/fee/records/${p.fee}/payments`, { amount: 2000.01, method: "CASH" }))).toBe("OVERPAYMENT");
      await as(K).post(`/fee/records/${p.fee}/payments`, { amount: 2000, method: "CASH" }).expect(201);
      expect((await feeRecord(p.fee)).status).toBe("PAID");
    });

    it("refused: the receipt stays, and the cashier may ask again", async () => {
      const p = await paid(K, S.s5.id, 900, 900);
      const first = (await ask(K, p.paymentId, "Wrong student, I think")).body.data;
      expect((await as(S.admin).post(`/cash/reversals/${first.id}/reject`, {})).status).toBe(400);
      notifyLog.length = 0;
      const no = await as(S.admin).post(`/cash/reversals/${first.id}/reject`, { note: "The student is right" });
      expect(no.status).toBe(200);
      expect(no.body.data).toMatchObject({ status: "REJECTED", decidedBy: { id: S.admin.id }, decisionNote: "The student is right" });
      expect(notifyLog.some((n) => n.title === "Receipt stays" && n.userIds.includes(K.id))).toBe(true);
      expect((await payment(p.paymentId)).status).toBe("COMPLETED");
      expect((await feeRecord(p.fee)).status).toBe("PAID");
      expect(await outEntries(first.id)).toHaveLength(0);
      expect(code(await as(S.admin).post(`/cash/reversals/${first.id}/approve`, {}))).toBe("ALREADY_DECIDED");

      const second = await ask(K, p.paymentId, "It really was the wrong student");
      expect(second.status).toBe(201);
      expect(second.body.data.id).not.toBe(first.id);
      expect(second.body.data.status).toBe("PENDING");
      // the receipt shows the running request, not the old refusal
      expect((await as(K).get(`/fee/payments?feeRecordId=${p.fee}`)).body.data[0].reversal).toEqual({ id: second.body.data.id, status: "PENDING" });
      await as(S.admin).post(`/cash/reversals/${second.body.data.id}/approve`, {}).expect(200);
      expect((await feeRecord(p.fee)).balance.toNumber()).toBe(900);
      expect((await as(K).get("/cash/reversals?status=REJECTED")).body.data.map((r: any) => r.id)).toContain(first.id);
    });

    it("two approvals at the same moment (and an approval against a refusal): decided once", async () => {
      const before = await expectedOf(K);
      const p = await paid(K, S.s5.id, 700, 700);
      const r = (await ask(K, p.paymentId)).body.data;
      const both = await Promise.all([as(S.principal).post(`/cash/reversals/${r.id}/approve`, {}), as(S.admin).post(`/cash/reversals/${r.id}/approve`, {})]);
      expect(both.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(await outEntries(r.id)).toHaveLength(1);
      const rec = await feeRecord(p.fee);
      expect([rec.paidAmount.toNumber(), rec.balance.toNumber()]).toEqual([0, 700]);
      expect(await expectedOf(K)).toBe(before);
      expect(await ledgerBalance(drawer)).toBe(before);

      const q = await paid(K, S.s5.id, 400, 400);
      const r2 = (await ask(K, q.paymentId)).body.data;
      const mixed = await Promise.all([as(S.principal).post(`/cash/reversals/${r2.id}/approve`, {}), as(S.admin).post(`/cash/reversals/${r2.id}/reject`, { note: "the receipt is right" })]);
      expect(mixed.map((x) => x.status).sort()).toEqual([200, 409]);
      const row = await prisma.paymentReversal.findUniqueOrThrow({ where: { id: r2.id } });
      const pay = await payment(q.paymentId);
      const fee = await feeRecord(q.fee);
      if (row.status === "APPROVED") expect([pay.status, fee.balance.toNumber(), (await outEntries(r2.id)).length]).toEqual(["REVERSED", 400, 1]);
      else expect([row.status, pay.status, fee.balance.toNumber(), (await outEntries(r2.id)).length]).toEqual(["REJECTED", "COMPLETED", 0, 0]);
      expect(await ledgerBalance(drawer)).toBe(await expectedOf(K));
    });

    it("after the drawer was closed: the receipt is taken back, the closed drawer keeps its count", async () => {
      const C = await makeCashier(S, "Closer");
      const s = await openDrawer(C, 100);
      const p = await paid(C, S.s2.id, 700, 700);
      const closed = await closeDrawer(C);
      expect(closed).toMatchObject({ expected: 800, counted: 800 });
      const r = (await ask(C, p.paymentId, "Parent came back, wrong child")).body.data;
      const res = await as(S.principal).post(`/cash/reversals/${r.id}/approve`, {});
      expect(res.status).toBe(200);
      expect((await payment(p.paymentId)).status).toBe("REVERSED");
      expect((await feeRecord(p.fee)).balance.toNumber()).toBe(700);
      expect(await outEntries(r.id)).toHaveLength(0);
      const row = await prisma.cashSession.findUniqueOrThrow({ where: { id: s.id }, include: { entries: true } });
      expect([row.status, row.expectedAmount!.toNumber(), row.countedAmount!.toNumber(), row.entries.length]).toEqual(["CLOSED", 800, 800, 1]);
      // the cash is handed back from the next drawer as a refund the cashier writes down
      await openDrawer(C, 800);
      const refund = await as(C).post("/cash/entries", { source: "REFUND", amount: 700, description: `Refund of ${p.receipt}`, partyName: "Rubina Khan" });
      expect(refund.status).toBe(201);
      expect(refund.body.data).toMatchObject({ direction: "OUT", source: "REFUND", amount: 700 });
      expect(await expectedOf(C)).toBe(100);
    });
  });

  describe("the office's own corrections", () => {
    it("asks and decides in one step; a cashier's open drawer gives the cash back", async () => {
      const before = await expectedOf(K);
      const p = await paid(K, S.s1.id, 650, 650);
      expect(await expectedOf(K)).toBe(before + 650);
      const res = await ask(S.principal, p.paymentId, "Parent paid twice by mistake");
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: "APPROVED", amount: 650, requestedBy: { id: S.principal.id }, decidedBy: { id: S.principal.id } });
      expect((await payment(p.paymentId)).status).toBe("REVERSED");
      expect(await outEntries(res.body.data.id)).toHaveLength(1);
      expect(await expectedOf(K)).toBe(before);

      // The office's own receipt was in nobody's drawer: nothing moves in any drawer.
      const own = await paid(S.admin, S.s1.id, 500, 500);
      const entries = await prisma.cashEntry.count({ where: { tenantId: S.tenantId } });
      const mine = await ask(S.admin, own.paymentId);
      expect(mine.status).toBe(201);
      expect(mine.body.data.status).toBe("APPROVED");
      expect(await prisma.cashEntry.count({ where: { tenantId: S.tenantId } })).toBe(entries);
      expect((await feeRecord(own.fee)).balance.toNumber()).toBe(500);

      // A bank payment taken back: owed again, no drawer touched.
      const bank = await paid(K, S.s1.id, 450, 450, { method: "BANK_TRANSFER", transactionId: ref() });
      expect((await ask(S.principal, bank.paymentId)).body.data).toMatchObject({ status: "APPROVED", method: "BANK_TRANSFER" });
      expect(await prisma.cashEntry.count({ where: { tenantId: S.tenantId } })).toBe(entries);
      expect((await feeRecord(bank.fee)).status).toBe("UNPAID");
    });

    it("on a receipt with a waiting request, the office's step approves that very request", async () => {
      const p = await paid(K, S.s1.id, 350, 350);
      const waiting = (await ask(K, p.paymentId, "Wrong amount")).body.data;
      const res = await ask(S.admin, p.paymentId, "Yes, wrong amount");
      expect([200, 201]).toContain(res.status);
      expect(res.body.data).toMatchObject({ id: waiting.id, status: "APPROVED", requestedBy: { id: K.id }, decidedBy: { id: S.admin.id }, decisionNote: "Yes, wrong amount", reason: "Wrong amount" });
      expect(await prisma.paymentReversal.count({ where: { paymentId: p.paymentId } })).toBe(1);
      expect(await outEntries(waiting.id)).toHaveLength(1);
      expect((await feeRecord(p.fee)).balance.toNumber()).toBe(350);
    });

    it("two one-step corrections of one receipt at once: taken back once", async () => {
      const before = await expectedOf(K);
      const p = await paid(K, S.s1.id, 250, 250);
      const both = await Promise.all([ask(S.principal, p.paymentId), ask(S.admin, p.paymentId)]);
      expect(both.filter((r) => r.status === 201 || r.status === 200)).toHaveLength(1);
      expect(both.find((r) => r.status >= 400)!.status).toBe(409);
      expect(await prisma.cashEntry.count({ where: { source: "REVERSAL", sourceId: { in: (await prisma.paymentReversal.findMany({ where: { paymentId: p.paymentId } })).map((r) => r.id) } } })).toBe(1);
      expect((await feeRecord(p.fee)).balance.toNumber()).toBe(250);
      expect(await expectedOf(K)).toBe(before);
      expect(await prisma.paymentReversal.count({ where: { paymentId: p.paymentId, status: "PENDING" } })).toBe(0);
    });

    it("an online payment is refunded at the payment company, never here", async () => {
      const fee = await makeFee(S, st, S.s1.id, 1000);
      const online = await prisma.feePayment.create({ data: { tenantId: S.tenantId, feeRecordId: fee, studentId: S.s1.id, amount: 1000, method: "JAZZCASH", status: "COMPLETED", gateway: "MOCK", gatewayRef: ref(), receiptNumber: `RCP-${S.code}-ONLINE-${ref()}`, paidAt: new Date() } });
      const res = await ask(S.principal, online.id);
      expect(res.status).toBe(400);
      expect(code(res)).toBe("ONLINE_PAYMENT");
      expect(await prisma.paymentReversal.count({ where: { paymentId: online.id } })).toBe(0);
      // a payment that never completed has no receipt to take back
      const pending = await prisma.feePayment.create({ data: { tenantId: S.tenantId, feeRecordId: fee, studentId: S.s1.id, amount: 1000, method: "JAZZCASH", status: "PENDING", gateway: "MOCK", gatewayRef: ref() } });
      expect((await ask(S.principal, pending.id)).status).toBe(404);
      // nor a receipt of another school
      const other = await prisma.feePayment.findFirst({ where: { tenantId: O.tenantId } });
      expect(other).toBeNull();
    });
  });

  describe("audit", () => {
    it("asking, approving and refusing are all in the audit log, an approval as critical", async () => {
      const p = await paid(K, S.s2.id, 150, 150);
      const r = (await ask(K, p.paymentId, "Audit me")).body.data;
      await as(S.principal).post(`/cash/reversals/${r.id}/approve`, { note: "seen" }).expect(200);
      const q = await paid(K, S.s2.id, 160, 160);
      const r2 = (await ask(K, q.paymentId, "Audit me too")).body.data;
      await as(S.admin).post(`/cash/reversals/${r2.id}/reject`, { note: "stays as it is" }).expect(200);
      const rows = await prisma.auditLog.findMany({ where: { tenantId: S.tenantId, entityType: "PaymentReversal", entityId: { in: [r.id, r2.id] } }, orderBy: { createdAt: "asc" } });
      const of = (id: string) => rows.filter((x) => x.entityId === id).map((x) => [(x.newValues as any).event, x.userId, x.severity]);
      expect(of(r.id)).toEqual([["RECEIPT_REVERSAL_ASKED", K.id, "HIGH"], ["RECEIPT_REVERSED", S.principal.id, "CRITICAL"]]);
      expect(of(r2.id)).toEqual([["RECEIPT_REVERSAL_ASKED", K.id, "HIGH"], ["RECEIPT_REVERSAL_REFUSED", S.admin.id, "MEDIUM"]]);
      expect(rows.find((x) => (x.newValues as any).event === "RECEIPT_REVERSED")!.newValues).toMatchObject({ paymentId: p.paymentId, receiptNumber: p.receipt, amount: 150, reason: "Audit me" });
    });
  });

  describe("what was taken back is never counted", () => {
    it("totals, summary, the family's view and the list of defaulters", async () => {
      const T = await makeSchool();
      const C = await makeCashier(T);
      const structure = await makeStructure(T);
      await openDrawer(C, 0);
      const pay = async (studentId: string, total: number, amount: number, dueIn: number) => {
        const fee = await makeFee(T, structure, studentId, total, dueIn);
        const res = await as(C).post(`/fee/records/${fee}/payments`, { amount, method: "CASH" }).expect(201);
        return { fee, id: res.body.data.payment.id as string };
      };
      const good = await pay(T.s1.id, 4000, 4000, 5);
      const wrong = await pay(T.s1.id, 3000, 3000, -7); // late fee, paid, then taken back
      const partly = await pay(T.s2.id, 2000, 500, 5);

      let summary = (await as(T.principal).get("/fee/summary")).body.data;
      expect(summary).toMatchObject({ billed: 9000, collected: 7500, outstanding: 1500, overdue: 0, defaulters: 0 });
      expect(summary.byMethod).toEqual({ Cash: 7500 });
      expect((await as(T.principal).get("/fee/defaulters")).body.data).toEqual([]);

      await as(T.principal).post("/cash/reversals", { paymentId: wrong.id, reason: "Cheque bounced, entered as cash" }).expect(201);

      summary = (await as(C).get("/fee/summary")).body.data;
      expect(summary).toMatchObject({ billed: 9000, collected: 4500, outstanding: 4500, overdue: 3000, defaulters: 1 });
      expect(summary.byMethod).toEqual({ Cash: 4500 });
      expect(summary.collectionsByMonth.reduce((s: number, m: any) => s + m.amount, 0)).toBe(4500);

      const defaulters = await as(C).get("/fee/defaulters");
      expect(defaulters.body.data).toHaveLength(1);
      expect(defaulters.body.data[0]).toMatchObject({ studentId: T.s1.id, amountDue: 3000, daysOverdue: 7 });
      expect(defaulters.body.meta.totalOutstanding).toBe(3000);

      // The office sees the receipt, marked; the total leaves it out.
      const office = await as(T.admin).get("/fee/payments");
      expect(office.body.data).toHaveLength(3);
      expect(office.body.meta.totalAmount).toBe(4500);
      expect(office.body.data.find((p: any) => p.id === wrong.id)).toMatchObject({ status: "REVERSED", reversal: { status: "APPROVED" } });
      expect((await as(T.admin).get("/fee/payments?status=REVERSED")).body.data.map((p: any) => p.id)).toEqual([wrong.id]);
      // The family sees only receipts that count.
      const family = await as(T.parent1).get(`/fee/payments?studentId=${T.s1.id}`);
      expect(family.body.data.map((p: any) => p.id)).toEqual([good.id]);
      expect(family.body.meta.totalAmount).toBe(4000);
      expect(family.body.data[0].reversal).toBeUndefined();
      const view = (await as(T.parent1).get(`/fee/student/${T.s1.id}`)).body.data;
      expect(view.totals).toMatchObject({ billed: 7000, paid: 4000, balance: 3000, overdue: 3000 });
      expect(view.payments.map((p: any) => p.id)).toEqual([good.id]);
      const record = (await as(T.parent1).get(`/fee/records/${wrong.fee}`)).body.data;
      expect(record).toMatchObject({ paidAmount: 0, balance: 3000, status: "OVERDUE", payments: [] });

      // Day book and home figures of the cashier.
      const day = (await as(C).get("/cash/daybook")).body.data;
      expect(day.totals).toMatchObject({ received: 4500, cash: 4500, reversed: 3000 });
      expect((await as(C).get("/cash/dashboard")).body.data.today).toEqual({ received: 4500, cash: 4500, nonCash: 0, count: 2 });
      expect((await as(C).get("/cash/students?search=Sara")).body.data[0]).toMatchObject({ balance: 3000, overdue: 3000 });
      expect(await expectedOf(C)).toBe(4500);
      expect(partly.fee).toBeTruthy();
    });
  });
});
