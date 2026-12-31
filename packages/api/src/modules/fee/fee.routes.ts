// ═══════════════════════════════════════════════
// Fee Routes — mounted at /api/v1/fee
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./fee.controller";
import * as V from "./fee.validator";

const router = Router();
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
/** The school's cashier collects and reminds; what is owed is decided by STAFF only. */
const COLLECTORS = [...STAFF, "CASHIER"];
const VIEWERS = [...COLLECTORS, "STUDENT", "PARENT"]; // teachers have no fee access
const PAYERS = ["STUDENT", "PARENT"];

router.use(authenticate);

// Fee structures (heads × frequency)
router.get("/structures", authorize(...VIEWERS), validate(V.structureQuery, "query"), C.listStructures);
router.post("/structures", authorize(...STAFF), validate(V.createStructureSchema), C.createStructure);
router.get("/structures/:id", authorize(...STAFF), validate(V.idParam, "params"), C.getStructure);
router.put("/structures/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateStructureSchema), C.updateStructure);
router.delete("/structures/:id", authorize(...STAFF), validate(V.idParam, "params"), C.deleteStructure);

// Student fee page
router.get("/my", authorize(...PAYERS), C.my);
router.get("/student/:studentId", authorize(...VIEWERS), validate(V.studentIdParam, "params"), C.studentFees);

// Reports
router.get("/defaulters", authorize(...COLLECTORS), validate(V.defaultersQuery, "query"), C.defaulters);
router.get("/summary", authorize(...COLLECTORS), validate(V.summaryQuery, "query"), C.summary);
router.post("/reminders/send", authorize(...COLLECTORS), validate(V.sendRemindersSchema), C.sendReminders);

// Discounts
router.get("/discounts", authorize(...VIEWERS), validate(V.discountQuery, "query"), C.listDiscounts);
router.post("/discounts", authorize(...STAFF), validate(V.discountSchema), C.createDiscount);
router.post("/discounts/sibling", authorize(...STAFF), validate(V.siblingDiscountSchema), C.siblingDiscount);
router.put("/discounts/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateDiscountSchema), C.updateDiscount);
router.delete("/discounts/:id", authorize(...STAFF), validate(V.idParam, "params"), C.deleteDiscount);

// Payments & receipts
router.get("/payments", authorize(...VIEWERS), validate(V.paymentQuery, "query"), C.listPayments);
router.get("/payments/:paymentId", authorize(...VIEWERS), validate(V.paymentIdParam, "params"), C.getOnline);
router.get("/payments/:paymentId/receipt", authorize(...VIEWERS), validate(V.paymentIdParam, "params"), C.receipt);
router.get("/payments/:paymentId/receipt.pdf", authorize(...VIEWERS), validate(V.paymentIdParam, "params"), C.receiptPdf);
router.post("/online/:paymentId/confirm", authorize(...PAYERS), validate(V.paymentIdParam, "params"), validate(V.mockConfirmSchema), C.confirmMock);

// Fee records
router.post("/records/generate", authorize(...STAFF), validate(V.generateSchema), C.generate);
router.get("/records", authorize(...VIEWERS), validate(V.recordQuery, "query"), C.listRecords);
router.post("/records", authorize(...STAFF), validate(V.createRecordSchema), C.createRecord);
router.get("/records/:id", authorize(...VIEWERS), validate(V.idParam, "params"), C.getRecord);
router.put("/records/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateRecordSchema), C.updateRecord);
router.delete("/records/:id", authorize(...STAFF), validate(V.idParam, "params"), C.deleteRecord);
router.post("/records/:id/waive", authorize(...STAFF), validate(V.idParam, "params"), validate(V.waiveSchema), C.waive);
router.post("/records/:id/remind", authorize(...COLLECTORS), validate(V.idParam, "params"), validate(V.remindSchema), C.remind);
router.get("/records/:id/installments", authorize(...VIEWERS), validate(V.idParam, "params"), C.listInstallments);
router.post("/records/:id/installments", authorize(...STAFF), validate(V.idParam, "params"), validate(V.installmentPlanSchema), C.createInstallments);
router.post("/records/:id/payments", authorize(...COLLECTORS), validate(V.idParam, "params"), validate(V.paymentSchema), C.recordPayment);
router.post("/records/:id/pay-online", authorize(...PAYERS), validate(V.idParam, "params"), validate(V.onlinePaySchema), C.payOnline);

export default router;
