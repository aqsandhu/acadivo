// ═══════════════════════════════════════════════
// Mark Routes — mounted at /api/v1/marks
// (grading schemes live under /api/v1/result/grading-schemes)
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./mark.controller";
import * as V from "./mark.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

router.use(authenticate);

router.get("/", authorize(...ALL), validate(V.listQuery, "query"), C.list);
router.get("/marks", authorize(...ALL), validate(V.listQuery, "query"), C.list); // legacy path
router.post("/bulk", authorize("TEACHER"), validate(V.bulkMarksSchema), C.bulk);
router.post("/marks/bulk", authorize("TEACHER"), validate(V.bulkMarksSchema), C.bulk); // legacy path
router.get("/me", authorize("STUDENT"), validate(V.studentQuery, "query"), C.me);
router.get("/student/:studentId", authorize(...ALL), validate(V.studentIdParam, "params"), validate(V.studentQuery, "query"), C.student);
router.post("/recalculate-grades", authorize(...STAFF), validate(V.recalcSchema), C.recalc);
router.put("/:id", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), validate(V.updateMarkSchema), C.update);
router.delete("/:id", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), C.remove);

export default router;
