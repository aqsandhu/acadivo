// Live classes — thin HTTP layer over live-class.service
import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./live-class.service";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const { items, total, page, limit } = await S.listLiveClasses(getActor(req), req.query as S.ListQuery);
  return ApiResponse.success(res, items, "Live classes", 200, pageMeta(page, limit, total));
});
export const overview = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.overview(getActor(req), req.query as { from?: string; to?: string }), "Online classes overview"));
export const get = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getLiveClass(getActor(req), req.params.id), "Live class"));
export const create = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.createLiveClass(getActor(req), req.body), "Live class scheduled", 201));
export const update = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.updateLiveClass(getActor(req), req.params.id, req.body), "Live class updated"));
export const cancel = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.cancelLiveClass(getActor(req), req.params.id, req.body ?? {}), "Live class cancelled"));
export const end = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.endLiveClass(getActor(req), req.params.id), "Live class ended"));
export const join = asyncHandler(async (req: Request, res: Response) => {
  res.setHeader("Cache-Control", "no-store");
  return ApiResponse.success(res, await S.joinLiveClass(getActor(req), req.params.id, req.body ?? {}), "Join link");
});
export const attendance = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.getAttendance(getActor(req), req.params.id), "Attendance"));
export const markAttendance = asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await S.markAttendance(getActor(req), req.params.id, req.body.entries), "Attendance saved"));
