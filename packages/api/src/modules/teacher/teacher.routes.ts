// ─────────────────────────────────────────────
// Teacher routes — mounted at /api/v1/teacher (role TEACHER only)
//   Attendance / homework / marks: /api/v1/attendance, /homework, /marks (ACADEMIC)
//   Student questions:            /api/v1/qa
//   Report requests & PDFs:       /api/v1/report
//   Messages:                     /api/v1/communication
// ─────────────────────────────────────────────

import { Router } from "express";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ensureAuth, h } from "../communication/access";
import * as C from "./teacher.controller";
import * as V from "./teacher.validator";

const router = Router();
router.use(ensureAuth, authorize("TEACHER"));

router.get("/dashboard", h(C.dashboard));
router.get("/profile", h(C.profile));
router.get("/classes", h(C.classes));
router.get("/classes/:classId/students", validate(V.classParam, "params"), validate(V.classStudentsQuery, "query"), h(C.classStudents));
router.get("/students/:studentId", validate(V.studentParam, "params"), h(C.studentDetail));
router.get("/timetable", h(C.timetable));
router.get("/homework/pending-grading", validate(V.gradingQuery, "query"), h(C.pendingGrading));
router.post("/notify", validate(V.notifySchema), h(C.notify));

export default router;
