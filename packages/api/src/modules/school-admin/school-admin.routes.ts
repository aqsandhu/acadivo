/**
 * @file src/modules/school-admin/school-admin.routes.ts
 * @description /api/v1/school-admin — school administration (ADMIN; PRINCIPAL may use it too).
 * Some actions are principal-only (admin staff accounts); the service enforces that.
 *
 * Timetable endpoints live in the timetable module; fee structures / records in the fee module.
 */

import { Router } from "express";
import * as c from "./school-admin.controller";
import * as v from "./school-admin.validator";
import { validate } from "../../middleware/validate";
import { authMiddleware, authorize } from "../../middleware/auth";

const router = Router();
router.use(authMiddleware, authorize("ADMIN", "PRINCIPAL"));

const id = validate(v.idParam, "params");
const list = validate(v.listQuery, "query");

// ── Dashboard ──
router.get("/dashboard", c.getDashboard);

// ── Before saving a person: warnings only, nothing is stored ──
router.post("/people-check", validate(v.peopleCheckSchema), c.checkPerson);

// ── Teachers ──
router.post("/teachers", validate(v.createTeacherSchema), c.createTeacher);
router.get("/teachers", list, c.listTeachers);
router.get("/teachers/:id", id, c.getTeacher);
router.put("/teachers/:id", id, validate(v.updateTeacherSchema), c.updateTeacher);
router.patch("/teachers/:id", id, validate(v.updateTeacherSchema), c.updateTeacher);
router.delete("/teachers/:id", id, c.deactivateUser); // deactivates (history is kept)

// ── Administration staff (ADM-…), principal only for writes ──
router.post("/staff", validate(v.createStaffSchema), c.createStaff);
router.get("/staff", list, c.listStaff);
router.get("/staff/:id", id, c.getStaff);
router.put("/staff/:id", id, validate(v.updateStaffSchema), c.updateStaff);
router.patch("/staff/:id", id, validate(v.updateStaffSchema), c.updateStaff);

// ── Students (+ parents / siblings) ──
router.post("/students", validate(v.createStudentSchema), c.createStudent);
router.get("/students", list, c.listStudents);
router.get("/students/:id", id, c.getStudent);
router.put("/students/:id", id, validate(v.updateStudentSchema), c.updateStudent);
router.patch("/students/:id", id, validate(v.updateStudentSchema), c.updateStudent);
router.delete("/students/:id", id, c.deactivateUser);
router.post("/students/:id/parents", id, validate(v.linkParentSchema), c.linkParent);
router.delete("/students/:id/parents/:parentId", validate(v.studentParentParams, "params"), c.unlinkParent);

// ── Parents ──
router.post("/parents", validate(v.createParentSchema), c.createParent);
router.get("/parents", list, c.listParents);
router.get("/parents/lookup", validate(v.parentLookupQuery, "query"), c.lookupParents);
router.get("/parents/:id", id, c.getParent);
router.put("/parents/:id", id, validate(v.updateParentSchema), c.updateParent);
router.patch("/parents/:id", id, validate(v.updateParentSchema), c.updateParent);
router.delete("/parents/:id", id, c.deactivateUser);

// ── Account actions for any user of the school ──
router.post("/users/:id/activate", id, c.activateUser);
router.post("/users/:id/deactivate", id, c.deactivateUser);
router.post("/users/:id/reset-password", id, c.resetUserPassword);
router.post("/users/:id/unlock", id, c.unlockUser);

// ── Classes & sections ──
router.post("/classes", validate(v.createClassSchema), c.createClass);
router.get("/classes", c.listClasses);
router.get("/classes/:id", id, c.getClass);
router.put("/classes/:id", id, validate(v.updateClassSchema), c.updateClass);
router.patch("/classes/:id", id, validate(v.updateClassSchema), c.updateClass);
router.delete("/classes/:id", id, c.deleteClass);
router.post("/classes/:id/sections", id, validate(v.createSectionSchema.omit({ classId: true })), c.createClassSection);

