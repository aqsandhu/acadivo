// ─────────────────────────────────────────────
// Student controller — every handler is scoped to req.user (self).
// ─────────────────────────────────────────────

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, getStudentTeachers, pageMeta, pageOf } from "../communication/access";
import * as reads from "./student.reads";
import { schoolDayInfo } from "../academic-common/school-day";
import * as svc from "./student.service";

export async function dashboard(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.dashboard(actorOf(req)), "Dashboard");
}

export async function profile(req: Request, res: Response) {
  const a = actorOf(req);
  return ApiResponse.success(res, await reads.profile(a.tenantId, a.userId));
}

export async function updateProfile(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.updateProfile(actorOf(req), req.body), "Profile updated");
}

export async function timetable(req: Request, res: Response) {
  const a = actorOf(req);
  return ApiResponse.success(res, await reads.timetable(a.tenantId, a.userId));
}

export async function attendance(req: Request, res: Response) {
  const a = actorOf(req);
  const [data, schoolDay] = await Promise.all([reads.attendance(a.tenantId, a.userId, req.query.month as string | undefined), schoolDayInfo(a.tenantId)]);
  return ApiResponse.success(res, { ...data, schoolDay });
}

export async function homework(req: Request, res: Response) {
  const a = actorOf(req);
  const page = pageOf(req.query);
  const { items, total } = await reads.homework(a.tenantId, a.userId, (req.query.status as any) ?? "all", page, req.query.subjectId as string | undefined);
  return ApiResponse.success(res, items, "Homework", 200, pageMeta(page, total));
}

export async function results(req: Request, res: Response) {
  const a = actorOf(req);
  return ApiResponse.success(res, await reads.results(a.tenantId, a.userId, req.query.academicYear as string | undefined));
}

export async function resultDetail(req: Request, res: Response) {
  const a = actorOf(req);
  return ApiResponse.success(res, await reads.resultDetail(a.tenantId, a.userId, req.params.id));
}

export async function marks(req: Request, res: Response) {
  const a = actorOf(req);
  const page = pageOf(req.query);
  const { items, total } = await reads.marks(a.tenantId, a.userId, req.query as any, page);
  return ApiResponse.success(res, items, "Marks", 200, pageMeta(page, total));
}

export async function fees(req: Request, res: Response) {
  const a = actorOf(req);
  return ApiResponse.success(res, await reads.fees(a.tenantId, a.userId, req.query.status as string | undefined));
}

export async function teachers(req: Request, res: Response) {
  const a = actorOf(req);
  return ApiResponse.success(res, await getStudentTeachers(a.userId, a.tenantId), "Your teachers");
}
