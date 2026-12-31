/**
 * Canteen / lunch orders (/api/v1/canteen): menu items + daily menu, wallet top-ups (cash and
 * online through the payment gateway interface, 501 without one), daily limit, orders with
 * cutoff / stock / balance rules, cancellation refunds, kitchen flow and notifications,
 * canteen-manager duty, reports, ownership and cross-tenant isolation.
 */
import "../setup/env";
import { app, request } from "../helpers";
import { makeSchool, School, FUser, prisma, auth } from "../communication.fixtures";
import { notifyLog } from "../../src/modules/academic-common/notify";
import { addDays, keyOf, todayDateOnly } from "../../src/modules/academic-common/dates";
import { setPaymentGateway } from "../../src/modules/fee/payment.gateway";
import { orderingOpenFor, DEFAULT_CANTEEN_SETTINGS } from "../../src/modules/canteen/canteen.service";

const API = "/api/v1/canteen";
const as = (u: FUser) => ({
  get: (p: string) => request(app).get(`${API}${p}`).set(auth(u)),
  post: (p: string, b?: object) => request(app).post(`${API}${p}`).set(auth(u)).send(b ?? {}),
  put: (p: string, b: object) => request(app).put(`${API}${p}`).set(auth(u)).send(b),
  patch: (p: string, b: object) => request(app).patch(`${API}${p}`).set(auth(u)).send(b),
  del: (p: string) => request(app).delete(`${API}${p}`).set(auth(u)),
});
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6];
const today = () => keyOf(todayDateOnly());
const tomorrow = () => keyOf(addDays(todayDateOnly(), 1));

