// ═══════════════════════════════════════════════
// Mark Controller — thin HTTP layer over mark.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./mark.service";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const { items, total } = await S.listMarks(getActor(req), q);
  return ApiResponse.success(res, items, "Marks", 200, pageMeta(q.page, q.limit, total));
});

export const bulk = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.enterMarks(getActor(req), req.body), "Marks saved", 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.updateMark(getActor(req), req.params.id, req.body), "Mark updated");
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.deleteMark(getActor(req), req.params.id), "Mark deleted");
});

export const student = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getStudentMarks(getActor(req), req.params.studentId, req.query as any), "Student marks");
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const actor = getActor(req);
  return ApiResponse.success(res, await S.getStudentMarks(actor, actor.userId, req.query as any), "My marks");
});

export const recalc = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.recalculateGrades(getActor(req), req.body), "Grades recalculated");
});
