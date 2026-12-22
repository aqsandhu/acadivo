/// Shared client/server contract (mirrors packages/shared + docs/BUILD_CONTRACT.md).
/// Keep these values identical to the API. Never rename without changing the API.
library;

/// Socket.io event names (canonical).
class SocketEvents {
  SocketEvents._();
  static const String messageNew = 'message:new';
  static const String messageRead = 'message:read';
  static const String notificationNew = 'notification:new';
  static const String typing = 'typing';
  static const String presence = 'presence';

  // Added by the realtime module (packages/shared/src/constants/socketEvents.ts).
  /// S→C after a successful handshake: {userId, tenantId, role, uniqueId, expiresAt, recovered, serverTime}.
  static const String sessionReady = 'session:ready';
  /// S→C account deactivated / logged out everywhere. Do not auto-reconnect.
  static const String sessionRevoked = 'session:revoked';
  /// C→S {token} (ack {ok, expiresAt}) — hand a refreshed access token to the live socket.
  static const String authRefresh = 'auth:refresh';
  /// S→C {expiredAt, graceSeconds}: refresh the token and send [authRefresh] within graceSeconds.
  static const String authExpired = 'auth:expired';
  static const String messageDeleted = 'message:deleted';
  static const String notificationRead = 'notification:read';
  static const String announcementNew = 'announcement:new';
  /// C→S {userIds: [...]} (ack {ok, presence: [{userId, online, lastSeen}]}); then live [presence] events.
  static const String presenceSubscribe = 'presence:subscribe';
  static const String presenceUnsubscribe = 'presence:unsubscribe';
  static const String presenceQuery = 'presence:query';
}

/// Socket.io connection settings: connect to the API origin (no /api/v1) at this path,
/// with `setAuth({'token': accessToken})`.
class SocketConfig {
  SocketConfig._();
  static const String path = '/socket.io';
}

/// Error codes in `connect_error` (`data.code`) and in acks (`{ok: false, error}`).
class SocketErrorCodes {
  SocketErrorCodes._();
  static const String authNoToken = 'AUTH_NO_TOKEN';
  static const String authInvalidToken = 'AUTH_INVALID_TOKEN';
  static const String authTokenExpired = 'AUTH_TOKEN_EXPIRED';
  static const String authUserInvalid = 'AUTH_USER_INVALID';
  static const String authTenantInactive = 'AUTH_TENANT_INACTIVE';
  static const String authInternal = 'AUTH_INTERNAL';
  static const String invalidPayload = 'INVALID_PAYLOAD';
  static const String forbidden = 'FORBIDDEN';
  static const String rateLimited = 'RATE_LIMITED';
  static const String internal = 'INTERNAL';
}

/// Login ID prefixes: `PREFIX-SCHOOLCODE-NNNN` (e.g. STD-LHR001-0123); super admin `SA-0001`.
/// A parent's ID is the child's student ID with STD replaced by PRT.
class IdPrefixes {
  IdPrefixes._();
  static const String student = 'STD';
  static const String teacher = 'TCH';
  static const String principal = 'PRN';
  static const String admin = 'ADM';
  static const String parent = 'PRT';
  static const String superAdmin = 'SA';

  static const Map<String, String> roleByPrefix = {
    student: RoleNames.student,
    teacher: RoleNames.teacher,
    principal: RoleNames.principal,
    admin: RoleNames.admin,
    parent: RoleNames.parent,
    superAdmin: RoleNames.superAdmin,
  };

  /// Role implied by a login ID, or null.
  static String? roleOf(String id) {
    final upper = id.trim().toUpperCase();
    final dash = upper.indexOf('-');
    if (dash <= 0) return null;
    return roleByPrefix[upper.substring(0, dash)];
  }
}

/// Role strings exactly as the API (Prisma enum UserRole) sends them.
class RoleNames {
  RoleNames._();
  static const String superAdmin = 'SUPER_ADMIN';
  static const String principal = 'PRINCIPAL';
  static const String admin = 'ADMIN';
  static const String teacher = 'TEACHER';
  static const String student = 'STUDENT';
  static const String parent = 'PARENT';
  static const List<String> all = [superAdmin, principal, admin, teacher, student, parent];
}

/// Notification types (Prisma enum NotificationType).
class NotificationTypes {
  NotificationTypes._();
  static const String announcement = 'ANNOUNCEMENT';
  static const String message = 'MESSAGE';
  static const String reportReady = 'REPORT_READY';
  static const String feeDue = 'FEE_DUE';
  static const String attendanceAlert = 'ATTENDANCE_ALERT';
  static const String homework = 'HOMEWORK';
  static const String result = 'RESULT';
  static const String timetableChange = 'TIMETABLE_CHANGE';
  static const String advertisement = 'ADVERTISEMENT';
  static const List<String> all = [
    announcement, message, reportReady, feeDue, attendanceAlert, homework, result, timetableChange, advertisement,
  ];
}

/// Notification preference categories (Prisma enum NotificationCategory) and
/// the server's type → category mapping (services/notification.service.ts).
class NotificationCategories {
  NotificationCategories._();
  static const String attendance = 'ATTENDANCE';
  static const String homework = 'HOMEWORK';
  static const String fee = 'FEE';
  static const String result = 'RESULT';
  static const String message = 'MESSAGE';
  static const String announcement = 'ANNOUNCEMENT';
  static const String system = 'SYSTEM';
  static const String event = 'EVENT';
  static const List<String> all = [message, announcement, homework, attendance, fee, result, event, system];

  static const Map<String, String> _byType = {
    NotificationTypes.announcement: announcement,
    NotificationTypes.message: message,
    NotificationTypes.reportReady: result,
    NotificationTypes.feeDue: fee,
    NotificationTypes.attendanceAlert: attendance,
    NotificationTypes.homework: homework,
    NotificationTypes.result: result,
    NotificationTypes.timetableChange: event,
    NotificationTypes.advertisement: system,
  };

  static String forType(String? type) => _byType[(type ?? '').toUpperCase()] ?? system;
}
