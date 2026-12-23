// ─────────────────────────────────────────────
// AI routes — mounted at /api/v1/ai (see docs/AI_AND_BILLING_CONTRACT.md)
// ─────────────────────────────────────────────
import { Router } from "express";
import { z } from "zod";
import { authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { createLimiter } from "../../middleware/rateLimiter";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, ensureAuth, h } from "../communication/access";
import * as svc from "./ai.service";

const params = z.object({ questionId: z.string().uuid() });
const language = z.enum(["auto", "en", "ur"]).optional();

export const draftSchema = z
  .object({
    mode: z.enum(["generate", "refine"]),
    draft: z.string().trim().min(1).max(10000).optional(),
    language,
  })
  .refine((v) => v.mode !== "refine" || !!v.draft, { message: "Write your answer first, then ask the AI to refine it", path: ["draft"] });

const verifySchema = z.object({ language }).default({});

const perMinute = Number(process.env.AI_RATE_LIMIT_PER_MINUTE);
/** Per-user burst limit on top of the monthly quotas (AI calls cost money). */
export const aiLimiter = createLimiter({
  windowMs: 60 * 1000,
  max: Number.isInteger(perMinute) && perMinute > 0 ? perMinute : 10,
  keyBy: "user",
  code: "AI_RATE_LIMITED",
  message: "Too many AI requests. Please wait a minute and try again.",
});

const router = Router();
router.use(ensureAuth);

router.post(
  "/teacher/questions/:questionId/draft",
  authorize("TEACHER"),
  validate(params, "params"),
  validate(draftSchema),
  aiLimiter,
  h(async (req, res) => ApiResponse.success(res, await svc.teacherDraft(actorOf(req), req.params.questionId, req.body), "Draft ready"))
);

router.post(
  "/student/questions/:questionId/verify",
  authorize("STUDENT"),
  validate(params, "params"),
  validate(verifySchema),
  aiLimiter,
  h(async (req, res) => ApiResponse.success(res, await svc.studentVerify(actorOf(req), req.params.questionId, req.body ?? {}), "Answer checked"))
);

router.get(
  "/student/questions/:questionId/verifications",
  authorize("STUDENT", "PARENT", "TEACHER"),
  validate(params, "params"),
  h(async (req, res) => ApiResponse.success(res, await svc.listVerifications(actorOf(req), req.params.questionId)))
);

export default router;
