// ═══════════════════════════════════════════════
// Homework Controller — thin HTTP layer over homework.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, pageMeta } from "../academic-common/access";
import * as S from "./homework.service";

export const list = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const { items, total } = await S.listHomework(getActor(req), q);
  return ApiResponse.success(res, items, "Homework", 200, pageMeta(q.page, q.limit, total));
});

export const get = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getHomework(getActor(req), req.params.id), "Homework");
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.createHomework(getActor(req), req.body), "Homework posted", 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.updateHomework(getActor(req), req.params.id, req.body), "Homework updated");
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.deleteHomework(getActor(req), req.params.id), "Homework deleted");
});

export const submit = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.submitHomework(getActor(req), req.params.id, req.body);
  return ApiResponse.success(res, data, data.isLate ? "Submitted (late)" : "Submitted", 201);
});

export const submissions = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.listSubmissions(getActor(req), req.params.id), "Submissions");
});

export const grade = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.gradeSubmission(getActor(req), req.params.submissionId, req.body), "Submission graded");
});

export const gradeLegacy = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.gradeByHomework(getActor(req), req.params.id, req.body), "Submission graded");
});

export const studentHomework = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const data = await S.getStudentHomework(getActor(req), req.params.studentId, q);
  return ApiResponse.success(res, data.items, "Student homework", 200, { ...pageMeta(q.page, q.limit, data.total), summary: data.summary } as any);
});
