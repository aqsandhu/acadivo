/**
 * Who may reach what in the cash office (docs/CASH_OFFICE_CONTRACT.md). The platform's super
 * cashier never reaches a school's money or people; a school's cashier never reaches another
 * school or the platform's plan sales; a super admin's `?tenantId=` opens no school's drawer;
 * sub super admins need the right permission; and the cashier accounts themselves.
 */
import { ensureDefaultPlans } from "../../src/modules/super-admin/subscriptions.service";
import { as, closeDrawer, makeCashier, makeFee, makeSchool, makeStructure, makeSuperCashier, openDrawer, prisma, ref, request, app, rnd, School, U } from "./cash.fixtures";
import { getApp, loginViaApi } from "../helpers";
import { createSchool, getPlatform, makeSuperAdmin } from "../platform.fixtures";
import { listRoutes, concretePath, RouteInfo } from "../security/routes";

const code = (res: { body: any }) => res.body?.error?.code;
const NOBODY = "00000000-0000-4000-8000-000000000000";

describe("cash office: access", () => {
  let S: School;
  let O: School;
  let K: U; // cashier of S
  let KO: U; // cashier of O
  let SC: U;
  let owner: U;
  let systemTenant: string;
  /** Things of school S that nobody outside may touch. */
  const s = { structure: "", fee: "", openFee: "", payment: "", closedDrawer: "", openDrawer: "", reversal: "", loan: "" };

  beforeAll(async () => {
    await ensureDefaultPlans(); // the plans of an empty database
    S = await makeSchool();
    O = await makeSchool();
    K = await makeCashier(S, "Kashif");
    KO = await makeCashier(O, "Omar");
    SC = await makeSuperCashier("Sana");
    const p = await getPlatform();
    owner = p.owner;
    systemTenant = p.tenantId;

    s.structure = await makeStructure(S);
    s.fee = await makeFee(S, s.structure, S.s1.id, 2000);
    s.openFee = await makeFee(S, s.structure, S.s2.id, 900);
    s.closedDrawer = (await openDrawer(K, 100)).id;
    const pay = await as(K).post(`/fee/records/${s.fee}/payments`, { amount: 2000, method: "CASH" }).expect(201);
    s.payment = pay.body.data.payment.id;
    await as(K).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 300, method: "CASH" }).expect(201);
    await closeDrawer(K);
    s.openDrawer = (await openDrawer(K, 50)).id;
    s.reversal = (await as(K).post("/cash/reversals", { paymentId: s.payment, reason: "Wrong child" }).expect(201)).body.data.id;
    const book = await prisma.libraryBook.create({ data: { tenantId: S.tenantId, title: "Shahnama" } });
    const copy = await prisma.libraryCopy.create({ data: { tenantId: S.tenantId, bookId: book.id, accessionNumber: `ACC-${rnd(8)}` } });
    s.loan = (await prisma.libraryLoan.create({ data: { tenantId: S.tenantId, copyId: copy.id, bookId: book.id, borrowerId: S.s3.id, borrowerRole: "STUDENT", dueDate: new Date(Date.now() - 5 * 86_400_000), returnedAt: new Date(), status: "RETURNED", fineAmount: 60, fineStatus: "UNPAID" } })).id;
    await openDrawer(KO, 0);
    await openDrawer(SC, 0);
  }, 60000);

  /** Nothing of school S changed by whatever was tried. */
  async function expectSchoolUntouched() {
    const [fee, openFee, payment, closed, open, reversal, loan, wallet] = await Promise.all([
      prisma.feeRecord.findUniqueOrThrow({ where: { id: s.fee } }),
      prisma.feeRecord.findUniqueOrThrow({ where: { id: s.openFee } }),
      prisma.feePayment.findUniqueOrThrow({ where: { id: s.payment } }),
      prisma.cashSession.findUniqueOrThrow({ where: { id: s.closedDrawer } }),
      prisma.cashSession.findUniqueOrThrow({ where: { id: s.openDrawer } }),
      prisma.paymentReversal.findUniqueOrThrow({ where: { id: s.reversal } }),
      prisma.libraryLoan.findUniqueOrThrow({ where: { id: s.loan } }),
      prisma.canteenWallet.findFirstOrThrow({ where: { studentId: S.s1.id } }),
    ]);
    expect([fee.status, openFee.balance.toNumber(), payment.status, closed.status, open.status, reversal.status, loan.fineStatus, wallet.balance.toNumber()]).toEqual(["PAID", 900, "COMPLETED", "CLOSED", "OPEN", "PENDING", "UNPAID", 300]);
    expect(await prisma.cashEntry.count({ where: { tenantId: S.tenantId } })).toBe(2);
  }

  describe("the platform's super cashier", () => {
    it("is refused by every route of a school's fees, people and dashboards, and of the super admin", async () => {
      const groups = ["fee", "school-admin", "principal", "teacher", "student", "parent", "super-admin"];
      const routes: RouteInfo[] = listRoutes(getApp()).filter((r) => groups.some((g) => r.path.startsWith(`/api/v1/${g}/`) || r.path === `/api/v1/${g}`));
      for (const g of groups) expect([g, routes.filter((r) => r.path.startsWith(`/api/v1/${g}`)).length > 3]).toEqual([g, true]);
      expect(routes.length).toBeGreaterThan(150);
      const let_in: string[] = [];
      for (const r of routes) {
        const res = await (request(app) as any)[r.method.toLowerCase()](concretePath(r.path)).set({ Authorization: `Bearer ${SC.token}` }).send(r.method === "GET" ? undefined : {});
        if (res.status !== 403) let_in.push(`${r.method} ${r.path} → ${res.status}`);
      }
      expect(let_in).toEqual([]);
    });

    it("is refused at the school counter: students, wallets, fines", async () => {
      const tries = [
        as(SC).get("/cash/students?search=Sara"),
        as(SC).get("/cash/wallets"),
        as(SC).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 100, method: "CASH" }),
        as(SC).get("/cash/fines"),
        as(SC).post(`/cash/fines/${s.loan}/pay`),
        as(SC).get("/cash/cashiers"),
        as(SC).post("/cash/cashiers", { firstName: "Self", phone: "03001234567", email: "self@x.test", password: "Temp@12345" }),
        as(SC).post(`/cash/sessions/${s.closedDrawer}/confirm`, { receivedAmount: 2400 }),
        as(SC).post(`/cash/reversals/${s.reversal}/approve`, {}),
        as(SC).post(`/cash/reversals/${s.reversal}/reject`, { note: "no reason" }),
      ];
      for (const t of tries) expect((await t).status).toBe(403);
      // real fee data with real ids, not only made-up ones
      for (const path of [`/fee/records/${s.fee}`, `/fee/student/${S.s1.id}`, `/fee/payments/${s.payment}/receipt`, "/fee/summary", "/fee/defaulters", "/fee/payments"]) {
        expect([path, (await as(SC).get(path)).status]).toEqual([path, 403]);
      }
      expect((await as(SC).post(`/fee/records/${s.openFee}/payments`, { amount: 900, method: "CASH" })).status).toBe(403);
      await expectSchoolUntouched();
    });

    it("sees no drawer, entry, receipt or request of a school, with or without ?tenantId or tenant headers", async () => {
      const sessions = await as(SC).get("/cash/sessions?limit=100");
      expect(sessions.status).toBe(200);
      expect(sessions.body.data.every((x: any) => x.cashier.id === SC.id)).toBe(true);
      for (const id of [s.closedDrawer, s.openDrawer]) {
        expect((await as(SC).get(`/cash/sessions/${id}`)).status).toBe(404);
        expect((await as(SC).get(`/cash/sessions/${id}/report.pdf`)).status).toBe(404);
        expect((await as(SC).get(`/cash/entries?sessionId=${id}`)).body.meta).toMatchObject({ total: 0, totalIn: 0, totalOut: 0 });
      }
      // asking for another cashier's drawers gives one's own at most
      expect((await as(SC).get(`/cash/sessions?cashierId=${K.id}`)).body.data.every((x: any) => x.cashier.id === SC.id)).toBe(true);
      expect((await as(SC).get(`/cash/entries?cashierId=${K.id}`)).body.data.every((x: any) => x.cashier.id === SC.id)).toBe(true);
      expect((await as(SC).get("/cash/reversals")).body.data).toEqual([]);
      const day = (await as(SC).get("/cash/daybook")).body.data;
      expect(day.receipts).toEqual([]);
      expect(day.totals.received).toBe(0);
      expect(day.sessions.every((x: any) => x.cashier.id === SC.id)).toBe(true);
      // a school's fee receipt cannot be taken back from the platform's side
      expect((await as(SC).post("/cash/reversals", { paymentId: s.payment, reason: "Let me in" })).status).toBe(404);

      // Naming the school changes nothing: refused outright.
      const named = [
        as(SC).get(`/cash/sessions?tenantId=${S.tenantId}`),
        as(SC).get(`/cash/sessions/${s.closedDrawer}?tenantId=${S.tenantId}`),
        as(SC).get(`/cash/entries?tenantId=${S.tenantId}`),
        as(SC).get(`/cash/daybook?tenantId=${S.tenantId}`),
        as(SC).get(`/cash/reversals?tenantId=${S.tenantId}`),
        as(SC).get("/cash/sessions").set("x-tenant-id", S.tenantId),
        as(SC).get(`/cash/sessions/${s.closedDrawer}`).set("x-tenant-id", S.tenantId),
        as(SC).get("/cash/session/current").set("x-tenant-id", S.tenantId),
        as(SC).post("/cash/reversals", { paymentId: s.payment, reason: "Let me in", tenantId: S.tenantId }),
        as(SC).get(`/fee/records?tenantId=${S.tenantId}`),
        as(SC).get("/fee/records").set("x-tenant-id", S.tenantId),
      ];
      for (const t of named) expect((await t).status).toBe(403);
      // Its own tenant header is fine and still shows only its own drawer.
      const own = await as(SC).get("/cash/sessions").set("x-tenant-id", systemTenant);
      expect(own.status).toBe(200);
      expect(own.body.data).toHaveLength(1);
      await expectSchoolUntouched();
    });

    it("sees a student only through the one-by-one plan lookup: no fees, no family, no marks", async () => {
      const P = await createSchool();
      const res = await as(SC).get(`/cash/plans/students/lookup?student=${P.students[0].uniqueId}`);
      expect(res.status).toBe(200);
      expect(Object.keys(res.body.data).sort()).toEqual(["enabled", "plan", "priceMonthly", "school", "student"]);
      expect(Object.keys(res.body.data.student).sort()).toEqual(["className", "id", "isCurrent", "name", "sectionName", "uniqueId"]);
      expect(JSON.stringify(res.body.data)).not.toMatch(/phone|email|parent|address/i);
    });
  });

  describe("a super admin", () => {
    it("with ?tenantId=<school> still gets only the platform's own drawers and requests", async () => {
      const mineOnly = (rows: any[]) => rows.every((x) => /^CD-ACD-/.test(x.number ?? x.sessionNumber));
      for (const headers of [{}, { "x-tenant-id": S.tenantId }]) {
        const q = Object.keys(headers).length ? "" : `tenantId=${S.tenantId}&`;
        const sessions = await as(owner).get(`/cash/sessions?${q}limit=100`).set(headers);
        expect(sessions.status).toBe(200);
        expect(sessions.body.data.length).toBeGreaterThanOrEqual(1);
        expect(mineOnly(sessions.body.data)).toBe(true);
        expect(sessions.body.data.some((x: any) => [s.closedDrawer, s.openDrawer].includes(x.id))).toBe(false);
        const entries = await as(owner).get(`/cash/entries?${q}limit=100`).set(headers);
        expect(entries.status).toBe(200);
        expect(mineOnly(entries.body.data)).toBe(true);
        expect((await as(owner).get(`/cash/entries?${q}sessionId=${s.closedDrawer}`).set(headers)).body.meta.total).toBe(0);
        expect((await as(owner).get(`/cash/sessions?${q}cashierId=${K.id}`).set(headers)).body.data).toEqual([]);
        expect((await as(owner).get(`/cash/sessions/${s.closedDrawer}?${q}`).set(headers)).status).toBe(404);
        expect((await as(owner).get(`/cash/sessions/${s.closedDrawer}/report.pdf?${q}`).set(headers)).status).toBe(404);
        const day = (await as(owner).get(`/cash/daybook?${q}`).set(headers)).body.data;
        expect(day.receipts.every((r: any) => r.source === "PLAN_PAYMENT")).toBe(true);
        expect(mineOnly(day.sessions)).toBe(true);
        const reversals = (await as(owner).get(`/cash/reversals?${q}limit=100`).set(headers)).body.data;
        expect(reversals.every((r: any) => r.kind === "PLAN")).toBe(true);
        expect(reversals.some((r: any) => r.id === s.reversal)).toBe(false);
        const cashiers = (await as(owner).get(`/cash/cashiers?${q}`).set(headers)).body.data;
        expect(cashiers.every((c: any) => /^SC-/.test(c.uniqueId))).toBe(true);
        expect(cashiers.some((c: any) => c.id === SC.id)).toBe(true);
      }
    });

    it("cannot confirm a school's drawer, decide a school's request or change a school's cashier", async () => {
      const body = { tenantId: S.tenantId };
      expect((await as(owner).post(`/cash/sessions/${s.closedDrawer}/confirm`, { receivedAmount: 2400, ...body })).status).toBe(404);
      expect((await as(owner).post(`/cash/sessions/${s.closedDrawer}/confirm?tenantId=${S.tenantId}`, { receivedAmount: 2400 })).status).toBe(404);
      expect((await as(owner).post(`/cash/reversals/${s.reversal}/approve`, body)).status).toBe(404);
      expect((await as(owner).post(`/cash/reversals/${s.reversal}/reject`, { note: "not ours", ...body })).status).toBe(404);
      expect((await as(owner).post("/cash/reversals", { paymentId: s.payment, reason: "From above", ...body })).status).toBe(404);
      expect((await as(owner).patch(`/cash/cashiers/${K.id}`, { isActive: false, ...body })).status).toBe(404);
      expect((await as(owner).patch(`/cash/cashiers/${K.id}`, { firstName: "Renamed" }).set("x-tenant-id", S.tenantId)).status).toBe(404);
      // a cashier account made "for" a school is still a platform account
      const made = await as(owner).post("/cash/cashiers", { firstName: "Sadia", phone: `0300${String(Math.floor(Math.random() * 1e7)).padStart(7, "0")}`, email: `sc-${rnd(8).toLowerCase()}@acadivo.test`, password: "Temp@12345", ...body });
      expect(made.status).toBe(201);
      expect(made.body.data.uniqueId).toMatch(/^SC-\d{4,}$/);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: made.body.data.id } });
      expect([row.role, row.tenantId]).toEqual(["SUPER_CASHIER", systemTenant]);
      // no drawer, no counter
      for (const t of [as(owner).get("/cash/session/current"), as(owner).post("/cash/entries", { source: "EXPENSE", amount: 1, description: "x" }), as(owner).get("/cash/dashboard"), as(owner).get("/cash/wallets"), as(owner).get("/cash/students?search=a"), as(owner).post(`/cash/fines/${s.loan}/pay`)]) {
        expect((await t).status).toBe(403);
      }
      expect((await prisma.user.findUniqueOrThrow({ where: { id: K.id } })).firstName).toBe("Kashif");
      await expectSchoolUntouched();
    });

    it("a sub super admin needs SUBSCRIPTIONS_MANAGE for money and SUPER_ADMINS_MANAGE for cashier accounts", async () => {
      const ads = await makeSuperAdmin(["ADS_MANAGE"]);
      const sales = await makeSuperAdmin(["SUBSCRIPTIONS_MANAGE"]);
      const people = await makeSuperAdmin(["SUPER_ADMINS_MANAGE"]);
      const P = await createSchool();
      const basic = await prisma.platformPlan.findFirstOrThrow({ where: { tier: "BASIC", isActive: true }, orderBy: { sortOrder: "asc" } });
      const sale = await as(sales).post("/cash/plans/school-payments", { schoolId: P.tenantId, planId: basic.id, billingCycle: "MONTHLY", periods: 1, payment: { method: "BANK_TRANSFER", amount: Number(basic.priceMonthly), reference: ref() } });
      expect(sale.status).toBe(201);
      const pid = sale.body.data.payment.id;
      const scDrawer = (await as(SC).get("/cash/session/current")).body.data.session.id;
      const pending = await prisma.paymentReversal.create({ data: { tenantId: systemTenant, kind: "PLAN", paymentId: pid, activeKey: pid, amount: basic.priceMonthly, reason: "test request", requestedBy: SC.id } });

      const money = (who: U): Array<[string, any]> => [
        ["sessions", as(who).get("/cash/sessions")],
        ["session", as(who).get(`/cash/sessions/${scDrawer}`)],
        ["slip", as(who).get(`/cash/sessions/${scDrawer}/report.pdf`)],
        ["confirm", as(who).post(`/cash/sessions/${scDrawer}/confirm`, { receivedAmount: 0 })],
        ["entries", as(who).get("/cash/entries")],
        ["daybook", as(who).get("/cash/daybook")],
        ["reversals", as(who).get("/cash/reversals")],
        ["reverse", as(who).post("/cash/reversals", { paymentId: pid, reason: "No permission" })],
        ["approve", as(who).post(`/cash/reversals/${pending.id}/approve`, {})],
        ["reject", as(who).post(`/cash/reversals/${pending.id}/reject`, { note: "No permission" })],
        ["catalog", as(who).get("/cash/plans/catalog")],
        ["schools", as(who).get("/cash/plans/schools")],
        ["sell", as(who).post("/cash/plans/school-payments", { schoolId: P.tenantId, planId: basic.id, billingCycle: "MONTHLY", periods: 1, payment: { method: "BANK_TRANSFER", amount: Number(basic.priceMonthly), reference: ref() } })],
        ["lookup", as(who).get(`/cash/plans/students/lookup?student=${P.students[0].uniqueId}`)],
        ["sell student", as(who).post("/cash/plans/student-payments", { student: P.students[0].uniqueId, months: 1, payment: { method: "BANK_TRANSFER", amount: 199, reference: ref() } })],
        ["ledger", as(who).get("/cash/plans/payments")],
        ["receipt", as(who).get(`/cash/plans/payments/${pid}/receipt`)],
        ["receipt pdf", as(who).get(`/cash/plans/payments/${pid}/receipt.pdf`)],
        ["summary", as(who).get("/cash/plans/summary")],
      ];
      for (const who of [ads, people]) {
        for (const [what, req] of money(who)) {
          const res = await req;
          expect([what, res.status, code(res)]).toEqual([what, 403, "SA_PERMISSION_DENIED"]);
        }
      }
      const accounts = (who: U): Array<[string, any]> => [
        ["list", as(who).get("/cash/cashiers")],
        ["create", as(who).post("/cash/cashiers", { firstName: "Nope", phone: "03001112224", email: `no-${rnd(8).toLowerCase()}@acadivo.test`, password: "Temp@12345" })],
        ["edit", as(who).patch(`/cash/cashiers/${SC.id}`, { isActive: false })],
      ];
      for (const who of [ads, sales]) {
        for (const [what, req] of accounts(who)) {
          const res = await req;
          expect([what, res.status, code(res)]).toEqual([what, 403, "SA_PERMISSION_DENIED"]);
        }
      }
      // Nothing happened to the request, the payment or the account.
      expect((await prisma.paymentReversal.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("PENDING");
      expect((await prisma.billingPayment.findUniqueOrThrow({ where: { id: pid } })).status).toBe("COMPLETED");
      expect((await prisma.user.findUniqueOrThrow({ where: { id: SC.id } })).isActive).toBe(true);
      expect(await prisma.billingPayment.count({ where: { tenantId: P.tenantId } })).toBe(1);

      // With the permission each part works.
      expect((await as(people).get("/cash/cashiers")).status).toBe(200);
      expect((await as(sales).get("/cash/plans/summary")).status).toBe(200);
      const done = await as(sales).post(`/cash/reversals/${pending.id}/reject`, { note: "Only a test request" });
      expect(done.status).toBe(200);
    });
  });

  describe("a school's cashier", () => {
    it("cannot reach another school's fees, wallets, fines, receipts, requests or drawers", async () => {
      const notFound: Array<[string, any]> = [
        ["fee", as(KO).get(`/fee/records/${s.fee}`)],
        ["instalments", as(KO).get(`/fee/records/${s.fee}/installments`)],
        ["pay", as(KO).post(`/fee/records/${s.openFee}/payments`, { amount: 900, method: "CASH" })],
        ["remind", as(KO).post(`/fee/records/${s.openFee}/remind`, {})],
        ["payment", as(KO).get(`/fee/payments/${s.payment}`)],
        ["receipt", as(KO).get(`/fee/payments/${s.payment}/receipt`)],
        ["receipt pdf", as(KO).get(`/fee/payments/${s.payment}/receipt.pdf`)],
        ["top-up", as(KO).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 100, method: "CASH" })],
        ["top-up by slip", as(KO).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 100, method: "BANK_TRANSFER", reference: "X-1" })],
        ["fine", as(KO).post(`/cash/fines/${s.loan}/pay`)],
        ["reverse", as(KO).post("/cash/reversals", { paymentId: s.payment, reason: "Not my school" })],
        ["drawer", as(KO).get(`/cash/sessions/${s.closedDrawer}`)],
        ["open drawer", as(KO).get(`/cash/sessions/${s.openDrawer}`)],
        ["slip", as(KO).get(`/cash/sessions/${s.closedDrawer}/report.pdf`)],
      ];
      for (const [what, req] of notFound) expect([what, (await req).status]).toEqual([what, 404]);
      const student = await as(KO).get(`/fee/student/${S.s1.id}`);
      expect([403, 404]).toContain(student.status);

      // Lists hold nothing of the other school.
      const records = await as(KO).get(`/fee/records?studentId=${S.s1.id}`);
      expect(records.status).toBe(404); // the student does not exist for this school
      expect(records.body.data).toBeUndefined();
      expect((await as(KO).get(`/fee/payments?feeRecordId=${s.fee}`)).body.data).toEqual([]);
      expect((await as(KO).get(`/cash/students?search=${S.s1.uniqueId}`)).body.data).toEqual([]);
      expect((await as(KO).get(`/cash/wallets?search=${S.s1.uniqueId}`)).body.data).toEqual([]);
      expect((await as(KO).get("/cash/fines")).body.data).toEqual([]);
      expect((await as(KO).get(`/cash/entries?sessionId=${s.closedDrawer}`)).body.meta.total).toBe(0);
      expect((await as(KO).get(`/cash/sessions?cashierId=${K.id}`)).body.data.every((x: any) => x.cashier.id === KO.id)).toBe(true);
      expect((await as(KO).get("/cash/reversals")).body.data).toEqual([]);
      expect((await as(KO).get("/cash/daybook")).body.data.receipts).toEqual([]);
      expect((await as(KO).get("/cash/dashboard")).body.data.today.received).toBe(0);

      // Naming the other school is refused outright.
      for (const t of [
        as(KO).get(`/cash/sessions?tenantId=${S.tenantId}`),
        as(KO).get("/cash/sessions").set("x-tenant-id", S.tenantId),
        as(KO).get(`/fee/records?tenantId=${S.tenantId}`),
        as(KO).get(`/fee/records/${s.fee}`).set("x-tenant-id", S.tenantId),
        as(KO).post(`/fee/records/${s.openFee}/payments`, { amount: 900, method: "CASH", tenantId: S.tenantId }),
        as(KO).get(`/cash/wallets?tenantId=${S.tenantId}`),
      ]) {
        expect((await t).status).toBe(403);
      }
      expect((await as(KO).get("/cash/session/current")).body.data.session.expected).toBe(0);
      await expectSchoolUntouched();
    });

    it("cannot reach a colleague's drawer or decide anything, in the same school", async () => {
      const K2 = await makeCashier(S, "Kiran");
      expect((await as(K2).get(`/cash/sessions/${s.closedDrawer}`)).status).toBe(404);
      expect((await as(K2).get(`/cash/sessions/${s.closedDrawer}/report.pdf`)).status).toBe(404);
      expect((await as(K2).get(`/cash/sessions?cashierId=${K.id}`)).body.data).toEqual([]);
      expect((await as(K2).get(`/cash/entries?cashierId=${K.id}`)).body.data).toEqual([]);
      expect((await as(K2).post("/cash/reversals", { paymentId: s.payment, reason: "Not my receipt" })).status).toBe(403);
      expect((await as(K2).post(`/cash/sessions/${s.closedDrawer}/confirm`, { receivedAmount: 2400 })).status).toBe(403);
      // a colleague's open drawer does not let me take cash
      expect(code(await as(K2).post(`/fee/records/${s.openFee}/payments`, { amount: 900, method: "CASH" }))).toBe("CASH_DRAWER_CLOSED");
      await expectSchoolUntouched();
    });

    it("has no way into the platform's plan sales (nor has the school's office)", async () => {
      const basic = await prisma.platformPlan.findFirstOrThrow({ where: { tier: "BASIC", isActive: true }, orderBy: { sortOrder: "asc" } });
      const planPayment = await prisma.billingPayment.findFirst({ where: { status: "COMPLETED" } });
      const pid = planPayment?.id ?? NOBODY;
      for (const who of [K, S.principal, S.admin]) {
        const tries: Array<[string, any]> = [
          ["catalog", as(who).get("/cash/plans/catalog")],
          ["schools", as(who).get("/cash/plans/schools")],
          ["sell", as(who).post("/cash/plans/school-payments", { schoolId: S.tenantId, planId: basic.id, billingCycle: "MONTHLY", periods: 1, payment: { method: "CASH", amount: Number(basic.priceMonthly) } })],
          ["lookup", as(who).get(`/cash/plans/students/lookup?student=${S.s1.uniqueId}`)],
          ["sell student", as(who).post("/cash/plans/student-payments", { student: S.s1.uniqueId, months: 1, payment: { method: "CASH", amount: 199 } })],
          ["ledger", as(who).get("/cash/plans/payments")],
          ["receipt", as(who).get(`/cash/plans/payments/${pid}/receipt`)],
          ["receipt pdf", as(who).get(`/cash/plans/payments/${pid}/receipt.pdf`)],
          ["summary", as(who).get("/cash/plans/summary")],
        ];
        for (const [what, req] of tries) expect([what, (await req).status]).toEqual([what, 403]);
      }
      expect((await prisma.tenant.findUniqueOrThrow({ where: { id: S.tenantId } })).subscriptionPlan).not.toBe("BASIC");
      // other narrow and school roles: no cash office at all
      for (const who of [S.classTeacher, S.s1, S.parent1]) {
        for (const path of ["/cash/session/current", "/cash/sessions", "/cash/daybook", "/cash/dashboard", "/cash/reversals", "/cash/cashiers", "/cash/students?search=a", "/cash/plans/catalog"]) {
          expect([path, (await as(who).get(path)).status]).toEqual([path, 403]);
        }
      }
      expect((await request(app).get("/api/v1/cash/session/current")).status).toBe(401);
    });
  });

  describe("another school's office", () => {
    it("the principal of school B cannot confirm school A's drawer or decide school A's request", async () => {
      for (const who of [O.principal, O.admin]) {
        expect((await as(who).get(`/cash/sessions/${s.closedDrawer}`)).status).toBe(404);
        expect((await as(who).get(`/cash/sessions/${s.closedDrawer}/report.pdf`)).status).toBe(404);
        const confirm = await as(who).post(`/cash/sessions/${s.closedDrawer}/confirm`, { receivedAmount: 2400 });
        expect([confirm.status, code(confirm)]).toEqual([404, "CASH_SESSION_NOT_FOUND"]);
        const approve = await as(who).post(`/cash/reversals/${s.reversal}/approve`, {});
        expect([approve.status, code(approve)]).toEqual([404, "REVERSAL_NOT_FOUND"]);
        expect((await as(who).post(`/cash/reversals/${s.reversal}/reject`, { note: "not mine" })).status).toBe(404);
        expect((await as(who).post("/cash/reversals", { paymentId: s.payment, reason: "Across schools" })).status).toBe(404);
        expect((await as(who).patch(`/cash/cashiers/${K.id}`, { isActive: false })).status).toBe(404);
        expect((await as(who).get("/cash/cashiers")).body.data.map((c: any) => c.id)).toEqual([KO.id]);
        expect((await as(who).get("/cash/sessions")).body.data.every((x: any) => x.cashier.id === KO.id)).toBe(true);
        expect((await as(who).get("/cash/reversals")).body.data).toEqual([]);
        expect((await as(who).get(`/cash/sessions?tenantId=${S.tenantId}`)).status).toBe(403);
        expect((await as(who).post(`/cash/sessions/${s.closedDrawer}/confirm`, { receivedAmount: 2400 }).set("x-tenant-id", S.tenantId)).status).toBe(403);
      }
      await expectSchoolUntouched();
      // school A's own office can
      expect((await as(S.principal).post(`/cash/sessions/${s.closedDrawer}/confirm`, { receivedAmount: 2400 })).status).toBe(200);
    });
  });

  describe("cashier accounts", () => {
    let N: School;
    let first: any;

    beforeAll(async () => {
      N = await makeSchool();
    });

    it("the office creates the school's cashiers: CSH-<code>-0001, first sign-in by text message", async () => {
      const res = await as(N.principal).post("/cash/cashiers", { firstName: "Kashif", lastName: "Mehmood", phone: "0300-1234567" });
      expect(res.status).toBe(201);
      first = res.body.data;
      expect(first).toMatchObject({ uniqueId: `CSH-${N.code}-0001`, firstName: "Kashif", lastName: "Mehmood", name: "Kashif Mehmood", phone: "+923001234567", email: null, isActive: true, passwordSetupRequired: true, mustChangePassword: false, lastLoginAt: null, openSession: null });
      expect(JSON.stringify(first)).not.toMatch(/passwordHash/);
      const row = await prisma.user.findUniqueOrThrow({ where: { id: first.id } });
      expect([row.role, row.tenantId, row.createdBy]).toEqual(["CASHIER", N.tenantId, N.principal.id]);
      // no password yet: nobody signs in with any
      expect((await loginViaApi(first.uniqueId, "Temp@12345")).res.status).not.toBe(200);

      const second = await as(N.admin).post("/cash/cashiers", { firstName: "Kiran", phone: "03219876543", email: "Kiran.Cash@School.Test", password: "Temp@12345", role: "SUPER_CASHIER", tenantId: N.tenantId });
      expect(second.status).toBe(201);
      expect(second.body.data).toMatchObject({ uniqueId: `CSH-${N.code}-0002`, email: "kiran.cash@school.test", passwordSetupRequired: false, mustChangePassword: true, lastName: "" });
      expect((await prisma.user.findUniqueOrThrow({ where: { id: second.body.data.id } })).role).toBe("CASHIER");

      const list = await as(N.principal).get("/cash/cashiers");
      expect(list.status).toBe(200);
      expect(list.body.data.map((c: any) => c.uniqueId)).toEqual([`CSH-${N.code}-0001`, `CSH-${N.code}-0002`]);
    });

    it("checks the phone number, the email and the password", async () => {
      const bad = await as(N.principal).post("/cash/cashiers", { firstName: "Bad", phone: "12345678" });
      expect(bad.status).toBe(400);
      expect(code(bad)).toBe("INVALID_PHONE");
      expect((await as(N.principal).post("/cash/cashiers", { firstName: "Bad", phone: "0300" })).status).toBe(400);
      expect((await as(N.principal).post("/cash/cashiers", { phone: "03001234567" })).status).toBe(400);
      expect((await as(N.principal).post("/cash/cashiers", { firstName: "Bad", phone: "03001234567", email: "not-an-email" })).status).toBe(400);
      expect((await as(N.principal).post("/cash/cashiers", { firstName: "Bad", phone: "03001234567", password: "weak" })).status).toBe(400);
      const dup = await as(N.principal).post("/cash/cashiers", { firstName: "Copy", phone: "03001234567", email: "KIRAN.cash@school.test" });
      expect(dup.status).toBe(409);
      expect(code(dup)).toBe("EMAIL_EXISTS");
      expect((await as(N.principal).patch(`/cash/cashiers/${first.id}`, { email: "kiran.cash@school.test" })).status).toBe(409);
      expect(code(await as(N.principal).patch(`/cash/cashiers/${first.id}`, { phone: "999" }))).toBe("VALIDATION_ERROR");
      expect(code(await as(N.principal).patch(`/cash/cashiers/${first.id}`, { phone: "12345678" }))).toBe("INVALID_PHONE");
      expect((await as(N.principal).patch(`/cash/cashiers/${first.id}`, {})).status).toBe(400);
      expect(await prisma.user.count({ where: { tenantId: N.tenantId, role: "CASHIER" } })).toBe(2);
      // a cashier manages no accounts
      const me = await makeCashier(N);
      expect((await as(me).get("/cash/cashiers")).status).toBe(403);
      expect((await as(me).post("/cash/cashiers", { firstName: "Friend", phone: "03001234567" })).status).toBe(403);
      expect((await as(me).patch(`/cash/cashiers/${me.id}`, { isActive: true })).status).toBe(403);
    });

    it("a password chosen by the office only opens the step to choose one's own", async () => {
      const id = `CSH-${N.code}-0002`;
      const temp = await loginViaApi(id, "Temp@12345");
      expect(temp.res.status).toBe(403);
      expect(code(temp.res)).toBe("PASSWORD_SETUP_REQUIRED");
      expect(temp.res.body.error.details).toMatchObject({ reason: "TEMPORARY_PASSWORD", uniqueId: id });
      expect(temp.token).toBeUndefined();
      const setupToken = temp.res.body.error.details.setupToken;

      const same = await request(app).post("/api/v1/auth/first-login/set-password").send({ uniqueId: id, setupToken, newPassword: "Temp@12345" });
      expect(same.status).toBe(400);
      const own = await request(app).post("/api/v1/auth/first-login/set-password").send({ uniqueId: id, setupToken, newPassword: "MyOwn@98765" });
      expect(own.status).toBe(200);
      const token = own.body.data.tokens.accessToken;
      expect(own.body.data.user).toMatchObject({ role: "CASHIER", uniqueId: id });

      // signed in: the drawer works, nothing else of the school does
      const cur = await request(app).get("/api/v1/cash/session/current").set({ Authorization: `Bearer ${token}` });
      expect(cur.status).toBe(200);
      for (const path of ["/school-admin/dashboard", "/communication/messages", "/notices", "/upload", "/principal/dashboard"]) {
        expect([path, (await request(app).get(`/api/v1${path}`).set({ Authorization: `Bearer ${token}` })).status === 200]).toEqual([path, false]);
      }
      expect((await loginViaApi(id, "Temp@12345")).res.status).toBe(401);
      const again = await loginViaApi(id, "MyOwn@98765");
      expect(again.res.status).toBe(200);
      const listed = (await as(N.principal).get("/cash/cashiers")).body.data.find((c: any) => c.uniqueId === id);
      expect(listed).toMatchObject({ mustChangePassword: false, passwordSetupRequired: false });
      expect(listed.lastLoginAt).toBeTruthy();
    });

    it("cannot be switched off while their drawer is open; switched off means signed out at once", async () => {
      const id = `CSH-${N.code}-0002`;
      const { token } = await loginViaApi(id, "MyOwn@98765");
      const me = { token: token! };
      const row = await prisma.user.findFirstOrThrow({ where: { uniqueId: id } });
      const drawer = (await as(me).post("/cash/session/open", { openingFloat: 250 })).body.data;
      const listed = (await as(N.principal).get("/cash/cashiers")).body.data.find((c: any) => c.id === row.id);
      expect(listed.openSession).toMatchObject({ id: drawer.id, number: drawer.number, expected: 250 });

      const blocked = await as(N.principal).patch(`/cash/cashiers/${row.id}`, { isActive: false });
      expect(blocked.status).toBe(409);
      expect(code(blocked)).toBe("DRAWER_STILL_OPEN");
      // the general "switch a user off" door of the office holds the same rule
      const sideDoor = await as(N.principal).post(`/school-admin/users/${row.id}/deactivate`);
      expect([sideDoor.status, code(sideDoor)]).toEqual([409, "DRAWER_STILL_OPEN"]);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: row.id } })).isActive).toBe(true);
      expect((await as(me).get("/cash/session/current")).status).toBe(200);
      // other changes are fine while the drawer is open
      expect((await as(N.principal).patch(`/cash/cashiers/${row.id}`, { lastName: "Bibi" })).body.data.name).toBe("Kiran Bibi");

      await as(me).post("/cash/session/close", { countedAmount: 250 }).expect(200);
      const off = await as(N.principal).patch(`/cash/cashiers/${row.id}`, { isActive: false });
      expect(off.status).toBe(200);
      expect(off.body.data).toMatchObject({ isActive: false, openSession: null });

      const old = await as(me).get("/cash/session/current");
      expect(old.status).toBe(401);
      expect((await as(me).post("/cash/session/open", { openingFloat: 0 })).status).toBe(401);
      const signIn = await loginViaApi(id, "MyOwn@98765");
      expect(signIn.res.status).not.toBe(200);
      expect(signIn.token).toBeUndefined();
      // the closed drawer is still there for the office to confirm
      expect((await as(N.admin).post(`/cash/sessions/${drawer.id}/confirm`, { receivedAmount: 250 })).status).toBe(200);

      // switched on again, with a new temporary password: the old sign-in stays dead
      const on = await as(N.principal).patch(`/cash/cashiers/${row.id}`, { isActive: true, password: "Again@12345" });
      expect(on.body.data).toMatchObject({ isActive: true, mustChangePassword: true });
      expect((await loginViaApi(id, "MyOwn@98765")).res.status).toBe(401);
      expect(code((await loginViaApi(id, "Again@12345")).res)).toBe("PASSWORD_SETUP_REQUIRED");
    });

    it("super cashiers are made by a super admin only: SC-xxxx, with email and a temporary password", async () => {
      const missing = await as(owner).post("/cash/cashiers", { firstName: "Sana", phone: "03001234567" });
      expect(missing.status).toBe(400);
      expect((await as(owner).post("/cash/cashiers", { firstName: "Sana", phone: "03001234567", email: `a-${rnd(6).toLowerCase()}@acadivo.test` })).status).toBe(400);
      const email = `sc-${rnd(8).toLowerCase()}@acadivo.test`;
      // The platform's accounts stay in the database between runs, and no two cashiers share a number.
      const own7 = String(Date.now()).slice(-7);
      const res = await as(owner).post("/cash/cashiers", { firstName: "Sana", lastName: "Riaz", phone: `0333 ${own7}`, email, password: "Temp@12345" });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ name: "Sana Riaz", phone: `+92333${own7}`, email, isActive: true, passwordSetupRequired: false, mustChangePassword: true, openSession: null });
      expect(res.body.data.uniqueId).toMatch(/^SC-\d{4}$/);
      const next = await as(owner).post("/cash/cashiers", { firstName: "Saad", phone: `0334${own7}`, email: `sc-${rnd(8).toLowerCase()}@acadivo.test`, password: "Temp@12345" });
      expect(Number(next.body.data.uniqueId.slice(3))).toBe(Number(res.body.data.uniqueId.slice(3)) + 1);
      expect(code(await as(owner).post("/cash/cashiers", { firstName: "Copy", phone: `0335${own7}`, email: email.toUpperCase(), password: "Temp@12345" }))).toBe("EMAIL_EXISTS");

      const temp = await loginViaApi(res.body.data.uniqueId, "Temp@12345");
      expect(temp.res.status).toBe(403);
      expect(code(temp.res)).toBe("PASSWORD_SETUP_REQUIRED");
      const own = await request(app).post("/api/v1/auth/first-login/set-password").send({ uniqueId: res.body.data.uniqueId, setupToken: temp.res.body.error.details.setupToken, newPassword: "MyOwn@98765" });
      expect(own.status).toBe(200);
      expect(own.body.data.user.role).toBe("SUPER_CASHIER");
      const me = { token: own.body.data.tokens.accessToken as string };
      expect((await as(me).get("/cash/plans/catalog")).status).toBe(200);
      expect((await as(me).get("/cash/wallets")).status).toBe(403);
      expect((await as(me).get("/super-admin/schools")).status).toBe(403);

      // open drawer blocks switching off here too
      await as(me).post("/cash/session/open", { openingFloat: 0 }).expect(201);
      expect(code(await as(owner).patch(`/cash/cashiers/${res.body.data.id}`, { isActive: false }))).toBe("DRAWER_STILL_OPEN");
      await as(me).post("/cash/session/close", { countedAmount: 0 }).expect(200);
      expect((await as(owner).patch(`/cash/cashiers/${res.body.data.id}`, { isActive: false })).status).toBe(200);
      expect((await as(me).get("/cash/plans/catalog")).status).toBe(401);
    });

    it("a principal can neither create nor see nor change a super cashier", async () => {
      const list = (await as(N.principal).get("/cash/cashiers")).body.data;
      expect(list.every((c: any) => c.uniqueId.startsWith(`CSH-${N.code}-`))).toBe(true);
      expect(list.some((c: any) => c.id === SC.id)).toBe(false);
      expect((await as(N.principal).patch(`/cash/cashiers/${SC.id}`, { isActive: false })).status).toBe(404);
      expect((await as(N.principal).patch(`/cash/cashiers/${SC.id}`, { password: "Taken@12345" })).status).toBe(404);
      // nor the principal's own or a teacher's account through this door
      expect((await as(N.principal).patch(`/cash/cashiers/${N.admin.id}`, { isActive: false })).status).toBe(404);
      expect((await as(N.principal).patch(`/cash/cashiers/${N.classTeacher.id}`, { password: "Taken@12345" })).status).toBe(404);
      const before = await prisma.user.count({ where: { role: "SUPER_CASHIER" } });
      const tried = await as(N.principal).post("/cash/cashiers", { firstName: "Sneaky", phone: "03001234599", email: `x-${rnd(6).toLowerCase()}@school.test`, password: "Temp@12345", role: "SUPER_CASHIER", tenantId: N.tenantId });
      expect(tried.status).toBe(201);
      expect(tried.body.data.uniqueId).toMatch(new RegExp(`^CSH-${N.code}-`));
      expect(await prisma.user.count({ where: { role: "SUPER_CASHIER" } })).toBe(before);
      expect((await as(N.principal).post("/cash/cashiers", { firstName: "Sneaky", phone: "03001234567", tenantId: systemTenant })).status).toBe(403);
      const sc = await prisma.user.findUniqueOrThrow({ where: { id: SC.id } });
      expect([sc.isActive, sc.passwordHash]).toEqual([true, "x"]);
    });
  });
});
