/**
 * @file src/modules/user/user.routes.ts
 * @description Mounted at /api/v1/users (behind authMiddleware).
 *   GET   /me               → my profile (role profile, school, children for parents)
 *   PATCH /me               → update my profile / language / theme / sound
 *   GET   /me/preferences   → language, theme, sound + UI preferences
 *   PUT   /me/preferences   → update them
 */

import { Router, Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { validate } from "../../middleware/validate";
import { updateMeSchema, preferencesSchema } from "./user.validator";
import * as Me from "./user.me.service";

const router = Router();

router.get(
  "/me",
  asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await Me.getMe(req.user!.id), "Profile"))
);

const patchMe = asyncHandler(async (req: Request, res: Response) =>
  ApiResponse.success(res, await Me.updateMe(req.user!.id, req.user!.tenantId, req.body), "Profile updated")
);
router.patch("/me", validate(updateMeSchema), patchMe);
router.put("/me", validate(updateMeSchema), patchMe);

router.get(
  "/me/preferences",
  asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await Me.getPreferences(req.user!.id), "Preferences"))
);

const putPreferences = asyncHandler(async (req: Request, res: Response) =>
  ApiResponse.success(res, await Me.updatePreferences(req.user!.id, req.user!.tenantId, req.body), "Preferences updated")
);
router.put("/me/preferences", validate(preferencesSchema), putPreferences);
router.patch("/me/preferences", validate(preferencesSchema), putPreferences);

export default router;
