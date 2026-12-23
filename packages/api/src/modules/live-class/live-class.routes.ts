// ═══════════════════════════════════════════════
// Live classes — mounted at /api/v1/live-classes (premium feature ONLINE_CLASSES)
// Role guard first (so the authorization matrix sees 403 RBAC_FORBIDDEN), then the plan
// check (402 FEATURE_NOT_IN_PLAN when the school has not enabled online classes).
// ═══════════════════════════════════════════════
import { Router } from "express";
import { authenticate, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import { requireFeature } from "../billing/entitlements";
import * as C from "./live-class.controller";
import * as V from "./live-class.validator";

const router = Router();
const ALL = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT"];
const MANAGERS = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER"];
const STAFF = ["SUPER_ADMIN", "PRINCIPAL", "ADMIN"];
const premium = requireFeature("ONLINE_CLASSES");

router.use(authenticate);
// Per-user limit on changes (reads are covered by the general limiter).
router.use((req, res, next) => (req.method === "GET" ? next() : writeLimiter(req, res, next)));

router.get("/", authorize(...ALL), premium, validate(V.listQuery, "query"), C.list);
router.post("/", authorize("TEACHER"), premium, validate(V.createSchema), C.create);
router.get("/overview", authorize(...STAFF), premium, validate(V.overviewQuery, "query"), C.overview);
router.get("/:id", authorize(...ALL), premium, validate(V.idParam, "params"), C.get);
router.patch("/:id", authorize(...MANAGERS), premium, validate(V.idParam, "params"), validate(V.updateSchema), C.update);
router.post("/:id/cancel", authorize(...MANAGERS), premium, validate(V.idParam, "params"), validate(V.cancelSchema), C.cancel);
router.post("/:id/end", authorize(...MANAGERS), premium, validate(V.idParam, "params"), C.end);
router.post("/:id/join", authorize(...ALL), premium, validate(V.idParam, "params"), validate(V.joinSchema), C.join);
router.get("/:id/attendance", authorize(...MANAGERS), premium, validate(V.idParam, "params"), C.attendance);
router.put("/:id/attendance", authorize(...MANAGERS), premium, validate(V.idParam, "params"), validate(V.attendanceSchema), C.markAttendance);

export default router;
