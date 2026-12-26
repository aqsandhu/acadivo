// ─────────────────────────────────────────────
// Parent controller
// ─────────────────────────────────────────────

import { NextFunction, Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, assertParentOwnsChild, getStudentTeachers, pageMeta, pageOf } from "../communication/access";
import * as reads from "../student/student.reads";
import { schoolDayInfo } from "../academic-common/school-day";
import { createRequest } from "../report/report.service";
import * as svc from "./parent.service";

/** Ownership guard for /children/:studentId/* */
export function ownChild(req: Request, _res: Response, next: NextFunction) {
  const a = actorOf(req);
  assertParentOwnsChild(a.userId, req.params.studentId, a.tenantId).then(() => next(), next);
}

export async function dashboard(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.dashboard(actorOf(req)), "Dashboard");
}

export async function children(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.children(actorOf(req)), "Children");
}

export async function child(req: Request, res: Response) {
  const a = actorOf(req);
  const [profile, stats] = await Promise.all([
    reads.profile(a.tenantId, req.params.studentId),
    reads.quickStats(a.tenantId, req.params.studentId),
  ]);
  return ApiResponse.success(res, { ...profile, stats });
}

export async function timetable(req: Request, res: Response) {
  return ApiResponse.success(res, await reads.timetable(actorOf(req).tenantId, req.params.studentId));
}

export async function attendance(req: Request, res: Response) {
  const tenantId = actorOf(req).tenantId;
  const [data, schoolDay] = await Promise.all([reads.attendance(tenantId, req.params.studentId, req.query.month as string | undefined), schoolDayInfo(tenantId)]);
  return ApiResponse.success(res, { ...data, schoolDay });
}

export async function homework(req: Request, res: Response) {
  const page = pageOf(req.query);
  const { items, total } = await reads.homework(
    actorOf(req).tenantId,
    req.params.studentId,
    (req.query.status as any) ?? "all",
    page,
    req.query.subjectId as string | undefined
  );
  return ApiResponse.success(res, items, "Homework", 200, pageMeta(page, total));
}

export async function results(req: Request, res: Response) {
  return ApiResponse.success(res, await reads.results(actorOf(req).tenantId, req.params.studentId, req.query.academicYear as string | undefined));
}

export async function resultDetail(req: Request, res: Response) {
  return ApiResponse.success(res, await reads.resultDetail(actorOf(req).tenantId, req.params.studentId, req.params.resultId));
}

export async function marks(req: Request, res: Response) {
  const page = pageOf(req.query);
  const { items, total } = await reads.marks(actorOf(req).tenantId, req.params.studentId, req.query as any, page);
  return ApiResponse.success(res, items, "Marks", 200, pageMeta(page, total));
}

export async function fees(req: Request, res: Response) {
  return ApiResponse.success(res, await reads.fees(actorOf(req).tenantId, req.params.studentId, req.query.status as string | undefined));
}

export async function teachers(req: Request, res: Response) {
  return ApiResponse.success(res, await getStudentTeachers(req.params.studentId, actorOf(req).tenantId), "Teachers");
}

export async function reports(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.childReports(actorOf(req), req.params.studentId), "Reports");
}

/** One-tap "Request report" from the child's teacher list. */
export async function requestReport(req: Request, res: Response) {
  const created = await createRequest(actorOf(req), { ...req.body, studentId: req.params.studentId });
  return ApiResponse.success(res, created, "Report requested. The teacher has been notified.", 201);
}
