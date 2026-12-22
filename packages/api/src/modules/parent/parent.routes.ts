// ─────────────────────────────────────────────
// Parent routes — mounted at /api/v1/parent (role PARENT only)
//   Messages to teachers: /api/v1/communication
//   Report requests list / download: /api/v1/report/requests
//   Notices: GET /api/v1/communication/announcements?studentId=
// ─────────────────────────────────────────────

import { Router } from "express";
import { z } from "zod";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ensureAuth, h } from "../communication/access";
import { reportType } from "../report/report.validator";
import { uuid } from "../communication/communication.validator";
import * as C from "./parent.controller";
import * as V from "./parent.validator";

const router = Router();
router.use(ensureAuth, authorize("PARENT"));

const requestBody = z.object({ teacherId: uuid, reportType: reportType.default("PROGRESS"), note: z.string().trim().max(1000).optional() });

router.get("/dashboard", h(C.dashboard));
router.get("/children", h(C.children));

const child = "/children/:studentId";
const own = [validate(V.childParam, "params"), C.ownChild];
router.get(child, ...own, h(C.child));
router.get(`${child}/timetable`, ...own, h(C.timetable));
router.get(`${child}/attendance`, ...own, validate(V.monthQuery, "query"), h(C.attendance));
router.get(`${child}/homework`, ...own, validate(V.homeworkQuery, "query"), h(C.homework));
router.get(`${child}/results`, ...own, validate(V.resultsQuery, "query"), h(C.results));
router.get(`${child}/results/:resultId`, validate(V.childResultParam, "params"), C.ownChild, h(C.resultDetail));
router.get(`${child}/marks`, ...own, validate(V.marksQuery, "query"), h(C.marks));
router.get(`${child}/fees`, ...own, validate(V.feesQuery, "query"), h(C.fees));
router.get(`${child}/teachers`, ...own, h(C.teachers));
router.get(`${child}/reports`, ...own, h(C.reports));
router.post(`${child}/report-requests`, ...own, validate(requestBody), h(C.requestReport));

export default router;
