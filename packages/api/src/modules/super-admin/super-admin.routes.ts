/**
 * @file src/modules/super-admin/super-admin.routes.ts
 * @description /api/v1/super-admin — platform owner panel. Every route requires
 * authentication, the SUPER_ADMIN role and the specific platform permission(s).
 */

import { Router } from "express";
import { authMiddleware, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import {
  requireAnySuperAdminPermission as any,
  requireSuperAdminAccess,
  requireSuperAdminOwner,
  requireSuperAdminPermission as need,
} from "../../middleware/superAdminPermissions";
import { adsAdminRouter } from "../advertisement/advertisement.routes";
import aiSettingsRouter from "./ai-settings.routes";
import manualBillingRouter from "./manual-billing.routes";
import * as c from "./super-admin.controller";
import * as v from "./super-admin.validator";

const router = Router();
const id = validate(v.idParam, "params");

router.use(authMiddleware, authorize("SUPER_ADMIN"), requireSuperAdminAccess);

// ── Me ──
router.get("/me", c.getMe);
router.get("/permissions", c.getPermissionCatalog);

// ── Dashboard & analytics ──
router.get("/dashboard", need("ANALYTICS_VIEW"), c.getDashboard);
router.get("/analytics", need("ANALYTICS_VIEW"), validate(v.analyticsQuery, "query"), c.getAnalytics);

// ── Schools ──
const canSeeSchools = any("SCHOOLS_MANAGE", "SUBSCRIPTIONS_MANAGE", "ANALYTICS_VIEW", "ANNOUNCEMENTS_SEND", "ADS_MANAGE", "USERS_DATA_VIEW");
router.get("/schools", canSeeSchools, validate(v.listSchoolsQuery, "query"), c.listSchools);
router.get("/schools/suggest-code", need("SCHOOLS_MANAGE"), validate(v.suggestCodeQuery, "query"), c.suggestCode);
router.post("/schools", need("SCHOOLS_MANAGE"), validate(v.onboardSchoolSchema), c.onboardSchool);
router.get("/schools/:id", any("SCHOOLS_MANAGE", "SUBSCRIPTIONS_MANAGE", "USERS_DATA_VIEW"), id, c.getSchool);
router.put("/schools/:id", need("SCHOOLS_MANAGE"), id, validate(v.updateSchoolSchema), c.updateSchool);
router.patch("/schools/:id", need("SCHOOLS_MANAGE"), id, validate(v.updateSchoolSchema), c.updateSchool);
router.patch("/schools/:id/status", need("SCHOOLS_MANAGE"), id, validate(v.schoolStatusSchema), c.setSchoolStatus);
router.put("/schools/:id/status", need("SCHOOLS_MANAGE"), id, validate(v.schoolStatusSchema), c.setSchoolStatus);
router.delete("/schools/:id", need("SCHOOLS_MANAGE"), id, validate(v.deleteSchoolSchema), c.deleteSchool);
router.post("/schools/:id/restore", need("SCHOOLS_MANAGE"), id, c.restoreSchool);
router.get("/schools/:id/accounts", any("SCHOOLS_MANAGE", "USERS_DATA_VIEW"), id, c.listSchoolAccounts);
router.post("/schools/:id/accounts", need("SCHOOLS_MANAGE"), id, validate(v.createSchoolAccountSchema), c.createSchoolAccount);
router.get("/schools/:id/usage", any("SCHOOLS_MANAGE", "SUBSCRIPTIONS_MANAGE"), id, c.getSchoolUsage);
router.post("/schools/:id/subscription", need("SUBSCRIPTIONS_MANAGE"), id, validate(v.assignSubscriptionSchema), c.assignSubscription);

// ── Plans & subscriptions ──
router.get("/plans", any("SUBSCRIPTIONS_MANAGE", "SCHOOLS_MANAGE"), validate(v.listPlansQuery, "query"), c.listPlans);
router.post("/plans", need("SUBSCRIPTIONS_MANAGE"), validate(v.createPlanSchema), c.createPlan);
router.put("/plans/:id", need("SUBSCRIPTIONS_MANAGE"), id, validate(v.updatePlanSchema), c.updatePlan);
router.patch("/plans/:id", need("SUBSCRIPTIONS_MANAGE"), id, validate(v.updatePlanSchema), c.updatePlan);
router.delete("/plans/:id", need("SUBSCRIPTIONS_MANAGE"), id, c.deactivatePlan);
router.get("/subscriptions", need("SUBSCRIPTIONS_MANAGE"), validate(v.listSubscriptionsQuery, "query"), c.listSubscriptions);
router.post("/subscriptions/expire-due", need("SUBSCRIPTIONS_MANAGE"), c.expireDue);
router.patch("/subscriptions/:id", need("SUBSCRIPTIONS_MANAGE"), id, validate(v.updateSubscriptionSchema), c.updateSubscription);
router.put("/subscriptions/:id", need("SUBSCRIPTIONS_MANAGE"), id, validate(v.updateSubscriptionSchema), c.updateSubscription);

// ── AI + billing settings and usage (SUBSCRIPTIONS_MANAGE enforced inside) ──
router.use("/ai", aiSettingsRouter);

// ── Manual grants + payments ledger: /payments, /student-ai… (SUBSCRIPTIONS_MANAGE enforced inside) ──
router.use(manualBillingRouter);

// ── All users' data ──
router.get("/users", need("USERS_DATA_VIEW"), validate(v.searchUsersQuery, "query"), c.searchUsers);
router.get("/users/:id", need("USERS_DATA_VIEW"), id, c.getUser);
// Read-only school record of that person (attendance, results, fees, classes, children, activity).
router.get("/users/:id/data", need("USERS_DATA_VIEW"), id, c.getUserData);

// ── System-wide announcements ──
router.get("/announcements", need("ANNOUNCEMENTS_SEND"), validate(v.listBroadcastsQuery, "query"), c.listAnnouncements);
router.post("/announcements", need("ANNOUNCEMENTS_SEND"), validate(v.createAnnouncementSchema), c.sendAnnouncement);
router.post("/announcements/preview", need("ANNOUNCEMENTS_SEND"), validate(v.audiencePreviewSchema), c.previewAudience);

// ── Advertisements (same handlers as /api/v1/advertisement/admin; ADS_MANAGE enforced inside) ──
router.use("/advertisements", adsAdminRouter);

// ── Super admin accounts ──
router.get("/admins", need("SUPER_ADMINS_MANAGE"), c.listSuperAdmins);
router.post("/admins", need("SUPER_ADMINS_MANAGE"), validate(v.createSuperAdminSchema), c.createSuperAdmin);
router.patch("/admins/:id/permissions", need("SUPER_ADMINS_MANAGE"), id, validate(v.updatePermissionsSchema), c.updateSuperAdminPermissions);
router.patch("/admins/:id/status", need("SUPER_ADMINS_MANAGE"), id, validate(v.superAdminStatusSchema), c.setSuperAdminStatus);

// ── Audit log ──
router.get("/audit-logs", need("AUDIT_VIEW"), validate(v.auditQuery, "query"), c.listAuditLogs);

// ── Platform settings (owner only) ──
router.get("/settings", requireSuperAdminOwner, c.getSettings);
router.put("/settings", requireSuperAdminOwner, validate(v.settingSchema), c.upsertSetting);
router.delete("/settings/:key", requireSuperAdminOwner, validate(v.settingKeyParam, "params"), c.deleteSetting);

export default router;
