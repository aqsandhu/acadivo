// ═══════════════════════════════════════════════
// Result Routes — mounted at /api/v1/result
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./result.controller";
import * as V from "./result.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

router.use(authenticate);

// Grading schemes (the administration's grading formula)
router.get("/grading-schemes", authorize(...ALL), C.listSchemes);
router.get("/grading-schemes/active", authorize(...ALL), validate(V.activeSchemeQuery, "query"), C.activeScheme);
router.post("/grading-schemes", authorize(...STAFF), validate(V.createSchemeSchema), C.createScheme);
router.put("/grading-schemes/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateSchemeSchema), C.updateScheme);
router.put("/grading-schemes/:id/default", authorize(...STAFF), validate(V.idParam, "params"), C.setDefaultScheme);
router.delete("/grading-schemes/:id", authorize(...STAFF), validate(V.idParam, "params"), C.deleteScheme);

// Compile & publish
router.post("/compile", authorize("TEACHER", ...STAFF), validate(V.termScopeSchema), C.compile);
router.post("/publish", authorize(...STAFF), validate(V.termScopeSchema), C.publish);
router.post("/unpublish", authorize(...STAFF), validate(V.termScopeSchema), C.unpublish);

// Views
router.get("/", authorize(...ALL), validate(V.listQuery, "query"), C.list);
router.get("/me", authorize("STUDENT"), validate(V.studentQuery, "query"), C.me);
router.get("/analytics", authorize(...STAFF), validate(V.analyticsQuery, "query"), C.analytics);
router.get("/student/:studentId", authorize(...ALL), validate(V.studentIdParam, "params"), validate(V.studentQuery, "query"), C.student);
router.get("/class/:classId/rankings", authorize("TEACHER", ...STAFF), validate(V.classIdParam, "params"), validate(V.rankingsQuery, "query"), C.rankings);
router.get("/:id", authorize(...ALL), validate(V.idParam, "params"), C.get);
router.get("/:id/card", authorize(...ALL), validate(V.idParam, "params"), C.card);
router.get("/:id/card.pdf", authorize(...ALL), validate(V.idParam, "params"), C.cardPdf);
router.put("/:id/remarks", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), validate(V.remarksSchema), C.remarks);
router.delete("/:id", authorize(...STAFF), validate(V.idParam, "params"), C.remove);

export default router;
