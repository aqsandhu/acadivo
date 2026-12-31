/**
 * API route map — mirrors the mounts in packages/api/src/app.ts.
 *
 * All REST endpoints live under `API_PREFIX` (`/api/v1`). Clients build URLs as
 * `${API_BASE_URL}${API_ROUTES.X}` where API_BASE_URL is the API origin
 * (e.g. http://localhost:5000). Keep this file in sync with the API mounts
 * (packages/api/tests/realtime.contract.test.ts checks the mount list).
 */

export const API_PREFIX = "/api/v1" as const;

/** Top-level mounts (one per API module). */
export const API_MOUNTS = {
  AUTH: `${API_PREFIX}/auth`,
  USERS: `${API_PREFIX}/users`,
  USERS_ME: `${API_PREFIX}/users/me`,
  USER_PREFERENCES: `${API_PREFIX}/user/preferences`,
  NOTIFICATIONS: `${API_PREFIX}/notifications`,
  TEACHER: `${API_PREFIX}/teacher`,
  STUDENT: `${API_PREFIX}/student`,
  PARENT: `${API_PREFIX}/parent`,
  PRINCIPAL: `${API_PREFIX}/principal`,
  SCHOOL_ADMIN: `${API_PREFIX}/school-admin`,
  SUPER_ADMIN: `${API_PREFIX}/super-admin`,
  FEE: `${API_PREFIX}/fee`,
  CASH: `${API_PREFIX}/cash`, // cash office: cashier + super cashier
  RESULT: `${API_PREFIX}/result`,
  REPORT: `${API_PREFIX}/report`,
  COMMUNICATION: `${API_PREFIX}/communication`,
  ADVERTISEMENT: `${API_PREFIX}/advertisement`,
  UPLOAD: `${API_PREFIX}/upload`,
  QA: `${API_PREFIX}/qa`,
  EXAMS: `${API_PREFIX}/exams`,
  HOMEWORK: `${API_PREFIX}/homework`,
  TIMETABLE: `${API_PREFIX}/timetable`,
  ATTENDANCE: `${API_PREFIX}/attendance`,
  MARKS: `${API_PREFIX}/marks`,
  HEALTH: `${API_PREFIX}/health`,
  EXPORT: `${API_PREFIX}/export`,
  IMPORT: `${API_PREFIX}/import`,
  LIVE_CLASSES: `${API_PREFIX}/live-classes`, // Phase 2 (P2-A)
  PTM: `${API_PREFIX}/ptm`, // Phase 2 (P2-A)
  TRANSPORT: `${API_PREFIX}/transport`,
  ALUMNI: `${API_PREFIX}/alumni`,
  LIBRARY: `${API_PREFIX}/library`, // Phase 2 (P2-B)
  CANTEEN: `${API_PREFIX}/canteen`, // Phase 2 (P2-B)
  BILLING: `${API_PREFIX}/billing`, // wave 4: plans, entitlements, checkout
  AI: `${API_PREFIX}/ai`, // wave 4: teacher AI draft, student AI verify
} as const;

export type ApiMount = (typeof API_MOUNTS)[keyof typeof API_MOUNTS];

const enc = (v: string) => encodeURIComponent(v);

/** Frequently used endpoints. Functions take path params. */
export const API_ROUTES = {
  ...API_MOUNTS,

  auth: {
    LOGIN: `${API_MOUNTS.AUTH}/login`,
    REFRESH: `${API_MOUNTS.AUTH}/refresh`,
    LOGOUT: `${API_MOUNTS.AUTH}/logout`,
    ME: `${API_MOUNTS.AUTH}/me`,
    CHANGE_PASSWORD: `${API_MOUNTS.AUTH}/change-password`,
    FORGOT_PASSWORD: `${API_MOUNTS.AUTH}/forgot-password`,
    RESET_PASSWORD: `${API_MOUNTS.AUTH}/reset-password`,
    VERIFY_OTP: `${API_MOUNTS.AUTH}/verify-otp`,
    RESEND_OTP: `${API_MOUNTS.AUTH}/resend-otp`,
    VERIFY_2FA: `${API_MOUNTS.AUTH}/verify-2fa`,
    SETUP_2FA: `${API_MOUNTS.AUTH}/2fa/setup`,
    CONFIRM_2FA: `${API_MOUNTS.AUTH}/2fa/verify`,
    DISABLE_2FA: `${API_MOUNTS.AUTH}/2fa/disable`,
    PARENT_INITIATE_PASSWORD_SETUP: `${API_MOUNTS.AUTH}/parent/initiate-password-setup`,
    PARENT_VERIFY_OTP_SET_PASSWORD: `${API_MOUNTS.AUTH}/parent/verify-otp-set-password`,
  },

  notifications: {
    LIST: API_MOUNTS.NOTIFICATIONS,
    DEVICE_TOKEN: `${API_MOUNTS.NOTIFICATIONS}/device-token`,
  },

  communication: {
    NOTIFICATIONS: `${API_MOUNTS.COMMUNICATION}/notifications`,
    NOTIFICATIONS_UNREAD_COUNT: `${API_MOUNTS.COMMUNICATION}/notifications/unread-count`,
    NOTIFICATIONS_READ_ALL: `${API_MOUNTS.COMMUNICATION}/notifications/read-all`,
    notificationRead: (id: string) => `${API_MOUNTS.COMMUNICATION}/notifications/${enc(id)}/read`,
    notification: (id: string) => `${API_MOUNTS.COMMUNICATION}/notifications/${enc(id)}`,
    ANNOUNCEMENTS: `${API_MOUNTS.COMMUNICATION}/announcements`,
    announcement: (id: string) => `${API_MOUNTS.COMMUNICATION}/announcements/${enc(id)}`,
    announcementPin: (id: string) => `${API_MOUNTS.COMMUNICATION}/announcements/${enc(id)}/pin`,
    MESSAGES: `${API_MOUNTS.COMMUNICATION}/messages`,
    CONVERSATIONS: `${API_MOUNTS.COMMUNICATION}/messages/conversations`,
    conversationWith: (userId: string) => `${API_MOUNTS.COMMUNICATION}/messages/conversations/${enc(userId)}`,
    messageRead: (id: string) => `${API_MOUNTS.COMMUNICATION}/messages/${enc(id)}/read`,
    message: (id: string) => `${API_MOUNTS.COMMUNICATION}/messages/${enc(id)}`,
    MESSAGES_UNREAD_COUNT: `${API_MOUNTS.COMMUNICATION}/messages/unread-count`,
  },
} as const;
