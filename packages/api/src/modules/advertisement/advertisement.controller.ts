/**
 * @file src/modules/advertisement/advertisement.controller.ts
 * @description HTTP handlers for advertisements (admin + Ads/Offers page).
 */

import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiResponse } from "../../utils/ApiResponse";
import * as svc from "./advertisement.service";
import type { AdminListQuery } from "./advertisement.validator";

const viewer = (req: Request) => ({ userId: req.user!.userId, role: req.user!.role, tenantId: req.user!.tenantId ?? null });
const meta = (page: number, limit: number, total: number) => ({ page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) });

// ── Admin (ADS_MANAGE) ──

export const listAds = asyncHandler(async (req: Request, res: Response) => {
  const q = req.query as unknown as AdminListQuery;
  const { items, total } = await svc.listAds(q);
  ApiResponse.success(res, items, "Advertisements", 200, meta(q.page, q.limit, total));
});

export const getAd = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getAdForAdmin(req.params.id), "Advertisement");
});

export const createAd = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.createAd(req.body, req.user!.userId, req);
  const msg = result.notification ? `Advertisement published to ${result.notification.recipientCount} users` : "Advertisement saved";
  ApiResponse.success(res, result, msg, 201);
});

export const updateAd = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.updateAd(req.params.id, req.body, req), "Advertisement updated");
});

export const publishAd = asyncHandler(async (req: Request, res: Response) => {
  const result = await svc.publishAd(req.params.id, !!req.body?.renotify, req.user!.userId, req);
  const msg = result.notification
    ? `Published and sent to ${result.notification.recipientCount} users`
    : "Published (users will be notified when it starts)";
  ApiResponse.success(res, result, msg);
});

export const setStatus = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.setAdStatus(req.params.id, req.body.status, req.user!.userId, req), `Advertisement is now ${req.body.status}`);
});

export const deleteAd = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.deleteAd(req.params.id, req), "Advertisement deleted");
});

export const getStats = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getAdStats(req.params.id), "Advertisement statistics");
});

export const previewAudience = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.previewAdAudience(req.body), "Audience preview");
});

// ── Users ──

export const getFeed = asyncHandler(async (req: Request, res: Response) => {
  const page = Number(req.query.page) || 1;
  const limit = Number(req.query.limit) || 20;
  const { items, total } = await svc.getFeed(viewer(req), page, limit);
  ApiResponse.success(res, items, "Offers for you", 200, meta(page, limit, total));
});

export const getFeedItem = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.getFeedItem(req.params.id, viewer(req)), "Offer");
});

export const trackImpression = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.track(req.params.id, "VIEW", viewer(req)), "Impression recorded");
});

export const trackClick = asyncHandler(async (req: Request, res: Response) => {
  ApiResponse.success(res, await svc.track(req.params.id, "CLICK", viewer(req)), "Click recorded");
});
