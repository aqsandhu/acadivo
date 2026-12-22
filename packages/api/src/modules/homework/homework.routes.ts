// ═══════════════════════════════════════════════
// Homework Routes — mounted at /api/v1/homework
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./homework.controller";
import * as V from "./homework.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const GRADERS = ["TEACHER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

router.use(authenticate);

router.get("/", authorize(...ALL), validate(V.listQuery, "query"), C.list);
router.post("/", authorize("TEACHER"), validate(V.createHomeworkSchema), C.create);
router.get("/student/:studentId", authorize(...ALL), validate(V.studentIdParam, "params"), validate(V.studentListQuery, "query"), C.studentHomework);
router.put("/submissions/:submissionId/grade", authorize(...GRADERS), validate(V.submissionIdParam, "params"), validate(V.gradeSchema), C.grade);

router.get("/:id", authorize(...ALL), validate(V.idParam, "params"), C.get);
router.put("/:id", authorize(...GRADERS), validate(V.idParam, "params"), validate(V.updateHomeworkSchema), C.update);
router.delete("/:id", authorize(...GRADERS), validate(V.idParam, "params"), C.remove);
router.post("/:id/submit", authorize("STUDENT"), validate(V.idParam, "params"), validate(V.submitHomeworkSchema), C.submit);
router.get("/:id/submissions", authorize(...GRADERS), validate(V.idParam, "params"), C.submissions);
router.put("/:id/grade", authorize(...GRADERS), validate(V.idParam, "params"), validate(V.legacyGradeSchema), C.gradeLegacy);

export default router;
