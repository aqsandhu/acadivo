/**
 * Faults found by using the site as cashier, office and super cashier (1 January 2027):
 * a canteen top-up can be taken back, one phone per cashier, a bill can be corrected by the office,
 * today's payments keep the order they came in, a receipt names the plan that is on sale.
 */
import { ensureDefaultPlans } from "../../src/modules/super-admin/subscriptions.service";
import { as, makeCashier, makeFee, makeSchool, makeStructure, makeSuperCashier, notificationsFor, openDrawer, pkDay, prisma, ref, rnd, School, U } from "./cash.fixtures";

const code = (res: { body: any }) => res.body?.error?.code;

describe("cash office: faults of 1 January 2027", () => {
  let S: School;
  let K: U;
  let st: string;
  beforeAll(async () => {
    await ensureDefaultPlans(); // the plans of an empty database
    S = await makeSchool();
    K = await makeCashier(S);
    st = await makeStructure(S);
    await openDrawer(K, 1000);
  }, 60000);

  const wallet = async (studentId: string) => Number((await prisma.canteenWallet.findFirstOrThrow({ where: { studentId } })).balance);
  const inDrawer = async () => (await as(K).get("/cash/session/current")).body.data.session.expected as number;

  describe("a canteen top-up typed wrong", () => {
    const topup = (amount: number, studentId = S.s1.id) => as(K).post(`/cash/wallets/${studentId}/topup`, { amount, method: "CASH" });

    it("cannot be more than Rs 50,000", async () => {
      expect((await topup(9_999_999)).status).toBe(400);
      expect((await topup(50_000.01)).status).toBe(400);
      const paisa = await topup(100.5);
      expect(paisa.status).toBe(400);
      expect(JSON.stringify(paisa.body)).toContain("Use whole rupees");
    });

    it("is taken back: the wallet, the drawer and the day book are right again and the family is told", async () => {
      await topup(200).expect(201);
      const wrong = (await topup(5000).expect(201)).body.data.transactionId as string;
      expect(await wallet(S.s1.id)).toBe(5200);
      expect(await inDrawer()).toBe(6200);
      const asked = await as(K).post("/cash/reversals", { paymentId: wrong, reason: "Typed 5,000 instead of 500" });
      expect(asked.status).toBe(201);
      expect(asked.body.data).toMatchObject({ kind: "CANTEEN", amount: 5000, method: "CASH", status: "PENDING", payer: { uniqueId: S.s1.uniqueId } });
      await as(S.admin).post(`/cash/reversals/${asked.body.data.id}/approve`, {}).expect(200);
      expect(await wallet(S.s1.id)).toBe(200);
      expect(await inDrawer()).toBe(1200);
      const book = (await as(S.admin).get("/cash/daybook")).body.data;
      expect(book.totals).toMatchObject({ received: 200, reversed: 5000 });
      expect(book.receipts.find((r: any) => r.id === wrong)).toMatchObject({ status: "REVERSED", source: "CANTEEN_TOPUP" });
      expect((await notificationsFor(S.parent1.id)).some((n) => n.title === "Canteen top-up corrected" && n.body.includes("Rs 5,000"))).toBe(true);
      expect(code(await as(S.admin).post("/cash/reversals", { paymentId: wrong, reason: "Once more" }))).toBe("ALREADY_REVERSED");
    });

    it("stays when the child already spent part of it", async () => {
      const id = (await topup(300, S.s2.id).expect(201)).body.data.transactionId as string;
      await prisma.canteenWallet.updateMany({ where: { studentId: S.s2.id }, data: { balance: 120 } });
      expect(code(await as(S.principal).post("/cash/reversals", { paymentId: id, reason: "Wrong child" }))).toBe("TOPUP_SPENT");
      expect(await wallet(S.s2.id)).toBe(120);
      expect(await prisma.canteenWalletTxn.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "COMPLETED" });
      expect(await prisma.paymentReversal.count({ where: { paymentId: id } })).toBe(0);
    });
  });

  it("two cashiers of a school cannot share one mobile number", async () => {
    const make = (first: string, phone: string) => as(S.principal).post("/cash/cashiers", { firstName: first, phone });
    const one = await make("Aslam", "03007770001");
    expect(one.status).toBe(201);
    expect(code(await make("Babar", "0300-7770001"))).toBe("CASHIER_PHONE_EXISTS");
    const two = await make("Babar", "03007770002");
    expect(two.status).toBe(201);
    expect(code(await as(S.principal).patch(`/cash/cashiers/${two.body.data.id}`, { phone: "03007770001" }))).toBe("CASHIER_PHONE_EXISTS");
    // The number is free again when that cashier is switched off.
    await as(S.principal).patch(`/cash/cashiers/${one.body.data.id}`, { isActive: false }).expect(200);
    await as(S.principal).patch(`/cash/cashiers/${two.body.data.id}`, { phone: "03007770001" }).expect(200);
  });

  describe("correcting a bill", () => {
    const put = (id: string, body: object, who: { token: string } = S.admin) => as(who).put(`/fee/records/${id}`, body);

    it("fee, discount and due date change; the family reads the reason; the audit log keeps before and after", async () => {
      const id = await makeFee(S, st, S.s3.id, 3000, 5);
      const res = await put(id, { amount: 2500, discountAmount: 250.5, discountReason: "Merit", dueDate: pkDay(20), reason: "Wrong class fee" });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ amount: 2500, discountAmount: 250.5, finalAmount: 2249.5, balance: 2249.5, status: "UNPAID" });
      expect(res.body.data.dueDate.slice(0, 10)).toBe(pkDay(20));
      expect((await notificationsFor(S.parent3.id)).some((n) => n.title === "Fee bill corrected" && n.body.includes("Rs 2,249.50") && n.body.includes("Wrong class fee"))).toBe(true);
      const log = await prisma.auditLog.findFirst({ where: { tenantId: S.tenantId, entityType: "FeeRecord", entityId: id }, orderBy: { createdAt: "desc" } });
      expect(JSON.stringify(log)).toContain("Wrong class fee");
      expect((await put(id, { amount: 1, reason: "nope" }, K)).status).toBe(403);
      expect((await put(id, { reason: "only words" })).status).toBe(400);
    });

    it("a bill brought to Rs 0 by a wrong discount is owed again", async () => {
      const id = await makeFee(S, st, S.s3.id, 1200, 5);
      expect((await put(id, { discountAmount: 1200, reason: "100% by mistake" })).body.data).toMatchObject({ balance: 0, status: "PAID" });
      expect((await put(id, { discountAmount: 0, reason: "Discount removed" })).body.data).toMatchObject({ balance: 1200, status: "UNPAID" });
    });

    it("never goes below what is paid, and a discount is never more than the fee", async () => {
      const id = await makeFee(S, st, S.s3.id, 1000, 5);
      await as(S.admin).post(`/fee/records/${id}/payments`, { amount: 600, method: "CASH" }).expect(201);
      expect(code(await put(id, { amount: 599.99, reason: "Too low" }))).toBe("BELOW_PAID");
      expect(code(await put(id, { discountAmount: 1000.5, reason: "Too much" }))).toBe("INVALID_DISCOUNT");
      expect((await put(id, { amount: 600, reason: "Paid is enough" })).body.data).toMatchObject({ balance: 0, status: "PAID" });
    });

    it("a payment and a correction in the same second cannot leave a wrong balance", async () => {
      const id = await makeFee(S, st, S.s3.id, 1000, 5);
      await Promise.all([as(S.admin).post(`/fee/records/${id}/payments`, { amount: 400, method: "CASH" }), put(id, { discountAmount: 100, reason: "At once" })]);
      const r = await prisma.feeRecord.findUniqueOrThrow({ where: { id } });
      expect([Number(r.finalAmount), Number(r.paidAmount), Number(r.balance)]).toEqual([900, 400, 500]);
    });

    it("a late fee that was added by itself follows the corrected date", async () => {
      const s = (await as(S.admin).post("/fee/structures", { name: `Late ${rnd()}`, feeType: "TUITION", amount: 1000, frequency: "MONTHLY", lateFeePerDay: 20, academicYear: S.academicYear }).expect(201)).body.data.id;
      const id = await makeFee(S, s, S.s2.id, 1000, -10);
      await as(S.admin).get("/fee/records").expect(200); // opening the list brings late fees up to date
      expect(Number((await prisma.feeRecord.findUniqueOrThrow({ where: { id } })).fineAmount)).toBe(200);
      expect((await put(id, { dueDate: pkDay(3), reason: "Date was wrong" })).body.data).toMatchObject({ fineAmount: 0, finalAmount: 1000, balance: 1000, status: "UNPAID" });
    });
  });

  it("the office's payment of today stands above an earlier one of the cashier", async () => {
    const id = await makeFee(S, st, S.s1.id, 1000, 5);
    await as(K).post(`/fee/records/${id}/payments`, { amount: 100, method: "CASH" }).expect(201);
    // The screen sends the chosen day, not a time.
    await as(S.admin).post(`/fee/records/${id}/payments`, { amount: 200, method: "CASH", paidAt: `${pkDay()}T00:00:00+05:00` }).expect(201);
    const list = (await as(S.admin).get(`/fee/payments?feeRecordId=${id}`)).body.data;
    expect(list.map((p: any) => Number(p.amount))).toEqual([200, 100]);
  });

  it("a plan receipt never carries the name of a plan that is not on sale", async () => {
    const SC = await makeSuperCashier();
    const old = await prisma.platformPlan.create({ data: { name: `Old ${rnd()}`, tier: "STANDARD", priceMonthly: 1, priceYearly: 1, isActive: false, sortOrder: -100, features: [] } as any });
    try {
      const plans = (await as(SC).get("/cash/plans/catalog")).body.data;
      const list = Array.isArray(plans) ? plans : plans.plans;
      const plan = list.find((p: any) => p.tier === "STANDARD");
      const sold = await as(SC).post("/cash/plans/school-payments", { schoolId: S.tenantId, planId: plan.id, billingCycle: "MONTHLY", periods: 1, payment: { method: "BANK_TRANSFER", amount: plan.priceMonthly, reference: ref() } });
      expect(sold.status).toBe(201);
      expect(JSON.stringify(sold.body.data.payment)).not.toContain(old.name);
    } finally {
      await prisma.platformPlan.delete({ where: { id: old.id } });
    }
  });
});
