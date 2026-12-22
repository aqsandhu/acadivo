// Live smoke test against a running Acadivo API with the seeded demo data.
// Skipped unless ACADIVO_LIVE_API is set, e.g.
//   ACADIVO_LIVE_API=http://localhost:5000/api/v1 flutter test test/live_api_test.dart
// Read-only (apart from signing in): it checks that every GET path the app
// uses answers 200 for the right role and that the fields the UI reads exist.
@Tags(['live'])
library;

import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/timetable/timetable_screen.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:acadivo/models/user.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

final _base = Platform.environment['ACADIVO_LIVE_API'] ?? '';
final _password = Platform.environment['ACADIVO_DEMO_PASSWORD'] ?? 'Acadivo@123';

Future<(ApiClient, AppUser)> signIn(String id) async {
  final tokens = MemoryTokenStore();
  final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
  final auth = AuthController(api: api, tokens: tokens, store: MemoryStore());
  final o = await auth.login(id, _password);
  expect(o, isA<LoginSuccess>(), reason: 'login $id');
  return (api, (o as LoginSuccess).user);
}

/// GETs [path]; fails with the path and server message when it is not 200.
Future<ApiResult> get(ApiClient api, String path, {Map<String, dynamic>? query}) async {
  try {
    return await api.get(path, query: query);
  } on ApiException catch (e) {
    fail('GET $path → ${e.statusCode} ${e.code}: ${e.message}');
  }
}

