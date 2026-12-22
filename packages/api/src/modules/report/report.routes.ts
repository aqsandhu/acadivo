// ─────────────────────────────────────────────
// Report routes — mounted at /api/v1/report
// ─────────────────────────────────────────────

import { Router } from "express";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ensureAuth, h } from "../communication/access";
import * as C from "./report.controller";
import * as V from "./report.validator";

const router = Router();
router.use(ensureAuth);

const VIEWERS = ["PARENT", "TEACHER", "STUDENT", "PRINCIPAL", "ADMIN"];

router.post("/requests", authorize("PARENT"), validate(V.createRequest), h(C.createRequest));
router.get("/requests", authorize(...VIEWERS), validate(V.listRequests, "query"), h(C.listRequests));
router.get("/requests/:id", authorize(...VIEWERS), validate(V.idParam, "params"), h(C.getRequest));
router.get("/requests/:id/pdf", authorize(...VIEWERS), validate(V.idParam, "params"), h(C.downloadPdf));
router.get(
  "/requests/:id/prefill",
  authorize("TEACHER", "PRINCIPAL", "ADMIN"),
  validate(V.idParam, "params"),
  validate(V.summaryQuery, "query"),
  h(C.prefill)
);
router.post("/requests/:id/complete", authorize("TEACHER"), validate(V.idParam, "params"), validate(V.completeRequest), h(C.complete));
router.post("/requests/:id/reject", authorize("TEACHER"), validate(V.idParam, "params"), validate(V.rejectRequest), h(C.reject));
router.post("/progress", authorize("TEACHER"), validate(V.teacherReport), h(C.teacherReport));
router.get(
  "/students/:studentId/summary",
  authorize("TEACHER", "PRINCIPAL", "ADMIN", "PARENT", "STUDENT"),
  validate(V.studentParam, "params"),
  validate(V.summaryQuery, "query"),
  h(C.studentSummary)
);

export default router;
