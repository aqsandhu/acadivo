// Review pictures of the class-life screens (attendance, homework, Q&A, reports,
// results, timetable, fees) rendered with the real fonts, without a phone:
//   ACADIVO_SCREENSHOTS=/some/folder ACADIVO_FIXTURES=/folder flutter test test/class_life_gallery_test.dart
// ACADIVO_FIXTURES holds teacher.json / student.json / parent.json: `{"<path>?<query>": <API answer>}`
// (made by a small script from a running API). ACADIVO_ONLY=<regex> limits the pictures.
// Skipped unless ACADIVO_SCREENSHOTS is set.
@Tags(['screenshots'])
library;

import 'dart:convert';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/attendance/attendance_view.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/fees/fees_screen.dart';
import 'package:acadivo/features/homework/homework_screens.dart';
import 'package:acadivo/features/qa/qa_screens.dart';
import 'package:acadivo/features/reports/report_screens.dart';
import 'package:acadivo/features/results/marks_entry.dart';
import 'package:acadivo/features/results/results_screen.dart';
import 'package:acadivo/features/timetable/timetable_screen.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

final _out = Platform.environment['ACADIVO_SCREENSHOTS'] ?? '';
final _fx = Platform.environment['ACADIVO_FIXTURES'] ?? '';
final _only = Platform.environment['ACADIVO_ONLY'] ?? '';
final _shot = GlobalKey();

/// Small-phone check: ACADIVO_WIDTH=320 and/or ACADIVO_TEXT_SCALE=1.3 render the same pictures
/// narrower / with larger text; any overflow then fails the test.
final _width = double.tryParse(Platform.environment['ACADIVO_WIDTH'] ?? '');
final _scale = double.tryParse(Platform.environment['ACADIVO_TEXT_SCALE'] ?? '');
void _smallPhone(WidgetTester tester, Size size) {
  tester.view.physicalSize = Size(_width ?? size.width, size.height) * 2;
  if (_scale != null) {
    tester.platformDispatcher.textScaleFactorTestValue = _scale!;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }
}

Future<void> _loadFonts() async {
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ?? File(Platform.resolvedExecutable).parent.parent.parent.parent.path;
  final dir = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String p) async => ByteData.view(Uint8List.fromList(await File(p).readAsBytes()).buffer);
  await (FontLoader('MaterialIcons')..addFont(read('$dir/MaterialIcons-Regular.otf'))).load();
  final lexend = FontLoader(AppTheme.headingFont);
  for (final w in [500, 600, 700]) {
    lexend.addFont(rootBundle.load('assets/fonts/Lexend-$w.ttf'));
  }
  await lexend.load();
  final figtree = FontLoader(AppTheme.bodyFont);
  for (final w in [400, 500, 600, 700]) {
    figtree.addFont(rootBundle.load('assets/fonts/Figtree-$w.ttf'));
  }
  await figtree.load();
  await (FontLoader(AppTheme.urduFont)..addFont(rootBundle.load('assets/fonts/NotoNastaliqUrdu.ttf'))).load();
}

class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({super.key, required this.child});
  final Widget child;
  @override
  ConsumerState<_SignedIn> createState() => _SignedInState();
}

class _SignedInState extends ConsumerState<_SignedIn> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).login('X', 'Secret123'));
  }

  @override
  Widget build(BuildContext context) => ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

Map<String, dynamic> _load(String role) {
  final f = File('$_fx/$role.json');
  return f.existsSync() ? jsonDecode(f.readAsStringSync()) as Map<String, dynamic> : <String, dynamic>{};
}

final _uuid = RegExp(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}');

/// Answers from the fixture file: exact "path?query", then the path, then the path with ids as `*`.
FakeAdapter _adapter(String role, {Map<String, Object?> extra = const {}}) {
  final fx = _load(role);
  return FakeAdapter((RequestOptions q) {
    if (q.path == ApiConstants.login) {
      return (200, ok({'user': fx['#user'] ?? userJson(role.toUpperCase()), 'tokens': {'accessToken': 'a', 'refreshToken': 'r'}}));
    }
    if (q.method != 'GET') return (200, ok(<String, dynamic>{}));
    if (extra.containsKey(q.path)) return (200, ok(extra[q.path]));
    final query = {...q.queryParameters}..removeWhere((k, v) => const ['page', 'limit', 'date', 'month', 'classId', 'sectionId'].contains(k) || v == null);
    final keys = query.keys.toList()..sort();
    final withQuery = keys.isEmpty ? q.path : '${q.path}?${keys.map((k) => '$k=${query[k]}').join('&')}';
    final hit = fx[withQuery] ?? fx[q.path] ?? fx[q.path.replaceAll(_uuid, '*')];
    return (200, hit ?? ok(<String, dynamic>{}));
  });
}

