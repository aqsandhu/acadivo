// ═══════════════════════════════════════════════
// Cash office routes — mounted at /api/v1/cash (auth + tenant guard). docs/CASH_OFFICE_CONTRACT.md
//   CASHIER / SUPER_CASHIER   own drawer, own receipts
//   PRINCIPAL / ADMIN         their school's drawers, reversals and cashier accounts
//   SUPER_ADMIN               the platform's own (plan sales) with SUBSCRIPTIONS_MANAGE
// The tenant is always the caller's own (cash.types cashActor).
// ═══════════════════════════════════════════════

import { NextFunction, Request, RequestHandler, Response, Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { requireSuperAdminPermission, SuperAdminPermissionKey } from "../../middleware/superAdminPermissions";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import { withoutTenantGuard } from "../../lib/requestContext";
import { ApiResponse } from "../../utils/ApiResponse";
import { cashActor } from "./cash.types";
import * as S from "./cash.service";
import * as R from "./reversal.service";
import * as A from "./cashiers.service";
import * as D from "./desk.service";
import * as P from "./plans.service";
import * as V from "./cash.validator";

const router = Router();
const DRAWER = ["CASHIER", "SUPER_CASHIER"];
const OFFICE = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
const PLATFORM = ["SUPER_CASHIER", "SUPER_ADMIN"];

/** A super admin also needs the permission; the other roles are settled by authorize(). */
const saNeeds = (permission: SuperAdminPermissionKey): RequestHandler => {
  const check = requireSuperAdminPermission(permission);
  return (req, res, next) => (req.user?.role === "SUPER_ADMIN" ? check(req, res, next) : next());
};
const money = saNeeds("SUBSCRIPTIONS_MANAGE");
const accounts = saNeeds("SUPER_ADMINS_MANAGE");

const h = (fn: (req: Request, res: Response) => Promise<unknown>): RequestHandler => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};
const ok = (res: Response, data: unknown, message: string, status = 200) => ApiResponse.success(res, data, message, status);
const list = (res: Response, r: { items: unknown[]; meta: object }, message: string) => ApiResponse.success(res, r.items, message, 200, r.meta as never);
const q = (req: Request) => req.query as never;
const pdf = (res: Response, f: { filename: string; buffer: Buffer }) => {
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${f.filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  return res.status(200).send(f.buffer);
};
/** Plan sales cross schools by nature: a reviewed exception to the tenant guard, for the platform's two roles only. */
const platform = (fn: (req: Request, res: Response) => Promise<unknown>) => h((req, res) => withoutTenantGuard(() => fn(req, res)));

router.use(authenticate);
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

// ── Drawer ──
router.get("/session/current", authorize(...DRAWER), h(async (req, res) => ok(res, await S.currentSession(cashActor(req)), "Cash drawer")));
router.post("/session/open", authorize(...DRAWER), validate(V.openSchema), h(async (req, res) => ok(res, await S.openSession(cashActor(req), req.body), "Cash drawer opened", 201)));
router.post("/session/close", authorize(...DRAWER), validate(V.closeSchema), h(async (req, res) => ok(res, await S.closeSession(cashActor(req), req.body), "Cash drawer closed")));
router.get("/sessions", authorize(...DRAWER, ...OFFICE), money, validate(V.sessionsQuery, "query"), h(async (req, res) => list(res, await S.listSessions(cashActor(req), q(req)), "Cash drawers")));
router.get("/sessions/:id", authorize(...DRAWER, ...OFFICE), money, validate(V.idParam, "params"), h(async (req, res) => ok(res, await S.getSession(cashActor(req), req.params.id), "Cash drawer")));
router.get("/sessions/:id/report.pdf", authorize(...DRAWER, ...OFFICE), money, validate(V.idParam, "params"), h(async (req, res) => pdf(res, await S.sessionPdf(cashActor(req), req.params.id))));
router.post("/sessions/:id/confirm", authorize(...OFFICE), money, validate(V.idParam, "params"), validate(V.confirmSchema), h(async (req, res) => ok(res, await S.confirmSession(cashActor(req), req.params.id, req.body), "Cash received and confirmed")));
router.get("/entries", authorize(...DRAWER, ...OFFICE), money, validate(V.entriesQuery, "query"), h(async (req, res) => list(res, await S.listEntries(cashActor(req), q(req)), "Cash entries")));
router.post("/entries", authorize(...DRAWER), validate(V.entrySchema), h(async (req, res) => ok(res, await S.addEntry(cashActor(req), req.body), "Saved", 201)));
router.get("/daybook", authorize(...DRAWER, ...OFFICE), money, validate(V.daybookQuery, "query"), h((req, res) => {
  const run = async () => ok(res, await S.daybook(cashActor(req), (req.query as { date?: string }).date), "Day book");
  return PLATFORM.includes(req.user!.role) ? withoutTenantGuard(run) : run();
}));
router.get("/dashboard", authorize(...DRAWER), h((req, res) => {
  const run = async () => ok(res, await S.dashboard(cashActor(req)), "Cash desk");
  return PLATFORM.includes(req.user!.role) ? withoutTenantGuard(run) : run();
}));

// ── Taking back a receipt ──
router.get("/reversals", authorize(...DRAWER, ...OFFICE), money, validate(V.reversalsQuery, "query"), h(async (req, res) => list(res, await R.listReversals(cashActor(req), q(req)), "Requests")));
router.post("/reversals", authorize(...DRAWER, ...OFFICE), money, validate(V.reversalSchema), h(async (req, res) => ok(res, await R.requestReversal(cashActor(req), req.body), "Request saved", 201)));
router.post("/reversals/:id/approve", authorize(...OFFICE), money, validate(V.idParam, "params"), validate(V.approveSchema), h(async (req, res) => ok(res, await R.approveReversal(cashActor(req), req.params.id, req.body.note), "Receipt taken back")));
router.post("/reversals/:id/reject", authorize(...OFFICE), money, validate(V.idParam, "params"), validate(V.rejectSchema), h(async (req, res) => ok(res, await R.rejectReversal(cashActor(req), req.params.id, req.body.note), "Request refused")));

// ── Cashier accounts ──
router.get("/cashiers", authorize(...OFFICE), accounts, h(async (req, res) => ok(res, await A.listCashiers(cashActor(req)), "Cashiers")));
router.post("/cashiers", authorize(...OFFICE), accounts, validate(V.createCashierSchema), h(async (req, res) => ok(res, await A.createCashier(cashActor(req), req.body), "Cashier account created", 201)));
router.patch("/cashiers/:id", authorize(...OFFICE), accounts, validate(V.idParam, "params"), validate(V.updateCashierSchema), h(async (req, res) => ok(res, await A.updateCashier(cashActor(req), req.params.id, req.body), "Cashier account saved")));

// ── School counter: students, canteen top-ups, library fines ──
router.get("/students", authorize("CASHIER"), validate(V.studentsQuery, "query"), h(async (req, res) => ok(res, await D.findStudents(cashActor(req), String(req.query.search)), "Students")));
router.get("/wallets", authorize("CASHIER"), validate(V.deskQuery, "query"), h(async (req, res) => list(res, await D.listWallets(cashActor(req), q(req)), "Canteen wallets")));
router.post("/wallets/:studentId/topup", authorize("CASHIER"), validate(V.studentIdParam, "params"), validate(V.topupSchema), h(async (req, res) => ok(res, await D.topUp(cashActor(req), req.params.studentId, req.body), "Top-up saved", 201)));
router.get("/fines", authorize("CASHIER"), validate(V.deskQuery, "query"), h(async (req, res) => list(res, await D.listFines(cashActor(req), q(req)), "Library fines")));
router.post("/fines/:loanId/pay", authorize("CASHIER"), validate(V.loanIdParam, "params"), h(async (req, res) => ok(res, await D.payFine(cashActor(req), req.params.loanId), "Fine received")));

// ── Plans sold by Acadivo ──
router.get("/plans/catalog", authorize(...PLATFORM), money, platform(async (_req, res) => ok(res, await P.catalog(), "Plans")));
router.get("/plans/schools", authorize(...PLATFORM), money, validate(V.planSchoolsQuery, "query"), platform(async (req, res) => list(res, await P.listSchools(q(req)), "Schools and their plans")));
router.post("/plans/school-payments", authorize(...PLATFORM), money, validate(V.schoolPaymentSchema), platform(async (req, res) => ok(res, await P.schoolPayment(cashActor(req), req.body, req), "Payment recorded", 201)));
router.get("/plans/students/lookup", authorize(...PLATFORM), money, validate(V.studentLookupQuery, "query"), platform(async (req, res) => ok(res, await P.studentLookup(String(req.query.student)), "Student")));
router.post("/plans/student-payments", authorize(...PLATFORM), money, validate(V.studentPaymentSchema), platform(async (req, res) => ok(res, await P.studentPayment(cashActor(req), req.body, req), "Payment recorded", 201)));
router.get("/plans/payments", authorize(...PLATFORM), money, validate(V.planPaymentsQuery, "query"), platform(async (req, res) => list(res, await P.listPlanPayments(q(req)), "Plan payments")));
router.get("/plans/payments/:id/receipt", authorize(...PLATFORM), money, validate(V.idParam, "params"), platform(async (req, res) => ok(res, await P.getPlanPayment(req.params.id), "Receipt")));
router.get("/plans/payments/:id/receipt.pdf", authorize(...PLATFORM), money, validate(V.idParam, "params"), platform(async (req, res) => pdf(res, await P.planReceiptPdf(req.params.id))));
router.get("/plans/summary", authorize(...PLATFORM), money, validate(V.planSummaryQuery, "query"), platform(async (req, res) => ok(res, await P.planSummary(q(req)), "Plan sales")));

export default router;
