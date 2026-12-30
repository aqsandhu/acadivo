// ═══════════════════════════════════════════════
// Timetable Controller — thin HTTP layer over timetable.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiError } from "../../utils/ApiError";
import { getActor } from "../academic-common/access";
import { requestLang } from "../../i18n/lang";
import { localizeClashLine } from "../../i18n/localizeError";
import * as S from "./timetable.service";

export const list = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getTimetable(getActor(req), req.query as any), "Timetable");
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const actor = getActor(req);
  if (actor.role === "TEACHER") return ApiResponse.success(res, await S.getTeacherTimetable(actor, actor.userId, req.query as any), "My timetable");
  if (actor.role === "STUDENT" || actor.role === "PARENT") return ApiResponse.success(res, await S.getTimetable(actor, req.query as any), "My timetable");
  throw ApiError.forbidden("Use GET /timetable with filters", "RBAC_FORBIDDEN");
});

export const teacher = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getTeacherTimetable(getActor(req), req.params.teacherId, req.query as any), "Teacher timetable");
});

export const student = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.getStudentTimetable(getActor(req), req.params.studentId, req.query as any), "Student timetable");
});

export const create = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.createSchedule(getActor(req), req.body), "Period added", 201);
});

export const bulk = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.bulkSchedules(getActor(req), req.body), "Timetable saved", 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.updateSchedule(getActor(req), req.params.id, req.body), "Period updated");
});

export const remove = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.deleteSchedule(getActor(req), req.params.id), "Period removed");
});

export const check = asyncHandler(async (req: Request, res: Response) => {
  const result = await S.checkClashes(getActor(req), req.body);
  const lang = requestLang(req);
  if (lang === "en") return ApiResponse.success(res, result, "Clash check");
  // The sentences a person reads follow the reader's language; types and ids stay as they are.
  return ApiResponse.success(
    res,
    { ...result, clashes: result.clashes.map((c) => ({ ...c, message: localizeClashLine(c.message, lang) })), warnings: result.warnings.map((w) => localizeClashLine(w, lang)) },
    "Clash check",
  );
});

export const audit = asyncHandler(async (req: Request, res: Response) => {
  return ApiResponse.success(res, await S.auditClashes(getActor(req), (req.query as any).academicYear), "Timetable clash audit");
});
