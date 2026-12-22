/// Every write the app makes to the API, in one place.
///
/// Screens call these methods (never `api.post` directly) so the exact paths
/// and payloads are covered by `test/live_api_test.dart` against a real API.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../constants/api_constants.dart';
import '../constants/shared_contract.dart';
import '../core/api_client.dart';
import '../core/json.dart';
import '../core/providers.dart';
import '../core/repo.dart';

/// The IDs the server generated for a new account.
class NewAccount {
  const NewAccount({required this.uniqueId, this.parentUniqueId = '', this.userId = '', this.temporaryPassword = ''});
  final String uniqueId;
  final String parentUniqueId;
  final String userId;
  final String temporaryPassword;
}

class AppActions {
  AppActions({required this.api, this.repo});
  final ApiClient api;

  /// Needed only for writes that may be queued offline.
  final DataRepo? repo;

  Future<bool> _queueable(String path, Json body, String label) async {
    final r = repo;
    if (r == null) {
      await api.post(path, body: body);
      return true;
    }
    return r.write('POST', path, body: body, queueable: true, label: label);
  }

  // ── Attendance ─────────────────────────────────────────────────────────
  /// Returns false when the phone is offline and the sheet was queued.
  Future<bool> markAttendance({
    required String classId,
    required String sectionId,
    required DateTime date,
    required Map<String, String> statusByStudent,
  }) =>
      _queueable(
        ApiConstants.attendanceMark,
        {
          'classId': classId,
          'sectionId': sectionId,
          'date': fmtApiDate(date),
          'records': [
            for (final e in statusByStudent.entries) {'studentId': e.key, 'status': e.value},
          ],
        },
        'attendance',
      );

  // ── Homework ───────────────────────────────────────────────────────────
  Future<Json> createHomework({
    required String classId,
    required String sectionId,
    required String subjectId,
    required String title,
    required String description,
    required DateTime dueDay,
    int? maxMarks,
    List<Json> attachments = const [],
  }) async =>
      (await api.post(ApiConstants.homework, body: {
        'classId': classId,
        'sectionId': sectionId,
        'subjectId': subjectId,
        'title': title.trim(),
        'description': description.trim(),
        // Deadline = end of the chosen day, sent as UTC ISO date-time.
        'dueDate': DateTime(dueDay.year, dueDay.month, dueDay.day, 23, 59).toUtc().toIso8601String(),
        if (maxMarks != null) 'maxMarks': maxMarks,
        if (attachments.isNotEmpty) 'attachments': attachments,
      }))
          .map;

  Future<Json> submitHomework(String homeworkId, {String text = '', List<Json> attachments = const []}) async =>
      (await api.post(ApiConstants.homeworkSubmit(homeworkId), body: {
        if (text.trim().isNotEmpty) 'submissionText': text.trim(),
        if (attachments.isNotEmpty) 'attachments': attachments,
      }))
          .map;

  Future<void> gradeSubmission(String submissionId, {int? marks, String feedback = ''}) =>
      api.put(ApiConstants.submissionGrade(submissionId), body: {
        'marks': marks,
        'feedback': feedback.trim().isEmpty ? null : feedback.trim(),
      });

  // ── Exam marks ─────────────────────────────────────────────────────────
  /// [entries]: `{studentId, obtainedMarks}` or `{studentId, isAbsent: true}`.
  Future<void> saveMarks({
    required String examId,
    required String subjectId,
    required String sectionId,
    required List<Json> entries,
  }) =>
      api.post(ApiConstants.marksBulk,
          body: {'examId': examId, 'subjectId': subjectId, 'sectionId': sectionId, 'entries': entries});

  // ── Q&A ────────────────────────────────────────────────────────────────
  /// Returns false when the question was queued offline.
  Future<bool> askQuestion({required String teacherId, String? subjectId, required String content}) => _queueable(
        ApiConstants.qaQuestions,
        {
          'teacherId': teacherId,
          if (subjectId != null && subjectId.isNotEmpty) 'subjectId': subjectId,
          'content': content.trim(),
        },
        'question',
      );

  Future<void> answerQuestion(String questionId, String answer, {bool shareWithClass = false}) =>
      api.post(ApiConstants.qaAnswer(questionId), body: {'answer': answer.trim(), 'shareWithClass': shareWithClass});

  Future<void> shareQuestion(String questionId, bool shared) =>
      api.put(ApiConstants.qaShare(questionId), body: {'shared': shared});

