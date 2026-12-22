// ═══════════════════════════════════════════════
// Attendance Controller — thin HTTP layer over attendance.service
// ═══════════════════════════════════════════════

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { getActor, isStaff, pageMeta } from "../academic-common/access";
import { ApiError } from "../../utils/ApiError";
import * as S from "./attendance.service";

export const myClasses = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getMarkableSections(getActor(req));
  return ApiResponse.success(res, data, "Classes you can mark");
});

export const classSheet = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getClassSheet(getActor(req), req.query as any);
  return ApiResponse.success(res, data, "Class attendance sheet");
});

export const mark = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.markAttendance(getActor(req), req.body);
  return ApiResponse.success(res, data, "Attendance saved", 201);
});

export const update = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.updateAttendance(getActor(req), req.params.id, req.body);
  return ApiResponse.success(res, data, "Attendance updated");
});

export const list = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const { records, total } = await S.listAttendance(getActor(req), q);
  return ApiResponse.success(res, records, "Attendance records", 200, pageMeta(q.page, q.limit, total));
});

export const studentHistory = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getStudentHistory(getActor(req), req.params.studentId, req.query as any);
  return ApiResponse.success(res, data, "Student attendance");
});

export const me = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getMyAttendance(getActor(req), req.query as any);
  return ApiResponse.success(res, data, "My attendance");
});

export const report = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getAttendanceReport(getActor(req), req.query as any);
  return ApiResponse.success(res, data, "Attendance report");
});

export const monthly = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getMonthlySummary(getActor(req), req.query as any);
  return ApiResponse.success(res, data, "Monthly attendance summary");
});

export const monthlyStored = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.getStoredMonthlySummaries(getActor(req), req.query as any);
  return ApiResponse.success(res, data, "Stored monthly summaries");
});

export const generateMonthly = asyncHandler(async (req: Request, res: Response) => {
  const actor = getActor(req);
  if (!isStaff(actor)) throw ApiError.forbidden("Only school staff can generate summaries", "RBAC_FORBIDDEN");
  const data = await S.generateMonthlyAttendanceSummary(actor.tenantId, req.body.month, { notify: req.body.notify });
  return ApiResponse.success(res, data, "Monthly summary generated", 201);
});

export const runAbsenceCheck = asyncHandler(async (req: Request, res: Response) => {
  const actor = getActor(req);
  const data = await S.checkConsecutiveAbsences(actor.tenantId, req.body.date);
  return ApiResponse.success(res, data, "Absence check complete");
});

export const alerts = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as any;
  const { items, total } = await S.listAlerts(getActor(req), q);
  return ApiResponse.success(res, items, "Attendance alerts", 200, pageMeta(q.page, q.limit, total));
});

export const resolveAlert = asyncHandler(async (req: Request, res: Response) => {
  const data = await S.resolveAlert(getActor(req), req.params.id);
  return ApiResponse.success(res, data, "Alert resolved");
});
