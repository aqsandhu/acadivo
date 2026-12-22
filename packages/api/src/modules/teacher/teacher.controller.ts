// ─────────────────────────────────────────────
// Teacher controller
// ─────────────────────────────────────────────

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, pageMeta, pageOf } from "../communication/access";
import * as svc from "./teacher.service";

export async function dashboard(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.dashboard(actorOf(req)), "Dashboard");
}

export async function profile(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.profile(actorOf(req)));
}

export async function classes(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.classes(actorOf(req)), "Your classes");
}

export async function classStudents(req: Request, res: Response) {
  const page = pageOf(req.query, 50, 200);
  const { items, total } = await svc.classStudents(actorOf(req), req.params.classId, req.query as any, page);
  return ApiResponse.success(res, items, "Students", 200, pageMeta(page, total));
}

export async function studentDetail(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.studentDetail(actorOf(req), req.params.studentId));
}

export async function timetable(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.timetable(actorOf(req)));
}

export async function pendingGrading(req: Request, res: Response) {
  const page = pageOf(req.query);
  const { items, total } = await svc.pendingGrading(actorOf(req), req.query as any, page);
  return ApiResponse.success(res, items, "Submissions waiting for grading", 200, pageMeta(page, total));
}

export async function notify(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.notify(actorOf(req), req.body), "Notification sent", 201);
}