  // ── Reports ────────────────────────────────────────────────────────────
  Future<Json> requestReport(String studentId, {required String teacherId, String reportType = 'PROGRESS', String? note}) async =>
      (await api.post(ApiConstants.parentChildReportRequest(studentId), body: {
        'teacherId': teacherId,
        'reportType': reportType,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  static const behaviourLabels = ['Needs improvement', 'Satisfactory', 'Good', 'Very good', 'Excellent'];

  Json _reportBody(int rating, String remarks, String strengths, String improvements) => {
        'behaviourRating': rating,
        'behaviourLabel': behaviourLabels[rating - 1],
        'remarks': remarks.trim(),
        if (strengths.trim().isNotEmpty) 'strengths': strengths.trim(),
        if (improvements.trim().isNotEmpty) 'improvements': improvements.trim(),
      };

  /// Teacher answers a parent's request; the server builds the PDF and notifies the parent.
  Future<Json> completeReport(String requestId,
          {required int rating, required String remarks, String strengths = '', String improvements = ''}) async =>
      (await api.post(ApiConstants.reportComplete(requestId), body: _reportBody(rating, remarks, strengths, improvements))).map;

  /// Teacher starts a progress report without a request.
  Future<Json> createProgressReport(String studentId,
          {required int rating, required String remarks, String strengths = '', String improvements = ''}) async =>
      (await api.post(ApiConstants.reportProgress,
              body: {'studentId': studentId, 'reportType': 'PROGRESS', ..._reportBody(rating, remarks, strengths, improvements)}))
          .map;

  Future<void> rejectReport(String requestId, String reason) =>
      api.post(ApiConstants.reportReject(requestId), body: {'reason': reason.trim()});

  // ── Chat ───────────────────────────────────────────────────────────────
  /// Finds or creates the direct conversation with [userId]; returns its id.
  Future<String> openConversation(String userId) async {
    final r = await api.post(ApiConstants.conversations, body: {'participantId': userId});
    return jStr(r.data, ['id', 'conversationId', 'conversation.id']);
  }

  /// Sends a text, image or file message. [attachment] is `{url, name, mimeType?, size?}`.
  Future<Json> sendMessage(String conversationId, {String text = '', Json? attachment}) async {
    final mime = jStr(attachment, ['mimeType', 'mimetype']);
    final type = attachment == null ? 'TEXT' : (mime.startsWith('image/') ? 'IMAGE' : 'FILE');
    final r = await api.post(ApiConstants.conversationMessages(conversationId), body: {
      'content': text.trim().isEmpty ? jStr(attachment, ['name'], 'File') : text.trim(),
      'messageType': type,
      if (attachment != null) 'attachments': [attachment],
    });
    return asJson(jAny(r.data, ['message']) ?? r.data);
  }

  Future<void> markConversationRead(String conversationId) => api.put(ApiConstants.conversationRead(conversationId));

  // ── Notifications ──────────────────────────────────────────────────────
  /// Sends an individual / collective notification; returns how many people got it (if known).
  Future<int?> sendNotification(({String path, Map<String, dynamic> body}) request) async {
    final r = await api.post(request.path, body: request.body);
    return jNum(r.data, ['recipients', 'recipientCount', 'sent', 'count', 'total'])?.toInt();
  }

  Future<void> markNotificationRead(String id) => api.put(ApiConstants.notificationRead(id));
  Future<void> markAllNotificationsRead() => api.put(ApiConstants.notificationsReadAll);

  Future<void> registerDeviceToken(String token, String platform) =>
      api.post(ApiConstants.deviceToken, body: {'token': token, 'platform': platform});
  Future<void> removeDeviceToken(String token) => api.delete(ApiConstants.deviceToken, body: {'token': token});

  /// Sound switches: master + one per category.
  Future<void> saveSoundPreferences({required bool soundEnabled, required Map<String, bool> categorySound}) =>
      api.patch(ApiConstants.notificationPreferences, body: {
        'soundEnabled': soundEnabled,
        'categories': [
          for (final c in NotificationCategories.all) {'category': c, 'soundEnabled': categorySound[c] ?? true},
        ],
      });

  // ── Notices ────────────────────────────────────────────────────────────
  Future<Json> createAnnouncement(Json values) async => (await api.post(ApiConstants.announcements, body: values)).map;
  Future<void> pinAnnouncement(String id, bool pinned) => api.put(ApiConstants.announcementPin(id), body: {'isPinned': pinned});
  Future<void> deleteAnnouncement(String id) => api.delete(ApiConstants.announcement(id));

  // ── Ads (Offers page) ──────────────────────────────────────────────────
  Future<void> adViewed(String id) => api.post(ApiConstants.adView(id));
  Future<void> adClicked(String id) => api.post(ApiConstants.adClick(id));

  // ── Administration: people ─────────────────────────────────────────────
  Future<NewAccount> createStudent({
    required String firstName,
    String? lastName,
    required String classId,
    required String sectionId,
    String? gender,
    DateTime? dateOfBirth,
    String? rollNumber,
    required String parentFirstName,
    required String parentPhone,
    String relation = 'FATHER',
  }) async {
    final r = await api.post(ApiConstants.adminStudents, body: {
      'firstName': firstName,
      if (lastName != null && lastName.isNotEmpty) 'lastName': lastName,
      'classId': classId,
      'sectionId': sectionId,
      if (gender != null) 'gender': gender,
      if (dateOfBirth != null) 'dateOfBirth': fmtApiDate(dateOfBirth),
      if (rollNumber != null && rollNumber.isNotEmpty) 'rollNumber': rollNumber,
      'parent': {'firstName': parentFirstName, 'phone': parentPhone, 'relation': relation},
    });
    return NewAccount(
      uniqueId: jStr(r.meta, ['uniqueId'], jStr(r.data, ['uniqueId', 'user.uniqueId', 'student.uniqueId'])),
      parentUniqueId: jStr(r.meta, ['parentUniqueId'], jStr(r.data, ['parent.uniqueId', 'parents.0.uniqueId'])),
      userId: jStr(r.data, ['userId', 'user.id', 'id']),
      temporaryPassword: jStr(r.meta, ['temporaryPassword'], jStr(r.data, ['temporaryPassword'])),
    );
  }

  /// [values]: firstName, lastName?, phone, email?, gender?, qualifications?, specialization?.
  Future<NewAccount> createTeacher(Json values) async {
    final r = await api.post(ApiConstants.adminTeachers, body: values);
    return NewAccount(
      uniqueId: jStr(r.meta, ['uniqueId'], jStr(r.data, ['uniqueId', 'user.uniqueId'])),
      userId: jStr(r.data, ['userId', 'user.id', 'id']),
      temporaryPassword: jStr(r.meta, ['temporaryPassword'], jStr(r.data, ['temporaryPassword'])),
    );
  }

  Future<ApiResult> resetUserPassword(String userId) => api.post(ApiConstants.adminUserResetPassword(userId));

  // ── Fees ───────────────────────────────────────────────────────────────
  /// [values]: amount, method, transactionId?, remarks?.
  Future<Json> receivePayment(String recordId, Json values) async =>
      (await api.post(ApiConstants.feeRecordPayments(recordId), body: values)).map;

  Future<void> remindDefaulter(String studentId, {required bool principal}) => principal
      ? api.post(ApiConstants.principalDefaultersRemind, body: {
          'studentIds': [studentId]
        })
      : api.post(ApiConstants.adminFeeNotices, body: {'studentId': studentId, 'notifyParents': true, 'notifyStudent': true});

  Future<void> remindAllDefaulters() => api.post(ApiConstants.feeRemindersSend, body: const <String, dynamic>{});

  /// One student's discount. [values]: studentId, type (PERCENTAGE|FIXED), value, category, reason?, applyToOpenRecords?.
  Future<Json> addDiscount(Json values) async => (await api.post(ApiConstants.feeDiscounts, body: values)).map;

  /// Sibling discount for every younger child of a family. [values]: type, value, applyToOpenRecords?.
  Future<Json> addSiblingDiscount(Json values) async => (await api.post(ApiConstants.feeSiblingDiscount, body: values)).map;

  Future<void> setDiscountActive(String id, bool active) => api.put(ApiConstants.feeDiscount(id), body: {'isActive': active});

  // ── Results (principal + administration) ───────────────────────────────
  Future<void> setDefaultGradingScheme(String id) => api.put(ApiConstants.gradingSchemeDefault(id));

  /// Builds results for one class (and section) from the entered marks; returns `{compiled, ...}`.
  Future<Json> compileResults({required String classId, String? sectionId, required String academicYear, required String term}) async =>
      (await api.post(ApiConstants.resultsCompile, body: {
        'classId': classId,
        if (sectionId != null && sectionId.isNotEmpty) 'sectionId': sectionId,
        'academicYear': academicYear,
        'term': term,
      }))
          .map;

  /// Publishes (or hides again) compiled results; students and parents are notified on publish.
  Future<void> publishResults(
          {required String classId, String? sectionId, required String academicYear, required String term, bool publish = true}) =>
      api.post(publish ? ApiConstants.resultsPublish : ApiConstants.resultsUnpublish, body: {
        'classId': classId,
        if (sectionId != null && sectionId.isNotEmpty) 'sectionId': sectionId,
        'academicYear': academicYear,
        'term': term,
      });

  // ── Timetable (administration) ─────────────────────────────────────────
  /// [values]: classId, sectionId, subjectId, teacherId, dayOfWeek, periodNumber, startTime, endTime, roomNumber?.
  /// A clash (teacher or class already busy) comes back as a 409 [ApiException].
  Future<Json> saveTimetableEntry(Json values, {String? id}) async => (id == null || id.isEmpty
          ? await api.post(ApiConstants.timetable, body: values)
          : await api.put(ApiConstants.timetableEntry(id), body: values))
      .map;

  Future<void> deleteTimetableEntry(String id) => api.delete(ApiConstants.timetableEntry(id));

  // ── Super admin ────────────────────────────────────────────────────────
  Future<void> setSchoolStatus(String schoolId, String status, {String reason = ''}) =>
      api.patch(ApiConstants.superSchoolStatus(schoolId), body: {
        'status': status,
        if (reason.trim().length >= 2) 'reason': reason.trim(),
      });

  Future<void> sendSystemAnnouncement({
    required String title,
    required String body,
    bool urgent = false,
    bool postToNoticeboard = false,
    String? role,
    List<String> cities = const [],
  }) =>
      api.post(ApiConstants.superAnnouncements, body: {
        'title': title,
        'body': body,
        'priority': urgent ? 'URGENT' : 'NORMAL',
        'postToNoticeboard': postToNoticeboard,
        'filters': {
          if (role != null && role != 'ALL') 'roles': [role],
          if (cities.isNotEmpty) 'cities': cities,
        },
      });

  /// Creates an ad. With [imageUrl] it is an image ad, otherwise text only.
  Future<Json> createAd({
    required String title,
    required String description,
    String imageUrl = '',
    String? linkUrl,
    String? ctaLabel,
    String? advertiserName,
    required DateTime startDate,
    required DateTime endDate,
    String? role,
    List<String> cities = const [],
    bool publish = true,
  }) async =>
      (await api.post(ApiConstants.superAds, body: {
        'title': title,
        'description': description,
        'mediaType': imageUrl.isEmpty ? 'TEXT' : 'IMAGE',
        if (imageUrl.isNotEmpty) 'imageUrl': imageUrl,
        if (linkUrl != null && linkUrl.isNotEmpty) 'linkUrl': linkUrl,
        if (ctaLabel != null && ctaLabel.isNotEmpty) 'ctaLabel': ctaLabel,
        if (advertiserName != null && advertiserName.isNotEmpty) 'advertiserName': advertiserName,
        'startDate': startDate.toUtc().toIso8601String(),
        'endDate': DateTime(endDate.year, endDate.month, endDate.day, 23, 59).toUtc().toIso8601String(),
        'targetRoles': role == null || role == 'ALL' ? <String>[] : [role],
        'targetCities': cities,
        'publish': publish,
      }))
          .map;

  Future<void> publishAd(String id) => api.post(ApiConstants.superAdPublish(id), body: const <String, dynamic>{});
  Future<void> setAdStatus(String id, String status) => api.patch(ApiConstants.superAdStatus(id), body: {'status': status});

  /// [values]: name, tier, priceMonthly, priceYearly, maxStudents, maxTeachers,
  /// maxStorageMb, smsQuotaMonthly, features[], isActive. With [id] the plan is changed.
  Future<Json> savePlan(Json values, {String? id}) async => (id == null || id.isEmpty
          ? await api.post(ApiConstants.superPlans, body: values)
          : await api.patch(ApiConstants.superPlan(id), body: values))
      .map;

  /// Puts a school on a plan (upgrade, downgrade or renew).
  Future<void> assignSubscription(String schoolId,
          {required String planId, String billingCycle = 'YEARLY', int? durationMonths, num? amountPaid, String? paymentMethod}) =>
      api.post(ApiConstants.superSchoolSubscription(schoolId), body: {
        'planId': planId,
        'billingCycle': billingCycle,
        if (durationMonths != null) 'durationMonths': durationMonths,
        if (amountPaid != null) 'amountPaid': amountPaid,
        if (paymentMethod != null && paymentMethod.isNotEmpty) 'paymentMethod': paymentMethod,
      });

  Future<void> setSubscriptionStatus(String subscriptionId, String status) =>
      api.patch(ApiConstants.superSubscription(subscriptionId), body: {'status': status});

  /// Owner only: a new super admin who may do only what [permissions] allow.
  Future<Json> createSuperAdmin({
    required String firstName,
    required String lastName,
    required String email,
    required String phone,
    required String password,
    required List<String> permissions,
  }) async =>
      (await api.post(ApiConstants.superAdmins, body: {
        'firstName': firstName,
        'lastName': lastName,
        'email': email,
        'phone': phone,
        'password': password,
        'permissions': permissions,
      }))
          .map;

  Future<void> setSuperAdminPermissions(String id, List<String> permissions) =>
      api.patch(ApiConstants.superAdminPermissions(id), body: {'permissions': permissions});

  Future<void> setSuperAdminActive(String id, bool active) =>
      api.patch(ApiConstants.superAdminStatus(id), body: {'isActive': active});
}

final actionsProvider = Provider<AppActions>(
    (ref) => AppActions(api: ref.watch(apiProvider), repo: ref.watch(repoProvider)));
