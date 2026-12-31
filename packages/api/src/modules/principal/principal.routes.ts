/**
 * @file src/modules/principal/principal.routes.ts
 * @description /api/v1/principal — PRINCIPAL only, always scoped to the principal's own school.
 */

import { Router } from "express";
import { authMiddleware, authorize } from "../../middleware/auth";
import { validate } from "../../middleware/validate";
import { requireActiveTenant } from "../super-admin/platform.helpers";
import * as c from "./principal.controller";
import * as v from "./principal.validator";

const router = Router();
const id = validate(v.idParam, "params");

router.use(authMiddleware, authorize("PRINCIPAL"), requireActiveTenant);

// Dashboard
router.get("/dashboard", c.getDashboard);

// Directory (pick a person / class)
router.get("/teachers", validate(v.directoryQuery, "query"), c.getTeachers);
router.get("/students", validate(v.directoryQuery, "query"), c.getStudents);
router.get("/parents", validate(v.directoryQuery, "query"), c.getParents);
router.get("/admins", validate(v.directoryQuery, "query"), c.getAdmins);
router.get("/classes", c.getClasses);

// Notifications (individual or collective)
router.post("/notifications", validate(v.sendNotificationSchema), c.sendNotification);
router.post("/notifications/preview", validate(v.audiencePreviewSchema), c.previewAudience);
router.get("/notifications/sent", validate(v.historyQuery, "query"), c.listSentNotifications);

// Messages
router.get("/messages", validate(v.conversationsQuery, "query"), c.listConversations);
router.post("/messages", validate(v.sendMessageSchema), c.sendMessage);
router.post("/messages/bulk", validate(v.bulkMessageSchema), c.sendBulkMessage);

// Notices (noticeboard)
router.get("/notices", validate(v.noticesQuery, "query"), c.listNotices);
router.post("/notices", validate(v.createNoticeSchema), c.createNotice);
router.patch("/notices/:id", id, validate(v.updateNoticeSchema), c.updateNotice);
router.put("/notices/:id", id, validate(v.updateNoticeSchema), c.updateNotice);
router.patch("/notices/:id/pin", id, validate(v.pinSchema), c.pinNotice);
router.post("/notices/:id/archive", id, c.archiveNotice);
router.post("/notices/:id/unarchive", id, c.unarchiveNotice);
router.delete("/notices/:id", id, c.deleteNotice);
// Legacy aliases used by older clients
router.get("/announcements", validate(v.noticesQuery, "query"), c.listNotices);
router.post("/announcements", validate(v.createNoticeSchema), c.createNotice);
router.delete("/announcements/:id", id, c.deleteNotice);

// Reports
router.get("/reports/attendance", validate(v.rangeQuery, "query"), c.attendanceReport);
router.get("/attendance-summary", validate(v.rangeQuery, "query"), c.attendanceReport);
router.get("/reports/academic", validate(v.academicQuery, "query"), c.academicReport);
router.get("/performance", validate(v.academicQuery, "query"), c.academicReport);
router.get("/fee-defaulters", validate(v.defaultersQuery, "query"), c.feeDefaulters);
router.post("/fee-defaulters/remind", validate(v.remindDefaultersSchema), c.remindDefaulters);
router.get("/teacher-activity", validate(v.rangeQuery, "query"), c.teacherActivity);
router.get("/report-requests", validate(v.reportRequestsQuery, "query"), c.reportRequests);

export default router;
