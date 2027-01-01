/**
 * @file src/modules/school-admin/school-admin.controller.ts
 * @description HTTP layer for /api/v1/school-admin. The router guarantees an authenticated
 * ADMIN or PRINCIPAL with a tenant; every service call is scoped to req.user.tenantId.
 */

import { Request, Response } from "express";
import { asyncHandler } from "../../utils/asyncHandler";
import { ApiResponse } from "../../utils/ApiResponse";
import { ApiError } from "../../utils/ApiError";
import * as authService from "../auth/auth.service";
import * as people from "./people.service";
import * as structure from "./structure.service";
import * as noticeboard from "./noticeboard.service";
import * as messaging from "./messaging.service";
import * as reports from "./reports.service";
import * as holidays from "./holiday.service";
import type { ListQuery } from "./school-admin.validator";

function actor(req: Request): people.Actor {
  const u = req.user;
  if (!u?.tenantId) throw ApiError.forbidden("A school account is required", "TENANT_REQUIRED");
  return { id: u.userId ?? u.id, tenantId: u.tenantId, role: u.role, ipAddress: req.ip, userAgent: req.get("user-agent") ?? undefined };
}
const q = (req: Request) => req.query as unknown as ListQuery;
const ok = ApiResponse.success.bind(ApiResponse);

// ── Dashboard ──
export const getDashboard = asyncHandler(async (req: Request, res: Response) => ok(res, await reports.dashboard(actor(req)), "Dashboard"));

// ── Before saving a person: same phone / B-Form, class full ──
export const checkPerson = asyncHandler(async (req: Request, res: Response) => ok(res, await people.checkPerson(actor(req), req.body), "Checked"));

// ── Teachers ──
export const createTeacher = asyncHandler(async (req: Request, res: Response) => ok(res, await people.createTeacher(actor(req), req.body), "Teacher created", 201));
export const listTeachers = asyncHandler(async (req: Request, res: Response) => {
  const r = await people.listTeachers(actor(req), q(req));
  return ok(res, r.items, "Teachers", 200, r.meta);
});
export const getTeacher = asyncHandler(async (req: Request, res: Response) => ok(res, await people.getTeacher(actor(req), req.params.id), "Teacher"));
export const updateTeacher = asyncHandler(async (req: Request, res: Response) => ok(res, await people.updateTeacher(actor(req), req.params.id, req.body), "Teacher updated"));

// ── Administration staff ──
export const createStaff = asyncHandler(async (req: Request, res: Response) => ok(res, await people.createStaff(actor(req), req.body), "Administration account created", 201));
export const listStaff = asyncHandler(async (req: Request, res: Response) => {
  const r = await people.listStaff(actor(req), q(req));
  return ok(res, r.items, "Administration staff", 200, r.meta);
});
export const getStaff = asyncHandler(async (req: Request, res: Response) => ok(res, await people.getStaff(actor(req), req.params.id), "Staff member"));
export const updateStaff = asyncHandler(async (req: Request, res: Response) => ok(res, await people.updateStaff(actor(req), req.params.id, req.body), "Staff member updated"));

// ── Students ──
export const createStudent = asyncHandler(async (req: Request, res: Response) => {
  const r = await people.createStudent(actor(req), req.body);
  const msg = r.credentials.parentIsNew
    ? `Student ${r.credentials.studentId} and parent ${r.credentials.parentId} created`
    : `Student ${r.credentials.studentId} created and linked to existing parent ${r.credentials.parentId}`;
  return ok(res, r, msg, 201);
});
export const listStudents = asyncHandler(async (req: Request, res: Response) => {
  const r = await people.listStudents(actor(req), q(req));
  return ok(res, r.items, "Students", 200, r.meta);
});
export const getStudent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.getStudent(actor(req), req.params.id), "Student"));
export const updateStudent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.updateStudent(actor(req), req.params.id, req.body), "Student updated"));
export const linkParent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.linkParent(actor(req), req.params.id, req.body), "Parent linked", 201));
export const unlinkParent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.unlinkParent(actor(req), req.params.id, req.params.parentId), "Parent unlinked"));

