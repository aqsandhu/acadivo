// Live smoke test against a running Acadivo API with the seeded demo data.
// Skipped unless ACADIVO_LIVE_API is set, e.g.
//   ACADIVO_LIVE_API=http://localhost:5000/api/v1 flutter test test/live_api_test.dart
// Reads: every GET path the app uses answers 200 for the right role and the
// fields the UI reads exist. Writes: every role's write flow runs through the
// app's own service layer (lib/services/app_actions.dart) - the same code the
// screens call - so a wrong path or payload fails here, not on a phone.
// The write tests change the database: run them against a seeded test DB.
@Tags(['live'])
library;

import 'dart:convert';
import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/chat/chat_models.dart';
import 'package:acadivo/features/common/attachments.dart';
import 'package:acadivo/features/common/json_report.dart';
import 'package:acadivo/features/compose/compose_notification.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/services/app_actions.dart';
import 'package:acadivo/features/timetable/timetable_editor.dart';
import 'package:acadivo/features/timetable/timetable_screen.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:acadivo/models/user.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

final _base = Platform.environment['ACADIVO_LIVE_API'] ?? '';
final _password = Platform.environment['ACADIVO_DEMO_PASSWORD'] ?? 'Acadivo@123';

final _sessions = <String, (ApiClient, AppUser)>{};

/// Signs in once per account and reuses the session (the API limits sign-ins per IP).
Future<(ApiClient, AppUser)> signIn(String id) async {
  final cached = _sessions[id];
  if (cached != null) return cached;
  final tokens = MemoryTokenStore();
  final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
  final auth = AuthController(api: api, tokens: tokens, store: MemoryStore());
  final o = await auth.login(id, _password);
  expect(o, isA<LoginSuccess>(), reason: 'login $id');
  return _sessions[id] = (api, (o as LoginSuccess).user);
}

/// Runs a write and fails with the server's message (and validation details) when it is refused.
Future<T> act<T>(String what, Future<T> Function() run) async {
  try {
    return await run();
  } on ApiException catch (e) {
    fail('$what → ${e.statusCode} ${e.code}: ${e.message} ${e.details ?? ''}');
  }
}

/// A tiny valid PNG / text file on disk, for upload tests.
Future<File> tempFile(String name, List<int> bytes) async {
  final f = File('${Directory.systemTemp.path}/acadivo_live_${DateTime.now().microsecondsSinceEpoch}_$name');
  await f.writeAsBytes(bytes);
  addTearDown(() => f.existsSync() ? f.deleteSync() : null);
  return f;
}

