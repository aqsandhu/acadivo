/// Every write the app makes to the API, in one place.
///
/// Screens call these methods (never `api.post` directly) so the exact paths
/// and payloads are covered by `test/live_api_test.dart` against a real API.
library;

import 'package:flutter/foundation.dart' show ValueNotifier;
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

  /// Goes up after every saved money write (a payment, the drawer, a receipt taken back). Screens
  /// kept alive behind another tab listen to it, so none goes on showing yesterday's total.
  static final moneyMoved = ValueNotifier<int>(0);

  Future<ApiResult> _money(String path, {Object? body}) async {
    final r = await api.post(path, body: body);
    moneyMoved.value++;
    return r;
  }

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

  /// [aiAssisted]: the teacher used the AI helper for this answer (shown as a small badge).
  Future<void> answerQuestion(String questionId, String answer, {bool shareWithClass = false, bool aiAssisted = false}) =>
      api.post(ApiConstants.qaAnswer(questionId), body: {
        'answer': answer.trim(),
        'shareWithClass': shareWithClass,
        if (aiAssisted) 'aiAssisted': true,
      });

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
      (await _money(ApiConstants.feeRecordPayments(recordId), body: values)).map;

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

  /// Puts a school on a plan (upgrade, downgrade or renew). [payment] is the payment received
  /// offline (`{method, reference, amount, paidAt?, note?}`); leave it out for a free grant.
  /// Returns `{change, subscription, warnings, extended, payment}`.
  Future<Json> assignSubscription(String schoolId,
          {required String planId,
          String billingCycle = 'YEARLY',
          int? durationMonths,
          bool extend = false,
          Json? payment,
          bool allowDuplicateReference = false,
          String? note}) async =>
      (await api.post(ApiConstants.superSchoolSubscription(schoolId), body: {
        'planId': planId,
        'billingCycle': billingCycle,
        if (durationMonths != null) 'durationMonths': durationMonths,
        'extend': extend,
        'force': true,
        if (payment != null) 'payment': payment,
        if (allowDuplicateReference) 'allowDuplicateReference': true,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  /// Super admin: a student (by STD-… ID) and their Student AI plan, for the grant form.
  Future<Json> lookupStudentAi(String student) async =>
      (await api.get(ApiConstants.superStudentAiLookup, query: {'student': student.trim().toUpperCase()})).map;

  /// Super admin: switch on / extend a student's AI plan after an offline payment.
  /// The plan has a daily limit (set in AI settings), not a number of checks.
  Future<Json> grantStudentAi(
          {required String student, int months = 1, Json? payment, bool allowDuplicateReference = false, String? note}) async =>
      (await api.post(ApiConstants.superStudentAiGrants, body: {
        'student': student,
        'months': months,
        if (payment != null) 'payment': payment,
        if (allowDuplicateReference) 'allowDuplicateReference': true,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  Future<void> revokeStudentAi(String studentId, String reason) =>
      api.post(ApiConstants.superStudentAiRevoke(studentId), body: {'reason': reason.trim()});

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

  // ── AI + billing ───────────────────────────────────────────────────────
  /// Teacher AI helper: [mode] `generate` (whole answer) or `refine` ([draft] required).
  /// Returns `{text, mode, tier, modelLabel, usage: {requestsUsed, limit}}`. Sends nothing to the student.
  Future<Json> aiDraft(String questionId, {required String mode, String? draft, String language = 'auto'}) async =>
      (await api.post(ApiConstants.aiTeacherDraft(questionId), body: {
        'mode': mode,
        if (mode == 'refine') 'draft': (draft ?? '').trim(),
        'language': language,
      }))
          .map;

  /// Student: AI checks and explains the teacher's answer.
  /// Returns `{verdict, explanation, keyPoints, disclaimer, usedToday, dailyLimit, onFallbackModel, resetsAt, cached}`.
  Future<Json> aiVerify(String questionId) async =>
      (await api.post(ApiConstants.aiStudentVerify(questionId), body: const <String, dynamic>{})).map;

  /// Principal / administration: pay for a plan. Returns `{paymentId, checkoutUrl}`.
  Future<Json> startPlanCheckout(String tier) async =>
      (await api.post(ApiConstants.billingCheckout, body: {'tier': tier})).map;

  /// Moves the school back to Free at the end of the paid period.
  Future<Json> cancelPlan() async => (await api.post(ApiConstants.billingCancel, body: const <String, dynamic>{})).map;

  /// Student (self) or parent ([studentId] = child): buy the student AI plan. Returns `{paymentId, checkoutUrl}`.
  Future<Json> startStudentAiCheckout({String? studentId}) async => (await api.post(ApiConstants.studentAiCheckout,
          body: {if (studentId != null && studentId.isNotEmpty) 'studentId': studentId}))
      .map;

  /// Test gateway only: the payer confirms (or fails) a billing payment.
  Future<Json> confirmBillingPayment(String paymentId, {bool success = true}) async =>
      (await api.post(ApiConstants.billingConfirm(paymentId), body: {'success': success})).map;

  /// Super admin: deep-partial update of the AI settings (see SuperAiSettingsScreen).
  Future<Json> saveAiSettings(Json patch) async => (await api.put(ApiConstants.superAiSettings, body: patch)).map;

  // ── Library (P2-B) ─────────────────────────────────────────────────────
  /// Librarian desk: issue a copy (barcode / accession no.) to a reader ID (STD-…, TCH-…).
  Future<Json> issueBook({required String copyCode, required String readerId, String? dueDate}) async =>
      (await api.post(ApiConstants.libraryLoans, body: {
        'copyCode': copyCode.trim(),
        'borrowerCode': readerId.trim().toUpperCase(),
        if (dueDate != null && dueDate.isNotEmpty) 'dueDate': dueDate,
      }))
          .map;
  Future<Json> returnBook(String loanId, {bool damaged = false}) async =>
      (await api.post(ApiConstants.libraryLoanReturn(loanId), body: {'condition': damaged ? 'DAMAGED' : 'GOOD'})).map;
  Future<Json> renewBook(String loanId) async => (await api.post(ApiConstants.libraryLoanRenew(loanId), body: const <String, dynamic>{})).map;

  /// Reserve a book for yourself, or (parent) for [studentId].
  Future<Json> reserveBook(String bookId, {String? studentId}) async => (await api.post(ApiConstants.libraryHolds,
          body: {'bookId': bookId, if (studentId != null && studentId.isNotEmpty) 'studentId': studentId}))
      .map;
  Future<void> cancelReservation(String holdId) => api.delete(ApiConstants.libraryHold(holdId));

  // ── Canteen (P2-B) ─────────────────────────────────────────────────────
  /// Parent ([studentId] = child) or student (self): order lunch for [forDate] (yyyy-MM-dd).
  Future<Json> placeLunchOrder({String? studentId, required String forDate, required Map<String, int> items, String notes = ''}) async =>
      (await api.post(ApiConstants.canteenOrders, body: {
        if (studentId != null && studentId.isNotEmpty) 'studentId': studentId,
        'forDate': forDate,
        'items': [
          for (final e in items.entries)
            if (e.value > 0) {'itemId': e.key, 'quantity': e.value},
        ],
        if (notes.trim().isNotEmpty) 'notes': notes.trim(),
      }))
          .map;
  Future<Json> cancelLunchOrder(String orderId) async =>
      (await api.post(ApiConstants.canteenOrderCancel(orderId), body: const <String, dynamic>{})).map;

  /// Canteen counter: PREPARING → READY → COLLECTED.
  Future<Json> setLunchOrderStatus(String orderId, String status) async =>
      (await api.patch(ApiConstants.canteenOrderStatus(orderId), body: {'status': status})).map;

  /// Parent: daily spend limit (null = no limit).
  Future<Json> setCanteenLimit(String studentId, num? dailyLimit) async =>
      (await api.put(ApiConstants.canteenWalletLimit(studentId), body: {'dailyLimit': dailyLimit})).map;

  /// Canteen counter: record a cash top-up.
  Future<Json> topUpCanteenCash(String studentId, num amount, {String method = 'CASH'}) async =>
      (await api.post(ApiConstants.canteenTopUp(studentId), body: {'amount': amount, 'method': method})).map;

  /// Parent / student: start an online top-up. Returns `{transactionId, isTestMode, checkoutUrl, ...}`.
  Future<Json> startCanteenTopUp(String studentId, num amount, String method) async =>
      (await api.post(ApiConstants.canteenTopUpOnline(studentId), body: {'amount': amount, 'method': method})).map;

  /// Test gateway only: confirm (or cancel) the simulated top-up.
  Future<Json> confirmCanteenTopUp(String txnId, {bool success = true}) async =>
      (await api.post(ApiConstants.canteenConfirmTopUp(txnId), body: {'success': success})).map;

  // ── Phase 2 (P2-A): online classes ─────────────────────────────────────
  /// [values]: classId, sectionId, subjectId, title, description?, startAt, endAt (ISO),
  /// provider (JITSI | EXTERNAL), externalUrl?, repeatWeeks?.
  Future<Json> scheduleLiveClass(Json values) async => (await api.post(ApiConstants.liveClasses, body: values)).map;
  Future<Json> updateLiveClass(String id, Json values) async => (await api.patch(ApiConstants.liveClass(id), body: values)).map;
  Future<void> cancelLiveClass(String id, {String? reason, bool series = false}) =>
      api.post(ApiConstants.liveClassCancel(id), body: {'reason': (reason ?? '').trim().isEmpty ? null : reason!.trim(), 'applyToSeries': series});
  Future<void> endLiveClass(String id) => api.post(ApiConstants.liveClassEnd(id), body: const <String, dynamic>{});

  /// Join link (only inside the join window). A parent passes the child joining.
  Future<Json> joinLiveClass(String id, {String? studentId}) async =>
      (await api.post(ApiConstants.liveClassJoin(id), body: {if (studentId != null && studentId.isNotEmpty) 'studentId': studentId})).map;
  Future<Json> markLiveAttendance(String id, Map<String, String> statusByStudent) async => (await api.put(ApiConstants.liveClassAttendance(id), body: {
        'entries': [for (final e in statusByStudent.entries) {'studentId': e.key, 'status': e.value}],
      }))
          .map;

  // ── Phase 2 (P2-A): parent-teacher meetings ────────────────────────────
  Future<Json> createPtmEvent(Json values) async => (await api.post(ApiConstants.ptmEvents, body: values)).map;
  Future<void> cancelPtmEvent(String id) => api.post(ApiConstants.ptmEventCancel(id), body: const <String, dynamic>{});

  /// [values]: date (yyyy-MM-dd), startTime (HH:mm), durationMinutes, count?, gapMinutes?, mode, location?, eventId?.
  Future<List<Json>> publishPtmSlots(Json values) async => (await api.post(ApiConstants.ptmSlots, body: values)).list();
  Future<void> cancelPtmSlot(String id) => api.post(ApiConstants.ptmSlotCancel(id), body: const <String, dynamic>{});
  Future<Json> bookPtm({required String slotId, required String studentId, String? agenda}) async => (await api.post(ApiConstants.ptmBookings,
          body: {'slotId': slotId, 'studentId': studentId, 'agenda': (agenda ?? '').trim().isEmpty ? null : agenda!.trim()}))
      .map;
  Future<Json> reschedulePtm(String bookingId, String slotId) async =>
      (await api.post(ApiConstants.ptmBookingReschedule(bookingId), body: {'slotId': slotId})).map;
  Future<void> cancelPtmBooking(String bookingId) => api.post(ApiConstants.ptmBookingCancel(bookingId), body: const <String, dynamic>{});

  /// Teacher: outcome (COMPLETED | NO_SHOW) and notes, optionally shared with the parent.
  Future<Json> recordPtmOutcome(String bookingId, {required String status, String notes = '', bool share = false}) async =>
      (await api.patch(ApiConstants.ptmBooking(bookingId),
              body: {'status': status, 'teacherNotes': notes.trim().isEmpty ? null : notes.trim(), 'notesVisibleToParent': share}))
          .map;
  Future<Json> joinPtm(String bookingId) async => (await api.post(ApiConstants.ptmBookingJoin(bookingId), body: const <String, dynamic>{})).map;

  // ── Phase 2 (P2-C): transport — the van driver's trip ──────────────────
  /// [type]: PICKUP (morning) or DROP (afternoon). [routeId] only when the van has several routes.
  Future<Json> startTrip(String type, {String? routeId}) async =>
      (await api.post(ApiConstants.transportDriverTrips, body: {'type': type, if (routeId != null && routeId.isNotEmpty) 'routeId': routeId})).map;
  Future<void> endTrip(String tripId) => api.post(ApiConstants.transportDriverTripEnd(tripId), body: const <String, dynamic>{});

  /// GPS points `{lat, lng, speed?, heading?, accuracy?, recordedAt}` — one, or a batch saved while offline (max 60).
  Future<void> sendTripLocations(String tripId, List<Json> points) =>
      api.post(ApiConstants.transportTripLocation(tripId), body: points.length == 1 ? points.first : {'points': points});

  /// [status]: BOARDED | DROPPED | ABSENT | WAITING (undo).
  Future<void> markRider(String tripId, String studentId, String status) =>
      api.post(ApiConstants.transportTripRider(tripId, studentId), body: {'status': status});
  Future<Json> reportTripDelay(String tripId, int minutes, {String note = ''}) async =>
      (await api.post(ApiConstants.transportTripDelay(tripId), body: {'minutes': minutes, 'note': note.trim().isEmpty ? null : note.trim()})).map;

  /// Principal / administration: close a trip the driver forgot to end.
  Future<void> staffEndTrip(String tripId) => api.post(ApiConstants.transportTripEnd(tripId), body: const <String, dynamic>{});

  // ── Phase 2 (P2-C): alumni network ─────────────────────────────────────
  /// [values]: currentCity, occupation, organization, university, linkedinUrl (https), bio, show* switches,
  /// mentorshipOptIn, mentorshipTopics. Empty text is sent as null (= cleared).
  Future<Json> saveAlumniProfile(Json values) async => (await api.put(ApiConstants.alumniMe, body: {
        for (final e in values.entries) e.key: e.value is String && (e.value as String).trim().isEmpty ? null : e.value,
      }))
          .map;

  /// Alumni share a JOB or INTERNSHIP (reviewed by the school before it shows).
  Future<Json> createAlumniPost({required String kind, required String title, required String content, String company = '', String location = '', String applyUrl = ''}) async =>
      (await api.post(ApiConstants.alumniPosts, body: {
        'kind': kind,
        'title': title.trim(),
        'content': content.trim(),
        'company': company.trim().isEmpty ? null : company.trim(),
        'location': location.trim().isEmpty ? null : location.trim(),
        'applyUrl': applyUrl.trim().isEmpty ? null : applyUrl.trim(),
      }))
          .map;
  Future<void> deleteAlumniPost(String id) => api.delete(ApiConstants.alumniPost(id));
  Future<void> moderateAlumniPost(String id, bool approve, {String note = ''}) =>
      api.post(ApiConstants.alumniPostModerate(id), body: {'decision': approve ? 'APPROVED' : 'REJECTED', 'note': note.trim().isEmpty ? null : note.trim()});
  Future<void> commentOnAlumniPost(String id, String text) => api.post(ApiConstants.alumniPostComments(id), body: {'content': text.trim()});

  /// [status]: GOING | MAYBE | NOT_GOING.
  Future<Json> rsvpAlumniEvent(String id, String status) async => (await api.post(ApiConstants.alumniPostRsvp(id), body: {'status': status})).map;
  Future<Json> requestMentorship({required String mentorId, required String topic, required String message}) async =>
      (await api.post(ApiConstants.alumniRequests, body: {'mentorId': mentorId, 'topic': topic.trim(), 'message': message.trim()})).map;
  Future<void> cancelMentorshipRequest(String id) => api.post(ApiConstants.alumniRequestCancel(id), body: const <String, dynamic>{});

  /// Mentor's answer; [reply] is shown to that student only.
  Future<void> respondMentorship(String id, bool accept, {String reply = ''}) =>
      api.post(ApiConstants.alumniRequestRespond(id), body: {'accept': accept, 'reply': reply.trim().isEmpty ? null : reply.trim()});

  /// Principal / administration: let a student's request through to the mentor, or stop it.
  Future<void> decideMentorship(String id, bool approve, {String note = ''}) =>
      api.post(ApiConstants.alumniRequestDecide(id), body: {'decision': approve ? 'APPROVE' : 'REJECT', 'note': note.trim().isEmpty ? null : note.trim()});

  // ── Cash office (docs/CASH_OFFICE_CONTRACT.md) ─────────────────────────
  Future<Json> openCashDrawer(num openingFloat, {String note = ''}) async => (await _money(ApiConstants.cashSessionOpen, body: {
        'openingFloat': openingFloat,
        if (note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  /// Closes the drawer with a note-by-note count ([denominations]: note → how many) or one counted sum.
  Future<Json> closeCashDrawer({Map<int, int>? denominations, num? countedAmount, String note = ''}) async =>
      (await _money(ApiConstants.cashSessionClose, body: {
        if (denominations != null && denominations.values.any((n) => n > 0))
          'denominations': {for (final e in denominations.entries) if (e.value > 0) '${e.key}': e.value}
        else
          'countedAmount': countedAmount ?? 0,
        if (note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  /// Office: what was really received from a closed drawer.
  Future<Json> confirmCashDrawer(String sessionId, num receivedAmount, {String note = ''}) async =>
      (await _money(ApiConstants.cashSessionConfirm(sessionId), body: {
        'receivedAmount': receivedAmount,
        if (note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  /// Cash in or out of the open drawer. [source]: OTHER_INCOME | EXPENSE | BANK_DEPOSIT | REFUND.
  Future<Json> addCashEntry({required String source, required num amount, required String description, String partyName = '', String reference = ''}) async =>
      (await _money(ApiConstants.cashEntries, body: {
        'source': source,
        'amount': amount,
        'description': description.trim(),
        if (partyName.trim().isNotEmpty) 'partyName': partyName.trim(),
        if (reference.trim().isNotEmpty) 'reference': reference.trim(),
      }))
          .map;

  /// A cashier asks to take a receipt back; the office does it at once.
  Future<Json> requestReversal(String paymentId, String reason) async =>
      (await _money(ApiConstants.cashReversals, body: {'paymentId': paymentId, 'reason': reason.trim()})).map;
  Future<Json> decideReversal(String id, {required bool approve, String note = ''}) async =>
      (await _money(approve ? ApiConstants.cashReversalApprove(id) : ApiConstants.cashReversalReject(id), body: {
        if (note.trim().isNotEmpty) 'note': note.trim(),
      }))
          .map;

  /// [values]: firstName, lastName?, phone, email?, password? (temporary).
  Future<Json> createCashier(Json values) async => (await api.post(ApiConstants.cashCashiers, body: values)).map;
  Future<Json> updateCashier(String id, Json values) async => (await api.patch(ApiConstants.cashCashier(id), body: values)).map;

  /// A fee taken at the counter. Cash is dated now; other methods carry their [reference].
  Future<Json> takeFee(String recordId, {required num amount, required String method, String reference = '', String remarks = '', DateTime? paidAt}) async =>
      (await _money(ApiConstants.feeRecordPayments(recordId), body: {
        'amount': amount,
        'method': method,
        if (reference.trim().isNotEmpty) 'transactionId': reference.trim(),
        if (remarks.trim().isNotEmpty) 'remarks': remarks.trim(),
        if (paidAt != null && method != 'CASH') 'paidAt': paidAt.toUtc().toIso8601String(),
      }))
          .map;
  Future<void> remindFeeRecord(String recordId) => api.post(ApiConstants.feeRecordRemind(recordId), body: const <String, dynamic>{});

  Future<Json> cashTopUpWallet(String studentId, {required num amount, required String method, String reference = '', String remarks = ''}) async =>
      (await _money(ApiConstants.cashWalletTopup(studentId), body: {
        'amount': amount,
        'method': method,
        if (reference.trim().isNotEmpty) 'reference': reference.trim(),
        if (remarks.trim().isNotEmpty) 'remarks': remarks.trim(),
      }))
          .map;
  Future<Json> payLibraryFine(String loanId) async => (await _money(ApiConstants.cashFinePay(loanId), body: const <String, dynamic>{})).map;

  Json _planPayment({required String method, required num amount, String reference = '', String note = ''}) => {
        'method': method,
        'amount': amount,
        if (reference.trim().isNotEmpty) 'reference': reference.trim(),
        if (note.trim().isNotEmpty) 'note': note.trim(),
      };

  /// A school pays for its plan: the amount must be the plan's price × [periods].
  Future<Json> receiveSchoolPlanPayment(
          {required String schoolId, required String planId, required String billingCycle, required int periods, required String method, required num amount, String reference = '', String note = ''}) async =>
      (await _money(ApiConstants.cashPlanSchoolPayments, body: {
        'schoolId': schoolId,
        'planId': planId,
        'billingCycle': billingCycle,
        'periods': periods,
        'payment': _planPayment(method: method, amount: amount, reference: reference, note: note),
      }))
          .map;
  Future<Json> lookupPlanStudent(String student) async =>
      (await api.get(ApiConstants.cashPlanStudentLookup, query: {'student': student.trim().toUpperCase()})).map;
  Future<Json> receiveStudentPlanPayment({required String student, required int months, required String method, required num amount, String reference = '', String note = ''}) async =>
      (await _money(ApiConstants.cashPlanStudentPayments, body: {
        'student': student.trim().toUpperCase(),
        'months': months,
        'payment': _planPayment(method: method, amount: amount, reference: reference, note: note),
      }))
          .map;
}


final actionsProvider = Provider<AppActions>(
    (ref) => AppActions(api: ref.watch(apiProvider), repo: ref.watch(repoProvider)));
