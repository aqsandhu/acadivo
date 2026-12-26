// FIX-MOBILE (2026-12-23): attendance "not saved yet", offline banner for screen readers,
// ended Student AI plans, school setup screens (classes, subjects, settings) for principal and
// administration, and small phones (360×640) without overflow.
import 'package:acadivo/app.dart';
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/providers.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/features/canteen/canteen_screens.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/qa/qa_screens.dart';
import 'package:acadivo/features/school/school_setup.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/superadmin/manual_billing_screens.dart';
import 'package:acadivo/features/transport/transport_screens.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:acadivo/models/user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({required this.child});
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

typedef _Route = (int, Object?) Function(RequestOptions r);

FakeAdapter _adapter(String role, Map<String, _Route> routes) => FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
      final h = routes['${r.method} ${r.path}'];
      if (h != null) return h(r);
      return (200, ok(<String, dynamic>{}));
    });

/// Scrolls the screen's list until [f] is built and visible.
Future<void> _reach(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(f, 200, scrollable: find.byType(Scrollable).first);
  await tester.pumpAndSettle();
}

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
  await tester.pumpAndSettle();
}

/// An old small phone: 360×640 logical pixels.
Future<void> _small(WidgetTester tester) async {
  tester.view.physicalSize = const Size(720, 1280);
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

/// Opens [child] in a pushed route (so the back button and PopScope work like in the app).
class _Host extends StatelessWidget {
  const _Host(this.child);
  final Widget child;
  @override
  Widget build(BuildContext context) => Scaffold(
        body: Center(
          child: FilledButton(
            key: const Key('open'),
            onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => child)),
            child: const Text('open'),
          ),
        ),
      );
}

final _sheet = {
  'isMarked': false,
  'editable': true,
  'students': [
    {'studentId': 's1', 'name': 'Ali Raza', 'rollNumber': '1'},
    {'studentId': 's2', 'name': 'Sara Khan', 'rollNumber': '2'},
  ],
};

const _classTree = [
  {
    'id': 'c1',
    'name': 'Class 5',
    'grade': '5',
    'academicYear': '2026-2027',
    'studentCount': 30,
    'sections': [
      {
        'id': 'sec1',
        'name': 'A',
        'studentCount': 15,
        'classTeacher': {'id': 't1', 'uniqueId': 'TCH-LHR001-0001', 'fullName': 'Sadia Malik'},
      },
    ],
  },
];

