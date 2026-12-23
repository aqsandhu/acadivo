// ─────────────────────────────────────────────
// Q&A routes — mounted at /api/v1/qa
// ─────────────────────────────────────────────

import { Router } from "express";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { ensureAuth, h } from "../communication/access";
import * as C from "./qa.controller";
import * as V from "./qa.validator";

const router = Router();
router.use(ensureAuth);

router.get("/teachers", authorize("STUDENT"), h(C.teachers));
router.get("/class-feed", authorize("STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN"), validate(V.classFeed, "query"), h(C.classFeed));
router.get("/questions", authorize("STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN"), validate(V.listQuestions, "query"), h(C.list));
router.post("/questions", authorize("STUDENT"), validate(V.askQuestion), h(C.ask));
router.get("/questions/:id", authorize("STUDENT", "PARENT", "TEACHER", "PRINCIPAL", "ADMIN"), validate(V.idParam, "params"), h(C.get));
router.post("/questions/:id/answer", authorize("TEACHER"), validate(V.idParam, "params"), validate(V.answerQuestion), h(C.answer));
router.put("/questions/:id/share", authorize("TEACHER"), validate(V.idParam, "params"), validate(V.shareQuestion), h(C.share));
router.put("/questions/:id/close", authorize("TEACHER", "PRINCIPAL", "ADMIN"), validate(V.idParam, "params"), h(C.close));
router.delete("/questions/:id", authorize("STUDENT"), validate(V.idParam, "params"), h(C.remove));

export default router;
