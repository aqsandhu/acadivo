/**
 * @file src/modules/user/user.preferences.controller.ts
 * @description Legacy handlers for GET/PUT /api/v1/user/preferences (kept for older clients).
 * New clients use /api/v1/users/me/preferences.
 */

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { preferencesSchema } from "./user.validator";
import * as Me from "./user.me.service";

export const getPreferences = asyncHandler(async (req: Request, res: Response) =>
  ApiResponse.success(res, await Me.getPreferences(req.user!.id), "Preferences")
);

export const updatePreferences = asyncHandler(async (req: Request, res: Response) => {
  const input = preferencesSchema.parse(req.body ?? {});
  return ApiResponse.success(res, await Me.updatePreferences(req.user!.id, req.user!.tenantId, input), "Preferences updated");
});
