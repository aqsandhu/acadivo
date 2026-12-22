/// Every API path the app calls, in one place. Mirrors
/// packages/api/src/index.ts mounts + modules/*/*.routes.ts (base `/api/v1`).
library;

class ApiConstants {
  ApiConstants._();

  /// Override at build time:
  /// `flutter run --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1`
  static const String baseUrl =
      String.fromEnvironment('API_BASE_URL', defaultValue: 'https://api.acadivo.com/api/v1');
  static const String _socketUrl = String.fromEnvironment('SOCKET_URL', defaultValue: '');

  /// Socket.io lives on the API origin (no path prefix).
  static String get socketUrl {
    if (_socketUrl.isNotEmpty) return _socketUrl;
    final u = Uri.parse(baseUrl);
    return u.hasPort ? '${u.scheme}://${u.host}:${u.port}' : '${u.scheme}://${u.host}';
  }

  // ── Auth ───────────────────────────────────────────────────────────────
  static const String login = '/auth/login';
  static const String refresh = '/auth/refresh';
  static const String logout = '/auth/logout';
  static const String me = '/auth/me';
  static const String forgotPassword = '/auth/forgot-password';
  static const String resetPassword = '/auth/reset-password';
  static const String changePassword = '/auth/change-password';
  /// Second step of sign-in when 2FA is on: `{twoFactorToken, code}`.
  static const String twoFactorLogin = '/auth/2fa/verify';
  static const String twoFactorSetup = '/auth/2fa/setup';
  static const String twoFactorEnable = '/auth/2fa/enable';
  static const String twoFactorDisable = '/auth/2fa/disable';

  /// First login (parents, and any new account): ID → OTP by SMS → password.
  static const String firstLoginRequestOtp = '/auth/first-login/request-otp';
  static const String firstLoginSetPassword = '/auth/first-login/set-password';

  // ── Current user ───────────────────────────────────────────────────────
  static const String usersMe = '/users/me';
  static const String usersMePreferences = '/users/me/preferences';

  // ── Notifications (CORE) ───────────────────────────────────────────────
  static const String notifications = '/notifications';
  static const String notificationsUnread = '/notifications/unread-count';
  static const String notificationsReadAll = '/notifications/read-all';
  static const String deviceToken = '/notifications/device-token';
  static const String notificationPreferences = '/notifications/preferences';
  static String notificationRead(String id) => '/notifications/$id/read';

  // ── Communication ──────────────────────────────────────────────────────
  static const String announcements = '/communication/announcements';
  static String announcement(String id) => '/communication/announcements/$id';
  static String announcementPin(String id) => '/communication/announcements/$id/pin';
  static const String contacts = '/communication/contacts';
  static const String conversations = '/communication/conversations';
  static String conversationMessages(String id) => '/communication/conversations/$id/messages';
  static String conversationRead(String id) => '/communication/conversations/$id/read';
  static const String messages = '/communication/messages';
  static String messageRead(String id) => '/communication/messages/$id/read';
  static const String messagesUnread = '/communication/messages/unread-count';

  /// Individual or collective notification (principal / administration / teacher).
  static const String notify = '/communication/notify';

  // ── Upload ─────────────────────────────────────────────────────────────
  /// Any allowed file type, multipart field `file` → `{url, originalName, mimetype, size}`.
  static const String uploadFile = '/upload/file';
  static const String uploadImage = '/upload/image';

  // ── Advertisement (the Offers page; never shown on daily-work screens) ─
  static const String adFeed = '/advertisement/feed';
  static String adView(String id) => '/advertisement/$id/view';
  static String adClick(String id) => '/advertisement/$id/click';

  // ── Student ────────────────────────────────────────────────────────────
  static const String studentDashboard = '/student/dashboard';
  static const String studentTimetable = '/student/timetable';
  static const String studentAttendance = '/student/attendance';
  static const String studentHomework = '/student/homework';
  static const String studentResults = '/student/results';
  static const String studentMarks = '/student/marks';
  static const String studentFees = '/student/fees';

  // ── Parent (every child route is ownership-checked by the API) ────────
  static const String parentDashboard = '/parent/dashboard';
  static const String parentChildren = '/parent/children';
  static String parentChild(String sid) => '/parent/children/$sid';
  static String parentChildTimetable(String sid) => '/parent/children/$sid/timetable';
  static String parentChildAttendance(String sid) => '/parent/children/$sid/attendance';
  static String parentChildHomework(String sid) => '/parent/children/$sid/homework';
  static String parentChildResults(String sid) => '/parent/children/$sid/results';
  static String parentChildMarks(String sid) => '/parent/children/$sid/marks';
  static String parentChildFees(String sid) => '/parent/children/$sid/fees';
  static String parentChildTeachers(String sid) => '/parent/children/$sid/teachers';
  static String parentChildReports(String sid) => '/parent/children/$sid/reports';
  static String parentChildReportRequest(String sid) => '/parent/children/$sid/report-requests';

  // ── Teacher ────────────────────────────────────────────────────────────
  static const String teacherDashboard = '/teacher/dashboard';
  static const String teacherClasses = '/teacher/classes';
  static String teacherClassStudents(String classId) => '/teacher/classes/$classId/students';
  static const String teacherTimetable = '/teacher/timetable';
  static const String teacherNotify = '/teacher/notify';

