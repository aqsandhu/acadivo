/**
 * The school cashier's day (docs/CASH_OFFICE_CONTRACT.md): the drawer from opening to the office's
 * confirmation, fees at the counter, canteen top-ups, library fines, the day book and the home
 * figures. Real money situations with exact sums, through the real app.
 */
import { as, binary, closeDrawer, feeRecord, isPdf, ledgerBalance, makeCashier, makeFee, makeSchool, makeStructure, openDrawer, pkDay, prisma, ref, rnd, School, U } from "./cash.fixtures";
import { notifyLog } from "../../src/modules/academic-common/notify";

const code = (res: { body: any }) => res.body?.error?.code;
const expectedOf = async (u: U) => (await as(u).get("/cash/session/current")).body.data.session?.expected;

async function unpaidFine(S: School, borrowerId: string, fine: number, title = `Book ${rnd(4)}`) {
  const book = await prisma.libraryBook.create({ data: { tenantId: S.tenantId, title } });
  const copy = await prisma.libraryCopy.create({ data: { tenantId: S.tenantId, bookId: book.id, accessionNumber: `ACC-${rnd(8)}` } });
  const loan = await prisma.libraryLoan.create({
    data: { tenantId: S.tenantId, copyId: copy.id, bookId: book.id, borrowerId, borrowerRole: "STUDENT", dueDate: new Date(Date.now() - 6 * 86_400_000), returnedAt: new Date(), status: "RETURNED", fineAmount: fine, fineStatus: "UNPAID" },
  });
  return loan.id;
}

