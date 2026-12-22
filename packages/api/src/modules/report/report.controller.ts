// ─────────────────────────────────────────────
// Report controller
// ─────────────────────────────────────────────

import { Request, Response } from "express";
import { ApiResponse } from "../../utils/ApiResponse";
import { actorOf, pageMeta, pageOf } from "../communication/access";
import * as svc from "./report.service";

export async function createRequest(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.createRequest(actorOf(req), req.body), "Report requested. The teacher has been notified.", 201);
}

export async function listRequests(req: Request, res: Response) {
  const page = pageOf(req.query);
  const { items, total } = await svc.listRequests(actorOf(req), req.query as any, page);
  return ApiResponse.success(res, items, "Report requests", 200, pageMeta(page, total));
}

export async function getRequest(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.getRequest(actorOf(req), req.params.id));
}

export async function prefill(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.prefill(actorOf(req), req.params.id, req.query as any));
}

export async function studentSummary(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.studentSummary(actorOf(req), req.params.studentId, req.query as any));
}

export async function complete(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.complete(actorOf(req), req.params.id, req.body), "Report generated and sent to the parent");
}

export async function reject(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.reject(actorOf(req), req.params.id, req.body.reason), "Request declined");
}

export async function teacherReport(req: Request, res: Response) {
  return ApiResponse.success(res, await svc.teacherInitiated(actorOf(req), req.body), "Progress report sent to the parent", 201);
}

export async function downloadPdf(req: Request, res: Response) {
  const { pdf, filename } = await svc.downloadPdf(actorOf(req), req.params.id);
  res.setHeader("Content-Type", "application/pdf");
  res.setHeader("Content-Length", String(pdf.length));
  res.setHeader("Content-Disposition", `${req.query.inline === "true" ? "inline" : "attachment"}; filename="${filename}"`);
  res.setHeader("Cache-Control", "private, no-store");
  res.status(200).end(pdf);
}
