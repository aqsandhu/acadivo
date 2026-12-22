// ═══════════════════════════════════════════════
// Exam Controller — thin HTTP layer over exam.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./exam.service";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const { items, total } = await S.listExams(getActor(req), q);
  return ApiResponse.success(res, items, "Exams", 200, pageMeta(q.page, q.limit, total));
});

export const get = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getExam(getActor(req), req.params.id), "Exam");
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.createExam(getActor(req), req.body), "Exam created", 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.updateExam(getActor(req), req.params.id, req.body), "Exam updated");
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.deleteExam(getActor(req), req.params.id), "Exam deleted");
});

export const marksSheet = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getMarksSheet(getActor(req), req.params.id, req.query as any), "Marks sheet");
});

export const statistics = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getExamStatistics(getActor(req), req.params.id), "Exam statistics");
});