router.post("/sections", validate(v.createSectionSchema), c.createSection);
router.get("/sections", validate(v.sectionsQuery, "query"), c.listSections);
router.put("/sections/:id", id, validate(v.updateSectionSchema), c.updateSection);
router.patch("/sections/:id", id, validate(v.updateSectionSchema), c.updateSection);
router.delete("/sections/:id", id, c.deleteSection);
router.put("/sections/:id/class-teacher", id, validate(v.classTeacherSchema), c.setClassTeacher);

// ── Subjects & teacher assignment ──
router.post("/subjects", validate(v.createSubjectSchema), c.createSubject);
router.get("/subjects", c.listSubjects);
router.put("/subjects/:id", id, validate(v.updateSubjectSchema), c.updateSubject);
router.patch("/subjects/:id", id, validate(v.updateSubjectSchema), c.updateSubject);
router.delete("/subjects/:id", id, c.deleteSubject);

router.post("/assignments", validate(v.assignSubjectSchema), c.assignSubject);
router.get("/assignments", validate(v.assignmentsQuery, "query"), c.listAssignments);
router.delete("/assignments/:id", id, c.removeAssignment);
router.post("/assign-subject", validate(v.assignSubjectSchema), c.assignSubject); // legacy alias
router.get("/teacher-assignments", validate(v.assignmentsQuery, "query"), c.listAssignments); // legacy alias

// ── Noticeboard ──
router.post("/announcements", validate(v.createAnnouncementSchema), c.createAnnouncement);
router.get("/announcements", validate(v.announcementListQuery, "query"), c.listAnnouncements);
router.get("/announcements/:id", id, c.getAnnouncement);
router.put("/announcements/:id", id, validate(v.updateAnnouncementSchema), c.updateAnnouncement);
router.patch("/announcements/:id", id, validate(v.updateAnnouncementSchema), c.updateAnnouncement);
router.post("/announcements/:id/pin", id, c.pinAnnouncement);
router.post("/announcements/:id/unpin", id, c.unpinAnnouncement);
router.post("/announcements/:id/archive", id, c.archiveAnnouncement);
router.post("/announcements/:id/unarchive", id, c.unarchiveAnnouncement);
router.delete("/announcements/:id", id, c.deleteAnnouncement);

// ── Notifications ──
router.post("/notifications", validate(v.sendNotificationSchema), c.sendNotification);
router.get("/notifications", validate(v.sentNotificationsQuery, "query"), c.listSentNotifications);
router.post("/fee-notices", validate(v.feeNoticeSchema), c.sendFeeNotice);

// ── Reports & analytics ──
const rangeQ = validate(v.reportRangeQuery, "query");
router.get("/reports/attendance", rangeQ, c.attendanceReport);
router.get("/reports/performance", rangeQ, c.performanceReport);
router.get("/reports/engagement", rangeQ, c.engagementReport);
router.get("/reports/teacher-activity", rangeQ, c.teacherActivityReport);
router.get("/reports/teacher-performance", rangeQ, c.teacherActivityReport); // legacy alias
router.get("/reports/enrollment", c.enrollmentReport);

// ── School profile (logo, address, contact, motto: receipts, result cards, report PDFs, app header) ──
router.get("/profile", c.getSchoolProfile);
router.put("/profile", validate(v.schoolProfileSchema), c.updateSchoolProfile);

// ── Holidays (dated days off; the "is there school today?" rule reads them) ──
router.get("/holidays", validate(v.holidayListQuery, "query"), c.listHolidays);
router.post("/holidays", validate(v.createHolidaySchema), c.createHoliday);
router.put("/holidays/:id", id, validate(v.updateHolidaySchema), c.updateHoliday);
router.patch("/holidays/:id", id, validate(v.updateHolidaySchema), c.updateHoliday);
router.delete("/holidays/:id", id, c.deleteHoliday);

// ── Settings ──
router.get("/settings", c.getSettings);
router.put("/settings", validate(v.settingsUpdateSchema), c.updateSettings);

export default router;
