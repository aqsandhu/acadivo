// ═══════════════════════════════════════════════
// Canteen Routes — mounted at /api/v1/canteen (auth + tenant guard).
// Role guards here; the CANTEEN_MANAGER duty (teacher / admin) and ownership checks live in the service.
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import * as C from "./canteen.controller";
import * as V from "./canteen.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const STAFF = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN"];
/** Staff + teachers (a teacher needs the CANTEEN_MANAGER duty, checked in the service). */
const DESK = [...STAFF, "TEACHER"];
const FAMILY = ["PARENT", "STUDENT"];

router.use(authenticate);
// Per-user limit on changes (reads are covered by the general limiter) — security review W4-7.
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

router.get("/access", authorize(...ALL), C.access);
router.get("/settings", authorize(...ALL), C.getSettings);
router.put("/settings", authorize(...STAFF), validate(V.settingsSchema), C.updateSettings);

router.get("/managers", authorize(...STAFF), C.managers);
router.post("/managers", authorize(...STAFF), validate(V.grantSchema), C.addManager);
router.delete("/managers/:userId", authorize(...STAFF), validate(V.userIdParam, "params"), C.removeManager);

router.get("/items", authorize(...ALL), validate(V.itemListQuery, "query"), C.listItems);
router.post("/items", authorize(...DESK), validate(V.createItemSchema), C.createItem);
router.put("/items/:id", authorize(...DESK), validate(V.idParam, "params"), validate(V.updateItemSchema), C.updateItem);
router.delete("/items/:id", authorize(...DESK), validate(V.idParam, "params"), C.deleteItem);

router.get("/menu", authorize(...ALL), validate(V.menuQuery, "query"), C.menu);
router.put("/menu/:date", authorize(...DESK), validate(V.dateParam, "params"), validate(V.menuDaySchema), C.setMenuDay);
router.delete("/menu/:date", authorize(...DESK), validate(V.dateParam, "params"), C.clearMenuDay);

router.get("/wallets/mine", authorize(...FAMILY), C.myWallets);
router.get("/wallets", authorize(...DESK), validate(V.walletListQuery, "query"), C.listWallets);
router.get("/wallets/:studentId", authorize(...DESK, ...FAMILY), validate(V.studentIdParam, "params"), C.getWallet);
router.get("/wallets/:studentId/transactions", authorize(...DESK, ...FAMILY), validate(V.studentIdParam, "params"), validate(V.txnListQuery, "query"), C.transactions);
router.put("/wallets/:studentId/limit", authorize(...STAFF, "PARENT"), validate(V.studentIdParam, "params"), validate(V.limitSchema), C.setLimit);
router.post("/wallets/:studentId/topup", authorize(...DESK), validate(V.studentIdParam, "params"), validate(V.topupSchema), C.topUp);
router.post("/wallets/:studentId/topup-online", authorize(...FAMILY), validate(V.studentIdParam, "params"), validate(V.onlineTopupSchema), C.topUpOnline);
router.post("/topups/:txnId/confirm", authorize(...FAMILY), validate(V.txnIdParam, "params"), validate(V.confirmSchema), C.confirmTopup);

router.get("/orders", authorize(...ALL), validate(V.orderListQuery, "query"), C.listOrders);
router.post("/orders", authorize(...FAMILY), validate(V.placeOrderSchema), C.placeOrder);
router.post("/orders/status", authorize(...DESK), validate(V.bulkStatusSchema), C.bulkStatus);
router.get("/orders/:id", authorize(...ALL), validate(V.idParam, "params"), C.getOrder);
router.post("/orders/:id/cancel", authorize(...ALL), validate(V.idParam, "params"), validate(V.cancelSchema), C.cancelOrder);
router.patch("/orders/:id/status", authorize(...DESK), validate(V.idParam, "params"), validate(V.statusSchema), C.setStatus);
router.get("/prep", authorize(...DESK), validate(V.prepQuery, "query"), C.prep);

router.get("/reports/sales", authorize(...DESK), validate(V.rangeQuery, "query"), C.sales);
router.get("/reports/top-items", authorize(...DESK), validate(V.topItemsQuery, "query"), C.topItems);
router.get("/reports/wallets", authorize(...DESK), C.walletReport);

export default router;
