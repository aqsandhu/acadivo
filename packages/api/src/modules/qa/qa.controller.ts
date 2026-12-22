// ─────────────────────────────────────────────
// Q&A controller
// ─────────────────────────────────────────────

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, pageMeta, pageOf } from "../communication/access";
import * as svc from "./qa.service";

export async function teachers(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.myTeachers(actorOf(req)), "Your teachers");
}

export async function ask(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.ask(actorOf(req), req.body), "Question sent to your teacher", 201);
}

export async function list(req: Request, res: Response) {
  const page = pageOf(req.query);
  const { items, total } = await svc.list(actorOf(req), req.query as any, page);
  return ApiResponse.success(res, items, "Questions", 200, pageMeta(page, total));
}

export async function get(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.get(actorOf(req), req.params.id));
}

export async function answer(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.answer(actorOf(req), req.params.id, req.body), "Answer sent");
}

export async function share(req: Request, res: Response) {
  const q = await svc.share(actorOf(req), req.params.id, req.body.shared);
  return ApiResponse.success(res, q, q.isSharedWithClass ? "Shared with class" : "Hidden from class");
}

export async function close(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.close(actorOf(req), req.params.id), "Question closed");
}

export async function remove(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.remove(actorOf(req), req.params.id), "Question deleted");
}

export async function classFeed(req: Request, res: Response) {
  const page = pageOf(req.query);
  const { items, total } = await svc.classFeed(actorOf(req), req.query as any, page);
  return ApiResponse.success(res, items, "Class Q&A", 200, pageMeta(page, total));
}
