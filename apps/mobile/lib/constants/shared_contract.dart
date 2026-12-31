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

  // Transport tracking (Phase 2). The server lets a socket into a vehicle's room only when the
  // user may see that van, and sends positions only while a trip is running.
  /// C→S {vehicleId} (ack {ok, data: trip snapshot or null}).
  static const String transportSubscribe = 'transport:subscribe';
  static const String transportUnsubscribe = 'transport:unsubscribe';
  /// S→C {vehicleId, tripId, lat, lng, speed, heading, recordedAt}.
  static const String transportLocation = 'transport:location';
  /// S→C {event: started|ended|delayed, tripId, vehicleId, status, delayMinutes, last}.
  static const String transportTrip = 'transport:trip';
  /// S→C {tripId, vehicleId, studentId, status, at} — to that student's family and school staff.
  static const String transportRider = 'transport:rider';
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

/// Login ID prefixes: `PREFIX-SCHOOLCODE-NNNN` (e.g. STD-LHR001-0123); the platform's own accounts
/// have no school code: super admin `SA-0001`, super cashier `SC-0001`.
/// A parent's ID is the child's student ID with STD replaced by PRT.
class IdPrefixes {
  IdPrefixes._();
  static const String student = 'STD';
  static const String teacher = 'TCH';
  static const String principal = 'PRN';
  static const String admin = 'ADM';
  static const String parent = 'PRT';
  static const String superAdmin = 'SA';
  static const String driver = 'DRV';
  /// A former student: the student ID with STD replaced by ALM (the old ID still signs in).
  static const String alumni = 'ALM';
  /// The school's cashier (`CSH-LHR001-0001`): that school's cash desk only.
  static const String cashier = 'CSH';
  /// Acadivo's own cashier (`SC-0001`, no school code): plan payments only.
  static const String superCashier = 'SC';

  static const Map<String, String> roleByPrefix = {
    student: RoleNames.student,
    teacher: RoleNames.teacher,
    principal: RoleNames.principal,
    admin: RoleNames.admin,
    parent: RoleNames.parent,
    superAdmin: RoleNames.superAdmin,
    driver: RoleNames.driver,
    alumni: RoleNames.alumni,
    cashier: RoleNames.cashier,
    superCashier: RoleNames.superCashier,
  };

  /// Prefixes of the platform's own accounts: their IDs carry no school code (`SA-0001`, `SC-0001`).
  static const Set<String> platform = {superAdmin, superCashier};

  /// True when [id] has the shape of a login ID of its prefix: `SA-0001` / `SC-0001` for the
  /// platform, `PREFIX-SCHOOLCODE-NNNN` for everybody in a school.
  static bool wellFormed(String id) {
    final parts = id.trim().toUpperCase().split('-');
    if (!roleByPrefix.containsKey(parts.first)) return false;
    final digits = RegExp(r'^\d{4,}$');
    return platform.contains(parts.first)
        ? parts.length == 2 && digits.hasMatch(parts[1])
        : parts.length == 3 && parts[1].isNotEmpty && digits.hasMatch(parts[2]);
  }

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
  /// School van driver: transport screens and own account only.
  static const String driver = 'DRIVER';
  /// Former student: alumni network only.
  static const String alumni = 'ALUMNI';
  /// School cashier: that school's cash desk (fees, receipts, the cash drawer) and own account only.
  static const String cashier = 'CASHIER';
  /// Platform cashier: the money for plans bought from Acadivo, never a school's own fees.
  static const String superCashier = 'SUPER_CASHIER';
  static const List<String> all = [superAdmin, principal, admin, teacher, student, parent, driver, alumni, cashier, superCashier];

  /// Roles with their own area, alerts and profile only: no chat, notices or offers.
  static const List<String> narrow = [driver, alumni, cashier, superCashier];
  /// The two cash desks: narrower still (no Offers page either).
  static const List<String> cashiers = [cashier, superCashier];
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
  static const String transport = 'TRANSPORT';
  static const List<String> all = [
    announcement, message, reportReady, feeDue, attendanceAlert, homework, result, timetableChange, advertisement, transport,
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