describe("canteen", () => {
  let S: School;
  let O: School;
  let biryani: string;
  let juice: string;
  let samosa: string;

  beforeAll(async () => {
    S = await makeSchool();
    O = await makeSchool();
    // Open every day until 23:59 so the suite does not depend on the clock; cutoff is tested on its own.
    await as(S.principal).put("/settings", { openDays: ALL_DAYS, orderCutoff: "23:59", lowBalanceThreshold: 200 });
  }, 60000);

  afterAll(() => setPaymentGateway(null));

  describe("menu", () => {
    it("manager adds items with English + Urdu names, PKR price, dietary tags and stock", async () => {
      const b = await as(S.admin).post("/items", { nameEn: "Chicken Biryani", nameUr: "چکن بریانی", price: 180, category: "MEAL", availableDays: ALL_DAYS, dailyStock: 3, dietaryTags: ["halal", "spicy"], imageUrl: "https://example.com/b.jpg" });
      expect(b.status).toBe(201);
      expect(b.body.data).toMatchObject({ nameUr: "چکن بریانی", price: 180, dailyStock: 3 });
      biryani = b.body.data.id;
      juice = (await as(S.admin).post("/items", { nameEn: "Mango Juice", price: 60, category: "DRINK", availableDays: ALL_DAYS })).body.data.id;
      samosa = (await as(S.admin).post("/items", { nameEn: "Samosa", price: 40, category: "SNACK", availableDays: [] })).body.data.id;
      expect((await as(S.admin).post("/items", { nameEn: "X", price: -1 })).status).toBe(400);
      // whole rupees only: a paisa price was kept but every screen rounded it
      expect((await as(S.admin).post("/items", { nameEn: "X", price: 12.5, category: "SNACK", availableDays: ALL_DAYS, dailyStock: null })).status).toBe(400);
      expect((await as(S.admin).post("/items", { nameEn: "X", price: 1, imageUrl: "javascript:x" })).status).toBe(400);
    });

    it("only staff or a canteen manager can edit the menu", async () => {
      expect((await as(S.s1).post("/items", { nameEn: "Hack", price: 1 })).status).toBe(403);
      const t = await as(S.mathTeacher).post("/items", { nameEn: "Hack", price: 1 });
      expect(t.status).toBe(403);
      expect(t.body.error.code).toBe("DUTY_REQUIRED");
      expect((await as(S.admin).post("/managers", { uniqueId: S.mathTeacher.uniqueId })).status).toBe(201);
      expect((await as(S.mathTeacher).get("/access")).body.data.canManage).toBe(true);
      expect((await as(S.mathTeacher).put(`/items/${juice}`, { price: 70 })).body.data.price).toBe(70);
    });

    it("today's menu follows the weekday plan with remaining stock; a per-date menu overrides it", async () => {
      const m = await as(S.parent1).get(`/menu?date=${tomorrow()}`);
      // The family page uses this to tell "no dishes this day" from "this school has no canteen here yet".
      expect(m.body.data.hasItems).toBe(true);
      expect(m.status).toBe(200);
      expect(m.body.data.orderingOpen).toBe(true);
      const ids = m.body.data.items.map((i: any) => i.id);
      expect(ids).toEqual(expect.arrayContaining([biryani, juice]));
      expect(ids).not.toContain(samosa);
      expect(m.body.data.items.find((i: any) => i.id === biryani).remaining).toBe(3);
      const day = keyOf(addDays(todayDateOnly(), 2));
      const set = await as(S.admin).put(`/menu/${day}`, { itemIds: [samosa], note: "Sports day" });
      expect(set.body.data.items.map((i: any) => i.id)).toEqual([samosa]);
      expect(set.body.data.note).toBe("Sports day");
      expect((await as(S.admin).del(`/menu/${day}`)).body.data.customMenu).toBe(false);
      expect((await as(S.admin).del(`/menu/${day}`)).status).toBe(404);
    });

    it("cutoff, closed days and the advance window", () => {
      const s = { ...DEFAULT_CANTEEN_SETTINGS, openDays: ALL_DAYS, orderCutoff: "00:00" };
      expect(orderingOpenFor(s, todayDateOnly()).open).toBe(false);
      expect(orderingOpenFor(s, addDays(todayDateOnly(), 1)).open).toBe(true);
      expect(orderingOpenFor(s, addDays(todayDateOnly(), -1)).open).toBe(false);
      expect(orderingOpenFor(s, addDays(todayDateOnly(), 30)).open).toBe(false);
      expect(orderingOpenFor({ ...s, openDays: [] }, addDays(todayDateOnly(), 1)).open).toBe(false);
      expect(orderingOpenFor({ ...s, isOpen: false }, addDays(todayDateOnly(), 1)).open).toBe(false);
      // Each closed state carries a stable code the apps translate (Urdu screens must not show the English reason).
      expect(orderingOpenFor(s, addDays(todayDateOnly(), -1)).code).toBe("DAY_PASSED");
      expect(orderingOpenFor(s, addDays(todayDateOnly(), 30)).code).toBe("TOO_FAR_AHEAD");
      expect(orderingOpenFor({ ...s, openDays: [] }, addDays(todayDateOnly(), 1)).code).toBe("CLOSED_DAY");
      expect(orderingOpenFor({ ...s, isOpen: false }, addDays(todayDateOnly(), 1)).code).toBe("NOT_TAKING_ORDERS");
      expect(orderingOpenFor(s, addDays(todayDateOnly(), 1)).code).toBeUndefined();
    });
  });

  describe("wallet", () => {
    it("canteen staff record a cash top-up; the family is told", async () => {
      notifyLog.length = 0;
      const res = await as(S.admin).post(`/wallets/${S.s1.id}/topup`, { amount: 500, method: "CASH", remarks: "front desk" });
      expect(res.status).toBe(201);
      expect(res.body.data.wallet.balance).toBe(500);
      expect(notifyLog.some((n) => n.title === "Canteen wallet topped up" && n.userIds.includes(S.parent1.id))).toBe(true);
      expect((await as(S.admin).post(`/wallets/${S.s1.id}/topup`, { amount: 0.5, method: "CASH" })).status).toBe(400);
      expect((await as(S.s1).post(`/wallets/${S.s1.id}/topup`, { amount: 500 })).status).toBe(403);
      expect((await as(S.parent1).post(`/wallets/${S.s1.id}/topup`, { amount: 500 })).status).toBe(403);
    });

    it("online top-up via the mock gateway: initiate → confirm, only by the payer, idempotent", async () => {
      const start = await as(S.parent1).post(`/wallets/${S.s1.id}/topup-online`, { amount: 300, method: "JAZZCASH" });
      expect(start.status).toBe(201);
      expect(start.body.data).toMatchObject({ isTestMode: true, amount: 300 });
      expect(start.body.data.checkoutUrl).toContain("/payments/mock/");
      const txn = start.body.data.transactionId;
      expect((await as(S.s1).post(`/topups/${txn}/confirm`, { success: true })).status).toBe(403);
      const done = await as(S.parent1).post(`/topups/${txn}/confirm`, { success: true });
      expect(done.body.data.transaction.status).toBe("COMPLETED");
      const again = await as(S.parent1).post(`/topups/${txn}/confirm`, { success: true });
      expect(again.body.data.alreadyProcessed).toBe(true);
      expect((await as(S.parent1).get(`/wallets/${S.s1.id}`)).body.data.balance).toBe(800);
      // another family's parent cannot top up or read this wallet
      expect((await as(S.parent2).post(`/wallets/${S.s1.id}/topup-online`, { amount: 300, method: "JAZZCASH" })).status).toBe(403);
      expect((await as(S.parent2).get(`/wallets/${S.s1.id}`)).status).toBe(403);
    });

    it("a failed online payment adds nothing", async () => {
      const start = await as(S.s1).post(`/wallets/${S.s1.id}/topup-online`, { amount: 100, method: "CARD" });
      const res = await as(S.s1).post(`/topups/${start.body.data.transactionId}/confirm`, { success: false });
      expect(res.body.data.transaction.status).toBe("FAILED");
      expect((await as(S.s1).get(`/wallets/${S.s1.id}`)).body.data.balance).toBe(800);
    });

    it("answers 501 when no payment gateway is configured", async () => {
      const prev = { env: process.env.NODE_ENV, allow: process.env.ALLOW_MOCK_PAYMENTS };
      setPaymentGateway(null);
      process.env.NODE_ENV = "production";
      delete process.env.ALLOW_MOCK_PAYMENTS; // a developer's .env may opt in to the simulated checkout
      try {
        const res = await as(S.parent1).post(`/wallets/${S.s1.id}/topup-online`, { amount: 300, method: "JAZZCASH" });
        expect(res.status).toBe(501);
        expect(res.body.error.code).toBe("GATEWAY_NOT_CONFIGURED");
      } finally {
        process.env.NODE_ENV = prev.env;
        if (prev.allow !== undefined) process.env.ALLOW_MOCK_PAYMENTS = prev.allow;
        setPaymentGateway(null);
      }
    });

    it("the parent sets a daily limit; a student cannot", async () => {
      expect((await as(S.s1).put(`/wallets/${S.s1.id}/limit`, { dailyLimit: 1000 })).status).toBe(403);
      expect((await as(S.parent2).put(`/wallets/${S.s1.id}/limit`, { dailyLimit: 1000 })).status).toBe(403);
      const res = await as(S.parent1).put(`/wallets/${S.s1.id}/limit`, { dailyLimit: 300 });
      expect(res.body.data.dailyLimit).toBe(300);
    });
  });

  describe("orders", () => {
    let orderId: string;

    it("a parent pre-orders lunch for their child: wallet debited, order placed", async () => {
      const res = await as(S.parent1).post("/orders", { studentId: S.s1.id, forDate: tomorrow(), items: [{ itemId: biryani, quantity: 1 }, { itemId: juice, quantity: 1 }], notes: "no raita" });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: "PLACED", total: 250, forDate: tomorrow(), student: { id: S.s1.id } });
      expect(res.body.data.orderNumber).toMatch(/^L\d{6}-\d{4}$/);
      orderId = res.body.data.id;
      const w = await as(S.parent1).get(`/wallets/${S.s1.id}`);
      expect(w.body.data.balance).toBe(550);
    });

    it("refuses orders over the daily limit, for someone else's child, and for items off the menu", async () => {
      const over = await as(S.parent1).post("/orders", { studentId: S.s1.id, forDate: tomorrow(), items: [{ itemId: juice, quantity: 1 }] });
      expect(over.status).toBe(409);
      expect(over.body.error.code).toBe("DAILY_LIMIT_EXCEEDED");
      expect((await as(S.parent2).post("/orders", { studentId: S.s1.id, items: [{ itemId: juice, quantity: 1 }] })).status).toBe(403);
      expect((await as(S.parent1).post("/orders", { items: [{ itemId: juice, quantity: 1 }] })).body.error.code).toBe("STUDENT_REQUIRED");
      const off = await as(S.parent1).post("/orders", { studentId: S.s1.id, forDate: keyOf(addDays(todayDateOnly(), 3)), items: [{ itemId: samosa, quantity: 1 }] });
      expect(off.body.error.code).toBe("ITEM_NOT_ON_MENU");
      expect((await as(S.admin).post("/orders", { studentId: S.s1.id, items: [{ itemId: juice, quantity: 1 }] })).status).toBe(403);
    });

    it("refuses when the balance is too low", async () => {
      await as(S.admin).post(`/wallets/${S.s2.id}/topup`, { amount: 50 });
      const res = await as(S.parent2).post("/orders", { studentId: S.s2.id, forDate: tomorrow(), items: [{ itemId: juice, quantity: 1 }] });
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe("INSUFFICIENT_BALANCE");
      expect((await as(S.parent2).get(`/wallets/${S.s2.id}`)).body.data.balance).toBe(50);
    });

    it("daily stock: sold-out items cannot be ordered", async () => {
      await as(S.admin).post(`/wallets/${S.s4.id}/topup`, { amount: 1000 });
      const two = await as(S.s4).post("/orders", { forDate: tomorrow(), items: [{ itemId: biryani, quantity: 2 }] });
      expect(two.status).toBe(201);
      const more = await as(S.s4).post("/orders", { forDate: tomorrow(), items: [{ itemId: biryani, quantity: 1 }] });
      expect(more.body.error.code).toBe("OUT_OF_STOCK");
      const menu = await as(S.s4).get(`/menu?date=${tomorrow()}`);
      expect(menu.body.data.items.find((i: any) => i.id === biryani).remaining).toBe(0);
    });

    it("students order for themselves only, and only when the school allows it", async () => {
      expect((await as(S.s4).post("/orders", { studentId: S.s1.id, items: [{ itemId: juice, quantity: 1 }] })).status).toBe(403);
      await as(S.principal).put("/settings", { allowStudentOrders: false });
      expect((await as(S.s4).post("/orders", { forDate: tomorrow(), items: [{ itemId: juice, quantity: 1 }] })).body.error.code).toBe("STUDENT_ORDERS_OFF");
      await as(S.principal).put("/settings", { allowStudentOrders: true });
    });

    it("after the cutoff, today's orders and cancellations are refused", async () => {
      await as(S.admin).post(`/wallets/${S.s5.id}/topup`, { amount: 500 });
      const ok = await as(S.s5).post("/orders", { forDate: today(), items: [{ itemId: juice, quantity: 1 }] });
      expect(ok.status).toBe(201);
      await as(S.principal).put("/settings", { orderCutoff: "00:00" });
      const late = await as(S.s5).post("/orders", { forDate: today(), items: [{ itemId: juice, quantity: 1 }] });
      expect(late.status).toBe(409);
      expect(late.body.error.code).toBe("ORDERING_CLOSED");
      expect((await as(S.s5).post(`/orders/${ok.body.data.id}/cancel`)).body.error.code).toBe("ORDERING_CLOSED");
      await as(S.principal).put("/settings", { orderCutoff: "23:59" });
    });

    it("the family cancels before preparation and gets a refund to the wallet", async () => {
      const o = await as(S.s4).post("/orders", { forDate: tomorrow(), items: [{ itemId: juice, quantity: 2 }] });
      const before = (await as(S.s4).get(`/wallets/${S.s4.id}`)).body.data.balance;
      const res = await as(S.s4).post(`/orders/${o.body.data.id}/cancel`, { reason: "absent" });
      expect(res.body.data).toMatchObject({ status: "CANCELLED", refundedAmount: 140 });
      expect((await as(S.s4).get(`/wallets/${S.s4.id}`)).body.data.balance).toBe(before + 140);
      expect((await as(S.s4).post(`/orders/${o.body.data.id}/cancel`)).status).toBe(409);
      const txns = await as(S.s4).get(`/wallets/${S.s4.id}/transactions?type=REFUND`);
      expect(txns.body.data[0]).toMatchObject({ type: "REFUND", amount: 140 });
    });

    it("kitchen flow: prep list by item and class, preparing → ready (parent told) → collected", async () => {
      const prep = await as(S.mathTeacher).get(`/prep?date=${tomorrow()}`);
      expect(prep.status).toBe(200);
      const b = prep.body.data.byItem.find((i: any) => i.itemId === biryani);
      expect(b.quantity).toBe(3);
      expect(Object.keys(b.byClass).length).toBe(2);
      expect(prep.body.data.byClass.length).toBe(2);
      expect((await as(S.classTeacher).get(`/prep?date=${tomorrow()}`)).status).toBe(403);

      expect((await as(S.mathTeacher).patch(`/orders/${orderId}/status`, { status: "PREPARING" })).body.data.status).toBe("PREPARING");
      // once preparing, the parent can no longer cancel
      expect((await as(S.parent1).post(`/orders/${orderId}/cancel`)).body.error.code).toBe("ORDER_IN_PROGRESS");
      notifyLog.length = 0;
      expect((await as(S.mathTeacher).patch(`/orders/${orderId}/status`, { status: "READY" })).body.data.status).toBe("READY");
      expect(notifyLog.some((n) => n.title === "Lunch is ready" && n.userIds.includes(S.parent1.id))).toBe(true);
      expect((await as(S.mathTeacher).patch(`/orders/${orderId}/status`, { status: "PREPARING" })).body.error.code).toBe("INVALID_TRANSITION");
      const bulk = await as(S.admin).post("/orders/status", { orderIds: [orderId], status: "COLLECTED" });
      expect(bulk.body.data.updated).toBe(1);
      expect((await as(S.admin).post(`/orders/${orderId}/cancel`)).body.error.code).toBe("ORDER_CLOSED");
    });

    it("the canteen can cancel an order in preparation (refund + parent told)", async () => {
      const prepTotal = (await as(S.s4).get(`/orders?date=${tomorrow()}`)).body.data.find((o: any) => o.status === "PLACED");
      await as(S.admin).patch(`/orders/${prepTotal.id}/status`, { status: "PREPARING" });
      notifyLog.length = 0;
      const res = await as(S.admin).post(`/orders/${prepTotal.id}/cancel`, { reason: "out of rice" });
      expect(res.body.data.status).toBe("CANCELLED");
      expect(notifyLog.some((n) => n.title === "Lunch order cancelled" && n.userIds.includes(S.s4.id))).toBe(true);
    });

    it("low balance alert once, cleared by a top-up", async () => {
      await as(S.admin).post(`/wallets/${S.s3.id}/topup`, { amount: 300 });
      notifyLog.length = 0;
      await as(S.parent3).post("/orders", { studentId: S.s3.id, forDate: tomorrow(), items: [{ itemId: juice, quantity: 2 }] });
      expect(notifyLog.filter((n) => n.title === "Canteen balance low" && n.userIds.includes(S.parent3.id))).toHaveLength(1);
      await as(S.parent3).post("/orders", { studentId: S.s3.id, forDate: keyOf(addDays(todayDateOnly(), 2)), items: [{ itemId: juice, quantity: 1 }] });
      expect(notifyLog.filter((n) => n.title === "Canteen balance low")).toHaveLength(1);
      const w = await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s3.id } });
      expect(w.lowBalanceNotifiedAt).not.toBeNull();
      await as(S.admin).post(`/wallets/${S.s3.id}/topup`, { amount: 500 });
      expect((await prisma.canteenWallet.findUniqueOrThrow({ where: { id: w.id } })).lowBalanceNotifiedAt).toBeNull();
    });

    it("families see only their own orders", async () => {
      const mine = await as(S.parent1).get("/orders");
      expect(mine.body.data.every((o: any) => [S.s1.id, S.s4.id].includes(o.student.id))).toBe(true);
      expect((await as(S.parent2).get(`/orders/${orderId}`)).status).toBe(403);
      expect((await as(S.s2).get(`/orders/${orderId}`)).status).toBe(403);
      expect((await as(S.parent2).get(`/orders?studentId=${S.s1.id}`)).status).toBe(403);
      expect((await as(S.classTeacher).get("/orders")).status).toBe(403);
      const mineW = await as(S.parent1).get("/wallets/mine");
      expect(mineW.body.data.map((w: any) => w.studentId).sort()).toEqual([S.s1.id, S.s4.id].sort());
    });
  });

  describe("reports and isolation", () => {
    it("a top-up at 2 am in Pakistan belongs to that day, not to the day before", async () => {
      const day = keyOf(addDays(todayDateOnly(), -40));
      const w = await prisma.canteenWallet.findFirstOrThrow({ where: { tenantId: S.tenantId, studentId: S.s3.id } });
      const txn = await prisma.canteenWalletTxn.findFirstOrThrow({ where: { walletId: w.id, type: "TOPUP" } });
      const before = txn.createdAt;
      await prisma.canteenWalletTxn.update({ where: { id: txn.id }, data: { createdAt: new Date(new Date(`${day}T00:00:00Z`).getTime() - 3 * 3600_000) } });
      const on = await as(S.admin).get(`/reports/sales?from=${day}&to=${day}`);
      expect(on.body.data.totals.topUps).toBe(Number(txn.amount));
      await prisma.canteenWalletTxn.update({ where: { id: txn.id }, data: { createdAt: before } });
    });

    it("sales, top items and wallet balances for the manager", async () => {
      const sales = await as(S.admin).get(`/reports/sales?from=${today()}&to=${tomorrow()}`);
      expect(sales.status).toBe(200);
      expect(sales.body.data.totals.orders).toBeGreaterThanOrEqual(3);
      expect(sales.body.data.totals.cancelled).toBeGreaterThanOrEqual(2);
      expect(sales.body.data.days).toHaveLength(2);
      const top = await as(S.admin).get(`/reports/top-items?from=${today()}&to=${keyOf(addDays(todayDateOnly(), 7))}`);
      expect(top.body.data[0].item.nameEn).toBeDefined();
      const wr = await as(S.admin).get("/reports/wallets");
      expect(wr.body.data.wallets).toBeGreaterThanOrEqual(4);
      const list = await as(S.admin).get("/wallets?lowOnly=true");
      expect(wr.body.data.lowBalance).toBe(list.body.meta?.total ?? list.body.pagination?.total ?? list.body.data.length); // report and list agree
      expect(list.body.data.map((w: any) => w.studentId)).toContain(S.s2.id);
      expect((await as(S.s1).get("/reports/sales")).status).toBe(403);
      expect((await as(S.admin).del(`/managers/${S.mathTeacher.id}`)).status).toBe(200);
      expect((await as(S.mathTeacher).get("/reports/sales")).status).toBe(403);
    });

    it("another school cannot see or change this school's menu, wallets or orders", async () => {
      const order = await prisma.canteenOrder.findFirstOrThrow({ where: { tenantId: S.tenantId, status: "PLACED" } });
      for (const u of [O.principal, O.admin, O.parent1, O.s1]) {
        expect([403, 404]).toContain((await as(u).get(`/orders/${order.id}`)).status);
        expect([403, 404]).toContain((await as(u).get(`/wallets/${S.s1.id}`)).status);
        expect([403, 404]).toContain((await as(u).post(`/orders/${order.id}/cancel`)).status);
      }
      expect((await as(O.admin).post(`/wallets/${S.s1.id}/topup`, { amount: 1000 })).status).toBe(404);
      expect((await as(O.admin).put(`/items/${biryani}`, { price: 1 })).status).toBe(404);
      expect((await as(O.admin).patch(`/orders/${order.id}/status`, { status: "READY" })).status).toBe(404);
      expect((await as(O.parent1).post("/orders", { studentId: O.s1.id, forDate: tomorrow(), items: [{ itemId: juice, quantity: 1 }] })).status).toBeGreaterThanOrEqual(400);
      expect((await as(O.s1).get("/items")).body.data).toHaveLength(0);
      expect((await as(O.admin).get(`/prep?date=${tomorrow()}`)).body.data.totals.orders).toBe(0);
      expect((await prisma.canteenOrder.findUniqueOrThrow({ where: { id: order.id } })).status).toBe("PLACED");
    });
  });
});