void main() {
  group('attendance', () {
    testWidgets('an unmarked day starts all Present, says it is not saved yet, and asks before leaving', (tester) async {
      final adapter = _adapter('TEACHER', {
        'GET ${ApiConstants.attendanceClassSheet}': (_) => (200, ok(_sheet)),
        'POST ${ApiConstants.attendanceMark}': (_) => (200, ok({'saved': 2})),
      });
      const cs = ClassSection(classId: 'c1', sectionId: 'sec1', className: 'Class 5', sectionName: 'A');
      await tester.pumpWidget(testApp(const _SignedIn(child: _Host(MarkAttendanceScreen(classSection: cs))), adapter: adapter));
      await _settle(tester);
      await tester.tap(find.byKey(const Key('open')));
      await _settle(tester);

      // Everyone Present, the save button is live, and the "not saved yet" note is there.
      expect(find.byKey(const Key('attendance-unsaved')), findsOneWidget);
      expect(find.textContaining('Not saved yet'), findsOneWidget);
      expect(tester.widget<FilledButton>(find.descendant(of: find.byKey(const Key('attendance-save')), matching: find.byType(FilledButton))).onPressed,
          isNotNull);

      // Back without saving → asked first; Cancel keeps the sheet.
      await tester.pageBack();
      await _settle(tester);
      expect(find.text('Leave without saving?'), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await _settle(tester);
      expect(find.byType(MarkAttendanceScreen), findsOneWidget);

      // Save → the note goes and the screen closes.
      await tester.tap(find.byKey(const Key('attendance-save')));
      await _settle(tester);
      expect(adapter.to(ApiConstants.attendanceMark), hasLength(1));
      // It says what was saved; "Done" closes the screen.
      expect(find.text('Attendance saved'), findsOneWidget);
      await tester.tap(find.byKey(const Key('success-done')));
      await _settle(tester);
      expect(find.byType(MarkAttendanceScreen), findsNothing);
    });

    testWidgets('an already saved day shows no note until something changes (Urdu)', (tester) async {
      final adapter = _adapter('TEACHER', {
        'GET ${ApiConstants.attendanceClassSheet}': (_) => (
              200,
              ok({
                ..._sheet,
                'isMarked': true,
                'students': [
                  {'studentId': 's1', 'name': 'Ali Raza', 'status': 'PRESENT'},
                  {'studentId': 's2', 'name': 'Sara Khan', 'status': 'ABSENT'},
                ],
              })
            ),
      });
      const cs = ClassSection(classId: 'c1', sectionId: 'sec1', className: 'Class 5', sectionName: 'A');
      await tester.pumpWidget(testApp(const _SignedIn(child: MarkAttendanceScreen(classSection: cs)), adapter: adapter, locale: const Locale('ur')));
      await _settle(tester);
      expect(find.byKey(const Key('attendance-unsaved')), findsNothing);
      await tester.tap(find.byKey(const Key('att-LATE')).first);
      await _settle(tester);
      expect(find.text('تبدیلیاں ابھی محفوظ نہیں ہوئیں'), findsOneWidget);
    });
  });

  testWidgets('offline banner is a live region that screen readers announce', (tester) async {
    final handle = tester.ensureSemantics();
    final adapter = _adapter('PARENT', {});
    await tester.pumpWidget(testApp(const Scaffold(body: Text('home')), adapter: adapter, online: false, builder: (c, child) => OfflineBanner(child: child!)));
    await _settle(tester);
    final banner = find.bySemanticsLabel('No internet. Showing saved data.');
    expect(banner, findsOneWidget);
    final node = tester.getSemantics(banner);
    expect(node.hasFlag(SemanticsFlag.isLiveRegion), isTrue);
    handle.dispose();
  });

  testWidgets('super admin: an ended Student AI plan never shows "0 of 20 today"', (tester) async {
    final adapter = _adapter('SUPER_ADMIN', {
      'GET ${ApiConstants.superStudentAi}': (_) => (
            200,
            ok([
              {
                'id': 'a1',
                'active': true,
                'status': 'ACTIVE',
                'usedToday': 4,
                'dailyLimit': 20,
                'periodStart': '2026-12-01T00:00:00.000Z',
                'periodEnd': '2027-01-01T00:00:00.000Z',
                'student': {'firstName': 'Ali', 'lastName': 'Raza', 'uniqueId': 'STD-LHR001-0001'},
              },
              {
                'id': 'a2',
                'active': false,
                'status': 'ACTIVE',
                'usedToday': 0,
                'dailyLimit': 20,
                'periodStart': '2026-10-01T00:00:00.000Z',
                'periodEnd': '2026-11-01T00:00:00.000Z',
                'student': {'firstName': 'Sara', 'lastName': 'Khan', 'uniqueId': 'STD-LHR001-0002'},
              },
            ], meta: {'page': 1, 'limit': 20, 'total': 2, 'totalPages': 1})
          ),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: StudentAiPlansScreen()), adapter: adapter));
    await _settle(tester);
    expect(find.textContaining('4 of 20 today'), findsOneWidget);
    expect(find.textContaining('0 of 20 today'), findsNothing);
    expect(find.textContaining('Plan ended'), findsOneWidget);
  });

  group('school setup (principal + administration)', () {
    test('principal and administration both get classes, subjects and settings', () {
      for (final role in ['PRINCIPAL', 'ADMIN']) {
        final ids = featuresFor(AppUser.fromJson(userJson(role))).map((f) => f.id).toList();
        expect(ids, containsAll(['classes', 'subjects', 'settings', 'attendance', 'timetable']), reason: role);
      }
      for (final role in ['TEACHER', 'STUDENT', 'PARENT']) {
        final ids = featuresFor(AppUser.fromJson(userJson(role)), child: const {'id': 'c1', 'firstName': 'Ali'}).map((f) => f.id).toList();
        expect(ids, isNot(contains('settings')), reason: role);
      }
    });

    testWidgets('classes: sections with class teacher, add a section', (tester) async {
      final adapter = _adapter('PRINCIPAL', {
        'GET ${ApiConstants.adminClasses}': (_) => (200, ok(_classTree)),
        'POST ${ApiConstants.adminClasses}/c1/sections': (_) => (201, ok({'id': 'sec2', 'name': 'B'})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: ClassesScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.text('Class 5'), findsOneWidget);
      expect(find.textContaining('Sadia Malik'), findsOneWidget);
      // "Add section" is a visible button under the class's sections.
      await tester.tap(find.byKey(const Key('add-section-c1')));
      await _settle(tester);
      await tester.enterText(find.byType(TextFormField).first, 'B');
      await tester.tap(find.text('Save'));
      await _settle(tester);
      expect(adapter.to('${ApiConstants.adminClasses}/c1/sections').single.data, {'name': 'B'});
    });

    testWidgets('settings: loads the school values and saves them with the school days', (tester) async {
      final adapter = _adapter('ADMIN', {
        'GET ${ApiConstants.adminSettings}': (_) => (
              200,
              ok({
                'academic_year': {'value': '2026-2027'},
                'school_start_time': {'value': '07:45'},
                'school_days': {'value': 'MON,TUE,WED,THU,FRI,SAT'},
                'custom_key': {'value': 'kept'},
              })
            ),
        'PUT ${ApiConstants.adminSettings}': (r) => (200, ok(r.data)),
      });
      tester.view.physicalSize = const Size(1080, 4200);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter));
      await _settle(tester);
      await _reach(tester, find.byKey(const Key('setting-school_start_time')));
      expect(find.text('07:45'), findsOneWidget);
      await _reach(tester, find.byKey(const Key('setting-late_after_minutes')));
      await tester.enterText(find.byKey(const Key('setting-late_after_minutes')), '15');
      await _reach(tester, find.text('Saturday'));
      await tester.tap(find.text('Saturday'));
      await tester.pump();
      await _reach(tester, find.byKey(const Key('settings-save')));
      await tester.tap(find.byKey(const Key('settings-save')));
      await _settle(tester);
      final sent = (adapter.to(ApiConstants.adminSettings).where((r) => r.method == 'PUT').single.data as Map)['settings'] as Map;
      expect(sent['late_after_minutes'], '15');
      expect(sent['school_start_time'], '07:45');
      expect(sent['school_days'], 'MON,TUE,WED,THU,FRI');
      expect(sent['custom_key'], 'kept');
    });

    testWidgets('settings: a wrong value is explained and nothing is sent', (tester) async {
      final adapter = _adapter('ADMIN', {'GET ${ApiConstants.adminSettings}': (_) => (200, ok(<String, dynamic>{}))});
      tester.view.physicalSize = const Size(1080, 4200);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter));
      await _settle(tester);
      await _reach(tester, find.byKey(const Key('setting-fee_due_day')));
      await tester.enterText(find.byKey(const Key('setting-fee_due_day')), '40');
      await _reach(tester, find.byKey(const Key('settings-save')));
      await tester.tap(find.byKey(const Key('settings-save')));
      await _settle(tester);
      await _reach(tester, find.text('Between 1 and 28'));
      expect(find.text('Between 1 and 28'), findsOneWidget);
      expect(adapter.to(ApiConstants.adminSettings).where((r) => r.method == 'PUT'), isEmpty);
    });

    testWidgets('settings: school profile (shown on receipts and PDFs) is edited and saved', (tester) async {
      final adapter = _adapter('PRINCIPAL', {
        'GET ${ApiConstants.adminSettings}': (_) => (200, ok(<String, dynamic>{})),
        'GET ${ApiConstants.adminProfile}': (_) => (
              200,
              ok({'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'city': 'Lahore', 'address': 'Model Town', 'phone': '042-35761234', 'logo': null})
            ),
        'PUT ${ApiConstants.adminProfile}': (r) => (200, ok({'name': 'Allama Iqbal Public School', ...(r.data as Map)})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.byKey(const Key('school-profile')), findsOneWidget);
      expect(find.text('Allama Iqbal Public School'), findsOneWidget);
      expect(find.text('Upload logo'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('school-phone')), 'abc');
      await _reach(tester, find.byKey(const Key('school-profile-save')));
      await tester.tap(find.byKey(const Key('school-profile-save')));
      await _settle(tester);
      expect(adapter.to(ApiConstants.adminProfile).where((r) => r.method == 'PUT'), isEmpty, reason: 'a wrong phone is refused in the form');
      await _reach(tester, find.byKey(const Key('school-phone')));
      await tester.enterText(find.byKey(const Key('school-phone')), '042-111222333');
      await _reach(tester, find.byKey(const Key('school-profile-save')));
      await tester.tap(find.byKey(const Key('school-profile-save')));
      await _settle(tester);
      final body = adapter.to(ApiConstants.adminProfile).where((r) => r.method == 'PUT').single.data as Map;
      expect(body['phone'], '042-111222333');
      expect(body['address'], 'Model Town');
      expect(body['logo'], isNull);
    });

    testWidgets('settings: no profile card when the server has no profile yet', (tester) async {
      final adapter = _adapter('ADMIN', {
        'GET ${ApiConstants.adminSettings}': (_) => (200, ok(<String, dynamic>{})),
        'GET ${ApiConstants.adminProfile}': (_) => (404, err('Endpoint not found', code: 'ENDPOINT_NOT_FOUND')),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.byKey(const Key('school-profile')), findsNothing);
      expect(find.byKey(const Key('setting-academic_year')), findsOneWidget);
    });

    testWidgets('subjects: assign a teacher to a class section', (tester) async {
      final adapter = _adapter('ADMIN', {
        'GET ${ApiConstants.adminSubjects}': (_) => (200, ok([
              {'id': 'sub1', 'name': 'English', 'code': 'ENG'}
            ])),
        'GET ${ApiConstants.adminAssignments}': (_) => (200, ok([])),
        'GET ${ApiConstants.adminTeachers}': (_) => (200, ok([
              {'id': 't1', 'uniqueId': 'TCH-LHR001-0001', 'firstName': 'Sadia', 'lastName': 'Malik'}
            ])),
        'GET ${ApiConstants.adminClasses}': (_) => (200, ok(_classTree)),
        'POST ${ApiConstants.adminAssignments}': (_) => (201, ok({'id': 'as1'})),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: SubjectsScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.text('English'), findsOneWidget);
      await tester.tap(find.text('Who teaches what'));
      await _settle(tester);
      expect(find.text('No teacher has been given a subject yet'), findsOneWidget);
      await tester.tap(find.byKey(const Key('subjects-fab')));
      await _settle(tester);
      // The only teacher and the only subject are chosen already; the class is a chip.
      expect(findPlain('Sadia Malik · TCH-LHR001-0001'), findsOneWidget);
      await tester.tap(find.text('Class 5 - A'));
      await _settle(tester);
      await tester.tap(find.text('Assign').last);
      await _settle(tester);
      expect(adapter.to(ApiConstants.adminAssignments).where((r) => r.method == 'POST').single.data,
          {'teacherId': 't1', 'subjectId': 'sub1', 'classId': 'c1', 'sectionId': 'sec1'});
    });
  });

  testWidgets("parent: the child's own questions with the teacher's answers", (tester) async {
    final adapter = _adapter('PARENT', {
      'GET ${ApiConstants.qaQuestions}': (r) => (
            200,
            ok([
              {
                'id': 'q1',
                'content': 'What is a noun?',
                'status': 'ANSWERED',
                'answer': 'A noun is a naming word.',
                'studentId': r.queryParameters['studentId'],
                'subject': {'name': 'English'},
                'teacher': {'firstName': 'Sadia', 'lastName': 'Malik'},
                'createdAt': '2026-12-20T05:00:00.000Z',
              }
            ], meta: {'page': 1, 'limit': 20, 'total': 1, 'totalPages': 1})
          ),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: ChildClassQaScreen(studentId: 'kid-1')), adapter: adapter));
    await _settle(tester);
    expect(find.text("Child's questions"), findsOneWidget);
    expect(find.text('What is a noun?'), findsOneWidget);
    expect(find.textContaining('naming word'), findsOneWidget);
    expect(adapter.to(ApiConstants.qaQuestions).first.queryParameters['studentId'], 'kid-1');
    expect(find.byKey(const Key('qa-ask')), findsNothing, reason: 'parents only read');
  });

  group('small phone 360×640, Urdu', () {
    testWidgets('canteen order bar fits', (tester) async {
      await _small(tester);
      final adapter = _adapter('PARENT', {
        'GET ${ApiConstants.canteenWallet('c1')}': (_) => (200, ok({'balance': 1500, 'dailyLimit': 400})),
        'GET ${ApiConstants.canteenMenu}': (_) => (
              200,
              ok({
                'orderingOpen': true,
                'cutoff': '09:30',
                'items': [
                  for (var i = 0; i < 8; i++) {'id': 'i$i', 'nameEn': 'Dish $i', 'nameUr': 'کھانا $i', 'price': 1250},
                ],
              })
            ),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: CanteenFamilyScreen(studentId: 'c1', childName: 'Ali')), adapter: adapter, locale: const Locale('ur')));
      await _settle(tester);
      await tester.tap(find.byTooltip('شامل کریں').first);
      await tester.tap(find.byTooltip('شامل کریں').first);
      await _settle(tester);
      expect(find.byKey(const Key('canteen-order-bar')), findsOneWidget);
      expect(find.text('آرڈر کریں'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('driver trip header fits', (tester) async {
      await _small(tester);
      final adapter = _adapter('DRIVER', {
        'GET ${ApiConstants.transportDriverHome}': (_) => (
              200,
              ok({
                'vehicles': [
                  {
                    'id': 'v1',
                    'plateNumber': 'LEA 1234',
                    'name': 'Van 1',
                    'routes': [
                      {'id': 'r1', 'name': 'Model Town route', 'stops': [], 'students': []}
                    ],
                  }
                ],
                'activeTrip': {
                  'id': 't1',
                  'type': 'DROPOFF',
                  'status': 'ACTIVE',
                  'startedAt': '2026-12-22T09:00:00.000Z',
                  'vehicle': {'plateNumber': 'LEA 1234'},
                  'route': {'name': 'Model Town route with a long name'},
                  'stops': [],
                  'riders': [
                    for (var i = 0; i < 12; i++) {'studentId': 's$i', 'name': 'Student $i', 'status': i < 5 ? 'BOARDED' : 'WAITING'},
                  ],
                },
              })
            ),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: Scaffold(body: DriverTripView())), adapter: adapter, locale: const Locale('ur')));
      await _settle(tester);
      expect(find.text('5 / 12'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    for (final screen in ['classes', 'settings']) {
      testWidgets('$screen screen fits', (tester) async {
        await _small(tester);
        final adapter = _adapter('PRINCIPAL', {
          'GET ${ApiConstants.adminClasses}': (_) => (200, ok(_classTree)),
          'GET ${ApiConstants.adminSettings}': (_) => (200, ok(<String, dynamic>{})),
        });
        await tester.pumpWidget(testApp(_SignedIn(child: screen == 'classes' ? const ClassesScreen() : const SchoolSettingsScreen()),
            adapter: adapter, locale: const Locale('ur')));
        await _settle(tester);
        expect(find.text(screen == 'classes' ? 'کلاسیں اور سیکشن' : 'ادارے کی ترتیبات'), findsOneWidget);
        expect(tester.takeException(), isNull);
      });
    }
  });

  test('Urdu text with a Latin code is never lower-cased as if it were a status code', () {
    expect(statusLabel('کمرہ R-3'), 'کمرہ R-3');
    expect(statusLabel('HALF_DAY'), 'Half day');
    expect(statusLabel('Room R-3'), 'Room R-3');
    expect(ltrIsolate('L261224-0001'), '\u2066L261224-0001\u2069');
  });

  test('onlineProvider exists for the banner', () {
    final c = ProviderContainer(overrides: [onlineProvider.overrideWith((ref) => OnlineNotifier(listen: false)..set(false))]);
    addTearDown(c.dispose);
    expect(c.read(onlineProvider), isFalse);
  });
}
