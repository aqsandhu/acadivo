/**
 * @file src/modules/principal/principal.controller.ts
 * @description HTTP handlers for the principal. Every handler works on the caller's own school.
 */

import { Request, Response } from "express";
import { UserRole } from "@prisma/client";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiResponse } from "../../utils/ApiResponse";
import { ApiError } from "../../utils/ApiError";
import * as svc from "./principal.service";

function actor(req: Request): svc.Actor {
  const u = req.user;
  if (!u?.tenantId) throw ApiError.forbidden("No school is linked to this account", "NO_TENANT");
  return { userId: u.userId, role: u.role as UserRole, tenantId: u.tenantId };
}
const meta = (page: number, limit: number, total: number) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });
const q = (req: Request) => req.query as any;

export const getDashboard = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getDashboard(actor(req)), "Principal dashboard");
});

// ── Directory ──
const people = (role: "TEACHER" | "STUDENT" | "PARENT" | "ADMIN", label: string) =>
  asyncHandler(async (req: Request, res: Response) => {
    const query = q(req);
    const { items, total } = await svc.listPeople(actor(req), role, query);
    ApiResponse.success(res, items, label, 200, meta(query.page, query.limit, total));
  });
export const getTeachers = people("TEACHER", "Teachers");
export const getStudents = people("STUDENT", "Students");
export const getParents = people("PARENT", "Parents");
export const getAdmins = people("ADMIN", "Administration");

export const getClasses = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.listClasses(actor(req)), "Classes");
});

// ── Notifications ──
export const sendNotification = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.sendNotification(actor(req), req.body);
  ApiResponse.success(res, result, `Notification sent to ${result.delivery.recipientCount} people`, 201);
});

export const previewAudience = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.previewAudience(actor(req), req.body.audience), "Audience preview");
});

export const listSentNotifications = asyncHandler(async (req: Request, res: Response) => {
  const { page, limit } = q(req);
  const { items, total } = await svc.listSentNotifications(actor(req), page, limit);
  ApiResponse.success(res, items, "Sent notifications", 200, meta(page, limit, total));
});

// ── Messages ──
export const sendMessage = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.sendDirectMessage(actor(req), req.body), "Message sent", 201);
});

export const sendBulkMessage = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.sendBulkMessage(actor(req), req.body);
  ApiResponse.success(res, result, `Message sent to ${result.sent} of ${result.recipients} people`, 201);
});

export const listConversations = asyncHandler(async (req: Request, res: Response) => {
  const query = q(req);
  const { items, total } = await svc.listConversations(actor(req), query);
  ApiResponse.success(res, items, "Conversations", 200, meta(query.page, query.limit, total));
});

// ── Notices ──
export const listNotices = asyncHandler(async (req: Request, res: Response) => {
  const query = q(req);
  const { items, total } = await svc.listNotices(actor(req), query);
  ApiResponse.success(res, items, "Notices", 200, meta(query.page, query.limit, total));
});

export const createNotice = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.createNotice(actor(req), req.body), "Notice posted", 201);
});

export const updateNotice = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.updateNotice(actor(req), req.params.id, req.body), "Notice updated");
});

export const pinNotice = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.pinNotice(actor(req), req.params.id, req.body.isPinned), req.body.isPinned ? "Notice pinned" : "Notice unpinned");
});

export const archiveNotice = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.archiveNotice(actor(req), req.params.id), "Notice archived");
});

export const unarchiveNotice = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.unarchiveNotice(actor(req), req.params.id), "Notice restored");
});

export const deleteNotice = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.deleteNotice(actor(req), req.params.id), "Notice deleted");
});

// ── Reports ──
export const attendanceReport = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.attendanceReport(actor(req), q(req)), "Attendance report");
});

export const academicReport = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.academicReport(actor(req), q(req)), "Academic performance report");
});

export const feeDefaulters = asyncHandler(async (req: Request, res: Response) => {
  const query = q(req);
  const { items, total, summary } = await svc.feeDefaulters(actor(req), query);
  res.status(200).json({ success: true, message: "Fee defaulters", data: items, meta: { ...meta(query.page, query.limit, total), ...summary } });
});

export const remindDefaulters = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.remindDefaulters(actor(req), req.body);
  ApiResponse.success(res, result, `Reminder sent for ${result.students} students`);
});

export const teacherActivity = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.teacherActivity(actor(req), q(req)), "Teacher activity");
});

export const reportRequests = asyncHandler(async (req: Request, res: Response) => {
  const query = q(req);
  const { items, total, counts } = await svc.reportRequests(actor(req), query);
  res.status(200).json({ success: true, message: "Report requests", data: items, meta: { ...meta(query.page, query.limit, total), counts } });
});