final _png = base64Decode(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==');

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
  writeFlows(skip);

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

// ───────────────────────────── write flows ─────────────────────────────────

const _student = 'STD-LHR001-0001';
const _parent = 'PRT-LHR001-0001';
const _teacher = 'TCH-LHR001-0001';
const _principal = 'PRN-LHR001-0001';
const _admin = 'ADM-LHR001-0001';

/// The teacher's class that the demo student sits in (with a subject to teach).
Future<ClassSection> _teacherClassOf(ApiClient teacherApi, String studentUserId) async {
  final classes = ClassSection.parseList((await get(teacherApi, ApiConstants.teacherClasses)).list(const ['classes']));
  for (final cs in classes) {
    final roster = (await get(teacherApi, ApiConstants.teacherClassStudents(cs.classId), query: {'sectionId': cs.sectionId, 'limit': 100})).list();
    if (roster.any((s) => jId(s) == studentUserId || jStr(s, ['userId', 'user.id']) == studentUserId)) return cs;
  }
  fail('teacher $_teacher does not teach the class of $_student');
}

/// A brand-new exam made by school staff for this run (so shared data cannot get in the way).
Future<Json> _freshExam(ApiClient staffApi, {required String classId, required String subjectId, required String name, String? term}) async {
  final today = DateTime.now();
  final r = await act('create exam', () => staffApi.post(ApiConstants.exams, body: {
        'name': name,
        'type': 'QUIZ',
        if (term != null) 'term': term,
        'classId': classId,
        'subjectId': subjectId,
        'startDate': fmtApiDate(today),
        'maxMarks': 50,
        'passingMarks': 20,
      }));
  final exam = asJson(jAny(r.data, ['exam']) ?? r.data);
  expect(jId(exam), isNotEmpty);
  return exam;
}

void writeFlows(String? skip) {
  final stamp = DateTime.now().millisecondsSinceEpoch.toString();

  test('write · teacher marks attendance and the student sees it', () async {
    final (tApi, _) = await signIn(_teacher);
    final (sApi, student) = await signIn(_student);
    final cs = await _teacherClassOf(tApi, student.id);
    final today = DateTime.now();
    final sheet = (await get(tApi, ApiConstants.attendanceClassSheet,
            query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'date': fmtApiDate(today)}))
        .map;
    final rows = jList(sheet, const ['students', 'records']);
    expect(rows, isNotEmpty);
    if (!jBool(sheet, ['editable'], true)) return; // weekend / holiday: the UI shows the sheet read-only
    final status = {for (final r in rows) jStr(r, ['studentId', 'userId', 'id']): 'PRESENT'};
    status[student.id] = 'LATE';
    final sent = await act('mark attendance', () => AppActions(api: tApi).markAttendance(
        classId: cs.classId, sectionId: cs.sectionId, date: today, statusByStudent: status));
    expect(sent, isTrue);
    final again = (await get(tApi, ApiConstants.attendanceClassSheet,
            query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'date': fmtApiDate(today)}))
        .map;
    expect(jBool(again, ['isMarked']), isTrue);
    final mine = jList(again, const ['students', 'records']).firstWhere((r) => jStr(r, ['studentId', 'userId', 'id']) == student.id);
    expect(jStr(mine, ['status']), 'LATE');
    await get(sApi, ApiConstants.studentAttendance);
  }, skip: skip);

  test('write · homework: teacher posts, student submits with a file, teacher grades', () async {
    final (tApi, _) = await signIn(_teacher);
    final (sApi, student) = await signIn(_student);
    final cs = await _teacherClassOf(tApi, student.id);
    expect(cs.subjects, isNotEmpty, reason: 'teacher class needs a subject');
    final title = 'Live test homework $stamp';
    final file = await tempFile('worksheet.png', _png);
    final teacherFile = await act('teacher upload', () => uploadAttachment(tApi, file.path, 'worksheet.png'));
    expect(jStr(teacherFile, ['url']), isNotEmpty);
    final hw = await act('create homework', () => AppActions(api: tApi).createHomework(
        classId: cs.classId, sectionId: cs.sectionId, subjectId: cs.subjects.first.id, title: title,
        description: 'Write five sentences about your school.', dueDay: DateTime.now().add(const Duration(days: 2)),
        maxMarks: 10, attachments: [teacherFile]));
    final hwId = jId(hw).isNotEmpty ? jId(hw) : jStr(hw, ['homework.id']);
    expect(hwId, isNotEmpty);

    // Student sees it in the list the app shows, with the teacher's attachment.
    final list = (await get(sApi, ApiConstants.studentHomework, query: {'status': 'all', 'page': 1, 'limit': 50})).list(const ['homework']);
    final seen = list.firstWhere((h) => jId(h) == hwId, orElse: () => fail('student does not see the new homework'));
    expect(jStr(seen, ['title']), title);
    expect(attachmentsOf(seen['attachments']), isNotEmpty);

    final answer = await tempFile('answer.png', _png);
    final att = await act('student upload', () => uploadAttachment(sApi, answer.path, 'answer.png'));
    expect(jStr(att, ['mimeType']), 'image/png');
    final sub = await act('submit homework', () => AppActions(api: sApi).submitHomework(hwId, text: 'My answer', attachments: [att]));
    expect(jStr(sub, ['status', 'submission.status']), isNotEmpty);

    // Teacher opens submissions and grades.
    final subs = (await get(tApi, ApiConstants.homeworkSubmissions(hwId), query: {'page': 1, 'limit': 100})).list(const ['submissions']);
    // Same reading as SubmissionsScreen: one row per student with a nested `submission`.
    final row = subs.firstWhere((x) => jStr(x, ['studentId']) == student.id, orElse: () => fail('student missing from the class list'));
    final mine = asJson(row['submission']);
    expect(jAny(mine, ['submittedAt']), isNotNull, reason: 'teacher sees the submission');
    expect(jStr(row, ['name']), isNotEmpty);
    expect(jStr(mine, ['submissionText']), 'My answer');
    expect(attachmentsOf(mine['attachments']), isNotEmpty);
    await act('grade', () => AppActions(api: tApi).gradeSubmission(jId(mine), marks: 9, feedback: 'Well done'));

    final after = (await get(sApi, ApiConstants.studentHomework, query: {'status': 'all', 'page': 1, 'limit': 50})).list(const ['homework']);
    final graded = asJson(jAny(after.firstWhere((h) => jId(h) == hwId), ['submission', 'mySubmission']));
    expect(jStr(graded, ['status']), 'GRADED');
    expect(jNum(graded, ['marks', 'marksObtained', 'obtainedMarks']), 9);
  }, skip: skip);

  test('write · teacher enters exam marks', () async {
    final (tApi, _) = await signIn(_teacher);
    final (pApi, _) = await signIn(_principal);
    final (_, student) = await signIn(_student);
    final cs = await _teacherClassOf(tApi, student.id);
    final subjectId = cs.subjects.first.id;
    // Its own fresh quiz with no term: published term results (shared data) can never lock it.
    final exam = await _freshExam(pApi, classId: cs.classId, subjectId: subjectId, name: 'Live test quiz $stamp');
    addTearDown(() => pApi.delete('${ApiConstants.exams}/${jId(exam)}').then((_) {}, onError: (_) {}));
    await act('save marks', () => AppActions(api: tApi).saveMarks(
        examId: jId(exam), subjectId: subjectId, sectionId: cs.sectionId,
        entries: [{'studentId': student.id, 'obtainedMarks': 17}]));
    final sheet = (await get(tApi, '${ApiConstants.exams}/${jId(exam)}/marks-sheet', query: {'sectionId': cs.sectionId, 'subjectId': subjectId})).data;
    final rows = jList(sheet, const ['students', 'rows', 'marks']);
    final mine = rows.firstWhere((r) => jStr(r, ['studentId', 'userId', 'id', 'student.userId']) == student.id, orElse: () => const {});
    expect(jNum(mine, ['obtainedMarks', 'marksObtained', 'mark.obtainedMarks']), 17, reason: 'marks sheet shows the saved mark: $mine');
  }, skip: skip);

  test('write · Q&A: student asks, teacher answers and shares with the class', () async {
    final (tApi, teacher) = await signIn(_teacher);
    final (sApi, _) = await signIn(_student);
    final teachers = (await get(sApi, ApiConstants.qaTeachers)).list(const ['teachers']);
    final t = teachers.firstWhere((x) => jId(x) == teacher.id, orElse: () => fail('student cannot pick $_teacher'));
    final subjects = jList(t['subjects']);
    final text = 'What is a noun? ($stamp)';
    expect(await act('ask', () => AppActions(api: sApi).askQuestion(
        teacherId: jId(t), subjectId: subjects.isEmpty ? null : jId(subjects.first), content: text)), isTrue);
    final open = (await get(tApi, ApiConstants.qaQuestions, query: {'status': 'OPEN'})).list(const ['questions']);
    final q = open.firstWhere((x) => jStr(x, ['content', 'question']) == text, orElse: () => fail('teacher does not see the question'));
    await act('answer', () => AppActions(api: tApi).answerQuestion(jId(q), 'A noun is a naming word.'));
    await act('share', () => AppActions(api: tApi).shareQuestion(jId(q), true));
    final feed = (await get(sApi, ApiConstants.qaClassFeed, query: {'page': 1, 'limit': 50})).list(const ['questions']);
    final shared = feed.firstWhere((x) => jId(x) == jId(q), orElse: () => fail('shared question is not in the class feed'));
    expect(jStr(shared, ['answer', 'answers.0.content', 'answers.0.answer']), contains('naming word'));
    await act('unshare', () => AppActions(api: tApi).shareQuestion(jId(q), false));
    // The parent follows the child's own questions (read-only), with the teacher's answer.
    final (pApi, _) = await signIn(_parent);
    final (_, student) = await signIn(_student);
    final mine = (await get(pApi, ApiConstants.qaQuestions, query: {'studentId': student.id, 'page': 1, 'limit': 50})).list(const ['questions']);
    final seen = mine.firstWhere((x) => jId(x) == jId(q), orElse: () => fail('parent does not see the child\'s question'));
    expect(jStr(seen, ['answer']), contains('naming word'));
  }, skip: skip);

  test('write · report: parent requests, teacher completes, parent downloads the PDF', () async {
    final (pApi, _) = await signIn(_parent);
    final (tApi, teacher) = await signIn(_teacher);
    final kids = jList((await get(pApi, ApiConstants.parentDashboard)).map['children']);
    final kid = jId(kids.first);
    final teachers = (await get(pApi, ApiConstants.parentChildTeachers(kid))).list(const ['teachers']);
    final t = teachers.firstWhere((x) => jId(x) == teacher.id, orElse: () => fail('parent cannot pick $_teacher'));
    // The seed (or an earlier run) may have left a pending request with this
    // teacher; the API then answers 409 and the app shows that message.
    String reqId;
    try {
      final req = await AppActions(api: pApi).requestReport(kid, teacherId: jId(t), note: 'Live test $stamp');
      reqId = jStr(req, ['id', 'request.id']);
    } on ApiException catch (e) {
      expect(e.statusCode, 409, reason: 'request report → ${e.message}');
      expect(e.message, isNotEmpty);
      final mineOpen = (await get(pApi, ApiConstants.parentChildReports(kid))).list(const ['requests', 'reports']);
      reqId = jId(mineOpen.firstWhere((r) => jStr(r, ['status']) == 'PENDING' && jStr(r, ['teacherId', 'teacher.id', 'teacher.userId']) == teacher.id));
    }
    expect(reqId, isNotEmpty);

    final pending = (await get(tApi, ApiConstants.reportRequests, query: {'status': 'PENDING'})).list(const ['requests']);
    expect(pending.any((r) => jId(r) == reqId), isTrue, reason: 'teacher sees the pending request');
    final prefill = (await get(tApi, ApiConstants.reportPrefill(reqId))).map;
    expect(prefill, isNotEmpty);
    await act('complete report', () => AppActions(api: tApi).completeReport(reqId, rating: 4, remarks: 'Anaya is doing well.', strengths: 'Reading'));

    final reports = (await get(pApi, ApiConstants.parentChildReports(kid))).list(const ['requests', 'reports']);
    final done = reports.firstWhere((r) => jId(r) == reqId, orElse: () => fail('parent does not see the report'));
    expect(jStr(done, ['status']), 'COMPLETED');
    final out = '${Directory.systemTemp.path}/acadivo_live_report_$stamp.pdf';
    await act('download pdf', () => pApi.download(ApiConstants.reportPdf(reqId), out));
    final bytes = File(out).readAsBytesSync();
    addTearDown(() => File(out).deleteSync());
    expect(String.fromCharCodes(bytes.take(5)), '%PDF-');
    expect(bytes.length, greaterThan(1000));

    // A second request is declined.
    final req2 = await act('request 2', () => AppActions(api: pApi).requestReport(kid, teacherId: jId(t), reportType: 'ATTENDANCE'));
    await act('reject', () => AppActions(api: tApi).rejectReport(jStr(req2, ['id', 'request.id']), 'Already sent this week'));
  }, skip: skip);

  test('write · chat: text + image attachment, unread count, mark read', () async {
    final (pApi, parent) = await signIn(_parent);
    final (tApi, teacher) = await signIn(_teacher);
    final contacts = (await get(pApi, ApiConstants.contacts, query: {'page': 1, 'limit': 100})).list(const ['contacts']);
    expect(contacts.any((c) => jId(c) == teacher.id), isTrue, reason: 'parent can message the child\'s teacher');
    final conv = await act('open conversation', () => AppActions(api: pApi).openConversation(teacher.id));
    expect(conv, isNotEmpty);
    final before = jInt((await get(tApi, ApiConstants.messagesUnread)).data, ['messages']);
    final m1 = ChatMessage.fromJson(await act('send text', () => AppActions(api: pApi).sendMessage(conv, text: 'Assalam o Alaikum $stamp')));
    expect(m1.id, isNotEmpty);
    expect(m1.senderId, parent.id);
    final img = await tempFile('photo.png', _png);
    final att = await act('chat upload', () => uploadAttachment(pApi, img.path, 'photo.png'));
    final m2 = ChatMessage.fromJson(await act('send image', () => AppActions(api: pApi).sendMessage(conv, attachment: att)));
    expect(m2.attachments, isNotEmpty);
    expect(m2.isImage, isTrue);

    expect(jInt((await get(tApi, ApiConstants.messagesUnread)).data, ['messages']), before + 2);
    final convs = (await get(tApi, ApiConstants.conversations, query: {'page': 1, 'limit': 20})).list(const ['conversations']);
    final c = convs.map((j) => Conversation.fromJson(j, teacher.id)).firstWhere((c) => c.id == conv);
    expect(c.userId, parent.id);
    expect(c.unread, greaterThanOrEqualTo(2));
    final msgs = (await get(tApi, ApiConstants.conversationMessages(conv), query: {'limit': 50})).list(const ['messages']).map(ChatMessage.fromJson).toList();
    expect(msgs.any((m) => m.id == m2.id && m.attachments.isNotEmpty), isTrue);
    await act('mark read', () => AppActions(api: tApi).markConversationRead(conv));
    expect(jInt((await get(tApi, ApiConstants.messagesUnread)).data, ['messages']), before);
    final seen = (await get(pApi, ApiConstants.conversationMessages(conv), query: {'limit': 50})).list(const ['messages']).map(ChatMessage.fromJson);
    expect(seen.firstWhere((m) => m.id == m1.id).state, MessageState.read);
  }, skip: skip);

  test('write · notifications: principal, administration and teacher, individual and collective', () async {
    final (sApi, student) = await signIn(_student);
    final (pApi, parent) = await signIn(_parent);
    final (tApi, _) = await signIn(_teacher);
    final cs = await _teacherClassOf(tApi, student.id);
    Future<int> unread(ApiClient a) async => jInt((await get(a, ApiConstants.notificationsUnread)).data, ['count']);
    var s0 = await unread(sApi);
    var p0 = await unread(pApi);

    for (final sender in [(_principal, UserRole.principal), (_admin, UserRole.admin)]) {
      final (api, _) = await signIn(sender.$1);
      // one person
      await act('${sender.$1} individual', () => AppActions(api: api).sendNotification(buildNotifyRequest(
          sender: sender.$2, title: 'Individual $stamp', message: 'Please visit the office.', urgent: false,
          audience: 'person', personId: student.id, personIsStudent: true)));
      expect(await unread(sApi), s0 + 1, reason: '${sender.$1} → one student');
      // all parents
      final n = await act('${sender.$1} collective', () => AppActions(api: api).sendNotification(buildNotifyRequest(
          sender: sender.$2, title: 'Collective $stamp', message: 'Parent meeting on Saturday.', urgent: true, audience: 'parents')));
      expect(n, isNotNull, reason: 'recipient count is shown in the toast');
      expect(n, greaterThan(1));
      expect(await unread(pApi), p0 + 1, reason: '${sender.$1} → all parents');
      expect(await unread(sApi), s0 + 1, reason: 'students did not get the parents-only notice');
      // one class, students + parents
      await act('${sender.$1} class', () => AppActions(api: api).sendNotification(buildNotifyRequest(
          sender: sender.$2, title: 'Class $stamp', message: 'Class trip.', urgent: false, audience: 'classGroup',
          classSection: cs, classWho: 'BOTH')));
      expect(await unread(sApi), s0 + 2);
      expect(await unread(pApi), p0 + 2);
      s0 += 2;
      p0 += 2;
    }

    // Teacher: whole class (students only), then one student + parents.
    await act('teacher class', () => AppActions(api: tApi).sendNotification(buildNotifyRequest(
        sender: UserRole.teacher, title: 'Teacher class $stamp', message: 'Bring your notebooks.', urgent: false,
        audience: 'classGroup', classSection: cs, classWho: 'STUDENTS')));
    expect(await unread(sApi), s0 + 1);
    expect(await unread(pApi), p0);
    await act('teacher individual', () => AppActions(api: tApi).sendNotification(buildNotifyRequest(
        sender: UserRole.teacher, title: 'Teacher one $stamp', message: 'Good work today.', urgent: false,
        audience: 'person', personId: student.id, personIsStudent: true, includeParents: true)));
    expect(await unread(sApi), s0 + 2);
    expect(await unread(pApi), p0 + 1);
    // Teacher → a parent directly.
    await act('teacher → parent', () => AppActions(api: tApi).sendNotification(buildNotifyRequest(
        sender: UserRole.teacher, title: 'Teacher parent $stamp', message: 'Please call me.', urgent: false,
        audience: 'person', personId: parent.id)));
    expect(await unread(pApi), p0 + 2);

    // The student reads one, then all.
    final list = (await get(sApi, ApiConstants.notifications, query: {'page': 1, 'limit': 20})).list();
    final first = list.firstWhere((n) => !jBool(n, ['isRead']));
    final before = await unread(sApi);
    await act('read one', () => AppActions(api: sApi).markNotificationRead(jId(first)));
    expect(await unread(sApi), before - 1);
    await act('read all', () => AppActions(api: sApi).markAllNotificationsRead());
    expect(await unread(sApi), 0);
  }, skip: skip);

  test('write · administration creates a teacher and a student (TCH / STD / PRT IDs)', () async {
    final (api, _) = await signIn(_admin);
    final phoneTail = stamp.substring(stamp.length - 7);
    final teacher = await act('create teacher', () => AppActions(api: api).createTeacher({
          'firstName': 'Live', 'lastName': 'Teacher', 'phone': '0301$phoneTail', 'gender': 'FEMALE',
          'qualifications': 'M.A. English', 'specialization': 'English',
        }));
    expect(teacher.uniqueId, matches(RegExp(r'^TCH-LHR001-\d{4}$')));

    final tree = flattenClassTree((await get(api, ApiConstants.adminClasses)).list()).where((c) => c.sectionId.isNotEmpty).toList();
    final st = await act('create student', () => AppActions(api: api).createStudent(
        firstName: 'Live', lastName: 'Student', classId: tree.first.classId, sectionId: tree.first.sectionId,
        gender: 'MALE', dateOfBirth: DateTime(2015, 3, 14), rollNumber: 'L$phoneTail',
        parentFirstName: 'Live Parent', parentPhone: '0302$phoneTail', relation: 'FATHER'));
    expect(st.uniqueId, matches(RegExp(r'^STD-LHR001-\d{4}$')));
    expect(st.parentUniqueId, st.uniqueId.replaceFirst(IdPrefixes.student, IdPrefixes.parent), reason: 'parent ID = student ID with PRT');
    // Both appear in the directory the app shows.
    final found = (await get(api, ApiConstants.adminStudents, query: {'page': 1, 'limit': 20, 'search': st.uniqueId})).list();
    expect(found.any((r) => jStr(r, ['uniqueId', 'user.uniqueId']) == st.uniqueId), isTrue);
  }, skip: skip);

  test('write · fees: administration receives a payment, the family sees it; reminders', () async {
    final (api, _) = await signIn(_admin);
    final (prApi, _) = await signIn(_principal);
    final (sApi, _) = await signIn(_student);
    final fees = (await get(sApi, ApiConstants.studentFees)).map;
    expect(fees.containsKey('summary'), isTrue);
    await get((await signIn(_parent)).$1, ApiConstants.parentChildFees((await signIn(_student)).$2.id));

    // Default tab of the fee screen: every record, newest first; then by status.
    expect((await get(api, ApiConstants.feeRecords, query: {'page': 1, 'limit': 20})).list(const ['records']), isNotEmpty);
    final records = (await get(api, ApiConstants.feeRecords, query: {'status': 'OVERDUE', 'page': 1, 'limit': 100})).list(const ['records']);
    expect(records, isNotEmpty, reason: 'seed has overdue fee records');
    // The record with the most left to pay: earlier runs (and other testers) pay records down.
    final rec = records.reduce((a, b) => (jNum(a, ['balance']) ?? 0) >= (jNum(b, ['balance']) ?? 0) ? a : b);
    final balance = jNum(rec, ['balance'])!;
    expect(balance, greaterThan(1), reason: 'an overdue record with something left to pay');
    final part = (balance / 2).floor().clamp(1, balance - 1);
    await act('receive payment', () => AppActions(api: api).receivePayment(jId(rec), {'amount': part, 'method': 'CASH', 'remarks': 'Live test'}));
    final after = (await get(api, ApiConstants.feeRecords, query: {'status': 'OVERDUE', 'page': 1, 'limit': 100})).list(const ['records']);
    final now = after.firstWhere((r) => jId(r) == jId(rec), orElse: () => fail('record vanished from the overdue list after a part payment'));
    expect(jNum(now, ['balance']), balance - part);
    expect(jNum(now, ['paidAmount']), greaterThanOrEqualTo(part));

    final defaulters = (await get(prApi, ApiConstants.feeDefaulters, query: {'page': 1, 'limit': 20})).list(const ['defaulters']);
    expect(defaulters, isNotEmpty);
    final sid = jStr(defaulters.first, ['studentId', 'student.userId', 'userId', 'id']);
    await act('principal remind', () => AppActions(api: prApi).remindDefaulter(sid, principal: true));
    await act('admin remind', () => AppActions(api: api).remindDefaulter(sid, principal: false));
    await act('remind all', () => AppActions(api: api).remindAllDefaulters());
  }, skip: skip);

  test('write · device token and notification sound preferences', () async {
    final (api, _) = await signIn(_parent);
    final token = 'live-test-token-$stamp-${'x' * 40}';
    await act('register token', () => AppActions(api: api).registerDeviceToken(token, 'android'));
    await act('register token again (idempotent)', () => AppActions(api: api).registerDeviceToken(token, 'android'));
    final sounds = {for (final c in NotificationCategories.all) c: true}..[NotificationCategories.fee] = false;
    await act('save preferences', () => AppActions(api: api).saveSoundPreferences(soundEnabled: true, categorySound: sounds));
    final prefs = (await get(api, ApiConstants.notificationPreferences)).data;
    final rows = jList(prefs, const ['categories', 'preferences']);
    final fee = rows.firstWhere((r) => jStr(r, ['category']) == NotificationCategories.fee);
    expect(jBool(fee, ['soundEnabled'], true), isFalse);
    expect(jBool(rows.firstWhere((r) => jStr(r, ['category']) == NotificationCategories.message), ['soundEnabled']), isTrue);
    await act('restore preferences', () => AppActions(api: api).saveSoundPreferences(
        soundEnabled: true, categorySound: {for (final c in NotificationCategories.all) c: true}));
    await act('remove token', () => AppActions(api: api).removeDeviceToken(token));
  }, skip: skip);

  test('write · notices: post, pin, delete', () async {
    final (api, _) = await signIn(_principal);
    final created = await act('create notice', () => AppActions(api: api).createAnnouncement({
          'title': 'Live notice $stamp', 'content': 'School will remain closed on Friday.', 'targetAudience': 'ALL', 'priority': 'NORMAL',
        }));
    final id = jStr(created, ['id', 'announcement.id']);
    expect(id, isNotEmpty);
    await act('pin', () => AppActions(api: api).pinAnnouncement(id, true));
    final (sApi, _) = await signIn(_student);
    final seen = (await get(sApi, ApiConstants.announcements, query: {'archived': 'false', 'page': 1, 'limit': 20})).list(const ['announcements']);
    expect(seen.any((n) => jId(n) == id && jBool(n, ['isPinned'])), isTrue);
    await act('delete', () => AppActions(api: api).deleteAnnouncement(id));
  }, skip: skip);

  test('write · administration edits the timetable; a clash is refused and explained', () async {
    final (api, _) = await signIn(_admin);
    final actions = AppActions(api: api);
    final tree = flattenClassTree((await get(api, ApiConstants.adminClasses)).list()).where((c) => c.sectionId.isNotEmpty).toList();
    final cs = tree.first;
    // The same three lookups the period form makes.
    final subjects = (await get(api, ApiConstants.adminSubjects)).list(const ['subjects']);
    final teachers = (await get(api, ApiConstants.adminTeachers, query: {'page': 1, 'limit': 100})).list(const ['teachers']);
    final assigned = (await get(api, ApiConstants.adminAssignments, query: {'classId': cs.classId, 'sectionId': cs.sectionId})).list(const ['assignments']);
    expect(subjects, isNotEmpty);
    expect(teachers, isNotEmpty);
    expect(assigned, isNotEmpty, reason: 'seed assigns teachers to every section');
    final a = assigned.first;
    final entry = {
      'classId': cs.classId, 'sectionId': cs.sectionId,
      'subjectId': jStr(a, ['subjectId', 'subject.id']), 'teacherId': jStr(a, ['teacherId', 'teacher.userId']),
      'dayOfWeek': 6, 'periodNumber': 9, 'startTime': '15:00', 'endTime': '15:40', 'roomNumber': 'LT-9',
    };
    // Clean up after an earlier run.
    Future<List<Json>> saturday() async => (groupTimetable((await get(api, ApiConstants.timetable,
            query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'limit': 100})).data)[6] ?? const []);
    for (final old in await saturday()) {
      await actions.deleteTimetableEntry(jId(old));
    }

    final created = await act('create period', () => actions.saveTimetableEntry(entry));
    final id = jStr(created, ['id', 'entry.id', 'schedule.id']);
    expect(id, isNotEmpty);
    expect((await saturday()).map(jId), contains(id));

    // Same slot again → 409 with a readable clash.
    try {
      await actions.saveTimetableEntry({...entry, 'periodNumber': 10});
      fail('a clashing period was accepted');
    } on ApiException catch (e) {
      expect(e.statusCode, 409);
      final clashes = timetableClashes(e);
      expect(clashes, isNotEmpty);
      expect(clashes.first.type, anyOf('SECTION_SLOT', 'TEACHER_BUSY', 'ROOM_BUSY'));
      expect(clashes.first.message, isNotEmpty);
      expect(translate('ur', clashes.first.headline), isNot(clashes.first.headline));
    }

    await act('edit period', () => actions.saveTimetableEntry({...entry, 'startTime': '15:10', 'endTime': '15:50'}, id: id));
    final edited = (await saturday()).firstWhere((p) => jId(p) == id);
    expect(jStr(edited, ['startTime']), '15:10');
    await act('delete period', () => actions.deleteTimetableEntry(id));
    expect((await saturday()).map(jId), isNot(contains(id)));
  }, skip: skip);

  test('write · principal: timetable with clash, fee setup, discounts, payment, results', () async {
    final (api, me) = await signIn(_principal);
    expect(me.role, UserRole.principal);
    final actions = AppActions(api: api);

    // Timetable: the same class picker and period form as administration.
    final tree = flattenClassTree((await get(api, ApiConstants.adminClasses)).list()).where((c) => c.sectionId.isNotEmpty).toList();
    expect(tree, isNotEmpty);
    final cs = tree.last;
    final subjects = (await get(api, ApiConstants.adminSubjects)).list(const ['subjects']);
    final teachers = (await get(api, ApiConstants.adminTeachers, query: {'page': 1, 'limit': 100})).list(const ['teachers']);
    final assigned = (await get(api, ApiConstants.adminAssignments, query: {'classId': cs.classId, 'sectionId': cs.sectionId})).list(const ['assignments']);
    expect(subjects, isNotEmpty);
    expect(teachers, isNotEmpty);
    expect(assigned, isNotEmpty);
    final a = assigned.first;
    final entry = {
      'classId': cs.classId, 'sectionId': cs.sectionId,
      'subjectId': jStr(a, ['subjectId', 'subject.id']), 'teacherId': jStr(a, ['teacherId', 'teacher.userId']),
      'dayOfWeek': 6, 'periodNumber': 11, 'startTime': '17:00', 'endTime': '17:40', 'roomNumber': 'PR-11',
    };
    Future<List<Json>> saturday() async => (groupTimetable((await get(api, ApiConstants.timetable,
            query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'limit': 100})).data)[6] ?? const []);
    for (final old in (await saturday()).where((p) => jInt(p, ['periodNumber']) >= 11)) {
      await actions.deleteTimetableEntry(jId(old));
    }
    final created = await act('principal adds period', () => actions.saveTimetableEntry(entry));
    final id = jStr(created, ['id', 'entry.id', 'schedule.id']);
    expect((await saturday()).map(jId), contains(id));
    try {
      await actions.saveTimetableEntry({...entry, 'periodNumber': 12});
      fail('a clashing period was accepted');
    } on ApiException catch (e) {
      expect(e.statusCode, 409);
      expect(timetableClashes(e), isNotEmpty);
    }
    await act('principal removes period', () => actions.deleteTimetableEntry(id));

    // Fee setup screens.
    expect((await get(api, ApiConstants.feeStructures)).list(const ['structures']), isNotEmpty, reason: 'seed has fee structures');
    await get(api, ApiConstants.feeSummary);
    await get(api, ApiConstants.feeDiscounts);

    // One student's discount, then stop it again.
    final students = (await get(api, ApiConstants.adminStudents, query: {'limit': 100, 'sortBy': 'name', 'sortOrder': 'asc'})).list(const ['students']);
    expect(students, isNotEmpty);
    final d = await act('principal adds discount', () => actions.addDiscount({
          'studentId': jId(students.last), 'type': 'PERCENTAGE', 'value': 5, 'category': 'MERIT',
          'reason': 'Live test $stamp', 'applyToOpenRecords': false,
        }));
    final did = jStr(d, ['id', 'discount.id']);
    expect(did, isNotEmpty);
    final listed = (await get(api, ApiConstants.feeDiscounts)).list(const ['discounts']);
    expect(listed.map(jId), contains(did));
    await act('stop discount', () => actions.setDiscountActive(did, false));

    // Sibling discount (idempotent on the server: families that already have one are skipped).
    final sib = await act('sibling discount', () => actions.addSiblingDiscount({'type': 'PERCENTAGE', 'value': 10, 'applyToOpenRecords': false}));
    expect(sib.containsKey('eligible'), isTrue);

    // Record a payment from the principal's fee collection screen.
    final open = (await get(api, ApiConstants.feeRecords, query: {'status': 'UNPAID', 'page': 1, 'limit': 20})).list(const ['records']);
    if (open.isNotEmpty) {
      final rec = open.first;
      final balance = jNum(rec, ['balance'])!;
      final pay = await act('principal receives payment',
          () => actions.receivePayment(jId(rec), {'amount': (balance / 4).floor().clamp(1, balance), 'method': 'CASH', 'remarks': 'Live test'}));
      expect(jStr(pay, ['receiptNumber', 'payment.receiptNumber']), isNotEmpty);
    }

    // Grading scheme + compile and publish results: on its own third-term quiz (fresh data), so seeded
    // or other people's published results do not matter. Hidden again and removed at the end.
    await get(api, ApiConstants.gradingSchemes);
    final (tApi, _) = await signIn(_teacher);
    final (_, student) = await signIn(_student);
    final tcs = await _teacherClassOf(tApi, student.id);
    final subjectId = tcs.subjects.first.id;
    final exam = await _freshExam(api, classId: tcs.classId, subjectId: subjectId, name: 'Live test term quiz $stamp', term: 'THIRD');
    final scope = (classId: tcs.classId, sectionId: tcs.sectionId, year: jStr(exam, ['academicYear']));
    expect(scope.year, isNotEmpty);
    Future<void> cleanUp({bool withExam = true}) async {
      try {
        await actions.publishResults(classId: scope.classId, sectionId: scope.sectionId, academicYear: scope.year, term: 'THIRD', publish: false);
      } catch (_) {}
      if (withExam) {
        try {
          await api.delete('${ApiConstants.exams}/${jId(exam)}');
        } catch (_) {}
      }
      final left = (await api.get(ApiConstants.results,
              query: {'classId': scope.classId, 'sectionId': scope.sectionId, 'term': 'THIRD', 'academicYear': scope.year, 'limit': 100}))
          .list(const ['results']);
      for (final r in left) {
        try {
          await api.delete('${ApiConstants.results}/${jId(r)}');
        } catch (_) {}
      }
    }

    await cleanUp(withExam: false); // a run that stopped half-way may have left this term published
    addTearDown(cleanUp);
    await act('teacher enters term marks', () => AppActions(api: tApi).saveMarks(
        examId: jId(exam), subjectId: subjectId, sectionId: tcs.sectionId, entries: [{'studentId': student.id, 'obtainedMarks': 41}]));
    final compiled = await act('compile results',
        () => actions.compileResults(classId: scope.classId, sectionId: scope.sectionId, academicYear: scope.year, term: 'THIRD'));
    expect(jInt(compiled, ['compiled']), greaterThan(0));
    await act('publish results',
        () => actions.publishResults(classId: scope.classId, sectionId: scope.sectionId, academicYear: scope.year, term: 'THIRD'));
    final published = (await get(api, ApiConstants.results,
            query: {'classId': scope.classId, 'sectionId': scope.sectionId, 'term': 'THIRD', 'academicYear': scope.year, 'limit': 100}))
        .list(const ['results']);
    final row = published.firstWhere((r) => jStr(r, ['studentId', 'student.userId']) == student.id, orElse: () => const {});
    expect(jBool(row, ['isPublished']), isTrue, reason: 'the compiled result is published: $row');
  }, skip: skip);

  test('write · super admin: plans, subscriptions, ad with picture, sub-admin permissions', () async {
    final (api, _) = await signIn('SA-0001');
    final actions = AppActions(api: api);
    expect(jBool((await get(api, ApiConstants.superMe)).data, ['isOwner']), isTrue);

    // Plans
    final plans = (await get(api, ApiConstants.superPlans, query: {'includeInactive': 'true'})).list(const ['plans']);
    expect(plans.map((p) => jStr(p, ['tier'])), containsAll(['FREE', 'BASIC', 'STANDARD', 'PREMIUM']));
    final basic = plans.firstWhere((p) => jStr(p, ['tier']) == 'BASIC');
    final price = (jNum(basic, ['priceMonthly']) ?? 0) + 1;
    await act('edit plan', () => actions.savePlan({
          'name': jStr(basic, ['name']), 'tier': 'BASIC', 'priceMonthly': price, 'priceYearly': jNum(basic, ['priceYearly']) ?? 0,
          'maxStudents': jInt(basic, ['maxStudents'], 100), 'maxTeachers': jInt(basic, ['maxTeachers'], 10),
          'smsQuotaMonthly': jInt(basic, ['smsQuotaMonthly']), 'features': ['Fee management', 'Results'], 'isActive': true,
        }, id: jId(basic)));
    final again = (await get(api, ApiConstants.superPlans)).list(const ['plans']).firstWhere((p) => jId(p) == jId(basic));
    expect(jNum(again, ['priceMonthly']), price);

    // Subscriptions: list, then renew one school on its own plan.
    final subs = (await get(api, ApiConstants.superSubscriptions, query: {'page': 1, 'limit': 20})).list(const ['subscriptions']);
    expect(subs, isNotEmpty);
    final sub = subs.first;
    expect(jStr(sub, ['tenant.name']), isNotEmpty);
    expect(jStr(sub, ['plan.name']), isNotEmpty);
    await act('assign plan', () => actions.assignSubscription(jStr(sub, ['tenantId', 'tenant.id']),
        planId: jStr(sub, ['planId', 'plan.id']),
        billingCycle: 'YEARLY',
        payment: {'method': 'BANK_TRANSFER', 'reference': 'LIVE-$stamp', 'amount': 1000},
        allowDuplicateReference: true));
    await get(api, ApiConstants.superSubscriptions, query: {'status': 'ACTIVE', 'page': 1, 'limit': 20});

    // Ad with an uploaded picture, published to parents in Lahore.
    final img = await tempFile('ad.png', _png);
    final pic = await act('ad image upload', () => uploadAttachment(api, img.path, 'ad.png', endpoint: ApiConstants.uploadImage));
    final imageUrl = absoluteUrl(jStr(pic, ['url']));
    expect(imageUrl, startsWith('http'));
    final ad = await act('create ad', () => actions.createAd(
        title: 'Live ad $stamp', description: 'Winter uniform sale', imageUrl: imageUrl, linkUrl: 'https://example.com/sale',
        ctaLabel: 'View', advertiserName: 'Live Test', startDate: DateTime.now().subtract(const Duration(days: 1)),
        endDate: DateTime.now().add(const Duration(days: 7)), role: RoleNames.parent, cities: const ['Lahore'], publish: true));
    final adId = jStr(ad, ['id', 'advertisement.id', 'ad.id']);
    expect(adId, isNotEmpty);
    final (pApi, _) = await signIn(_parent);
    final feed = (await get(pApi, ApiConstants.adFeed, query: {'page': 1, 'limit': 50})).list(const ['ads', 'advertisements']);
    final shown = feed.firstWhere((x) => jId(x) == adId, orElse: () => fail('the parent does not see the new ad on the Offers page'));
    expect(jStr(shown, ['imageUrl']), isNotEmpty);
    final (sApi, _) = await signIn(_student);
    final sFeed = (await get(sApi, ApiConstants.adFeed, query: {'page': 1, 'limit': 50})).list(const ['ads', 'advertisements']);
    expect(sFeed.any((x) => jId(x) == adId), isFalse, reason: 'ad targeted at parents only');
    await act('pause ad', () => actions.setAdStatus(adId, 'PAUSED'));
    await act('resume ad', () => actions.setAdStatus(adId, 'ACTIVE'));
    await act('archive ad', () => actions.setAdStatus(adId, 'ARCHIVED'));

    // Sub-admins: catalogue, create with one permission, change permissions, block.
    final catalog = (await get(api, ApiConstants.superPermissions)).list(const ['permissions']);
    final keys = catalog.map((p) => jStr(p, ['key'])).toSet();
    expect(keys, containsAll(['SCHOOLS_MANAGE', 'SUBSCRIPTIONS_MANAGE', 'ANALYTICS_VIEW', 'ANNOUNCEMENTS_SEND', 'ADS_MANAGE']),
        reason: 'permission keys the app filters its super-admin menu by');
    expect(jStr(catalog.first, ['labelUr']), isNotEmpty);
    final tail = stamp.substring(stamp.length - 7);
    final created = await act('create super admin', () => actions.createSuperAdmin(
        firstName: 'Live', lastName: 'Helper', email: 'live.$stamp@example.com', phone: '0303$tail',
        password: 'Helper@$tail', permissions: ['ADS_MANAGE']));
    final newId = jStr(created, ['uniqueId', 'user.uniqueId', 'admin.uniqueId']);
    expect(newId, startsWith('SA-'));
    final admins = (await get(api, ApiConstants.superAdmins)).list(const ['admins']);
    final row = admins.firstWhere((x) => jStr(x, ['uniqueId']) == newId);

    // The helper signs in and sees only what the permission allows.
    final tokens = MemoryTokenStore();
    final hApi = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
    final auth = AuthController(api: hApi, tokens: tokens, store: MemoryStore());
    final o = await auth.login(newId, 'Helper@$tail');
    // A password set by the owner is temporary (mustChangePassword): the helper chooses their own first.
    expect(o, isA<LoginNeedsPasswordSetup>());
    expect((o as LoginNeedsPasswordSetup).hasSetupToken, isTrue);
    expect(await auth.setPasswordWithSetupToken(uniqueId: newId, setupToken: o.setupToken, password: 'Own@${tail}x'), isTrue);
    final me = (await get(hApi, ApiConstants.superMe)).map;
    expect(jBool(me, ['isOwner']), isFalse);
    expect(jAt(me, 'permissions'), ['ADS_MANAGE']);
    await get(hApi, ApiConstants.superAds, query: {'page': 1, 'limit': 5});
    await expectLater(hApi.get(ApiConstants.superPlans), throwsA(isA<ApiException>().having((e) => e.statusCode, 'status', 403)));
    await expectLater(hApi.get(ApiConstants.superAdmins), throwsA(isA<ApiException>().having((e) => e.statusCode, 'status', 403)));

    await act('change permissions', () => actions.setSuperAdminPermissions(jId(row), ['ADS_MANAGE', 'SUBSCRIPTIONS_MANAGE']));
    await get(hApi, ApiConstants.superPlans);
    await act('block', () => actions.setSuperAdminActive(jId(row), false));
    await expectLater(hApi.get(ApiConstants.superAds), throwsA(isA<ApiException>()));
  }, skip: skip);

  // Needs the socket origin at compile time (see below). W5 review: a handshake refused for an
  // expired token used to leave realtime dead until the app restarted.
  test('realtime · a refused handshake (expired token) recovers with a fresh token', () async {
    final (tApi, _) = await signIn(_teacher);
    final good = tApi.tokens.accessToken!;
    final tokens = MemoryTokenStore(accessToken: 'expired.${good.substring(8)}', refreshToken: tApi.tokens.refreshToken);
    final rt = RealtimeService(tokens);
    var refreshed = 0;
    rt.freshToken = () async {
      refreshed++;
      await tokens.save(accessToken: good, refreshToken: tokens.refreshToken);
      return good;
    };
    addTearDown(rt.dispose);
    rt.connect();
    final end = DateTime.now().add(const Duration(seconds: 15));
    while (!rt.connected.value) {
      if (DateTime.now().isAfter(end)) fail('socket never reconnected after the refused handshake');
      await Future<void>.delayed(const Duration(milliseconds: 100));
    }
    expect(refreshed, greaterThanOrEqualTo(1));
  }, skip: skip ?? (ApiConstants.baseUrl == _base ? null : 'pass --dart-define=API_BASE_URL=\$ACADIVO_LIVE_API to test the socket'));

  // Needs the socket origin at compile time:
  //   flutter test --dart-define=API_BASE_URL=$ACADIVO_LIVE_API test/live_api_test.dart
  test('realtime · presence, typing, new message and read receipt over the real socket', () async {
    final (tApi, teacher) = await signIn(_teacher);
    final tRt = RealtimeService(tApi.tokens);
    RealtimeService? pRtOrNull;
    addTearDown(() {
      tRt.dispose();
      pRtOrNull?.dispose();
    });
    Future<void> until(bool Function() ok, String what) async {
      final end = DateTime.now().add(const Duration(seconds: 10));
      while (!ok()) {
        if (DateTime.now().isAfter(end)) fail('timed out waiting for: $what');
        await Future<void>.delayed(const Duration(milliseconds: 50));
      }
    }

    final got = <String, List<Json>>{};
    tRt.events.listen((e) => got.putIfAbsent('t:${e.name}', () => []).add(e.data));

    // The teacher opens the chat first. Shared demo accounts may be signed in elsewhere (other
    // testers), so pick a parent of the teacher's class who is offline right now.
    tRt.connect();
    await until(() => tRt.connected.value, 'teacher socket connects with the access token');
    final contacts = (await get(tApi, ApiConstants.contacts, query: {'role': 'PARENT', 'limit': 60})).list();
    expect(contacts, isNotEmpty, reason: 'the teacher has parents to talk to');
    (ApiClient, AppUser)? picked;
    var tried = 0;
    for (final c in contacts) {
      if (tried >= 4) break;
      final uid = jStr(c, ['uniqueId']);
      if (!uid.startsWith('PRT-')) continue;
      tRt.watchPresence(jId(c));
      await until(() => tRt.presence.value.containsKey(jId(c)), 'presence:subscribe answers with the current state');
      if (tRt.presence.value[jId(c)]!.online) {
        tRt.unwatchPresence(jId(c));
        continue;
      }
      tried++;
      // Accounts made by other tests have no password yet: try the next one.
      final tokens = MemoryTokenStore();
      final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
      LoginOutcome? o;
      try {
        o = await AuthController(api: api, tokens: tokens, store: MemoryStore()).login(uid, _password);
      } on ApiException {
        o = null;
      }
      if (o is LoginSuccess && !tRt.presence.value[o.user.id]!.online) {
        picked = (api, o.user);
        break;
      }
      tRt.unwatchPresence(jId(c));
    }
    if (picked == null) fail('no offline parent with the demo password among the teacher\'s contacts');
    final (pApi, parent) = picked;
    final conv = await act('open chat', () => AppActions(api: pApi).openConversation(teacher.id));
    final pRt = pRtOrNull = RealtimeService(pApi.tokens);
    pRt.events.listen((e) => got.putIfAbsent('p:${e.name}', () => []).add(e.data));
    expect(tRt.presence.value[parent.id]!.online, isFalse);

    // The parent comes online → live presence event.
    pRt.connect();
    await until(() => pRt.connected.value, 'parent socket connects');
    await until(() => tRt.presence.value[parent.id]!.online, 'presence event: parent online');

    // Typing indicator, with the payload the chat screen sends.
    pRt.sendTyping(teacher.id, true, conversationId: conv);
    await until(() => (got['t:${SocketEvents.typing}'] ?? const []).isNotEmpty, 'typing event');
    final typing = got['t:${SocketEvents.typing}']!.last;
    expect(jStr(typing, ['from', 'senderId', 'userId']), parent.id, reason: 'ChatScreen reads the sender from these keys');
    expect(jBool(typing, ['isTyping', 'typing']), isTrue);

    // A message sent through REST arrives on the other phone as message:new …
    final sent = ChatMessage.fromJson(await AppActions(api: pApi).sendMessage(conv, text: 'Realtime test $stamp'));
    await until(() => (got['t:${SocketEvents.messageNew}'] ?? const []).isNotEmpty, 'message:new');
    final raw = got['t:${SocketEvents.messageNew}']!.last;
    final incoming = ChatMessage.fromJson(asJson(raw['message'] ?? raw));
    expect(incoming.id, sent.id);
    expect(incoming.senderId, parent.id);
    expect(incoming.content, 'Realtime test $stamp');

    // … and "seen" comes back to the sender as message:read.
    await AppActions(api: tApi).markConversationRead(conv);
    await until(() => (got['p:${SocketEvents.messageRead}'] ?? const []).isNotEmpty, 'message:read');
    final read = got['p:${SocketEvents.messageRead}']!.last;
    final ids = jAny(read, ['messageIds']);
    expect(jStr(read, ['readerId', 'readBy', 'userId']), teacher.id);
    expect(ids is List ? ids.contains(sent.id) : jStr(read, ['messageId', 'id']) == sent.id || jStr(read, ['conversationId']) == conv, isTrue,
        reason: 'ChatScreen turns the tick blue from these fields: $read');

    // The parent leaves → last seen.
    pRt.disconnect();
    await until(() => !tRt.presence.value[parent.id]!.online, 'presence event: parent offline');
    expect(tRt.presence.value[parent.id]!.lastSeen, isNotNull);
  }, skip: skip ?? (ApiConstants.baseUrl == _base ? null : 'pass --dart-define=API_BASE_URL=\$ACADIVO_LIVE_API to test the socket'));

  test('report screens: every field label has an Urdu name', () async {
    final (pr, _) = await signIn(_principal);
    final (ad, _) = await signIn(_admin);
    final (sa, _) = await signIn('SA-0001');
    final latin = RegExp(r'[A-Za-z]{3,}');
    for (final (api, path) in [
      (pr, ApiConstants.principalAttendanceReport),
      (pr, ApiConstants.principalAcademicReport),
      (pr, ApiConstants.principalTeacherActivity),
      (ad, ApiConstants.adminAttendanceReport),
      (ad, ApiConstants.adminPerformanceReport),
      (ad, ApiConstants.adminTeacherActivity),
      (ad, ApiConstants.feeSummary),
      (sa, ApiConstants.superAnalytics),
    ]) {
      final labels = reportLabels((await get(api, path)).data);
      expect(labels, isNotEmpty, reason: path);
      final english = labels.where((l) => latin.hasMatch(translate('ur', l))).toList()..sort();
      expect(english, isEmpty, reason: '$path shows English field names in Urdu mode; add them to lib/l10n/ur_reports.dart');
    }
  }, skip: skip);

  test('write · offers feed, ad view and ad click', () async {
    final (api, _) = await signIn(_parent);
    final ads = (await get(api, ApiConstants.adFeed, query: {'page': 1, 'limit': 20})).list(const ['ads', 'advertisements']);
    expect(ads, isNotEmpty, reason: 'seed has an ad for Lahore parents');
    final ad = ads.first;
    expect(jStr(ad, ['title']), isNotEmpty);
    await act('ad view', () => AppActions(api: api).adViewed(jId(ad)));
    await act('ad click', () => AppActions(api: api).adClicked(jId(ad)));
    final (sa, _) = await signIn('SA-0001');
    final rows = (await get(sa, ApiConstants.superAds, query: {'page': 1, 'limit': 50})).list();
    final mine = rows.firstWhere((r) => jId(r) == jId(ad));
    expect(jInt(mine, ['clickCount', 'clicks', 'stats.clicks']), greaterThan(0));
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