void main() {
  final skip = _out.isEmpty;

  setUpAll(() async {
    if (skip) return;
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFonts();
    Directory(_out).createSync(recursive: true);
  });

  Future<void> shoot(
    WidgetTester tester,
    String name,
    String role,
    Widget screen, {
    Size size = const Size(390, 844),
    Future<void> Function(WidgetTester t)? act,
    Map<String, Object?> extra = const {},
  }) async {
    for (final (lang, dark) in [('en', false), ('ur', false), ('en', true), ('ur', true)]) {
      final file = '$name-$lang-${dark ? 'dark' : 'light'}';
      if (_only.isNotEmpty && !RegExp(_only).hasMatch(file)) continue;
      debugDisableShadows = false;
      _smallPhone(tester, size);
      tester.view.devicePixelRatio = 2;
      tester.view.padding = const FakeViewPadding(top: 2 * 44, bottom: 2 * 20);
      await tester.pumpWidget(const SizedBox.shrink());
      await tester.pumpWidget(RepaintBoundary(
        key: _shot,
        child: testApp(_SignedIn(key: ValueKey(file), child: screen),
            adapter: _adapter(role, extra: extra), locale: Locale(lang), themeMode: dark ? ThemeMode.dark : ThemeMode.light),
      ));
      await tester.pumpAndSettle();
      if (act != null) {
        await act(tester);
        await tester.pumpAndSettle();
      }
      final boundary = _shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
      await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: 2);
        final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
        File('$_out/$file.png').writeAsBytesSync(bytes!.buffer.asUint8List());
      });
      debugDisableShadows = true;
    }
    tester.view.reset();
  }

  final ids = _fx.isEmpty || !File('$_fx/ids.json').existsSync() ? <String, dynamic>{} : jsonDecode(File('$_fx/ids.json').readAsStringSync()) as Map<String, dynamic>;
  final own = ClassSection.parseList([asJson(ids['own'])]);
  final cs = own.isEmpty ? const ClassSection(classId: 'c', sectionId: 's', className: 'Class 5', sectionName: 'A') : own.first;
  final sid = '${ids['sid'] ?? 'kid'}';
  Json first(String role, String key) {
    final l = jList(asJson(_load(role)[key])['data']);
    return l.isEmpty ? <String, dynamic>{} : l.first;
  }

  final screens = <String, (String, Widget Function(), Size, Future<void> Function(WidgetTester)?)>{
    'att-mark': ('teacher', () => const TeacherAttendanceScreen(), const Size(390, 844), null),
    'att-view': ('student', () => const AttendanceViewScreen(path: ApiConstants.studentAttendance), const Size(390, 844), null),
    'hw-student': ('student', () => const StudentHomeworkScreen(path: ApiConstants.studentHomework), const Size(390, 1100), null),
    'hw-detail': ('student', () => HomeworkDetailScreen(homework: first('student', '/student/homework?status=all')), const Size(390, 844), null),
    'hw-teacher': ('teacher', () => const TeacherHomeworkScreen(), const Size(390, 844), null),
    'hw-create': ('teacher', () => const CreateHomeworkScreen(), const Size(390, 844), null),
    'hw-subs': (
      'teacher',
      () => SubmissionsScreen(homeworkId: jStr(asJson(asJson(_load('teacher')['/homework/*/submissions#4'])['data']), ['homework.id']), title: 'Essay: My favourite season'),
      const Size(390, 844),
      null
    ),
    'qa-student': ('student', () => const StudentQaScreen(), const Size(390, 1100), null),
    'qa-ask': ('student', () => const AskQuestionScreen(), const Size(390, 844), null),
    'qa-teacher': ('teacher', () => const TeacherQaScreen(), const Size(390, 844), null),
    'rep-parent': ('parent', () => ChildReportsScreen(studentId: sid, childName: 'Anaya'), const Size(390, 844), null),
    'rep-request': ('parent', () => RequestReportScreen(studentId: sid, childName: 'Anaya'), const Size(390, 844), null),
    'rep-teacher': ('teacher', () => const TeacherReportsScreen(), const Size(390, 844), null),
    'rep-fill': ('teacher', () => FillReportScreen(request: first('teacher', '/report/requests?status=PENDING')), const Size(390, 1500), null),
    'res-list': (
      'student',
      () => const ResultsScreen(resultsPath: ApiConstants.studentResults, marksPath: ApiConstants.studentMarks),
      const Size(390, 844),
      null
    ),
    'res-detail': (
      'student',
      () => ResultDetailScreen(path: '${ApiConstants.studentResults}/${jId(first('student', '/student/results'))}', summary: first('student', '/student/results')),
      const Size(390, 1100),
      null
    ),
    'marks-entry': ('teacher', () => MarksEntryScreen(classSection: cs), const Size(390, 844), null),
    'tt-student': ('student', () => const TimetableScreen(path: ApiConstants.studentTimetable), const Size(390, 844), null),
    'tt-teacher': ('teacher', () => const TimetableScreen(path: ApiConstants.teacherTimetable, showTeacher: false), const Size(390, 844), null),
    'fees': ('student', () => const FeesScreen(path: ApiConstants.studentFees), const Size(390, 1100), null),
  };

  for (final e in screens.entries) {
    testWidgets('picture ${e.key}', (t) => shoot(t, e.key, e.value.$1, e.value.$2(), size: e.value.$3, act: e.value.$4), skip: skip);
  }

  testWidgets('picture tt-now (a Monday at 10:45)', (t) async {
    final data = {...asJson(asJson(_load('student')[ApiConstants.studentTimetable])['data']), 'today': 1};
    TimetableScreen.clock = () => DateTime(2026, 12, 21, 10, 45);
    addTearDown(() => TimetableScreen.clock = DateTime.now);
    await shoot(t, 'tt-now', 'student', const TimetableScreen(path: ApiConstants.studentTimetable), extra: {ApiConstants.studentTimetable: data});
  }, skip: skip);

  testWidgets('picture res-marks tab', (t) async {
    await shoot(t, 'res-marks', 'student', const ResultsScreen(resultsPath: ApiConstants.studentResults, marksPath: ApiConstants.studentMarks),
        act: (t) async {
      await t.tap(find.byType(Tab).last);
    });
  }, skip: skip);
}
