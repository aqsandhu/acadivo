// ─────────────────────────────────────────────
// Billing routes — mounted at /api/v1/billing (see docs/AI_AND_BILLING_CONTRACT.md)
// ─────────────────────────────────────────────
import { Router } from "express";
import { z } from "zod";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { writeLimiter } from "../../middleware/rateLimiter";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, ensureAuth, h } from "../communication/access";
import * as svc from "./billing.service";

const uuid = z.string().uuid();
const checkoutSchema = z.object({ tier: z.enum(["BASIC", "STANDARD", "PREMIUM"]) });
const studentQuery = z.object({ studentId: uuid.optional() });
const studentCheckout = z.object({ studentId: uuid.optional() }).default({});
const confirmSchema = z.object({ success: z.boolean().optional() }).default({});
const paymentParams = z.object({ paymentId: uuid });

const router = Router();
router.use(ensureAuth);

// Any signed-in user: the price list and what the caller's institution may use.
router.get("/plans", h(async (_req, res) => ApiResponse.success(res, await svc.plans())));
router.get("/entitlements", h(async (req, res) => ApiResponse.success(res, await svc.entitlements(actorOf(req)))));

router.get("/subscription", authorize("PRINCIPAL", "ADMIN"), h(async (req, res) => ApiResponse.success(res, await svc.subscription(actorOf(req)))));
router.post(
  "/subscription/checkout",
  authorize("PRINCIPAL", "ADMIN"),
  writeLimiter,
  validate(checkoutSchema),
  h(async (req, res) => ApiResponse.success(res, await svc.checkoutSubscription(actorOf(req), req.body.tier), "Checkout started", 201))
);
router.post("/subscription/cancel", authorize("PRINCIPAL", "ADMIN"), writeLimiter, h(async (req, res) => ApiResponse.success(res, await svc.cancelSubscription(actorOf(req), req), "Your plan will end at the end of the paid period")));

router.get("/student-ai", authorize("STUDENT", "PARENT"), validate(studentQuery, "query"), h(async (req, res) => ApiResponse.success(res, await svc.studentAi(actorOf(req), req.query.studentId as string | undefined))));
router.post(
  "/student-ai/checkout",
  authorize("STUDENT", "PARENT"),
  writeLimiter,
  validate(studentCheckout),
  h(async (req, res) => ApiResponse.success(res, await svc.checkoutStudentAi(actorOf(req), req.body?.studentId), "Checkout started", 201))
);

router.post(
  "/payments/:paymentId/confirm",
  authorize("PRINCIPAL", "ADMIN", "STUDENT", "PARENT"),
  writeLimiter,
  validate(paymentParams, "params"),
  validate(confirmSchema),
  h(async (req, res) => ApiResponse.success(res, await svc.confirmPayment(actorOf(req), req.params.paymentId, req.body?.success, req), "Payment processed"))
);

export default router;
