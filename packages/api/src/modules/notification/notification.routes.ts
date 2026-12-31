/**
 * @file src/modules/notification/notification.routes.ts
 * @description Mounted at /api/v1/notifications (behind authMiddleware) — the signed-in user's own
 * notifications, devices and preferences. Every query is scoped to req.user.id.
 *
 *   GET    /                       list (page, limit, unreadOnly, type) + meta.unreadCount
 *   GET    /unread-count
 *   PATCH  /read-all               (also POST)
 *   PATCH  /:id/read               (also POST)
 *   DELETE /:id
 *   POST   /device-token           { token, platform: android|ios|web, deviceName?, appVersion? }
 *   DELETE /device-token           { token? }  (no token = all my devices)
 *   GET    /devices
 *   GET    /preferences
 *   PUT    /preferences            { soundEnabled?, categories?: [{ category, pushEnabled?, soundEnabled?, … }] }
 */

import { Router, Request, Response } from "express";
import { z } from "zod";
import { ApiError } from "../../utils/ApiError";
import { ApiResponse } from "../../utils/ApiResponse";
import { asyncHandler } from "../../utils/asyncHandler";
import { validate } from "../../middleware/validate";
import * as Notifications from "../../services/notification.service";
import * as Push from "../../services/push.service";
import { requestLang } from "../../i18n/lang";

const router = Router();

const NOTIFICATION_TYPES = ["ANNOUNCEMENT", "MESSAGE", "REPORT_READY", "FEE_DUE", "ATTENDANCE_ALERT", "HOMEWORK", "RESULT", "TIMETABLE_CHANGE", "ADVERTISEMENT"] as const;
const CATEGORIES = ["ATTENDANCE", "HOMEWORK", "FEE", "RESULT", "MESSAGE", "ANNOUNCEMENT", "SYSTEM", "EVENT"] as const;

const listQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z.enum(["true", "false", "1", "0"]).optional(),
  type: z.enum(NOTIFICATION_TYPES).optional(),
});

const idParam = z.object({ id: z.string().uuid("Invalid notification id") });

const deviceTokenBody = z.object({
  token: z.string().trim().min(10, "Invalid device token").max(4096),
  platform: z.enum(["android", "ios", "web"]).default("android"),
  deviceName: z.string().trim().max(120).optional(),
  appVersion: z.string().trim().max(40).optional(),
});

const removeTokenBody = z.object({ token: z.string().trim().min(10).max(4096).optional() });

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:mm").nullable();
const preferencesBody = z
  .object({
    soundEnabled: z.boolean().optional(),
    categories: z
      .array(
        z.object({
          category: z.enum(CATEGORIES),
          pushEnabled: z.boolean().optional(),
          emailEnabled: z.boolean().optional(),
          smsEnabled: z.boolean().optional(),
          inAppEnabled: z.boolean().optional(),
          soundEnabled: z.boolean().optional(),
          quietHoursStart: time.optional(),
          quietHoursEnd: time.optional(),
        })
      )
      .max(CATEGORIES.length)
      .optional(),
  })
  .refine((v) => v.soundEnabled !== undefined || (v.categories?.length ?? 0) > 0, { message: "Nothing to update" });

// ── List & counts ────────────────────────────────
router.get(
  "/",
  validate(listQuery, "query"),
  asyncHandler(async (req: Request, res: Response) => {
    const q = req.query as unknown as z.infer<typeof listQuery>;
    const page = Number(q.page) || 1;
    const limit = Number(q.limit) || 20;
    const result = await Notifications.listNotifications(req.user!.id, {
      page,
      limit,
      unreadOnly: q.unreadOnly === "true" || q.unreadOnly === "1",
      type: q.type,
      lang: requestLang(req),
    });
    return res.status(200).json({
      success: true,
      message: "Notifications",
      data: result.notifications,
      meta: { page, limit, total: result.total, totalPages: Math.max(1, Math.ceil(result.total / limit)), unreadCount: result.unreadCount },
    });
  })
);

router.get(
  "/unread-count",
  asyncHandler(async (req: Request, res: Response) =>
    ApiResponse.success(res, { count: await Notifications.getUnreadCount(req.user!.id) }, "Unread notifications")
  )
);

// ── Read state ───────────────────────────────────
const readAll = asyncHandler(async (req: Request, res: Response) =>
  ApiResponse.success(res, { updated: await Notifications.markAllAsRead(req.user!.id), unreadCount: 0 }, "All notifications marked as read")
);
router.patch("/read-all", readAll);
router.post("/read-all", readAll);
router.put("/read-all", readAll);

const readOne = asyncHandler(async (req: Request, res: Response) => {
  const n = await Notifications.markAsRead(req.params.id, req.user!.id);
  if (!n) throw ApiError.notFound("Notification not found", "NOTIFICATION_NOT_FOUND");
  return ApiResponse.success(res, n, "Notification marked as read");
});
router.patch("/:id/read", validate(idParam, "params"), readOne);
router.post("/:id/read", validate(idParam, "params"), readOne);
router.put("/:id/read", validate(idParam, "params"), readOne);

// ── Devices (push) ───────────────────────────────
router.post(
  "/device-token",
  validate(deviceTokenBody),
  asyncHandler(async (req: Request, res: Response) => {
    const device = await Push.registerDeviceToken({ ...req.body, userId: req.user!.id, tenantId: req.user!.tenantId });
    return ApiResponse.success(res, { id: device.id, platform: device.platform, lastSeenAt: device.lastSeenAt }, "Device registered for push notifications", 201);
  })
);

router.delete(
  "/device-token",
  asyncHandler(async (req: Request, res: Response) => {
    const parsed = removeTokenBody.parse({ token: req.body?.token ?? (typeof req.query.token === "string" ? req.query.token : undefined) });
    const removed = await Push.removeDeviceToken(req.user!.id, parsed.token);
    return ApiResponse.success(res, { removed }, removed ? "Device removed" : "No matching device");
  })
);

router.get(
  "/devices",
  asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await Push.listUserDevices(req.user!.id), "Registered devices"))
);

// ── Preferences ──────────────────────────────────
router.get(
  "/preferences",
  asyncHandler(async (req: Request, res: Response) => ApiResponse.success(res, await Notifications.getPreferences(req.user!.id), "Notification preferences"))
);

const savePreferences = asyncHandler(async (req: Request, res: Response) =>
  ApiResponse.success(res, await Notifications.updatePreferences(req.user!.id, req.user!.tenantId, req.body), "Notification preferences updated")
);
router.put("/preferences", validate(preferencesBody), savePreferences);
router.patch("/preferences", validate(preferencesBody), savePreferences);

// ── Delete one (kept last so fixed paths above win) ──
router.delete(
  "/:id",
  validate(idParam, "params"),
  asyncHandler(async (req: Request, res: Response) => {
    if (!(await Notifications.deleteNotification(req.params.id, req.user!.id))) {
      throw ApiError.notFound("Notification not found", "NOTIFICATION_NOT_FOUND");
    }
    return ApiResponse.success(res, { id: req.params.id }, "Notification deleted");
  })
);

export default router;
