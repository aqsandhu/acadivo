// ═══════════════════════════════════════════════
// Timetable Routes — mounted at /api/v1/timetable
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./timetable.controller";
import * as V from "./timetable.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

router.use(authenticate);

router.get("/", authorize(...ALL), validate(V.listQuery, "query"), C.list);
router.get("/timetable", authorize(...ALL), validate(V.listQuery, "query"), C.list); // legacy path
router.get("/me", authorize("TEACHER", "STUDENT", "PARENT"), validate(V.viewQuery, "query"), C.me);
router.get("/teacher/:teacherId", authorize("TEACHER", ...STAFF), validate(V.teacherIdParam, "params"), validate(V.viewQuery, "query"), C.teacher);
router.get("/student/:studentId", authorize(...ALL), validate(V.studentIdParam, "params"), validate(V.viewQuery, "query"), C.student);
router.get("/conflicts", authorize(...STAFF), validate(V.auditQuery, "query"), C.audit);

router.post("/", authorize(...STAFF), validate(V.scheduleSchema), C.create);
router.post("/timetable", authorize(...STAFF), validate(V.scheduleSchema), C.create); // legacy path
router.post("/bulk", authorize(...STAFF), validate(V.bulkSchema), C.bulk);
router.post("/timetable/bulk", authorize(...STAFF), validate(V.bulkSchema), C.bulk); // legacy path
router.post("/check-clashes", authorize(...STAFF), validate(V.checkSchema), C.check);
router.put("/:id", authorize(...STAFF), validate(V.idParam, "params"), validate(V.updateScheduleSchema), C.update);
router.delete("/:id", authorize(...STAFF), validate(V.idParam, "params"), C.remove);

export default router;
