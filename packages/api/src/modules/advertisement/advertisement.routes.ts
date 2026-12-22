/**
 * @file src/modules/advertisement/advertisement.routes.ts
 * @description /api/v1/advertisement
 *
 *   Users (any logged-in role):  GET  /feed, GET /feed/:id, POST /:id/impression, POST /:id/click
 *   Admin (SUPER_ADMIN + ADS_MANAGE):  /admin/*  (also mounted at /api/v1/super-admin/advertisements)
 */

import { Router } from "express";
import { authMiddleware, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { requireSuperAdminPermission } from "../../middleware/superAdminPermissions";
import { requireActiveTenant } from "../super-admin/platform.helpers";
import * as c from "./advertisement.controller";
import * as v from "./advertisement.validator";

/** Admin router — expects authMiddleware to have run. */
export const adsAdminRouter = Router();
adsAdminRouter.use(authorize("SUPER_ADMIN"), requireSuperAdminPermission("ADS_MANAGE"));
adsAdminRouter.get("/", validate(v.adminListQuery, "query"), c.listAds);
adsAdminRouter.post("/", validate(v.createAdSchema), c.createAd);
adsAdminRouter.post("/audience-preview", validate(v.audiencePreviewSchema), c.previewAudience);
adsAdminRouter.get("/:id", validate(v.idParam, "params"), c.getAd);
adsAdminRouter.put("/:id", validate(v.idParam, "params"), validate(v.updateAdSchema), c.updateAd);
adsAdminRouter.patch("/:id", validate(v.idParam, "params"), validate(v.updateAdSchema), c.updateAd);
adsAdminRouter.post("/:id/publish", validate(v.idParam, "params"), validate(v.publishSchema), c.publishAd);
adsAdminRouter.patch("/:id/status", validate(v.idParam, "params"), validate(v.statusSchema), c.setStatus);
adsAdminRouter.get("/:id/stats", validate(v.idParam, "params"), c.getStats);
adsAdminRouter.delete("/:id", validate(v.idParam, "params"), c.deleteAd);

const router = Router();
router.use(authMiddleware);
router.use("/admin", adsAdminRouter);

const anyRole = authorize("SUPER_ADMIN", "PRINCIPAL", "ADMIN", "TEACHER", "STUDENT", "PARENT");
router.get("/feed", anyRole, requireActiveTenant, validate(v.feedQuery, "query"), c.getFeed);
router.get("/feed/:id", anyRole, requireActiveTenant, validate(v.idParam, "params"), c.getFeedItem);
router.post("/:id/impression", anyRole, requireActiveTenant, validate(v.idParam, "params"), validate(v.trackSchema), c.trackImpression);
router.post("/:id/view", anyRole, requireActiveTenant, validate(v.idParam, "params"), validate(v.trackSchema), c.trackImpression);
router.post("/:id/click", anyRole, requireActiveTenant, validate(v.idParam, "params"), validate(v.trackSchema), c.trackClick);

export default router;
