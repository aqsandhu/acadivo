/**
 * @file src/modules/super-admin/super-admin.controller.ts
 * @description HTTP handlers for the platform (super admin) panel. Validation runs in the
 * router (Zod), so handlers receive parsed values.
 */

import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiResponse } from "../../utils/ApiResponse";
import { ApiError } from "../../utils/ApiError";
import { SA_PERMISSION_CATALOG } from "../../middleware/superAdminPermissions";
import * as svc from "./super-admin.service";
import * as personData from "./person-data.service";
import type * as V from "./super-admin.validator";

const actorId = (req: Request) => req.user!.userId;
const access = (req: Request) => {
  if (!req.superAdmin) throw ApiError.forbidden("Super Admin access required", "SA_ONLY");
  return req.superAdmin;
};
const paged = (res: Response, items: unknown[], total: number, page: number, limit: number, message: string) =>
  ApiResponse.success(res, items, message, 200, { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

// ── Me / permissions ──

export const getMe = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getMe(access(req)), "Your super admin access");
});

export const getPermissionCatalog = asyncHandler(async (_req: Request, res: Response) => {
  ApiResponse.success(res, SA_PERMISSION_CATALOG, "Permission catalog");
});

// ── Dashboard & analytics ──

export const getDashboard = asyncHandler(async (_req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getDashboard(), "Dashboard");
});

export const getAnalytics = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getAnalytics(req.query as unknown as V.AnalyticsQuery), "Platform analytics");
});

// ── Schools ──

export const listSchools = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as unknown as V.ListSchoolsQuery;
  const { items, total } = await svc.listSchools(q);
  paged(res, items, total, q.page, q.limit, "Schools");
});

export const suggestCode = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, { code: await svc.suggestSchoolCode(String(req.query.city)) }, "Suggested school code");
});

export const getSchool = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getSchool(req.params.id), "School");
});

export const onboardSchool = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.onboardSchool(req.body, actorId(req), req);
  ApiResponse.success(res, result, "School onboarded", 201);
});

export const updateSchool = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.updateSchool(req.params.id, req.body, req), "School updated");
});

export const setSchoolStatus = asyncHandler(async (req: Request, res: Response) => {
  const { status, reason, notify } = req.body;
  ApiResponse.success(res, await svc.setSchoolStatus(req.params.id, status, reason, notify, actorId(req), req), `School is now ${status}`);
});

export const deleteSchool = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.softDeleteSchool(req.params.id, req.body?.reason, actorId(req), req), "School deleted");
});

export const restoreSchool = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.restoreSchool(req.params.id, actorId(req), req), "School restored");
});

export const listSchoolAccounts = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.listSchoolAccounts(req.params.id), "School admin accounts");
});

export const createSchoolAccount = asyncHandler(async (req: Request, res: Response) => {
  const { user, temporaryPassword } = await svc.createSchoolAccount(req.params.id, req.body, actorId(req), req);
  ApiResponse.success(res, { ...user, temporaryPassword }, "Account created", 201);
});

export const getSchoolUsage = asyncHandler(async (req: Request, res: Response) => {
  await svc.getSchool(req.params.id); // 404 for unknown / platform tenant
  ApiResponse.success(res, await svc.getTenantLimits(req.params.id), "Plan usage");
});

// ── Plans & subscriptions ──

export const listPlans = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.listPlans(Boolean(req.query.includeInactive), true), "Plans");
});

export const createPlan = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.createPlan(req.body, req), "Plan created", 201);
});

export const updatePlan = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.updatePlan(req.params.id, req.body, req), "Plan updated");
});

export const deactivatePlan = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.deactivatePlan(req.params.id, req), "Plan deactivated");
});

export const listSubscriptions = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as unknown as V.ListSubscriptionsQuery;
  const { items, total } = await svc.listSubscriptions(q);
  paged(res, items, total, q.page, q.limit, "Subscriptions");
});

export const assignSubscription = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.assignSubscription(req.params.id, req.body, actorId(req), req);
  ApiResponse.success(res, result, `Subscription ${result.change.toLowerCase()} applied`, 201);
});

export const updateSubscription = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.updateSubscription(req.params.id, req.body, actorId(req), req), "Subscription updated");
});

export const expireDue = asyncHandler(async (_req: Request, res: Response) => {
  ApiResponse.success(res, await svc.expireDueSubscriptions(), "Expired subscriptions updated");
});

// ── Users data ──

export const searchUsers = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as unknown as V.SearchUsersQuery;
  const { items, total } = await svc.searchUsers(q);
  paged(res, items, total, q.page, q.limit, "Users");
});

export const getUser = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getUserProfile(req.params.id, req), "User profile");
});

export const getUserData = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await personData.getUserData(req.params.id, req), "User data");
});

// ── Announcements ──

export const sendAnnouncement = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.sendPlatformAnnouncement(req.body, actorId(req), req);
  ApiResponse.success(res, result, `Sent to ${result.delivery.recipientCount} users in ${result.schools} schools`, 201);
});

export const previewAudience = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.previewAudience(req.body.filters), "Audience preview");
});

export const listAnnouncements = asyncHandler(async (req: Request, res: Response) => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 20;
  const { items, total } = await svc.listPlatformBroadcasts(page, limit);
  paged(res, items, total, page, limit, "Announcements");
});

// ── Super admins ──

export const listSuperAdmins = asyncHandler(async (_req: Request, res: Response) => {
  ApiResponse.success(res, await svc.listSuperAdmins(), "Super admins");
});

export const createSuperAdmin = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.createSuperAdmin(req.body, access(req), req.user!.tenantId!, req), "Super admin created", 201);
});

export const updateSuperAdminPermissions = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.updateSuperAdminPermissions(req.params.id, req.body.permissions, access(req), req), "Permissions updated");
});

export const setSuperAdminStatus = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.setSuperAdminStatus(req.params.id, req.body.isActive, access(req), req), "Status updated");
});

// ── Audit ──

export const listAuditLogs = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as unknown as V.AuditQuery;
  const { items, total } = await svc.listAuditLogs(q);
  paged(res, items, total, q.page, q.limit, "Audit log");
});

// ── Platform settings ──

export const getSettings = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getPlatformSettings(req.user!.tenantId!), "Platform settings");
});

export const upsertSetting = asyncHandler(async (req: Request, res: Response) => {
  const { key, value, category } = req.body;
  ApiResponse.success(res, await svc.upsertPlatformSetting(req.user!.tenantId!, key, value, category, actorId(req)), "Setting saved");
});

export const deleteSetting = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.deletePlatformSetting(req.user!.tenantId!, req.params.key), "Setting deleted");
});