describe("cash office: a school cashier's day", () => {
  let S: School;
  let O: School;
  let K: U; // the cashier of the story
  let K2: U; // a second cashier of the same school
  let structure: string;
  let drawerId: string;

  beforeAll(async () => {
    S = await makeSchool();
    O = await makeSchool();
    K = await makeCashier(S, "Kashif");
    K2 = await makeCashier(S, "Kiran");
    structure = await makeStructure(S);
  }, 60000);

  describe("drawer", () => {
    let fee: string;

    it("takes no cash and pays nothing out while the drawer is closed", async () => {
      fee = await makeFee(S, structure, S.s1.id, 5000);
      const pay = await as(K).post(`/fee/records/${fee}/payments`, { amount: 2000, method: "CASH" });
      expect(pay.status).toBe(409);
      expect(code(pay)).toBe("CASH_DRAWER_CLOSED");
      const expense = await as(K).post("/cash/entries", { source: "EXPENSE", amount: 10, description: "Tea" });
      expect(expense.status).toBe(409);
      expect(code(expense)).toBe("CASH_DRAWER_CLOSED");
      const close = await as(K).post("/cash/session/close", { countedAmount: 0 });
      expect(close.status).toBe(409);
      expect((await feeRecord(fee)).balance.toNumber()).toBe(5000);
      const cur = await as(K).get("/cash/session/current");
      expect(cur.status).toBe(200);
      expect(cur.body.data).toEqual({ session: null, entries: [], lastClosed: null });
    });

    it("opens with a float; a second opening is refused", async () => {
      expect((await as(K).post("/cash/session/open", { openingFloat: -5 })).status).toBe(400);
      expect((await as(K).post("/cash/session/open", {})).status).toBe(400);
      const res = await as(K).post("/cash/session/open", { openingFloat: 1000, note: "Float from the office" });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: "OPEN", openingFloat: 1000, cashIn: 0, cashOut: 0, expected: 1000, counted: null, difference: null, receivedAmount: null, openingNote: "Float from the office", cashier: { id: K.id, uniqueId: K.uniqueId } });
      expect(res.body.data.number).toMatch(new RegExp(`^CD-${S.code}-\\d{6}-\\d{2}$`));
      drawerId = res.body.data.id;
      const again = await as(K).post("/cash/session/open", { openingFloat: 0 });
      expect(again.status).toBe(409);
      expect(code(again)).toBe("CASH_DRAWER_ALREADY_OPEN");
    });

    it("two openings at the very same moment: exactly one drawer", async () => {
      const both = await Promise.all([as(K2).post("/cash/session/open", { openingFloat: 500 }), as(K2).post("/cash/session/open", { openingFloat: 500 })]);
      expect(both.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(code(both.find((r) => r.status === 409)!)).toBe("CASH_DRAWER_ALREADY_OPEN");
      expect(await prisma.cashSession.count({ where: { cashierId: K2.id } })).toBe(1);
    });

    it("float + in − out = expected; vouchers are numbered on; no more goes out than the drawer holds", async () => {
      const pay = await as(K).post(`/fee/records/${fee}/payments`, { amount: 2000, method: "CASH" });
      expect(pay.status).toBe(201);
      expect(await expectedOf(K)).toBe(3000);

      const income = await as(K).post("/cash/entries", { source: "OTHER_INCOME", amount: 500, description: "Old newspapers sold", partyName: "Kabari" });
      expect(income.status).toBe(201);
      expect(income.body.data).toMatchObject({ direction: "IN", source: "OTHER_INCOME", amount: 500, sessionId: drawerId, paymentId: null, partyName: "Kabari" });
      const v1 = income.body.data.voucherNumber as string;
      expect(v1).toMatch(new RegExp(`^CV-${S.code}-\\d{6}-\\d{4}$`));

      const expense = await as(K).post("/cash/entries", { source: "EXPENSE", amount: 300, description: "Chalk and markers" });
      expect(expense.status).toBe(201);
      expect(expense.body.data).toMatchObject({ direction: "OUT", source: "EXPENSE", amount: 300 });
      expect(Number(expense.body.data.voucherNumber.slice(-4))).toBe(Number(v1.slice(-4)) + 1);

      // Rs 3,200 in the drawer: Rs 3,200.01 cannot go out.
      const tooMuch = await as(K).post("/cash/entries", { source: "EXPENSE", amount: 3200.01, description: "Generator repair" });
      expect(tooMuch.status).toBe(409);
      expect(code(tooMuch)).toBe("NOT_ENOUGH_CASH");
      expect(tooMuch.body.error.details).toEqual({ inDrawer: 3200 });

      const noSlip = await as(K).post("/cash/entries", { source: "BANK_DEPOSIT", amount: 1000, description: "HBL" });
      expect(noSlip.status).toBe(400);
      expect(code(noSlip)).toBe("REFERENCE_REQUIRED");
      const deposit = await as(K).post("/cash/entries", { source: "BANK_DEPOSIT", amount: 1000, description: "HBL", reference: "SLIP-7781" });
      expect(deposit.status).toBe(201);
      // The refused ones used no voucher number.
      expect(Number(deposit.body.data.voucherNumber.slice(-4))).toBe(Number(v1.slice(-4)) + 2);

      expect((await as(K).post("/cash/entries", { source: "FEE", amount: 10, description: "x" })).status).toBe(400);
      expect((await as(K).post("/cash/entries", { source: "EXPENSE", amount: 0, description: "x" })).status).toBe(400);
      expect((await as(K).post("/cash/entries", { source: "EXPENSE", amount: 10 })).status).toBe(400);

      const cur = (await as(K).get("/cash/session/current")).body.data;
      // 1000 + (2000 + 500) − (300 + 1000)
      expect(cur.session).toMatchObject({ openingFloat: 1000, cashIn: 2500, cashOut: 1300, expected: 2200 });
      expect(cur.entries).toHaveLength(4);
      expect(cur.entries.find((e: any) => e.source === "FEE")).toMatchObject({ amount: 2000, direction: "IN", paymentId: pay.body.data.payment.id, voucherNumber: null, sessionNumber: cur.session.number });
      expect(await ledgerBalance(drawerId)).toBe(2200);
    });

    it("closing: an unknown note is refused, a difference needs a note, the notes counted beat a typed amount", async () => {
      expect((await as(K).post("/cash/session/close", { note: "nothing counted" })).status).toBe(400);
      expect((await as(K).post("/cash/session/close", { denominations: { "3000": 1 } })).status).toBe(400);
      expect((await as(K).post("/cash/session/close", { denominations: { "1000": 1.5 } })).status).toBe(400);

      const short = await as(K).post("/cash/session/close", { countedAmount: 2000 });
      expect(short.status).toBe(400);
      expect(code(short)).toBe("DIFFERENCE_NOTE_REQUIRED");
      expect(short.body.error.details).toEqual({ expected: 2200, counted: 2000, difference: -200 });
      expect((await as(K).get("/cash/session/current")).body.data.session.status).toBe("OPEN");

      notifyLog.length = 0;
      // 2 × 1000 + 2 × 100 = 2200; the typed 9999 is ignored.
      const res = await as(K).post("/cash/session/close", { denominations: { "1000": 2, "100": 2, "50": 0 }, countedAmount: 9999 });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ id: drawerId, status: "CLOSED", expected: 2200, counted: 2200, difference: 0, denominations: { "1000": 2, "100": 2 }, closingNote: null, receivedAmount: null, confirmedBy: null });
      expect(res.body.data.closedAt).toBeTruthy();

      // The office is told, with the drawer to open.
      const told = notifyLog.find((n) => (n.data as any)?.kind === "cash-session" && (n.data as any)?.sessionId === drawerId);
      expect(told).toBeTruthy();
      expect(told!.userIds).toEqual(expect.arrayContaining([S.principal.id, S.admin.id]));
      expect(told!.userIds).not.toContain(K.id);

      const cur = (await as(K).get("/cash/session/current")).body.data;
      expect(cur.session).toBeNull();
      expect(cur.lastClosed).toMatchObject({ id: drawerId, status: "CLOSED", counted: 2200 });
      // closed is closed
      expect(code(await as(K).post("/cash/session/close", { countedAmount: 2200 }))).toBe("CASH_DRAWER_CLOSED");
    });

    it("a short drawer closes with a note that says why", async () => {
      const res = await as(K2).post("/cash/session/close", { countedAmount: 450, note: "Rs 50 short: change given wrongly" });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: "CLOSED", expected: 500, counted: 450, difference: -50, denominations: null, closingNote: "Rs 50 short: change given wrongly" });
    });

    it("an empty note-by-note form sent along with a typed amount does not count as zero", async () => {
      const C = await makeCashier(S, "Counter");
      await openDrawer(C, 750);
      const res = await as(C).post("/cash/session/close", { countedAmount: 750, denominations: { "5000": 0, "1000": 0, "500": 0 } });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ expected: 750, counted: 750, difference: 0, denominations: null });
      // an empty drawer counted note by note is a real count of zero
      const E = await makeCashier(S, "Empty");
      await openDrawer(E, 0);
      const zero = await as(E).post("/cash/session/close", { denominations: { "1000": 0 } });
      expect(zero.body.data).toMatchObject({ status: "CLOSED", expected: 0, counted: 0, difference: 0 });
    });

    it("the office confirms what it received: never the cashier, never an open drawer, never twice", async () => {
      const own = await as(K).post(`/cash/sessions/${drawerId}/confirm`, { receivedAmount: 2200 });
      expect(own.status).toBe(403);

      const K3 = await makeCashier(S, "Komal");
      const open = await openDrawer(K3, 100);
      const early = await as(S.principal).post(`/cash/sessions/${open.id}/confirm`, { receivedAmount: 100 });
      expect(early.status).toBe(409);
      expect(code(early)).toBe("NOT_CLOSED");
      await closeDrawer(K3);

      const differs = await as(S.principal).post(`/cash/sessions/${drawerId}/confirm`, { receivedAmount: 2100 });
      expect(differs.status).toBe(400);
      expect(code(differs)).toBe("DIFFERENCE_NOTE_REQUIRED");
      expect(differs.body.error.details).toMatchObject({ difference: -100 });

      notifyLog.length = 0;
      const res = await as(S.principal).post(`/cash/sessions/${drawerId}/confirm`, { receivedAmount: 2100, note: "One Rs 100 note was torn, sent back" });
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ status: "CONFIRMED", counted: 2200, receivedAmount: 2100, confirmNote: "One Rs 100 note was torn, sent back", confirmedBy: { id: S.principal.id } });
      expect(res.body.data.confirmedAt).toBeTruthy();
      expect(res.body.data.entries).toHaveLength(4);
      expect(notifyLog.some((n) => (n.data as any)?.kind === "cash-session" && (n.data as any)?.sessionId === drawerId && n.userIds.includes(K.id))).toBe(true);

      const twice = await as(S.admin).post(`/cash/sessions/${drawerId}/confirm`, { receivedAmount: 2200 });
      expect(twice.status).toBe(409);
      expect(code(twice)).toBe("ALREADY_CONFIRMED");

      // Equal to the count: no note needed (administration confirms the other drawer).
      const k2 = await prisma.cashSession.findFirstOrThrow({ where: { cashierId: K2.id } });
      const fine = await as(S.admin).post(`/cash/sessions/${k2.id}/confirm`, { receivedAmount: 450 });
      expect(fine.status).toBe(200);
      expect(fine.body.data).toMatchObject({ status: "CONFIRMED", receivedAmount: 450, confirmNote: null });
    });

    it("two confirmations at once: one wins", async () => {
      const K4 = await makeCashier(S, "Kamran");
      const s = await openDrawer(K4, 40);
      await closeDrawer(K4);
      const both = await Promise.all([as(S.principal).post(`/cash/sessions/${s.id}/confirm`, { receivedAmount: 40 }), as(S.admin).post(`/cash/sessions/${s.id}/confirm`, { receivedAmount: 40 })]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it("drawers, their entries and the closing slip: own ones for the cashier, all for the office", async () => {
      const mine = await as(K).get("/cash/sessions");
      expect(mine.status).toBe(200);
      expect(mine.body.data.map((s: any) => s.id)).toEqual([drawerId]);
      expect(mine.body.meta).toMatchObject({ page: 1, total: 1 });
      const office = await as(S.admin).get("/cash/sessions?limit=50");
      expect(office.body.meta.total).toBe(6);
      expect((await as(S.admin).get(`/cash/sessions?cashierId=${K2.id}`)).body.data).toHaveLength(1);
      expect((await as(S.admin).get("/cash/sessions?status=OPEN")).body.data).toHaveLength(0);
      expect((await as(S.admin).get(`/cash/sessions?from=${pkDay(1)}`)).body.data).toHaveLength(0);
      expect((await as(S.admin).get(`/cash/sessions?from=${pkDay(1)}&to=${pkDay(0)}`)).status).toBe(400);

      const k2 = await prisma.cashSession.findFirstOrThrow({ where: { cashierId: K2.id } });
      expect((await as(K).get(`/cash/sessions/${k2.id}`)).status).toBe(404);
      expect((await as(K).get(`/cash/sessions/${k2.id}/report.pdf`)).status).toBe(404);
      const one = await as(K).get(`/cash/sessions/${drawerId}`);
      expect(one.body.data.entries.map((e: any) => e.amount)).toEqual([2000, 500, 300, 1000]);
      expect(one.body.data.bySource).toEqual(
        expect.arrayContaining([
          { source: "FEE", direction: "IN", amount: 2000, count: 1 },
          { source: "OTHER_INCOME", direction: "IN", amount: 500, count: 1 },
          { source: "BANK_DEPOSIT", direction: "OUT", amount: 1000, count: 1 },
          { source: "EXPENSE", direction: "OUT", amount: 300, count: 1 },
        ])
      );

      const entries = await as(K).get(`/cash/entries?sessionId=${drawerId}`);
      expect(entries.body.meta).toMatchObject({ total: 4, totalIn: 2500, totalOut: 1300 });
      expect((await as(K).get("/cash/entries?direction=OUT&source=EXPENSE")).body.meta).toMatchObject({ total: 1, totalIn: 0, totalOut: 300 });
      // somebody else's drawer: nothing of it
      expect((await as(K).get(`/cash/entries?sessionId=${k2.id}`)).body.meta.total).toBe(0);
      expect((await as(S.principal).get("/cash/entries?limit=100")).body.meta).toMatchObject({ total: 4, totalIn: 2500, totalOut: 1300 });

      for (const who of [K, S.principal]) {
        const pdf = await as(who).get(`/cash/sessions/${drawerId}/report.pdf`).buffer(true).parse(binary);
        expect(pdf.status).toBe(200);
        expect(isPdf(pdf)).toBe(true);
        expect(pdf.headers["content-disposition"]).toContain(".pdf");
      }
    });

    it("every step of the drawer is in the audit log, a short drawer with high severity", async () => {
      const rows = await prisma.auditLog.findMany({ where: { tenantId: S.tenantId, entityType: { in: ["CashSession", "CashEntry"] } }, orderBy: { createdAt: "asc" } });
      const of = (id: string) => rows.filter((r) => r.entityId === id).map((r) => [(r.newValues as any).event, r.userId, r.severity]);
      expect(of(drawerId)).toEqual([["CASH_DRAWER_OPENED", K.id, "MEDIUM"], ["CASH_DRAWER_CLOSED", K.id, "MEDIUM"], ["CASH_DRAWER_CONFIRMED", S.principal.id, "HIGH"]]);
      const closed = rows.find((r) => r.entityId === drawerId && (r.newValues as any).event === "CASH_DRAWER_CLOSED")!;
      expect(closed.newValues).toMatchObject({ expected: 2200, counted: 2200, difference: 0 });
      const k2 = await prisma.cashSession.findFirstOrThrow({ where: { cashierId: K2.id } });
      expect(of(k2.id)).toEqual([["CASH_DRAWER_OPENED", K2.id, "MEDIUM"], ["CASH_DRAWER_CLOSED", K2.id, "HIGH"], ["CASH_DRAWER_CONFIRMED", S.admin.id, "MEDIUM"]]);
      const vouchers = rows.filter((r) => r.entityType === "CashEntry" && r.userId === K.id).map((r) => [(r.newValues as any).event, (r.newValues as any).source, (r.newValues as any).amount]);
      expect(vouchers).toEqual([["CASH_ENTRY_ADDED", "OTHER_INCOME", 500], ["CASH_ENTRY_ADDED", "EXPENSE", 300], ["CASH_ENTRY_ADDED", "BANK_DEPOSIT", 1000]]);
    });

    it("the next drawer of the day gets the next number and starts from its own float", async () => {
      const first = await prisma.cashSession.findUniqueOrThrow({ where: { id: drawerId } });
      const next = await openDrawer(K, 200);
      expect(next.number).not.toBe(first.number);
      expect(next.number.slice(0, -2)).toBe(first.number.slice(0, -2));
      expect(next).toMatchObject({ expected: 200, cashIn: 0 });
      // the closed drawer's figures did not move
      const old = await prisma.cashSession.findUniqueOrThrow({ where: { id: drawerId } });
      expect(old.expectedAmount!.toNumber()).toBe(2200);
      expect(await ledgerBalance(drawerId)).toBe(2200);
    });
  });

  describe("fees at the counter", () => {
    let fee: string;
    let session: string;

    beforeAll(async () => {
      session = (await as(K).get("/cash/session/current")).body.data.session.id; // float 200
      fee = await makeFee(S, structure, S.s2.id, 5000);
    });

    it("cash in part, then the rest; never more than is owed", async () => {
      const part = await as(K).post(`/fee/records/${fee}/payments`, { amount: 2000, method: "CASH", paidAt: pkDay(-10), remarks: "Father paid part" });
      expect(part.status).toBe(201);
      expect(part.body.data.record).toMatchObject({ paidAmount: 2000, balance: 3000, status: "PARTIAL" });
      expect(part.body.data.payment).toMatchObject({ amount: 2000, method: "CASH", status: "COMPLETED", receivedBy: K.id });
      expect(part.body.data.payment.receiptNumber).toMatch(new RegExp(`^RCP-${S.code}-\\d{6}-\\d{4}$`));
      // cash is taken now, whatever date is sent
      expect(Date.now() - new Date(part.body.data.payment.paidAt).getTime()).toBeLessThan(60_000);
      expect(await expectedOf(K)).toBe(2200);

      const over = await as(K).post(`/fee/records/${fee}/payments`, { amount: 3000.01, method: "CASH" });
      expect(over.status).toBe(400);
      expect(code(over)).toBe("OVERPAYMENT");
      expect(await expectedOf(K)).toBe(2200);

      const rest = await as(K).post(`/fee/records/${fee}/payments`, { amount: 3000, method: "CASH" });
      expect(rest.status).toBe(201);
      expect(rest.body.data.record).toMatchObject({ paidAmount: 5000, balance: 0, status: "PAID" });
      expect(rest.body.data.payment.receiptNumber).not.toBe(part.body.data.payment.receiptNumber);
      expect(await expectedOf(K)).toBe(5200);

      const paid = await as(K).post(`/fee/records/${fee}/payments`, { amount: 1, method: "CASH" });
      expect(paid.status).toBe(400);
      expect(code(paid)).toBe("ALREADY_PAID");
      expect(await prisma.cashEntry.count({ where: { sessionId: session, source: "FEE" } })).toBe(2);
    });

    it("bank and wallet payments need their number and never touch the drawer", async () => {
      const f = await makeFee(S, structure, S.s3.id, 4000);
      const before = await expectedOf(K);
      const noRef = await as(K).post(`/fee/records/${f}/payments`, { amount: 1500, method: "BANK_TRANSFER" });
      expect(noRef.status).toBe(400);
      expect(code(noRef)).toBe("REFERENCE_REQUIRED");
      const online = await as(K).post(`/fee/records/${f}/payments`, { amount: 1500, method: "ONLINE", transactionId: "X1" });
      expect(online.status).toBe(400);
      expect(code(online)).toBe("INVALID_METHOD");

      const bank = await as(K).post(`/fee/records/${f}/payments`, { amount: 1500, method: "BANK_TRANSFER", transactionId: "HBL-99120", paidAt: pkDay(-2) });
      expect(bank.status).toBe(201);
      expect(bank.body.data.record).toMatchObject({ paidAmount: 1500, balance: 2500, status: "PARTIAL" });
      // the slip keeps its own day
      expect(Date.now() - new Date(bank.body.data.payment.paidAt).getTime()).toBeGreaterThan(86_400_000);
      const wallet = await as(K).post(`/fee/records/${f}/payments`, { amount: 2500, method: "easypaisa", transactionId: "EP-5512" });
      expect(wallet.status).toBe(201);
      expect(wallet.body.data.payment.method).toBe("EASYPAYSA");
      expect(wallet.body.data.record).toMatchObject({ balance: 0, status: "PAID" });

      expect(await expectedOf(K)).toBe(before);
      expect(await prisma.cashEntry.count({ where: { sourceId: { in: [bank.body.data.payment.id, wallet.body.data.payment.id] } } })).toBe(0);
      const future = await as(K).post(`/fee/records/${await makeFee(S, structure, S.s3.id, 100)}/payments`, { amount: 100, method: "CHEQUE", transactionId: "CHQ-1", paidAt: pkDay(3) });
      expect(future.status).toBe(400);
    });

    it("two cash payments at the same moment never overpay the fee or lose a drawer entry", async () => {
      const before = await expectedOf(K);
      // Rs 5,000 owed, two people hand over Rs 3,000 each: only one fits.
      const f1 = await makeFee(S, structure, S.s4.id, 5000);
      const race = await Promise.all([as(K).post(`/fee/records/${f1}/payments`, { amount: 3000, method: "CASH" }), as(K).post(`/fee/records/${f1}/payments`, { amount: 3000, method: "CASH" })]);
      expect(race.map((r) => r.status).sort()).toEqual([201, 400]);
      expect(code(race.find((r) => r.status === 400)!)).toBe("OVERPAYMENT");
      const r1 = await feeRecord(f1);
      expect([r1.paidAmount.toNumber(), r1.balance.toNumber()]).toEqual([3000, 2000]);
      expect(await prisma.feePayment.count({ where: { feeRecordId: f1 } })).toBe(1);
      expect(await expectedOf(K)).toBe(before + 3000);

      // Rs 5,000 owed, twice Rs 2,000 at once: both count, each with its own receipt and drawer entry.
      const f2 = await makeFee(S, structure, S.s5.id, 5000);
      const both = await Promise.all([as(K).post(`/fee/records/${f2}/payments`, { amount: 2000, method: "CASH" }), as(K).post(`/fee/records/${f2}/payments`, { amount: 2000, method: "CASH" })]);
      expect(both.map((r) => r.status)).toEqual([201, 201]);
      const r2 = await feeRecord(f2);
      expect([r2.paidAmount.toNumber(), r2.balance.toNumber(), r2.status]).toEqual([4000, 1000, "PARTIAL"]);
      const receipts = both.map((r) => r.body.data.payment.receiptNumber);
      expect(new Set(receipts).size).toBe(2);
      expect(await prisma.cashEntry.count({ where: { source: "FEE", sourceId: { in: both.map((r) => r.body.data.payment.id) } } })).toBe(2);
      expect(await expectedOf(K)).toBe(before + 7000);
      expect(await ledgerBalance(session)).toBe(before + 7000);
    });

    it("a payment while the drawer is being closed: the closed figure always equals float + entries", async () => {
      for (let round = 0; round < 4; round++) {
        const C = await makeCashier(S, `Racer${round}`);
        const s = await openDrawer(C, 300);
        const f = await makeFee(S, structure, S.s1.id, 1000);
        await as(C).post(`/fee/records/${f}/payments`, { amount: 400, method: "CASH" }).expect(201);
        const [close, pay] = await Promise.all([
          as(C).post("/cash/session/close", { countedAmount: 700, note: "Counted while a parent was still paying" }),
          as(C).post(`/fee/records/${f}/payments`, { amount: 600, method: "CASH" }),
        ]);
        expect(close.status).toBe(200);
        expect([201, 409]).toContain(pay.status);
        const row = await prisma.cashSession.findUniqueOrThrow({ where: { id: s.id } });
        const ledger = await ledgerBalance(s.id);
        expect(row.status).toBe("CLOSED");
        expect(row.expectedAmount!.toNumber()).toBe(ledger);
        const rec = await feeRecord(f);
        if (pay.status === 201) {
          // the payment got in before the count: it is in this drawer and in the closed figure
          expect(ledger).toBe(1300);
          expect(close.body.data).toMatchObject({ expected: 1300, counted: 700, difference: -600 });
          expect(rec.balance.toNumber()).toBe(0);
          expect(await prisma.cashEntry.count({ where: { sessionId: s.id, sourceId: pay.body.data.payment.id } })).toBe(1);
        } else {
          // refused: nothing was written anywhere
          expect(code(pay)).toBe("CASH_DRAWER_CLOSED");
          expect(ledger).toBe(700);
          expect(close.body.data).toMatchObject({ expected: 700, difference: 0 });
          expect(rec.balance.toNumber()).toBe(600);
          expect(await prisma.feePayment.count({ where: { feeRecordId: f } })).toBe(1);
        }
      }
    });

    it("gives the receipt as data and as a PDF", async () => {
      const p = await prisma.feePayment.findFirstOrThrow({ where: { feeRecordId: fee, amount: 3000 } });
      const res = await as(K).get(`/fee/payments/${p.id}/receipt`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ paymentId: p.id, receiptNumber: p.receiptNumber, amount: 3000, feeTotal: 5000, paidToDate: 5000, balance: 0, student: { uniqueId: S.s2.uniqueId } });
      const pdf = await as(K).get(`/fee/payments/${p.id}/receipt.pdf`).buffer(true).parse(binary);
      expect(pdf.status).toBe(200);
      expect(isPdf(pdf)).toBe(true);
      const list = await as(K).get(`/fee/payments?feeRecordId=${fee}`);
      expect(list.status).toBe(200);
      expect(list.body.data.map((x: any) => x.amount).sort()).toEqual([2000, 3000]);
      expect(list.body.data[0].reversal).toBeNull();
    });

    it("sees what is owed and reminds, but cannot change what is owed", async () => {
      const f = await makeFee(S, structure, S.s1.id, 900);
      for (const path of ["/fee/structures", `/fee/student/${S.s1.id}`, "/fee/defaulters", "/fee/summary", "/fee/discounts", "/fee/payments", "/fee/records", `/fee/records/${f}`, `/fee/records/${f}/installments`]) {
        expect([path, (await as(K).get(path)).status]).toEqual([path, 200]);
      }
      expect([200, 201]).toContain((await as(K).post(`/fee/records/${f}/remind`, {})).status);
      expect([200, 201]).toContain((await as(K).post("/fee/reminders/send", {})).status);

      const discount = await as(S.admin).post("/fee/discounts", { studentId: S.s1.id, type: "FIXED", value: 100, category: "OTHER", reason: "test" });
      expect(discount.status).toBe(201);
      const refused: Array<[string, Promise<{ status: number }>]> = [
        ["create structure", as(K).post("/fee/structures", { name: "Lab Fee", feeType: "LAB", amount: 500, frequency: "MONTHLY", academicYear: S.academicYear })],
        ["read one structure", as(K).get(`/fee/structures/${structure}`) as any],
        ["edit structure", as(K).put(`/fee/structures/${structure}`, { amount: 1 })],
        ["delete structure", as(K).del(`/fee/structures/${structure}`) as any],
        ["generate", as(K).post("/fee/records/generate", { feeStructureId: structure, dueDate: pkDay(5) })],
        ["create record", as(K).post("/fee/records", { studentId: S.s1.id, feeStructureId: structure, amount: 10, dueDate: pkDay(5), period: "X" })],
        ["edit record", as(K).put(`/fee/records/${f}`, { discountAmount: 800 })],
        ["move due date", as(K).put(`/fee/records/${f}`, { dueDate: pkDay(60) })],
        ["delete record", as(K).del(`/fee/records/${f}`) as any],
        ["waive", as(K).post(`/fee/records/${f}/waive`, { reason: "be kind" })],
        ["instalments", as(K).post(`/fee/records/${f}/installments`, { count: 2 })],
        ["discount", as(K).post("/fee/discounts", { studentId: S.s1.id, type: "PERCENTAGE", value: 50 })],
        ["sibling discount", as(K).post("/fee/discounts/sibling", { type: "PERCENTAGE", value: 10 })],
        ["edit discount", as(K).put(`/fee/discounts/${discount.body.data.id}`, { value: 900 })],
        ["delete discount", as(K).del(`/fee/discounts/${discount.body.data.id}`) as any],
        ["my fees", as(K).get("/fee/my") as any],
        ["pay online", as(K).post(`/fee/records/${f}/pay-online`, { method: "JAZZCASH" })],
      ];
      for (const [what, req] of refused) expect([what, (await req).status]).toEqual([what, 403]);
      const untouched = await feeRecord(f);
      expect([untouched.finalAmount.toNumber(), untouched.balance.toNumber(), untouched.status, untouched.isDeleted]).toEqual([900, 900, "UNPAID", false]);
      expect((await prisma.feeStructure.findUniqueOrThrow({ where: { id: structure } })).amount.toNumber()).toBe(5000);
    });

    it("the principal's own cash receipt needs no drawer and is in nobody's drawer", async () => {
      const f = await makeFee(S, structure, S.s1.id, 1200);
      const before = await prisma.cashEntry.count({ where: { tenantId: S.tenantId } });
      const res = await as(S.principal).post(`/fee/records/${f}/payments`, { amount: 1200, method: "CASH" });
      expect(res.status).toBe(201);
      expect(res.body.data.record).toMatchObject({ balance: 0, status: "PAID" });
      expect(res.body.data.payment.receivedBy).toBe(S.principal.id);
      expect(await prisma.cashEntry.count({ where: { tenantId: S.tenantId } })).toBe(before);
      expect(await prisma.cashEntry.count({ where: { sourceId: res.body.data.payment.id } })).toBe(0);
      // the office has no drawer to open
      expect((await as(S.principal).post("/cash/session/open", { openingFloat: 0 })).status).toBe(403);
      expect((await as(S.principal).get("/cash/session/current")).status).toBe(403);
    });
  });

  describe("canteen top-ups, library fines and finding a student", () => {
    it("tops a canteen wallet up in cash (into the drawer) or by reference (not into the drawer)", async () => {
      const before = await expectedOf(K);
      const list = await as(K).get("/cash/wallets?search=Sara");
      expect(list.status).toBe(200);
      expect(list.body.data).toEqual([expect.objectContaining({ studentId: S.s1.id, uniqueId: S.s1.uniqueId, balance: 0, sectionName: "A" })]);

      const cash = await as(K).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 500, method: "CASH" });
      expect(cash.status).toBe(201);
      expect(cash.body.data).toEqual({ transactionId: expect.any(String), balance: 500 });
      expect(await expectedOf(K)).toBe(before + 500);
      expect(await prisma.cashEntry.findFirst({ where: { source: "CANTEEN_TOPUP", sourceId: cash.body.data.transactionId } })).toMatchObject({ direction: "IN", cashierId: K.id });

      const noRef = await as(K).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 300, method: "JAZZCASH" });
      expect(noRef.status).toBe(400);
      expect(code(noRef)).toBe("REFERENCE_REQUIRED");
      const byRef = await as(K).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 300, method: "easypaisa", reference: "EP-777", remarks: "Mother sent it" });
      expect(byRef.status).toBe(201);
      expect(byRef.body.data.balance).toBe(800);
      expect(await expectedOf(K)).toBe(before + 500);
      const txn = await prisma.canteenWalletTxn.findUniqueOrThrow({ where: { id: byRef.body.data.transactionId } });
      expect(txn).toMatchObject({ method: "EASYPAYSA", transactionId: "EP-777", recordedBy: K.id, type: "TOPUP" });

      expect((await as(K).get(`/cash/wallets?search=${S.s1.uniqueId}`)).body.data[0].balance).toBe(800);
      const all = await as(K).get("/cash/wallets?limit=2");
      expect(all.body.data).toHaveLength(2);
      expect(all.body.meta).toMatchObject({ total: 5, totalPages: 3 });

      expect((await as(K).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 0, method: "CASH" })).status).toBe(400);
      expect((await as(K).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 50, method: "ONLINE", reference: "x" })).status).toBe(400);
      // a cashier whose drawer is closed takes no cash, but may still enter a bank slip
      const closed = await as(K2).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 50, method: "CASH" });
      expect(closed.status).toBe(409);
      expect(code(closed)).toBe("CASH_DRAWER_CLOSED");
      expect((await as(K2).post(`/cash/wallets/${S.s1.id}/topup`, { amount: 50, method: "BANK_TRANSFER", reference: "MCB-1" })).status).toBe(201);
      expect((await prisma.canteenWallet.findFirstOrThrow({ where: { studentId: S.s1.id } })).balance.toNumber()).toBe(850);
    });

    it("takes a library fine once", async () => {
      const before = await expectedOf(K);
      const loan = await unpaidFine(S, S.s2.id, 120, "Bang-e-Dra");
      await unpaidFine(S, S.s3.id, 80);
      const list = await as(K).get("/cash/fines");
      expect(list.status).toBe(200);
      expect(list.body.meta.total).toBe(2);
      const found = await as(K).get("/cash/fines?search=Bilal");
      expect(found.body.data).toEqual([expect.objectContaining({ loanId: loan, book: "Bang-e-Dra", fine: 120, borrower: expect.objectContaining({ uniqueId: S.s2.uniqueId, role: "STUDENT" }) })]);

      const [a, b] = await Promise.all([as(K).post(`/cash/fines/${loan}/pay`), as(K).post(`/cash/fines/${loan}/pay`)]);
      expect([a.status, b.status].sort()).toEqual([200, 409]);
      expect((a.status === 200 ? a : b).body.data).toEqual({ loanId: loan, amount: 120 });
      const again = await as(K).post(`/cash/fines/${loan}/pay`);
      expect(again.status).toBe(409);
      expect(code(again)).toBe("NO_UNPAID_FINE");
      expect(await expectedOf(K)).toBe(before + 120);
      expect(await prisma.libraryLoan.findUniqueOrThrow({ where: { id: loan } })).toMatchObject({ fineStatus: "PAID", fineSettledBy: K.id });
      expect((await as(K).get("/cash/fines")).body.meta.total).toBe(1);
      expect((await as(K2).post(`/cash/fines/${await unpaidFine(S, S.s3.id, 10)}/pay`)).status).toBe(409); // closed drawer
    });

    it("finds a student at the counter with what is owed and what is late", async () => {
      const T = await makeSchool();
      const C = await makeCashier(T);
      const st = await makeStructure(T);
      await makeFee(T, st, T.s2.id, 1500, -10); // late
      const soon = await makeFee(T, st, T.s2.id, 700, 5);
      await as(T.admin).post(`/fee/records/${soon}/payments`, { amount: 200, method: "CASH" }).expect(201);
      const res = await as(C).get(`/cash/students?search=${T.s2.uniqueId}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual([expect.objectContaining({ studentId: T.s2.id, name: "Bilal Khan", uniqueId: T.s2.uniqueId, className: "Class 5", sectionName: "A", balance: 2000, overdue: 1500 })]);
      expect((await as(C).get("/cash/students?search=bilal kh")).body.data).toHaveLength(1);
      expect((await as(C).get("/cash/students?search=Sara")).body.data[0]).toMatchObject({ balance: 0, overdue: 0 });
      expect((await as(C).get("/cash/students?search=Nobodyatall")).body.data).toEqual([]);
      expect((await as(C).get("/cash/students")).status).toBe(400);
      // a student of another school is never found
      expect((await as(C).get(`/cash/students?search=${O.s1.uniqueId}`)).body.data).toEqual([]);
    });
  });

  describe("day book and the cashier's home", () => {
    let D: School;
    let A: U;
    let B: U;
    let lateFee: string;

    beforeAll(async () => {
      D = await makeSchool();
      A = await makeCashier(D, "Asif");
      B = await makeCashier(D, "Bushra");
      const st = await makeStructure(D);
      await openDrawer(A, 0);
      await openDrawer(B, 50);
      const pay = (who: { token: string }, student: string, amount: number, body: object) => makeFee(D, st, student, amount).then((f) => as(who).post(`/fee/records/${f}/payments`, { amount, ...body }).expect(201));
      await pay(A, D.s1.id, 1000, { method: "CASH" });
      await pay(A, D.s2.id, 400, { method: "BANK_TRANSFER", transactionId: ref() });
      await as(A).post(`/cash/wallets/${D.s1.id}/topup`, { amount: 200, method: "CASH" }).expect(201);
      await as(A).post(`/cash/fines/${await unpaidFine(D, D.s3.id, 50)}/pay`).expect(200);
      await as(A).post("/cash/entries", { source: "EXPENSE", amount: 100, description: "Stamps" }).expect(201);
      await as(A).post("/cash/entries", { source: "BANK_DEPOSIT", amount: 300, description: "UBL", reference: "S-1" }).expect(201);
      await pay(B, D.s3.id, 600, { method: "CASH" });
      await pay(D.principal, D.s4.id, 250, { method: "CASH" });
      // a wrong receipt of A, taken back by the principal at once
      const wrong = await pay(A, D.s5.id, 150, { method: "CASH" });
      await as(D.principal).post("/cash/reversals", { paymentId: wrong.body.data.payment.id, reason: "Entered for the wrong child" }).expect(201);
      lateFee = await makeFee(D, st, D.s5.id, 800, -3);
    }, 60000);

    it("the cashier's day book holds only the cashier's own receipts", async () => {
      const res = await as(A).get("/cash/daybook");
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.date).toBe(pkDay(0));
      // 1000 cash fee + 400 bank fee + 200 top-up + 50 fine; the reversed 150 is not counted
      expect(d.totals).toMatchObject({ received: 1650, cash: 1250, nonCash: 400, expenses: 100, deposits: 300, refunds: 0, reversed: 150 });
      expect(d.byMethod).toEqual(expect.arrayContaining([{ method: "CASH", amount: 1250, count: 3 }, { method: "BANK_TRANSFER", amount: 400, count: 1 }]));
      expect(d.byMethod).toHaveLength(2);
      expect(d.bySource).toEqual([{ source: "FEE", amount: 1400, count: 2 }, { source: "CANTEEN_TOPUP", amount: 200, count: 1 }, { source: "LIBRARY_FINE", amount: 50, count: 1 }]);
      expect(d.byReceiver).toEqual([{ userId: A.id, name: "Asif Cashier", uniqueId: A.uniqueId, role: "CASHIER", amount: 1650, count: 4 }]);
      expect(d.sessions).toHaveLength(1);
      // 0 + (1000 + 200 + 50 + 150) − (100 + 300 + 150 taken back)
      expect(d.sessions[0]).toMatchObject({ cashier: { id: A.id }, cashIn: 1400, cashOut: 550, expected: 850 });
      expect(d.receipts).toHaveLength(5);
      expect(d.receipts.every((r: any) => r.receivedBy.id === A.id)).toBe(true);
      const reversed = d.receipts.find((r: any) => r.status === "REVERSED");
      expect(reversed).toMatchObject({ source: "FEE", amount: 150, method: "CASH", payer: { uniqueId: D.s5.uniqueId }, reversal: { status: "APPROVED" } });
      expect(d.receipts.find((r: any) => r.source === "LIBRARY_FINE")).toMatchObject({ amount: 50, method: "CASH", payer: { uniqueId: D.s3.uniqueId }, receiptNumber: null });
      expect(d.receipts.find((r: any) => r.source === "FEE" && r.amount === 1000).receiptNumber).toMatch(/^RCP-/);
    });

    it("the office's day book holds everybody's, split by who received it", async () => {
      const d = (await as(D.principal).get(`/cash/daybook?date=${pkDay(0)}`)).body.data;
      // A 1650 + B 600 + principal 250
      expect(d.totals).toMatchObject({ received: 2500, cash: 2100, nonCash: 400, expenses: 100, deposits: 300, refunds: 0, reversed: 150 });
      expect(d.byReceiver).toEqual([
        { userId: A.id, name: "Asif Cashier", uniqueId: A.uniqueId, role: "CASHIER", amount: 1650, count: 4 },
        { userId: B.id, name: "Bushra Cashier", uniqueId: B.uniqueId, role: "CASHIER", amount: 600, count: 1 },
        { userId: D.principal.id, name: "Pervaiz Khan", uniqueId: D.principal.uniqueId, role: "PRINCIPAL", amount: 250, count: 1 },
      ]);
      expect(d.bySource.find((s: any) => s.source === "FEE")).toEqual({ source: "FEE", amount: 2250, count: 4 });
      expect(d.sessions).toHaveLength(2);
      expect(d.receipts).toHaveLength(7);
      // another day: nothing
      const y = (await as(D.admin).get(`/cash/daybook?date=${pkDay(-1)}`)).body.data;
      expect(y.totals).toMatchObject({ received: 0, cash: 0, nonCash: 0, reversed: 0 });
      expect(y.receipts).toEqual([]);
      expect((await as(D.admin).get("/cash/daybook?date=31-12-2026")).status).toBe(400);
    });

    it("the cashier's home figures", async () => {
      const res = await as(A).get("/cash/dashboard");
      expect(res.status).toBe(200);
      const d = res.body.data;
      expect(d.session).toMatchObject({ status: "OPEN", expected: 850 });
      expect(d.today).toEqual({ received: 1650, cash: 1250, nonCash: 400, count: 4 });
      expect(d.month).toEqual({ received: 1650, count: 4 });
      expect(d.recent).toHaveLength(5);
      expect(d.pendingReversals).toBe(0);
      expect(d.unconfirmedSessions).toBe(0);
      expect(d.dues).toEqual({ students: 1, amount: 800 });
      expect(d.expiring).toBeUndefined();

      const b = (await as(B).get("/cash/dashboard")).body.data;
      expect(b.today).toEqual({ received: 600, cash: 600, nonCash: 0, count: 1 });
      expect(b.session.expected).toBe(650);
      await closeDrawer(B);
      const after = (await as(B).get("/cash/dashboard")).body.data;
      expect(after.session).toBeNull();
      expect(after.unconfirmedSessions).toBe(1);
      expect((await as(D.principal).get("/cash/dashboard")).status).toBe(403);
      expect(lateFee).toBeTruthy();
    });
  });
});