// ── Parents ──
export const createParent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.createParent(actor(req), req.body), "Parent created", 201));
export const listParents = asyncHandler(async (req: Request, res: Response) => {
  const r = await people.listParents(actor(req), q(req));
  return ok(res, r.items, "Parents", 200, r.meta);
});
export const lookupParents = asyncHandler(async (req: Request, res: Response) => ok(res, await people.lookupParents(actor(req), req.query as Record<string, string>), "Matching parents"));
export const getParent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.getParent(actor(req), req.params.id), "Parent"));
export const updateParent = asyncHandler(async (req: Request, res: Response) => ok(res, await people.updateParent(actor(req), req.params.id, req.body), "Parent updated"));

// ── Account actions (any role in the school) ──
export const activateUser = asyncHandler(async (req: Request, res: Response) => ok(res, await people.setUserActive(actor(req), req.params.id, true), "Account activated"));
export const deactivateUser = asyncHandler(async (req: Request, res: Response) => ok(res, await people.setUserActive(actor(req), req.params.id, false), "Account deactivated"));
export const resetUserPassword = asyncHandler(async (req: Request, res: Response) => {
  const a = actor(req);
  const target = await people.getUserForAction(a, req.params.id);
  const r = await authService.adminResetPassword(target.id, a, { ipAddress: a.ipAddress, userAgent: a.userAgent });
  const msg = "temporaryPassword" in r && r.temporaryPassword
    ? `Password reset. Give ${target.uniqueId} the temporary password shown; they must choose their own at the next login.`
    : `Password reset. ${target.uniqueId} will set a new password with an SMS code on next login.`;
  return ok(res, r, msg);
});
export const unlockUser = asyncHandler(async (req: Request, res: Response) => {
  const a = actor(req);
  const target = await people.getUserForAction(a, req.params.id);
  return ok(res, await authService.unlockAccount(target.id, a, { ipAddress: a.ipAddress, userAgent: a.userAgent }), "Account unlocked");
});

// ── Classes / sections / subjects / assignments ──
export const createClass = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.createClass(actor(req), req.body), "Class created", 201));
export const listClasses = asyncHandler(async (req: Request, res: Response) =>
  ok(res, await structure.listClasses(actor(req), { academicYear: req.query.academicYear as string | undefined, includeInactive: req.query.includeInactive === "true" }), "Classes"));
export const getClass = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.getClass(actor(req), req.params.id), "Class"));
export const updateClass = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.updateClass(actor(req), req.params.id, req.body), "Class updated"));
export const deleteClass = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.deleteClass(actor(req), req.params.id), "Class deleted"));

export const createSection = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.createSection(actor(req), req.body), "Section created", 201));
export const createClassSection = asyncHandler(async (req: Request, res: Response) =>
  ok(res, await structure.createSection(actor(req), { ...req.body, classId: req.params.id }), "Section created", 201));
export const listSections = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.listSections(actor(req), req.query as { classId?: string }), "Sections"));
export const updateSection = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.updateSection(actor(req), req.params.id, req.body), "Section updated"));
export const deleteSection = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.deleteSection(actor(req), req.params.id), "Section deleted"));
export const setClassTeacher = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.setClassTeacher(actor(req), req.params.id, req.body.teacherId), "Class teacher updated"));

export const createSubject = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.createSubject(actor(req), req.body), "Subject created", 201));
export const listSubjects = asyncHandler(async (req: Request, res: Response) =>
  ok(res, await structure.listSubjects(actor(req), { search: req.query.search as string | undefined, includeInactive: req.query.includeInactive === "true" }), "Subjects"));
export const updateSubject = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.updateSubject(actor(req), req.params.id, req.body), "Subject updated"));
export const deleteSubject = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.deleteSubject(actor(req), req.params.id), "Subject deleted"));

export const assignSubject = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.assignSubject(actor(req), req.body), "Subject teacher assigned", 201));
export const listAssignments = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.listAssignments(actor(req), req.query as Record<string, string>), "Teacher assignments"));
export const removeAssignment = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.removeAssignment(actor(req), req.params.id), "Assignment removed"));

