/**
 * The platform's super cashier (docs/CASH_OFFICE_CONTRACT.md → Plans sold by Acadivo): sells
 * schools' plans and students' AI plans at the plan's own price, keeps a drawer for cash, and asks
 * a super admin to take a wrong receipt back, which also takes the plan period back.
 */
import { as, binary, closeDrawer, isPdf, ledgerBalance, makeSuperCashier, openDrawer, pkDay, prisma, ref, U } from "./cash.fixtures";
import { createSchool, getPlatform, makeSuperAdmin, SchoolFixture } from "../platform.fixtures";
import { addMonths } from "../../src/modules/super-admin/subscriptions.service";
import { getAiSettings, updateAiSettings } from "../../src/modules/billing/settings";
import { getTenantTier } from "../../src/modules/billing/entitlements";
import { notifyLog } from "../../src/modules/academic-common/notify";

const code = (res: { body: any }) => res.body?.error?.code;
const expectedOf = async (u: U) => (await as(u).get("/cash/session/current")).body.data.session?.expected;
const DAY = 86_400_000;
const near = (a: string | Date, b: Date, ms = 15_000) => Math.abs(new Date(a).getTime() - b.getTime()) < ms;
const tenantOf = (id: string) => prisma.tenant.findUniqueOrThrow({ where: { id } });

interface Plan {
  id: string;
  name: string;
  tier: string;
  priceMonthly: number;
  priceYearly: number;
}

