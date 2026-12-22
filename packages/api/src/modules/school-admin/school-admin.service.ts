/**
 * @file src/modules/school-admin/school-admin.service.ts
 * @description Barrel for the school administration services. Other modules (principal,
 * people feeds) import from here.
 *
 *  - people.service      teachers, students, parents (sibling linking), admin staff, activation
 *  - structure.service   classes, sections, subjects, class/subject teacher assignment, settings
 *  - noticeboard.service announcements: categories, pin, archive, audiences, feed visibility
 *  - messaging.service   notifications (individual / role / class / section / school), fee notices
 *  - reports.service     dashboard, attendance, performance, engagement, teacher activity, enrollment
 */

export * as people from "./people.service";
export * as structure from "./structure.service";
export * as noticeboard from "./noticeboard.service";
export * as messaging from "./messaging.service";
export * as reports from "./reports.service";

export {
  createAnnouncement,
  updateAnnouncement,
  setPinned as setAnnouncementPinned,
  setArchived as setAnnouncementArchived,
  deleteAnnouncement,
  listAnnouncements,
  listVisibleAnnouncements,
  visibilityWhere as announcementVisibilityWhere,
  archiveExpiredAnnouncements,
} from "./noticeboard.service";
export { sendSchoolNotification, sendFeeNotice, resolveRecipients, listSentNotifications } from "./messaging.service";
export type { Actor } from "./people.service";
