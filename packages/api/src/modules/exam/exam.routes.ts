// ═══════════════════════════════════════════════
// Exam Routes — mounted at /api/v1/exams
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./exam.controller";
import * as V from "./exam.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

router.use(authenticate);

router.get("/", authorize(...ALL), validate(V.listQuery, "query"), C.list);
router.get("/my-exams", authorize("STUDENT", "PARENT"), validate(V.listQuery, "query"), C.list); // legacy alias
router.post("/", authorize(...STAFF), validate(V.createExamSchema), C.create);
router.get("/:id", authorize(...ALL), validate(V.idParam, "params"), C.get);
router.put("/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateExamSchema), C.update);
router.patch("/:id/status", authorize(...STAFF), validate(V.idParam, "params"), validate(V.statusSchema), C.update);
router.delete("/:id", authorize(...STAFF), validate(V.idParam, "params"), C.remove);
router.get("/:id/marks-sheet", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), validate(V.marksSheetQuery, "query"), C.marksSheet);
router.get("/:id/statistics", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), C.statistics);

export default router;
