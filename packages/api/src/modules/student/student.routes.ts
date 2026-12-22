// ─────────────────────────────────────────────
// Student routes — mounted at /api/v1/student (role STUDENT only)
//   Homework submission:   POST /api/v1/homework/:id/submit      (ACADEMIC)
//   Questions to teachers: /api/v1/qa                            (Q&A)
//   Progress reports:      GET  /api/v1/report/requests[/:id/pdf]
//   Notifications:         /api/v1/notifications                 (CORE)
//   Messages:              /api/v1/communication                 (messaging)
// ─────────────────────────────────────────────

import { Router } from "express";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ensureAuth, h } from "../communication/access";
import * as C from "./student.controller";
import * as V from "./student.validator";

const router = Router();
router.use(ensureAuth, authorize("STUDENT"));

router.get("/dashboard", h(C.dashboard));
router.get("/profile", h(C.profile));
router.put("/profile", validate(V.updateProfile), h(C.updateProfile));
router.get("/timetable", h(C.timetable));
router.get("/attendance", validate(V.monthQuery, "query"), h(C.attendance));
router.get("/homework", validate(V.homeworkQuery, "query"), h(C.homework));
router.get("/results", validate(V.resultsQuery, "query"), h(C.results));
router.get("/results/:id", validate(V.idParam, "params"), h(C.resultDetail));
router.get("/marks", validate(V.marksQuery, "query"), h(C.marks));
router.get("/fees", validate(V.feesQuery, "query"), h(C.fees));
router.get("/teachers", h(C.teachers));

export default router;
