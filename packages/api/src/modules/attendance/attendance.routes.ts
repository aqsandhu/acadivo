// ═══════════════════════════════════════════════
// Attendance Routes — mounted at /api/v1/attendance
// ═══════════════════════════════════════════════

import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import * as C from "./attendance.controller";
import * as V from "./attendance.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const MARKERS = ["TEACHER", "PRINCIPAL", "ADMIN", "SUPER_ADMIN"];
const STAFF = ["PRINCIPAL", "ADMIN", "SUPER_ADMIN"];

router.use(authenticate);

// Marking (teacher: own sections, same day; principal/admin: any section, past days too)
router.get("/my-classes", authorize(...MARKERS), C.myClasses);
router.get("/class-sheet", authorize(...MARKERS), validate(V.classSheetQuery, "query"), C.classSheet);
router.post("/mark", authorize(...MARKERS), validate(V.markAttendanceSchema), C.mark);
router.post("/bulk", authorize(...MARKERS), validate(V.markAttendanceSchema), C.mark);
router.post("/single", authorize(...MARKERS), validate(V.markSingleSchema), C.mark);

// Viewing
router.get("/", authorize(...ALL), validate(V.listQuery, "query"), C.list);
router.get("/me", authorize("STUDENT", "PARENT"), validate(V.historyQuery, "query"), C.me);
router.get("/student/:studentId", authorize(...ALL), validate(V.studentIdParam, "params"), validate(V.historyQuery, "query"), C.studentHistory);
router.get("/report", authorize("TEACHER", ...STAFF), validate(V.reportQuery, "query"), C.report);

// Monthly summary
router.get("/monthly-summary", authorize(...ALL), validate(V.monthlyQuery, "query"), C.monthly);
router.get("/monthly-summary/stored", authorize(...ALL), validate(V.monthlyQuery, "query"), C.monthlyStored);
router.post("/monthly-summary/generate", authorize(...STAFF), validate(V.generateMonthlySchema), C.generateMonthly);

// Consecutive-absence alerts
router.get("/alerts", authorize(...ALL), validate(V.alertsQuery, "query"), C.alerts);
router.post("/alerts/run-check", authorize(...STAFF), validate(V.runAbsenceCheckSchema), C.runAbsenceCheck);
router.put("/alerts/:id/resolve", authorize("TEACHER", ...STAFF), validate(V.idParam, "params"), C.resolveAlert);

// Edit one record (keep last: /:id)
router.put("/:id", authorize(...MARKERS), validate(V.idParam, "params"), validate(V.updateAttendanceSchema), C.update);

export default router;