// ── Noticeboard ──
export const createAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.createAnnouncement(actor(req), req.body), "Announcement posted", 201));
export const listAnnouncements = asyncHandler(async (req: Request, res: Response) => {
  const r = await noticeboard.listAnnouncements(actor(req), req.query as unknown as noticeboard.AnnouncementListQuery);
  return ok(res, r.items, "Announcements", 200, r.meta);
});
export const getAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.getAnnouncement(actor(req), req.params.id), "Announcement"));
export const updateAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.updateAnnouncement(actor(req), req.params.id, req.body), "Announcement updated"));
export const pinAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.setPinned(actor(req), req.params.id, true), "Announcement pinned"));
export const unpinAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.setPinned(actor(req), req.params.id, false), "Announcement unpinned"));
export const archiveAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.setArchived(actor(req), req.params.id, true), "Announcement archived"));
export const unarchiveAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.setArchived(actor(req), req.params.id, false), "Announcement restored"));
export const deleteAnnouncement = asyncHandler(async (req: Request, res: Response) => ok(res, await noticeboard.deleteAnnouncement(actor(req), req.params.id), "Announcement deleted"));

// ── Notifications / fee notices ──
export const sendNotification = asyncHandler(async (req: Request, res: Response) => {
  const r = await messaging.sendSchoolNotification(actor(req), req.body);
  return ok(res, r, `Notification sent to ${r.recipientCount} recipient(s)`, 201);
});
export const listSentNotifications = asyncHandler(async (req: Request, res: Response) => {
  const r = await messaging.listSentNotifications(actor(req), req.query as unknown as { page: number; limit: number });
  return ok(res, r.items, "Sent notifications", 200, r.meta);
});
export const sendFeeNotice = asyncHandler(async (req: Request, res: Response) => {
  const r = await messaging.sendFeeNotice(actor(req), req.body);
  return ok(res, r, `Fee notice sent to ${r.recipientCount} recipient(s)`, 201);
});

// ── Reports ──
export const attendanceReport = asyncHandler(async (req: Request, res: Response) => ok(res, await reports.attendanceReport(actor(req), req.query as reports.RangeQuery), "Attendance report"));
export const performanceReport = asyncHandler(async (req: Request, res: Response) => ok(res, await reports.performanceReport(actor(req), req.query as reports.RangeQuery), "Performance report"));
export const engagementReport = asyncHandler(async (req: Request, res: Response) => ok(res, await reports.engagementReport(actor(req), req.query as reports.RangeQuery), "Engagement report"));
export const teacherActivityReport = asyncHandler(async (req: Request, res: Response) => ok(res, await reports.teacherActivityReport(actor(req), req.query as reports.RangeQuery), "Teacher activity"));
export const enrollmentReport = asyncHandler(async (req: Request, res: Response) => ok(res, await reports.enrollmentReport(actor(req)), "Enrollment report"));

// ── School profile ──
export const getSchoolProfile = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.getSchoolProfile(actor(req)), "School profile"));
export const updateSchoolProfile = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.updateSchoolProfile(actor(req), req.body), "School profile updated"));

// ── Holidays ──
export const listHolidays = asyncHandler(async (req: Request, res: Response) => ok(res, await holidays.listHolidays(actor(req), req.query as { from?: string; to?: string }), "Holidays"));
export const createHoliday = asyncHandler(async (req: Request, res: Response) => ok(res, await holidays.createHoliday(actor(req), req.body), "Holiday added", 201));
export const updateHoliday = asyncHandler(async (req: Request, res: Response) => ok(res, await holidays.updateHoliday(actor(req), req.params.id, req.body), "Holiday updated"));
export const deleteHoliday = asyncHandler(async (req: Request, res: Response) => ok(res, await holidays.deleteHoliday(actor(req), req.params.id), "Holiday deleted"));

// ── Settings ──
export const getSettings = asyncHandler(async (req: Request, res: Response) => ok(res, await structure.getSettings(actor(req)), "Settings"));
export const updateSettings = asyncHandler(async (req: Request, res: Response) => {
  const body = req.body as { key?: string; value?: string | number | boolean; category?: "GENERAL"; settings?: Record<string, string | number | boolean> };
  const entries = body.settings
    ? Object.entries(body.settings).map(([key, value]) => ({ key, value }))
    : [{ key: body.key as string, value: body.value as string, category: body.category }];
  return ok(res, await structure.updateSettings(actor(req), entries), "Settings updated");
});
