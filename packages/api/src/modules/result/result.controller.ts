// ═══════════════════════════════════════════════
// Result Controller — results, result cards, analytics, grading schemes
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./result.service";
import * as G from "./grading.service";

export const compile = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.compileResults(getActor(req), req.body), "Results compiled", 201);
});

export const publish = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.setPublished(getActor(req), req.body, true), "Results published");
});

export const unpublish = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.setPublished(getActor(req), req.body, false), "Results unpublished");
});

export const list = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const { items, total } = await S.listResults(getActor(req), q);
  return ApiResponse.success(res, items, "Results", 200, pageMeta(q.page, q.limit, total));
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const actor = getActor(req);
  return ApiResponse.success(res, await S.getStudentResults(actor, actor.userId, req.query as any), "My results");
});

export const student = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getStudentResults(getActor(req), req.params.studentId, req.query as any), "Student results");
});

export const get = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getResult(getActor(req), req.params.id), "Result");
});

export const card = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getResultCard(getActor(req), req.params.id), "Result card");
});

export const cardPdf = asyncHandler(async (req: Request, res: Response) => {
  const { filename, buffer } = await S.getResultCardPdf(getActor(req), req.params.id);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  return res.status(200).send(buffer);
});

export const remarks = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.updateRemarks(getActor(req), req.params.id, req.body), "Remarks saved");
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.deleteResult(getActor(req), req.params.id), "Result deleted");
});

export const rankings = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getRankings(getActor(req), req.params.classId, req.query as any), "Class rankings");
});

export const analytics = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getAnalytics(getActor(req), req.query as any), "Academic performance");
});

// ── Grading schemes ──

export const listSchemes = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await G.listSchemes(getActor(req)), "Grading schemes");
});

export const activeScheme = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await G.getActive(getActor(req), (req.query as any).academicYear), "Active grading scheme");
});

export const createScheme = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await G.createScheme(getActor(req), req.body), "Grading scheme created", 201);
});

export const updateScheme = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await G.updateScheme(getActor(req), req.params.id, req.body), "Grading scheme updated");
});

export const setDefaultScheme = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await G.setDefault(getActor(req), req.params.id), "Default grading scheme set");
});

export const deleteScheme = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await G.deleteScheme(getActor(req), req.params.id), "Grading scheme deleted");
});