  // ── Attendance ─────────────────────────────────────────────────────────
  static const String attendanceClassSheet = '/attendance/class-sheet';
  static const String attendanceMark = '/attendance/mark';

  // ── Homework ───────────────────────────────────────────────────────────
  static const String homework = '/homework';
  static String homeworkSubmit(String id) => '/homework/$id/submit';
  static String homeworkSubmissions(String id) => '/homework/$id/submissions';
  static String submissionGrade(String submissionId) => '/homework/submissions/$submissionId/grade';

  // ── Exams / marks / timetable ──────────────────────────────────────────
  static const String exams = '/exams';
  static const String marksBulk = '/marks/bulk';
  static const String timetable = '/timetable';
  static String timetableEntry(String id) => '/timetable/$id';

  // ── Q&A ────────────────────────────────────────────────────────────────
  static const String qaTeachers = '/qa/teachers';
  static const String qaQuestions = '/qa/questions';
  static const String qaClassFeed = '/qa/class-feed';
  static String qaAnswer(String id) => '/qa/questions/$id/answer';
  static String qaShare(String id) => '/qa/questions/$id/share';

  // ── Reports (parent request → teacher fills → PDF) ─────────────────────
  static const String reportRequests = '/report/requests';
  static String reportPdf(String id) => '/report/requests/$id/pdf';
  static String reportPrefill(String id) => '/report/requests/$id/prefill';
  static String reportComplete(String id) => '/report/requests/$id/complete';
  static String reportReject(String id) => '/report/requests/$id/reject';
  static const String reportProgress = '/report/progress';
  static String reportStudentSummary(String studentId) => '/report/students/$studentId/summary';

  // ── Principal ──────────────────────────────────────────────────────────
  static const String principalDashboard = '/principal/dashboard';
  static const String principalTeachers = '/principal/teachers';
  static const String principalStudents = '/principal/students';
  static const String principalParents = '/principal/parents';
  static const String principalClasses = '/principal/classes';
  static const String principalAttendanceReport = '/principal/reports/attendance';
  static const String principalAcademicReport = '/principal/reports/academic';
  static const String principalTeacherActivity = '/principal/teacher-activity';
  static const String principalDefaultersRemind = '/principal/fee-defaulters/remind';

  // ── School administration ──────────────────────────────────────────────
  static const String adminDashboard = '/school-admin/dashboard';
  static const String adminTeachers = '/school-admin/teachers';
  static const String adminStudents = '/school-admin/students';
  static const String adminParents = '/school-admin/parents';
  static const String adminClasses = '/school-admin/classes';
  static const String adminSubjects = '/school-admin/subjects';
  /// Who teaches which subject in which class/section.
  static const String adminAssignments = '/school-admin/assignments';
  static String adminUserResetPassword(String id) => '/school-admin/users/$id/reset-password';
  static const String adminFeeNotices = '/school-admin/fee-notices';
  static const String adminAttendanceReport = '/school-admin/reports/attendance';
  static const String adminPerformanceReport = '/school-admin/reports/performance';
  static const String adminTeacherActivity = '/school-admin/reports/teacher-activity';

  // ── Fee (principal + administration) ───────────────────────────────────
  static const String feeRecords = '/fee/records';
  static String feeRecordPayments(String id) => '/fee/records/$id/payments';
  static const String feeDefaulters = '/fee/defaulters';
  static const String feeSummary = '/fee/summary';
  static const String feeRemindersSend = '/fee/reminders/send';
  static const String feeStructures = '/fee/structures';
  static const String feeDiscounts = '/fee/discounts';
  static const String feeSiblingDiscount = '/fee/discounts/sibling';
  static String feeDiscount(String id) => '/fee/discounts/$id';

  // ── Results (principal + administration) ───────────────────────────────
  static const String gradingSchemes = '/result/grading-schemes';
  static String gradingSchemeDefault(String id) => '/result/grading-schemes/$id/default';
  static const String results = '/result';
  static const String resultsCompile = '/result/compile';
  static const String resultsPublish = '/result/publish';
  static const String resultsUnpublish = '/result/unpublish';

  // ── Super admin ────────────────────────────────────────────────────────
  static const String superMe = '/super-admin/me';
  static const String superDashboard = '/super-admin/dashboard';
  static const String superAnalytics = '/super-admin/analytics';
  static const String superSchools = '/super-admin/schools';
  static String superSchoolStatus(String id) => '/super-admin/schools/$id/status';
  static const String superAnnouncements = '/super-admin/announcements';
  static const String superAds = '/super-admin/advertisements';
  static String superAdPublish(String id) => '/super-admin/advertisements/$id/publish';
  static String superAdStatus(String id) => '/super-admin/advertisements/$id/status';
  static const String superPermissions = '/super-admin/permissions';
  static const String superPlans = '/super-admin/plans';
  static String superPlan(String id) => '/super-admin/plans/$id';
  static const String superSubscriptions = '/super-admin/subscriptions';
  static String superSubscription(String id) => '/super-admin/subscriptions/$id';
  static String superSchoolSubscription(String schoolId) => '/super-admin/schools/$schoolId/subscription';
  static const String superAdmins = '/super-admin/admins';
  static String superAdminPermissions(String id) => '/super-admin/admins/$id/permissions';
  static String superAdminStatus(String id) => '/super-admin/admins/$id/status';
}