describe("cash office: plans sold by Acadivo", () => {
  let SC: U;
  let owner: U;
  let sales: U;
  let basic: Plan;
  let standard: Plan;
  let premium: Plan;
  let aiPrice: number;
  let aiWasEnabled: boolean;
  let drawer: string;
  let before: any;
  /** What this suite sold and still counts (not reversed). */
  const tally = { total: 0, count: 0, cash: 0, bank: 0, institution: 0, studentAi: 0, mine: 0, mineCount: 0 };
  const sold = (amount: number, method: "CASH" | "BANK", kind: "INSTITUTION" | "STUDENT_AI", bySc = true) => {
    tally.total += amount;
    tally.count += 1;
    if (method === "CASH") tally.cash += amount;
    else tally.bank += amount;
    if (kind === "INSTITUTION") tally.institution += amount;
    else tally.studentAi += amount;
    if (bySc) {
      tally.mine += amount;
      tally.mineCount += 1;
    }
  };

  /** A school on a given plan; `days` to its end (negative = ended), none for FREE. */
  async function school(plan: "FREE" | "BASIC" | "STANDARD" | "PREMIUM" = "FREE", days?: number): Promise<SchoolFixture> {
    const s = await createSchool();
    await prisma.tenant.update({ where: { id: s.tenantId }, data: { subscriptionPlan: plan, subscriptionExpiry: days === undefined ? null : new Date(Date.now() + days * DAY) } });
    return s;
  }
  const sell = (who: { token: string }, s: SchoolFixture, plan: Plan, billingCycle: "MONTHLY" | "YEARLY", periods: number, payment: object) =>
    as(who).post("/cash/plans/school-payments", { schoolId: s.tenantId, planId: plan.id, billingCycle, periods, payment });
  const cash = (amount: number) => ({ method: "CASH", amount });
  const bank = (amount: number, reference = ref()) => ({ method: "BANK_TRANSFER", amount, reference });

  beforeAll(async () => {
    const p = await getPlatform();
    owner = p.owner;
    sales = await makeSuperAdmin(["SUBSCRIPTIONS_MANAGE"]);
    SC = await makeSuperCashier("Sana");
    aiWasEnabled = (await getAiSettings()).student.enabled;
    if (!aiWasEnabled) await updateAiSettings({ student: { enabled: true } });
    before = (await as(SC).get("/cash/plans/summary")).body.data;
  }, 60000);

  afterAll(async () => {
    if (!aiWasEnabled) await updateAiSettings({ student: { enabled: false } });
  });

  describe("what is for sale", () => {
    it("the catalog lists the paid plans with their prices and the student plan", async () => {
      const res = await as(SC).get("/cash/plans/catalog");
      expect(res.status).toBe(200);
      const plans: Plan[] = res.body.data.plans;
      expect(plans.length).toBeGreaterThanOrEqual(3);
      expect(plans.some((x) => x.tier === "FREE")).toBe(false);
      for (const x of plans) {
        expect(Object.keys(x).sort()).toEqual(["id", "name", "priceMonthly", "priceYearly", "tier"]);
        expect(typeof x.priceMonthly).toBe("number");
      }
      [basic, standard, premium] = ["BASIC", "STANDARD", "PREMIUM"].map((t) => plans.find((x) => x.tier === t)!);
      expect(basic.priceMonthly).toBeGreaterThan(0);
      expect(standard.priceMonthly).toBeGreaterThan(basic.priceMonthly);
      expect(premium.priceYearly).toBeGreaterThan(0);
      aiPrice = res.body.data.studentAi.priceMonthly;
      expect(res.body.data.studentAi).toEqual({ priceMonthly: aiPrice, enabled: true });
      expect(aiPrice).toBeGreaterThan(0);
      expect((await as(owner).get("/cash/plans/catalog")).body.data.plans).toEqual(plans);
    });

    it("lists schools with their plan and end date: filters, search by name and by code", async () => {
      const free = await school("FREE");
      const soon = await school("STANDARD", 10);
      const over = await school("PREMIUM", -3);
      const long = await school("BASIC", 200);
      const find = async (q: string, filter?: string) => (await as(SC).get(`/cash/plans/schools?q=${encodeURIComponent(q)}${filter ? `&filter=${filter}` : ""}`)).body.data;

      const byCode = await as(SC).get(`/cash/plans/schools?q=${soon.code.toLowerCase()}`);
      expect(byCode.status).toBe(200);
      expect(byCode.body.meta).toMatchObject({ page: 1, total: 1 });
      expect(byCode.body.data).toHaveLength(1);
      const row = byCode.body.data[0];
      // only what a cashier needs: no people, no numbers of the school
      expect(Object.keys(row).sort()).toEqual(["city", "code", "daysLeft", "expiresAt", "lastPayment", "name", "plan", "schoolId"]);
      expect(row).toMatchObject({ schoolId: soon.tenantId, name: `Test School ${soon.code}`, code: soon.code, city: "Lahore", daysLeft: 10, lastPayment: null, plan: { tier: "STANDARD" } });
      expect((await find(`test school ${long.code}`)).map((s: any) => s.schoolId)).toEqual([long.tenantId]);
      expect(await find(`No such school ${ref()}`)).toEqual([]);

      expect((await find(soon.code, "expiring")).map((s: any) => s.schoolId)).toEqual([soon.tenantId]);
      expect(await find(long.code, "expiring")).toEqual([]);
      expect(await find(over.code, "expiring")).toEqual([]);
      const expired = await find(over.code, "expired");
      expect(expired).toHaveLength(1);
      expect(expired[0]).toMatchObject({ schoolId: over.tenantId, daysLeft: -3, plan: { tier: "PREMIUM" } });
      expect(await find(soon.code, "expired")).toEqual([]);
      expect((await find(soon.code, "paid")).map((s: any) => s.schoolId)).toEqual([soon.tenantId]);
      expect((await find(long.code, "paid"))[0].daysLeft).toBe(200);
      expect(await find(over.code, "paid")).toEqual([]);
      expect(await find(free.code, "paid")).toEqual([]);
      const f = await find(free.code, "free");
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({ schoolId: free.tenantId, expiresAt: null, daysLeft: null, plan: { tier: "FREE" } });
      expect(await find(soon.code, "free")).toEqual([]);
      expect((await as(SC).get("/cash/plans/schools?filter=cheap")).status).toBe(400);
      // the platform's own tenant is not a customer
      expect(await find("SYSTEM")).toEqual([]);
      const all = await as(SC).get("/cash/plans/schools?limit=3&page=1");
      expect(all.body.data).toHaveLength(3);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(4);
    });
  });

  describe("selling a school's plan", () => {
    let A: SchoolFixture;
    let E: SchoolFixture;
    let firstEnd: Date;

    it("the amount must be the price × periods, and cash needs an open drawer", async () => {
      A = await school("FREE");
      const due = basic.priceMonthly * 3;
      for (const wrong of [due - 1, due + 0.5, basic.priceMonthly]) {
        const res = await sell(SC, A, basic, "MONTHLY", 3, bank(wrong));
        expect(res.status).toBe(400);
        expect(code(res)).toBe("AMOUNT_MISMATCH");
        expect(res.body.error.details).toEqual({ due });
      }
      const closed = await sell(SC, A, basic, "MONTHLY", 3, cash(due));
      expect(closed.status).toBe(409);
      expect(code(closed)).toBe("CASH_DRAWER_CLOSED");

      expect((await sell(SC, A, basic, "MONTHLY", 3, { method: "BANK_TRANSFER", amount: due })).status).toBe(400); // no reference
      expect((await sell(SC, A, basic, "MONTHLY", 13, cash(basic.priceMonthly * 13))).status).toBe(400);
      expect((await sell(SC, A, basic, "YEARLY", 4, bank(basic.priceYearly * 4))).status).toBe(400);
      expect((await sell(SC, A, basic, "MONTHLY", 1, { ...bank(basic.priceMonthly), paidAt: new Date(Date.now() + 2 * DAY).toISOString() })).status).toBe(400);
      const free = await prisma.platformPlan.findFirstOrThrow({ where: { tier: "FREE", isActive: true } });
      const gift = await sell(SC, A, { ...basic, id: free.id }, "MONTHLY", 1, bank(1));
      expect(gift.status).toBe(400);
      expect(code(gift)).toBe("PLAN_NOT_FOR_SALE");
      const nowhere = await as(SC).post("/cash/plans/school-payments", { schoolId: "3f0e1c7a-1111-4222-8333-444455556666", planId: basic.id, billingCycle: "MONTHLY", periods: 1, payment: bank(basic.priceMonthly) });
      expect(nowhere.status).toBe(404);
      const platform = await as(SC).post("/cash/plans/school-payments", { schoolId: (await getPlatform()).tenantId, planId: basic.id, billingCycle: "MONTHLY", periods: 1, payment: bank(basic.priceMonthly) });
      expect(platform.status).toBe(404);

      // Nothing was sold.
      expect(await prisma.billingPayment.count({ where: { tenantId: A.tenantId } })).toBe(0);
      expect((await tenantOf(A.tenantId)).subscriptionPlan).toBe("FREE");
    });

    it("three months in cash: the plan runs three months and the cash is in the drawer with receipt ACD-…", async () => {
      const opened = await openDrawer(SC, 0);
      drawer = opened.id;
      expect(opened.number).toMatch(/^CD-ACD-\d{6}-\d{2,}$/);
      const due = basic.priceMonthly * 3;
      const res = await sell(SC, A, basic, "MONTHLY", 3, cash(due));
      expect(res.status).toBe(201);
      sold(due, "CASH", "INSTITUTION");
      const d = res.body.data;
      expect(d.payment).toMatchObject({
        kind: "INSTITUTION", school: { id: A.tenantId, name: `Test School ${A.code}`, code: A.code }, student: null, tier: "BASIC", planName: basic.name, period: "3 months",
        amount: due, method: "CASH", status: "COMPLETED", gateway: "OFFLINE", recordedBy: { id: SC.id, uniqueId: SC.uniqueId }, reversal: null,
      });
      expect(d.payment.receiptNumber).toMatch(/^ACD-\d{6}-\d{4,}$/);
      expect(d.payment.reference).toBe(d.payment.receiptNumber); // cash has no other number
      expect(near(d.payment.paidAt, new Date())).toBe(true);
      expect(d.subscription).toMatchObject({ planName: basic.name, tier: "BASIC" });
      expect(near(d.subscription.endDate, addMonths(new Date(), 3))).toBe(true);
      expect(d.extended).toBe(false);
      firstEnd = new Date(d.subscription.endDate);

      const t = await tenantOf(A.tenantId);
      expect(t.subscriptionPlan).toBe("BASIC");
      expect(t.subscriptionExpiry!.getTime()).toBe(firstEnd.getTime());
      const cur = (await as(SC).get("/cash/session/current")).body.data;
      expect(cur.session).toMatchObject({ expected: due, cashIn: due, cashOut: 0 });
      expect(cur.entries).toHaveLength(1);
      expect(cur.entries[0]).toMatchObject({ source: "PLAN_PAYMENT", direction: "IN", amount: due, paymentId: d.payment.id, partyName: `Test School ${A.code}`, description: d.payment.receiptNumber });
      const listed = (await as(SC).get(`/cash/plans/schools?q=${A.code}`)).body.data[0];
      expect(listed).toMatchObject({ plan: { id: basic.id, tier: "BASIC" }, lastPayment: { amount: due } });
      expect([90, 91, 92, 93]).toContain(listed.daysLeft);
    });

    it("a renewal is added to the days already paid for", async () => {
      const due = basic.priceMonthly * 2;
      const res = await sell(SC, A, basic, "MONTHLY", 2, bank(due));
      expect(res.status).toBe(201);
      sold(due, "BANK", "INSTITUTION");
      expect(res.body.data.extended).toBe(true);
      expect(new Date(res.body.data.subscription.endDate).getTime()).toBe(addMonths(firstEnd, 2).getTime());
      expect((await tenantOf(A.tenantId)).subscriptionExpiry!.getTime()).toBe(addMonths(firstEnd, 2).getTime());
      expect(res.body.data.payment).toMatchObject({ method: "BANK_TRANSFER", period: "2 months", amount: due });
      // a bank transfer is not cash: the drawer still holds the first sale only
      expect(await expectedOf(SC)).toBe(basic.priceMonthly * 3);
    });

    it("two years by bank transfer: yearly price × 2, 24 months, the slip's own day; the same slip never twice", async () => {
      E = await school("FREE");
      const due = standard.priceYearly * 2;
      const reference = ref();
      const slipDay = new Date(Date.now() - 3 * DAY);
      const res = await sell(SC, E, standard, "YEARLY", 2, { ...bank(due, reference), paidAt: slipDay.toISOString(), note: "HBL, Mall Road branch" });
      expect(res.status).toBe(201);
      sold(due, "BANK", "INSTITUTION");
      expect(res.body.data.payment).toMatchObject({ tier: "STANDARD", period: "2 years", amount: due, method: "BANK_TRANSFER", reference, note: "HBL, Mall Road branch" });
      expect(near(res.body.data.payment.paidAt, slipDay)).toBe(true);
      expect(near(res.body.data.subscription.endDate, addMonths(new Date(), 24))).toBe(true);
      expect(res.body.data.extended).toBe(false);
      expect((await sell(SC, E, standard, "YEARLY", 1, bank(standard.priceMonthly * 12))).status).toBe(standard.priceMonthly * 12 === standard.priceYearly ? 201 : 400);

      const other = await school("FREE");
      const dup = await sell(SC, other, standard, "MONTHLY", 1, bank(standard.priceMonthly, reference.toLowerCase()));
      expect(dup.status).toBe(409);
      expect(code(dup)).toBe("DUPLICATE_PAYMENT_REFERENCE");
      expect((await tenantOf(other.tenantId)).subscriptionPlan).toBe("FREE");
    });

    it("a smaller plan is refused while a bigger one runs; a bigger one, or any plan after the end, is sold", async () => {
      const down = await sell(SC, E, basic, "MONTHLY", 1, bank(basic.priceMonthly));
      expect(down.status).toBe(409);
      expect(code(down)).toBe("PLAN_DOWNGRADE_NEEDS_ADMIN");
      expect((await tenantOf(E.tenantId)).subscriptionPlan).toBe("STANDARD");

      const up = await sell(SC, E, premium, "MONTHLY", 1, bank(premium.priceMonthly));
      expect(up.status).toBe(201);
      sold(premium.priceMonthly, "BANK", "INSTITUTION");
      expect(up.body.data.extended).toBe(false);
      expect(near(up.body.data.subscription.endDate, addMonths(new Date(), 1))).toBe(true);
      expect((await tenantOf(E.tenantId)).subscriptionPlan).toBe("PREMIUM");

      const ended = await school("PREMIUM", -3);
      const res = await sell(SC, ended, basic, "MONTHLY", 1, cash(basic.priceMonthly));
      expect(res.status).toBe(201);
      sold(basic.priceMonthly, "CASH", "INSTITUTION");
      expect(res.body.data.extended).toBe(false);
      expect((await tenantOf(ended.tenantId)).subscriptionPlan).toBe("BASIC");
    });

    it("two cash sales at the same moment: two receipt numbers, both in the drawer", async () => {
      const [x, y] = [await school("FREE"), await school("FREE")];
      const before2 = await expectedOf(SC);
      const both = await Promise.all([sell(SC, x, basic, "MONTHLY", 1, cash(basic.priceMonthly)), sell(SC, y, standard, "MONTHLY", 1, cash(standard.priceMonthly))]);
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      sold(basic.priceMonthly, "CASH", "INSTITUTION");
      sold(standard.priceMonthly, "CASH", "INSTITUTION");
      const numbers = both.map((r) => r.body.data.payment.receiptNumber);
      expect(numbers[0]).not.toBe(numbers[1]);
      expect(Math.abs(Number(numbers[0].slice(-4)) - Number(numbers[1].slice(-4)))).toBe(1);
      expect(await expectedOf(SC)).toBe(before2 + basic.priceMonthly + standard.priceMonthly);
      expect(await ledgerBalance(drawer)).toBe(before2 + basic.priceMonthly + standard.priceMonthly);
      expect(await prisma.cashEntry.count({ where: { source: "PLAN_PAYMENT", sourceId: { in: both.map((r) => r.body.data.payment.id) } } })).toBe(2);
    });

    it("a super admin's own sale needs no drawer and is in nobody's drawer", async () => {
      const s = await school("FREE");
      const entries = await prisma.cashEntry.count({ where: { source: "PLAN_PAYMENT" } });
      const res = await sell(sales, s, basic, "MONTHLY", 1, cash(basic.priceMonthly));
      expect(res.status).toBe(201);
      sold(basic.priceMonthly, "CASH", "INSTITUTION", false);
      expect(res.body.data.payment).toMatchObject({ method: "CASH", recordedBy: { id: sales.id } });
      expect(res.body.data.payment.receiptNumber).toMatch(/^ACD-/);
      expect(await prisma.cashEntry.count({ where: { source: "PLAN_PAYMENT" } })).toBe(entries);
      expect((await as(sales).post("/cash/session/open", { openingFloat: 0 })).status).toBe(403);
      // the price rule holds for a super admin here too
      expect(code(await sell(owner, s, basic, "MONTHLY", 2, bank(1)))).toBe("AMOUNT_MISMATCH");
    });
  });

  describe("selling a student's AI plan", () => {
    let T: SchoolFixture;
    let firstEnd: Date;

    it("looks one student up by ID, in any school", async () => {
      T = await school("FREE");
      const st = T.students[0];
      const res = await as(SC).get(`/cash/plans/students/lookup?student=${st.uniqueId.toLowerCase()}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({
        student: { id: st.id, uniqueId: st.uniqueId, name: "Student0 Khan", className: "Class 9", sectionName: "A", isCurrent: true },
        school: { name: `Test School ${T.code}`, code: T.code },
        plan: null,
        priceMonthly: aiPrice,
        enabled: true,
      });
      expect((await as(SC).get("/cash/plans/students/lookup?student=STD-NOBODY-0000")).status).toBe(404);
      expect((await as(SC).get(`/cash/plans/students/lookup?student=${T.parents[0].uniqueId}`)).status).toBe(404);
      expect((await as(SC).get(`/cash/plans/students/lookup?student=${T.teacher.uniqueId}`)).status).toBe(404);
      expect((await as(SC).get("/cash/plans/students/lookup")).status).toBe(400);
    });

    it("three months in cash, then two more by JazzCash are added on", async () => {
      const st = T.students[0];
      const beforeDrawer = await expectedOf(SC);
      const wrong = await as(SC).post("/cash/plans/student-payments", { student: st.uniqueId, months: 3, payment: cash(aiPrice * 2) });
      expect(wrong.status).toBe(400);
      expect(code(wrong)).toBe("AMOUNT_MISMATCH");
      expect(wrong.body.error.details).toEqual({ due: aiPrice * 3 });
      expect((await as(SC).post("/cash/plans/student-payments", { student: st.uniqueId, months: 13, payment: cash(aiPrice * 13) })).status).toBe(400);
      expect((await as(SC).post("/cash/plans/student-payments", { student: "STD-NOBODY-0000", months: 1, payment: cash(aiPrice) })).status).toBe(404);

      const res = await as(SC).post("/cash/plans/student-payments", { student: st.uniqueId, months: 3, payment: cash(aiPrice * 3) });
      expect(res.status).toBe(201);
      sold(aiPrice * 3, "CASH", "STUDENT_AI");
      expect(res.body.data.payment).toMatchObject({ kind: "STUDENT_AI", school: { id: T.tenantId, code: T.code }, student: { uniqueId: st.uniqueId, name: "Student0 Khan" }, planName: null, period: "3 months", amount: aiPrice * 3, method: "CASH", status: "COMPLETED", recordedBy: { id: SC.id } });
      expect(res.body.data.payment.receiptNumber).toMatch(/^ACD-/);
      expect(res.body.data.extended).toBe(false);
      expect(near(res.body.data.periodEnd, addMonths(new Date(), 3))).toBe(true);
      firstEnd = new Date(res.body.data.periodEnd);
      expect(await expectedOf(SC)).toBe(beforeDrawer + aiPrice * 3);
      expect(await prisma.cashEntry.findFirst({ where: { source: "PLAN_PAYMENT", sourceId: res.body.data.payment.id } })).toMatchObject({ partyName: "Student0 Khan", sessionId: drawer });

      const more = await as(SC).post("/cash/plans/student-payments", { student: st.uniqueId, months: 2, payment: { method: "JAZZCASH", amount: aiPrice * 2, reference: ref() } });
      expect(more.status).toBe(201);
      sold(aiPrice * 2, "BANK", "STUDENT_AI");
      expect(more.body.data.extended).toBe(true);
      expect(new Date(more.body.data.periodEnd).getTime()).toBe(addMonths(firstEnd, 2).getTime());
      expect(await expectedOf(SC)).toBe(beforeDrawer + aiPrice * 3);

      const look = (await as(SC).get(`/cash/plans/students/lookup?student=${st.uniqueId}`)).body.data;
      expect(look.plan.active).toBe(true);
      expect(new Date(look.plan.periodEnd).getTime()).toBe(addMonths(firstEnd, 2).getTime());
    });
  });

  describe("the books", () => {
    it("the ledger filters by school, kind, method, status, day and words, with the total of what counts", async () => {
      const mine = await as(SC).get(`/cash/plans/payments?q=${SC.uniqueId}`);
      expect(mine.status).toBe(200);
      const all = await as(SC).get(`/cash/plans/payments?from=${pkDay(0)}&to=${pkDay(0)}&limit=100`);
      expect(all.status).toBe(200);
      expect(all.body.meta.total).toBeGreaterThanOrEqual(tally.count - 1); // one slip was dated 3 days ago

      const A = (await as(SC).get(`/cash/plans/payments?method=CASH&from=${pkDay(0)}&limit=100`)).body.data.find((p: any) => p.recordedBy?.id === SC.id && p.period === "3 months" && p.kind === "INSTITUTION");
      const bySchool = await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}`);
      expect(bySchool.body.data.map((p: any) => p.amount)).toEqual([basic.priceMonthly * 2, basic.priceMonthly * 3]); // newest first
      expect(bySchool.body.meta).toMatchObject({ total: 2, totalAmount: basic.priceMonthly * 5 });
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}&method=CASH`)).body.meta).toMatchObject({ total: 1, totalAmount: basic.priceMonthly * 3 });
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}&method=BANK_TRANSFER`)).body.meta.totalAmount).toBe(basic.priceMonthly * 2);
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}&kind=STUDENT_AI`)).body.meta).toMatchObject({ total: 0, totalAmount: 0 });
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}&status=REVERSED`)).body.data).toEqual([]);
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}&from=${pkDay(1)}`)).body.data).toEqual([]);
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${A.school.id}&to=${pkDay(-1)}`)).body.data).toEqual([]);
      expect((await as(SC).get(`/cash/plans/payments?from=${pkDay(1)}&to=${pkDay(0)}`)).status).toBe(400);
      // by words: receipt number, the school's code, the student's ID
      expect((await as(SC).get(`/cash/plans/payments?q=${A.receiptNumber}`)).body.data.map((p: any) => p.id)).toEqual([A.id]);
      expect((await as(SC).get(`/cash/plans/payments?q=${A.school.code.toLowerCase()}`)).body.meta.total).toBe(2);
      const ai = (await as(SC).get(`/cash/plans/payments?kind=STUDENT_AI&method=JAZZCASH&from=${pkDay(0)}&limit=100`)).body.data.find((p: any) => p.recordedBy?.id === SC.id);
      const byStudent = await as(SC).get(`/cash/plans/payments?q=${ai.student.uniqueId}`);
      expect(byStudent.body.meta).toMatchObject({ total: 2, totalAmount: aiPrice * 5 });
      expect(byStudent.body.data.every((p: any) => p.kind === "STUDENT_AI")).toBe(true);
    });

    it("gives a plan receipt as data and as a PDF", async () => {
      const p = (await as(SC).get(`/cash/plans/payments?method=CASH&kind=INSTITUTION&from=${pkDay(0)}&limit=100`)).body.data.find((x: any) => x.recordedBy?.id === SC.id);
      const res = await as(SC).get(`/cash/plans/payments/${p.id}/receipt`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual(p);
      for (const who of [SC, sales]) {
        const pdf = await as(who).get(`/cash/plans/payments/${p.id}/receipt.pdf`).buffer(true).parse(binary);
        expect(pdf.status).toBe(200);
        expect(isPdf(pdf)).toBe(true);
        expect(pdf.headers["content-disposition"]).toContain(`${p.receiptNumber}.pdf`);
      }
      expect((await as(SC).get("/cash/plans/payments/3f0e1c7a-1111-4222-8333-444455556666/receipt")).status).toBe(404);
      expect((await as(SC).get("/cash/plans/payments/nonsense/receipt")).status).toBe(400);
    });

    it("the summary adds up what was sold, by kind, by method and by plan", async () => {
      const res = await as(SC).get("/cash/plans/summary");
      expect(res.status).toBe(200);
      const d = res.body.data;
      const delta = (key: "byKind" | "byMethod" | "byTier", k: string) => (d[key].find((x: any) => x.key === k)?.amount ?? 0) - (before[key].find((x: any) => x.key === k)?.amount ?? 0);
      // one bank slip was dated three days ago: it is in this month unless the month just began
      const early = pkDay(-3).slice(0, 7) === pkDay(0).slice(0, 7) ? 0 : standard.priceYearly * 2;
      expect(d.from).toBe(`${pkDay(0).slice(0, 7)}-01`);
      expect(d.to).toBe(pkDay(0));
      expect(d.total - before.total).toBe(tally.total - early);
      expect(d.count - before.count).toBe(tally.count - (early ? 1 : 0));
      expect(delta("byKind", "INSTITUTION")).toBe(tally.institution - early);
      expect(delta("byKind", "STUDENT_AI")).toBe(tally.studentAi);
      expect(delta("byMethod", "CASH")).toBe(tally.cash);
      expect(delta("byMethod", "BANK_TRANSFER") + delta("byMethod", "JAZZCASH")).toBe(tally.bank - early);
      expect(delta("byTier", "BASIC") + delta("byTier", "STANDARD") + delta("byTier", "PREMIUM")).toBe(tally.institution - early);
      expect(d.byMonth).toHaveLength(12);
      expect(d.byMonth[11].month).toBe(pkDay(0).slice(0, 7));
      const lastMonth = (x: any) => x.byMonth[11].amount + x.byMonth[10].amount;
      expect(lastMonth(d) - lastMonth(before)).toBe(tally.total);
      expect(d.expiring.in30).toBeGreaterThanOrEqual(d.expiring.in7);
      expect(d.expiring.in30 - before.expiring.in30).toBeGreaterThanOrEqual(1); // the school that ends in 10 days
      expect(d.expired - before.expired).toBe(1); // the school whose plan ended 3 days ago (another ended one bought again)
      const today = (await as(SC).get(`/cash/plans/summary?from=${pkDay(0)}&to=${pkDay(0)}`)).body.data;
      expect(today.total).toBeLessThanOrEqual(d.total);
      expect((await as(SC).get(`/cash/plans/summary?from=${pkDay(1)}&to=${pkDay(2)}`)).body.data).toMatchObject({ total: 0, count: 0, byKind: [] });
      expect((await as(SC).get("/cash/plans/summary?from=2026-13-45")).status).toBe(400);
    });

    it("the super cashier's day book and home show only their own sales", async () => {
      const day = (await as(SC).get("/cash/daybook")).body.data;
      const slip = standard.priceYearly * 2; // dated three days ago: not in today's book
      expect(day.totals).toMatchObject({ received: tally.mine - slip, cash: tally.cash - basic.priceMonthly, nonCash: tally.mine - slip - (tally.cash - basic.priceMonthly), reversed: 0 });
      expect(day.byReceiver).toEqual([{ userId: SC.id, name: "Sana Cashier", uniqueId: SC.uniqueId, role: "SUPER_CASHIER", amount: tally.mine - slip, count: tally.mineCount - 1 }]);
      expect(day.bySource).toEqual([{ source: "PLAN_PAYMENT", amount: tally.mine - slip, count: tally.mineCount - 1 }]);
      expect(day.sessions.map((s: any) => s.id)).toEqual([drawer]);
      expect(day.receipts.every((r: any) => r.source === "PLAN_PAYMENT" && r.receivedBy.id === SC.id)).toBe(true);
      expect(day.receipts.find((r: any) => r.detail === "Student AI").payer).toMatchObject({ name: "Student0 Khan" });

      const home = (await as(SC).get("/cash/dashboard")).body.data;
      expect(home.today).toEqual({ received: tally.mine - slip, cash: tally.cash - basic.priceMonthly, nonCash: tally.mine - slip - (tally.cash - basic.priceMonthly), count: tally.mineCount - 1 });
      expect(home.session).toMatchObject({ id: drawer, expected: tally.cash - basic.priceMonthly });
      expect(home.expiring.schools).toBeGreaterThanOrEqual(1);
      expect(home.dues).toBeUndefined();
      // a super admin's day book has everybody's sales of the day
      const office = (await as(sales).get("/cash/daybook")).body.data;
      expect(office.byReceiver.find((r: any) => r.userId === sales.id)).toMatchObject({ amount: basic.priceMonthly, count: 1, role: "SUPER_ADMIN" });
      expect(office.byReceiver.find((r: any) => r.userId === SC.id)).toMatchObject({ amount: tally.mine - slip });
    });
  });

  describe("taking a plan receipt back", () => {
    const sub = (tenantId: string) => prisma.schoolSubscription.findMany({ where: { tenantId }, orderBy: { createdAt: "asc" } });
    const planRow = (tier: string) => prisma.platformPlan.findFirstOrThrow({ where: { tier: tier as any, isActive: true }, orderBy: { sortOrder: "asc" } });
    const ask = (who: { token: string }, paymentId: string, reason = "Recorded for the wrong school") => as(who).post("/cash/reversals", { paymentId, reason });

    it("the cashier asks, a super admin approves: plan and limits go back, the open drawer gives the cash back", async () => {
      const R = await school("FREE");
      const free = await planRow("FREE");
      await prisma.tenant.update({ where: { id: R.tenantId }, data: { maxStudents: free.maxStudents, maxTeachers: free.maxTeachers } });
      const sale = await sell(SC, R, standard, "MONTHLY", 1, cash(standard.priceMonthly));
      expect(sale.status).toBe(201);
      const std = await prisma.platformPlan.findUniqueOrThrow({ where: { id: standard.id } });
      expect((await tenantOf(R.tenantId)).maxStudents).toBe(std.maxStudents);
      const inDrawer = await expectedOf(SC);

      notifyLog.length = 0;
      const req = await ask(SC, sale.body.data.payment.id);
      expect(req.status).toBe(201);
      expect(req.body.data).toMatchObject({ kind: "PLAN", status: "PENDING", amount: standard.priceMonthly, method: "CASH", receiptNumber: sale.body.data.payment.receiptNumber, payer: { name: `Test School ${R.code}`, uniqueId: R.code }, detail: "STANDARD", requestedBy: { id: SC.id }, planRolledBack: null });
      const told = notifyLog.find((n) => (n.data as any)?.kind === "cash-reversal");
      expect(told!.userIds).toEqual(expect.arrayContaining([owner.id, sales.id]));
      expect(code(await ask(SC, sale.body.data.payment.id))).toBe("REVERSAL_EXISTS");
      expect((await as(SC).post(`/cash/reversals/${req.body.data.id}/approve`, {})).status).toBe(403);
      expect((await as(SC).get("/cash/reversals?status=PENDING")).body.data.map((r: any) => r.id)).toEqual([req.body.data.id]);
      expect((await as(SC).get(`/cash/plans/payments/${sale.body.data.payment.id}/receipt`)).body.data.reversal).toEqual({ id: req.body.data.id, status: "PENDING" });
      // nothing moved yet
      expect((await tenantOf(R.tenantId)).subscriptionPlan).toBe("STANDARD");

      const res = await as(sales).post(`/cash/reversals/${req.body.data.id}/approve`, { note: "Confirmed with the bank" });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: "APPROVED", planRolledBack: true, decidedBy: { id: sales.id }, decisionNote: "Confirmed with the bank" });
      const t = await tenantOf(R.tenantId);
      expect([t.subscriptionPlan, t.subscriptionExpiry, t.maxStudents, t.maxTeachers]).toEqual(["FREE", null, free.maxStudents, free.maxTeachers]);
      expect((await sub(R.tenantId)).map((s) => s.status)).toEqual(["CANCELLED"]);
      expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: sale.body.data.payment.id } })).status).toBe("REVERSED");
      const out = await prisma.cashEntry.findMany({ where: { source: "REVERSAL", sourceId: req.body.data.id } });
      expect(out).toHaveLength(1);
      expect([out[0].sessionId, out[0].direction, out[0].amount.toNumber()]).toEqual([drawer, "OUT", standard.priceMonthly]);
      expect(await expectedOf(SC)).toBe(inDrawer - standard.priceMonthly);

      // The books: marked, not counted; the receipt can still be printed, marked as taken back.
      const ledger = await as(SC).get(`/cash/plans/payments?schoolId=${R.tenantId}`);
      expect(ledger.body.data).toHaveLength(1);
      expect(ledger.body.data[0]).toMatchObject({ status: "REVERSED", reversal: { id: req.body.data.id, status: "APPROVED" } });
      expect(ledger.body.meta.totalAmount).toBe(0);
      expect((await as(SC).get(`/cash/plans/payments?schoolId=${R.tenantId}&status=COMPLETED`)).body.data).toEqual([]);
      const pdf = await as(SC).get(`/cash/plans/payments/${sale.body.data.payment.id}/receipt.pdf`).buffer(true).parse(binary);
      expect(isPdf(pdf)).toBe(true);
      expect((await as(SC).get(`/cash/plans/schools?q=${R.code}`)).body.data[0]).toMatchObject({ plan: { tier: "FREE" }, expiresAt: null, lastPayment: null });
      expect(code(await ask(SC, sale.body.data.payment.id))).toBe("ALREADY_REVERSED");
      expect(code(await as(owner).post(`/cash/reversals/${req.body.data.id}/approve`, {}))).toBe("ALREADY_DECIDED");
      // and the same plan can be sold to the school again
      expect((await sell(SC, R, standard, "MONTHLY", 1, bank(standard.priceMonthly))).status).toBe(201);
    });

    it("an upgrade taken back: the plan before it runs again until its own end, with its limits", async () => {
      const R = await school("FREE");
      const first = await sell(SC, R, basic, "MONTHLY", 2, bank(basic.priceMonthly * 2));
      const end1 = new Date(first.body.data.subscription.endDate);
      const up = await sell(SC, R, premium, "MONTHLY", 1, bank(premium.priceMonthly));
      expect(up.status).toBe(201);
      expect((await sub(R.tenantId)).map((s) => s.status)).toEqual(["CANCELLED", "ACTIVE"]);

      const res = await ask(owner, up.body.data.payment.id, "Bank sent the transfer back");
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ kind: "PLAN", status: "APPROVED", planRolledBack: true, requestedBy: { id: owner.id }, decidedBy: { id: owner.id } });
      const b = await prisma.platformPlan.findUniqueOrThrow({ where: { id: basic.id } });
      const t = await tenantOf(R.tenantId);
      expect([t.subscriptionPlan, t.subscriptionExpiry!.getTime(), t.maxStudents, t.maxTeachers]).toEqual(["BASIC", end1.getTime(), b.maxStudents, b.maxTeachers]);
      expect((await sub(R.tenantId)).map((s) => s.status)).toEqual(["ACTIVE", "CANCELLED"]);
      // a bank transfer was in no drawer
      expect(await prisma.cashEntry.count({ where: { source: "REVERSAL", sourceId: res.body.data.id } })).toBe(0);
    });

    it("an older receipt with a newer sale on top: the money is taken back, the plan is left alone (planRolledBack false)", async () => {
      const R = await school("FREE");
      const first = await sell(SC, R, basic, "MONTHLY", 1, bank(basic.priceMonthly));
      const renewal = await sell(SC, R, basic, "MONTHLY", 1, bank(basic.priceMonthly));
      expect(renewal.body.data.extended).toBe(true);
      const end2 = new Date(renewal.body.data.subscription.endDate);

      const res = await ask(sales, first.body.data.payment.id, "First transfer bounced");
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: "APPROVED", planRolledBack: false });
      expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: first.body.data.payment.id } })).status).toBe("REVERSED");
      let t = await tenantOf(R.tenantId);
      expect([t.subscriptionPlan, t.subscriptionExpiry!.getTime()]).toEqual(["BASIC", end2.getTime()]);
      expect((await sub(R.tenantId)).map((s) => s.status)).toEqual(["CANCELLED", "ACTIVE"]);

      // The renewal is taken back too: no receipt that counts is left, so no paid plan is left.
      const second = await ask(sales, renewal.body.data.payment.id, "Second transfer bounced too");
      expect(second.body.data).toMatchObject({ status: "APPROVED", planRolledBack: true });
      t = await tenantOf(R.tenantId);
      expect([t.subscriptionPlan, t.subscriptionExpiry]).toEqual(["FREE", null]);
      expect((await sub(R.tenantId)).map((s) => s.status)).toEqual(["CANCELLED", "CANCELLED"]);
    });

    it("after a renewal is taken back the school really keeps its earlier plan, and that one can be taken back as well", async () => {
      const R = await school("FREE");
      const first = await sell(SC, R, standard, "MONTHLY", 1, bank(standard.priceMonthly));
      const renewal = await sell(SC, R, standard, "MONTHLY", 1, bank(standard.priceMonthly));
      expect((await ask(owner, renewal.body.data.payment.id, "Sent twice")).body.data.planRolledBack).toBe(true);
      expect(await getTenantTier(R.tenantId)).toMatchObject({ tier: "STANDARD", expired: false });
      expect((await getTenantTier(R.tenantId)).renewsAt!.toISOString()).toBe(first.body.data.subscription.endDate);
      expect((await ask(owner, first.body.data.payment.id, "Bounced")).body.data.planRolledBack).toBe(true);
      expect((await getTenantTier(R.tenantId)).tier).toBe("FREE");
      expect((await tenantOf(R.tenantId)).subscriptionPlan).toBe("FREE");
    });

    it("two sales at the same moment give two periods, and one reference is taken only once", async () => {
      const R = await school("FREE");
      const both = await Promise.all([1, 2].map(() => sell(SC, R, basic, "MONTHLY", 1, bank(basic.priceMonthly))));
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      const t = await tenantOf(R.tenantId);
      expect(near(t.subscriptionExpiry!, addMonths(addMonths(new Date(), 1), 1))).toBe(true);
      expect((await sub(R.tenantId)).filter((s) => s.status === "ACTIVE")).toHaveLength(1);

      const st = R.students[0];
      const pay = (reference: string) => as(SC).post("/cash/plans/student-payments", { student: st.uniqueId, months: 1, payment: { method: "EASYPAISA", amount: aiPrice, reference } });
      expect((await Promise.all([pay(ref()), pay(ref())])).map((r) => r.status)).toEqual([201, 201]);
      const s = await prisma.studentAiSubscription.findUniqueOrThrow({ where: { studentId: st.id } });
      expect(near(s.periodEnd, addMonths(addMonths(new Date(), 1), 1))).toBe(true);

      const same = ref();
      expect((await Promise.all([pay(same), pay(same)])).map((r) => r.status).sort()).toEqual([201, 409]);
    });

    it("a student's plan: taken back to the end it had before, or switched off", async () => {
      const T = await school("FREE");
      const [a, b] = T.students;
      const buy = (st: { uniqueId: string }, months: number) => as(SC).post("/cash/plans/student-payments", { student: st.uniqueId, months, payment: { method: "EASYPAISA", amount: aiPrice * months, reference: ref() } });
      const subOf = (id: string) => prisma.studentAiSubscription.findUniqueOrThrow({ where: { studentId: id } });

      // a: 3 months, then 2 more; the 2 are taken back → ends where the 3 ended
      const a1 = await buy(a, 3);
      const end1 = new Date(a1.body.data.periodEnd);
      const a2 = await buy(a, 2);
      expect(a2.status).toBe(201);
      const backA2 = await ask(owner, a2.body.data.payment.id, "Sent twice");
      expect(backA2.body.data).toMatchObject({ kind: "PLAN", status: "APPROVED", planRolledBack: true, detail: "Student AI", payer: { uniqueId: a.uniqueId } });
      let s = await subOf(a.id);
      expect([s.status, s.periodEnd.getTime()]).toEqual(["ACTIVE", end1.getTime()]);
      // the only one left is taken back → switched off
      const backA1 = await ask(owner, a1.body.data.payment.id, "Refunded");
      expect(backA1.body.data.planRolledBack).toBe(true);
      s = await subOf(a.id);
      expect(s.status).toBe("CANCELLED");
      expect(s.periodEnd.getTime()).toBeLessThanOrEqual(Date.now());
      expect((await as(SC).get(`/cash/plans/students/lookup?student=${a.uniqueId}`)).body.data.plan.active).toBe(false);

      // b: the older receipt with a newer one on top → the plan is left alone
      const b1 = await buy(b, 1);
      const b2 = await buy(b, 1);
      const end2 = new Date(b2.body.data.periodEnd);
      const backB1 = await ask(owner, b1.body.data.payment.id, "First one bounced");
      expect(backB1.body.data).toMatchObject({ status: "APPROVED", planRolledBack: false });
      s = await subOf(b.id);
      expect([s.status, s.periodEnd.getTime()]).toEqual(["ACTIVE", end2.getTime()]);
      // then the newer one as well → nothing paid is left
      const backB2 = await ask(owner, b2.body.data.payment.id, "Second one bounced");
      expect(backB2.body.data.planRolledBack).toBe(true);
      expect((await subOf(b.id)).status).toBe("CANCELLED");
    });

    it("only own receipts, never an online payment, never from a school's side", async () => {
      const R = await school("FREE");
      const byAdmin = await sell(sales, R, basic, "MONTHLY", 1, bank(basic.priceMonthly));
      const notMine = await ask(SC, byAdmin.body.data.payment.id);
      expect(notMine.status).toBe(403);
      expect(code(notMine)).toBe("NOT_OWNER");

      const online = await prisma.billingPayment.create({ data: { tenantId: R.tenantId, payerId: R.principal.id, kind: "INSTITUTION", tier: "BASIC", amount: basic.priceMonthly, currency: "PKR", status: "COMPLETED", gateway: "MOCK", method: "JAZZCASH", paidAt: new Date() } });
      const res = await ask(owner, online.id);
      expect(res.status).toBe(400);
      expect(code(res)).toBe("ONLINE_PAYMENT");

      // The school that bought the plan cannot take the platform's receipt back.
      expect((await ask(R.principal, byAdmin.body.data.payment.id)).status).toBe(404);
      expect((await ask(R.admin, byAdmin.body.data.payment.id)).status).toBe(404);
      expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: byAdmin.body.data.payment.id } })).status).toBe("COMPLETED");
      expect((await as(R.principal).get("/cash/reversals")).body.data).toEqual([]);
    });

    it("the drawer is counted, closed and confirmed by a super admin; a receipt taken back later leaves it as counted", async () => {
      const R = await school("FREE");
      const sale = await sell(SC, R, basic, "MONTHLY", 1, cash(basic.priceMonthly));
      const expected = await expectedOf(SC);
      notifyLog.length = 0;
      const closed = await closeDrawer(SC);
      expect(closed).toMatchObject({ id: drawer, status: "CLOSED", expected, counted: expected, difference: 0 });
      expect(await ledgerBalance(drawer)).toBe(expected);
      const told = notifyLog.find((n) => (n.data as any)?.kind === "cash-session" && (n.data as any)?.sessionId === drawer);
      expect(told!.userIds).toEqual(expect.arrayContaining([owner.id, sales.id]));
      expect(code(await sell(SC, R, basic, "MONTHLY", 1, cash(basic.priceMonthly)))).toBe("CASH_DRAWER_CLOSED");

      const pdf = await as(SC).get(`/cash/sessions/${drawer}/report.pdf`).buffer(true).parse(binary);
      expect(isPdf(pdf)).toBe(true);
      expect((await as(SC).post(`/cash/sessions/${drawer}/confirm`, { receivedAmount: expected })).status).toBe(403);
      const ok = await as(sales).post(`/cash/sessions/${drawer}/confirm`, { receivedAmount: expected });
      expect(ok.status).toBe(200);
      expect(ok.body.data).toMatchObject({ status: "CONFIRMED", receivedAmount: expected, confirmedBy: { id: sales.id } });

      const entries = await prisma.cashEntry.count({ where: { sessionId: drawer } });
      const back = await ask(owner, sale.body.data.payment.id, "Sold to the wrong school");
      expect(back.body.data).toMatchObject({ status: "APPROVED", planRolledBack: true });
      expect(await prisma.cashEntry.count({ where: { sessionId: drawer } })).toBe(entries);
      const row = await prisma.cashSession.findUniqueOrThrow({ where: { id: drawer } });
      expect([row.status, row.expectedAmount!.toNumber(), row.countedAmount!.toNumber()]).toEqual(["CONFIRMED", expected, expected]);
    });
  });
});