void main() {
  final skip = _base.isEmpty ? 'set ACADIVO_LIVE_API to run' : null;

  test('student: dashboard and every read screen', () async {
    final (api, user) = await signIn('STD-LHR001-0001');
    expect(user.role, UserRole.student);
    expect(user.schoolName, isNotEmpty);

    final dash = (await get(api, ApiConstants.studentDashboard)).map;
    expect(jStr(dash, ['profile.class.name']), isNotEmpty);
    expect(jNum(dash, ['attendance.percentage']), isNotNull);
    expect(jAt(dash, 'homework.pending'), isNotNull);

    expect(groupTimetable((await get(api, ApiConstants.studentTimetable)).data), isNotEmpty);
    final att = (await get(api, ApiConstants.studentAttendance)).map;
    expect(att.containsKey('summary'), isTrue);
    await get(api, ApiConstants.studentHomework, query: {'status': 'all', 'page': 1, 'limit': 20});
    await get(api, ApiConstants.studentResults, query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.studentMarks, query: {'page': 1, 'limit': 20});
    final fees = (await get(api, ApiConstants.studentFees)).map;
    expect(fees.containsKey('summary'), isTrue);
    final teachers = (await get(api, ApiConstants.qaTeachers)).list(const ['teachers']);
    expect(teachers, isNotEmpty, reason: 'student needs teachers to ask a question');
    expect(jName(teachers.first), isNotEmpty);
    await get(api, ApiConstants.qaQuestions, query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.qaClassFeed, query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.reportRequests, query: {'page': 1, 'limit': 20});
    await _common(api);
  }, skip: skip);

  test('parent: children, child screens, reports', () async {
    final parentId = Platform.environment['ACADIVO_PARENT_ID'] ?? 'PRT-LHR001-0001';
    final (api, user) = await signIn(parentId);
    expect(user.role, UserRole.parent);
    final dash = (await get(api, ApiConstants.parentDashboard)).map;
    final kids = jList(dash['children']);
    expect(kids, isNotEmpty);
    final kid = jId(kids.first);
    expect(jNum(kids.first, ['stats.attendance.percentage']), isNotNull);
    expect(jAt(kids.first, 'stats.fees.outstanding'), isNotNull);

    await get(api, ApiConstants.parentChildAttendance(kid));
    await get(api, ApiConstants.parentChildHomework(kid), query: {'status': 'all', 'page': 1, 'limit': 20});
    await get(api, ApiConstants.parentChildResults(kid));
    await get(api, ApiConstants.parentChildMarks(kid), query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.parentChildFees(kid));
    await get(api, ApiConstants.parentChildTimetable(kid));
    await get(api, ApiConstants.parentChildReports(kid));
    expect((await get(api, ApiConstants.parentChildTeachers(kid))).list(const ['teachers']), isNotEmpty);
    await get(api, ApiConstants.qaClassFeed, query: {'studentId': kid});
    await get(api, ApiConstants.announcements, query: {'archived': 'false', 'studentId': kid});
    await _common(api);
  }, skip: skip);

  test('teacher: classes, attendance sheet, homework, Q&A, reports', () async {
    final (api, user) = await signIn('TCH-LHR001-0001');
    expect(user.role, UserRole.teacher);
    final dash = (await get(api, ApiConstants.teacherDashboard)).map;
    expect(jAt(dash, 'stats.classes'), isNotNull);

    final classes = ClassSection.parseList((await get(api, ApiConstants.teacherClasses)).list(const ['classes']));
    expect(classes, isNotEmpty);
    final cs = classes.first;
    expect(cs.label, isNotEmpty);

    final sheet = (await get(api, ApiConstants.attendanceClassSheet, query: {'classId': cs.classId, 'sectionId': cs.sectionId})).map;
    final students = jList(sheet, const ['students']);
    expect(students, isNotEmpty);
    expect(jStr(students.first, ['studentId']), isNotEmpty);
    expect(jStr(students.first, ['name']), isNotEmpty);

    final roster = (await get(api, ApiConstants.teacherClassStudents(cs.classId), query: {'sectionId': cs.sectionId, 'limit': 100})).list();
    expect(roster, isNotEmpty);
    expect(jId(roster.first), isNotEmpty);

    await get(api, ApiConstants.teacherTimetable);
    await get(api, ApiConstants.homework, query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.qaQuestions, query: {'status': 'OPEN'});
    await get(api, ApiConstants.reportRequests, query: {'status': 'PENDING'});
    await get(api, ApiConstants.exams, query: {'classId': cs.classId, 'limit': 50});
    await get(api, ApiConstants.reportStudentSummary(jId(roster.first)));
    await _common(api);
  }, skip: skip);

  test('principal: dashboard, directory, reports, defaulters', () async {
    final (api, user) = await signIn('PRN-LHR001-0001');
    expect(user.role, UserRole.principal);
    final dash = (await get(api, ApiConstants.principalDashboard)).map;
    expect(jAt(dash, 'counts.students'), isNotNull);
    for (final p in [ApiConstants.principalTeachers, ApiConstants.principalStudents, ApiConstants.principalParents]) {
      final rows = (await get(api, p, query: {'page': 1, 'limit': 20, 'search': ''})).list();
      expect(rows, isNotEmpty, reason: p);
      expect(jId(rows.first), isNotEmpty);
    }
    expect((await get(api, ApiConstants.principalClasses)).list(), isNotEmpty);
    await get(api, ApiConstants.principalAttendanceReport);
    await get(api, ApiConstants.principalAcademicReport);
    await get(api, ApiConstants.principalTeacherActivity);
    await get(api, ApiConstants.feeDefaulters, query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.feeSummary);
    await _common(api);
  }, skip: skip);

  test('administration: dashboard, people, classes, fees, reports', () async {
    final (api, user) = await signIn('ADM-LHR001-0001');
    expect(user.role, UserRole.admin);
    final dash = (await get(api, ApiConstants.adminDashboard)).map;
    expect(jAt(dash, 'counts.students'), isNotNull);
    for (final p in [ApiConstants.adminStudents, ApiConstants.adminTeachers, ApiConstants.adminParents]) {
      expect((await get(api, p, query: {'page': 1, 'limit': 20})).list(), isNotEmpty, reason: p);
    }
    final tree = flattenClassTree((await get(api, ApiConstants.adminClasses)).list());
    expect(tree, isNotEmpty);
    await get(api, ApiConstants.timetable, query: {'classId': tree.first.classId, 'sectionId': tree.first.sectionId, 'limit': 100});
    await get(api, ApiConstants.feeRecords, query: {'status': 'UNPAID', 'page': 1, 'limit': 20});
    await get(api, ApiConstants.feeDefaulters);
    await get(api, ApiConstants.adminAttendanceReport);
    await get(api, ApiConstants.adminPerformanceReport);
    await get(api, ApiConstants.adminTeacherActivity);
    await _common(api);
  }, skip: skip);

  test('super admin: dashboard, schools, ads, analytics', () async {
    final (api, user) = await signIn('SA-0001');
    expect(user.role, UserRole.superAdmin);
    await get(api, ApiConstants.superMe);
    final dash = (await get(api, ApiConstants.superDashboard)).map;
    expect(jAt(dash, 'schools.total'), isNotNull);
    expect((await get(api, ApiConstants.superSchools, query: {'page': 1, 'limit': 20})).list(), isNotEmpty);
    await get(api, ApiConstants.superAds, query: {'page': 1, 'limit': 20});
    await get(api, ApiConstants.superAnalytics);
    await get(api, ApiConstants.notifications, query: {'page': 1, 'limit': 20});
  }, skip: skip);

  test('role isolation: a student cannot open staff endpoints', () async {
    final (api, _) = await signIn('STD-LHR001-0001');
    for (final p in [ApiConstants.adminStudents, ApiConstants.principalDashboard, ApiConstants.superSchools, ApiConstants.teacherClasses]) {
      await expectLater(api.get(p), throwsA(isA<ApiException>().having((e) => e.statusCode, 'status', 403)), reason: p);
    }
  }, skip: skip);

  test('token refresh works against the real API', () async {
    final tokens = MemoryTokenStore();
    final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
    await AuthController(api: api, tokens: tokens, store: MemoryStore()).login('STD-LHR001-0001', _password);
    tokens.accessToken = 'not-a-real-token';
    final r = await api.get(ApiConstants.me);
    expect(jStr(r.data, ['uniqueId', 'user.uniqueId']), 'STD-LHR001-0001');
    expect(tokens.accessToken, isNot('not-a-real-token'));
  }, skip: skip);
}

/// Screens every school role has: notifications, messages, notices, offers, profile.
Future<void> _common(ApiClient api) async {
  final n = await get(api, ApiConstants.notifications, query: {'page': 1, 'limit': 20});
  expect(n.data, isA<List<dynamic>>());
  expect(jAt((await get(api, ApiConstants.notificationsUnread)).data, 'count'), isNotNull);
  expect(jAt((await get(api, ApiConstants.messagesUnread)).data, 'messages'), isNotNull);
  await get(api, ApiConstants.notificationPreferences);
  await get(api, ApiConstants.conversations, query: {'page': 1, 'limit': 20});
  await get(api, ApiConstants.contacts, query: {'page': 1, 'limit': 50});
  await get(api, ApiConstants.announcements, query: {'archived': 'false', 'page': 1, 'limit': 20});
  await get(api, ApiConstants.adFeed, query: {'page': 1, 'limit': 20});
  final me = (await get(api, ApiConstants.me)).map;
  expect(jStr(me, ['uniqueId', 'user.uniqueId']), isNotEmpty);
}
