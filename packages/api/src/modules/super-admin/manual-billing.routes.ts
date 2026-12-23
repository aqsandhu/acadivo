/**
 * /api/v1/super-admin — manual grants and the payments ledger (permission SUBSCRIPTIONS_MANAGE).
 * Mounted from super-admin.routes.ts, so authentication, the SUPER_ADMIN role and
 * requireSuperAdminAccess already ran. Contract: docs/AI_AND_BILLING_CONTRACT.md → "Manual grants".
 *
 *   GET  /payments                          offline + online payments for Acadivo plans
 *   GET  /student-ai                        Student AI subscriptions
 *   GET  /student-ai/lookup?student=STD-…   a student + their plan (grant form)
 *   POST /student-ai/grants                 grant / extend a student's plan (+ offline payment)
 *   POST /student-ai/:studentId/revoke      end a student's plan now
 */
import { Router, Request, Response, NextFunction } from "express";
import { validate } from "../../middleware/validate";
import { requireSuperAdminPermission as need } from "../../middleware/superAdminPermissions";
import { ApiResponse } from "../../utils/ApiResponse";
import * as svc from "./manual-billing.service";
import * as v from "./super-admin.validator";

const router = Router();
const manage = need("SUBSCRIPTIONS_MANAGE");

const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
  fn(req, res).catch(next);
};
const meta = (page: number, limit: number, total: number) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

router.get(
  "/payments",
  manage,
  validate(v.listPaymentsQuery, "query"),
  wrap(async (req, res) => {
    const q = req.query as unknown as v.ListPaymentsQuery;
    const { items, total } = await svc.listPayments(q);
    return ApiResponse.success(res, items, "Payments", 200, meta(q.page, q.limit, total));
  })
);

router.get(
  "/student-ai",
  manage,
  validate(v.listStudentAiQuery, "query"),
  wrap(async (req, res) => {
    const q = req.query as unknown as v.ListStudentAiQuery;
    const { items, total } = await svc.listStudentAi(q);
    return ApiResponse.success(res, items, "Student AI plans", 200, meta(q.page, q.limit, total));
  })
);

router.get(
  "/student-ai/lookup",
  manage,
  validate(v.studentRefQuery, "query"),
  wrap(async (req, res) => ApiResponse.success(res, await svc.lookupStudentAi(String(req.query.student)), "Student"))
);

router.post(
  "/student-ai/grants",
  manage,
  validate(v.grantStudentAiSchema),
  wrap(async (req, res) => {
    const result = await svc.grantStudentAi(req.body as v.GrantStudentAiInput, req.user!.userId, req);
    return ApiResponse.success(res, result, result.extended ? "Student AI plan extended" : "Student AI plan granted", 201);
  })
);

router.post(
  "/student-ai/:studentId/revoke",
  manage,
  validate(v.studentIdParam, "params"),
  validate(v.revokeStudentAiSchema),
  wrap(async (req, res) => ApiResponse.success(res, await svc.revokeStudentAi(req.params.studentId, req.body.reason, req.user!.userId, req), "Student AI plan ended"))
);

export default router;
