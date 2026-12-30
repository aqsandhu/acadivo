// Dated holidays (Eid, 23 March, winter break): the rest-day rule carries the holiday's name,
// every role's screen says it, and principal / administration manage holidays in School settings.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/school_day.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/school/school_holidays.dart';
import 'package:acadivo/features/school/school_setup.dart';
import 'package:acadivo/features/shell/dashboards.dart';
import 'package:acadivo/features/shell/needs.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:acadivo/models/user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/intl.dart';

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

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
  await tester.pumpAndSettle();
}

Future<void> _reach(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(f, 200, scrollable: find.byType(Scrollable).first);
  await tester.pumpAndSettle();
}

String _day(int offset) => DateFormat('yyyy-MM-dd').format(DateTime.parse(pakistanToday()).add(Duration(days: offset)));

void main() {
  // Wednesday 10 March 2027, 09:00 in Pakistan: the first day of Eid.
  final eidMorning = DateTime.utc(2027, 3, 10, 4);
  final eid = {
    'schoolDay': {
      'date': '2027-03-10',
      'dayOfWeek': 3,
      'isSchoolDay': false,
      'holidayName': 'Eid-ul-Fitr',
      'workingDays': ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      'nextSchoolDay': '2027-03-15',
    },
  };

  group('rest-day rule with dated holidays', () {
    test('carries the holiday name and the day school is back', () {
      final r = restDayToday(eid, now: eidMorning)!;
      expect(r.holidayName, 'Eid-ul-Fitr');
      expect(r.nextSchoolDay, DateTime.parse('2027-03-15'));
      expect(r.title.$1, 'No school today: {name}');
      expect(r.title.$2, {'name': 'Eid-ul-Fitr'});
      expect(r.registerTitle.$1, 'Today is a holiday: {name}');
      expect(r.registerTitle.$2, {'name': 'Eid-ul-Fitr'});
      // Read the next day (cached answer): not a holiday any more.
      expect(restDayToday(eid, now: DateTime.utc(2027, 3, 11, 4)), isNull);
    });

    test('a plain weekly rest day, an empty name and an older API keep the plain words', () {
      for (final name in [null, '', '  ', 7]) {
        final r = restDayToday({'schoolDay': {...eid['schoolDay']!, 'holidayName': name}}, now: eidMorning)!;
        expect(r.holidayName, isNull);
        expect(r.title.$1, 'No school today');
        expect(r.registerTitle.$1, 'Today is a holiday');
      }
    });

    test('nobody is asked for attendance on a holiday', () {
      final teacher = {
        ...eid,
        'today': {
          'classes': [
            {'classId': 'c1', 'sectionId': 's1', 'attendanceMarked': false},
          ],
        },
      };
      expect(needsFor(UserRole.teacher, teacher, now: eidMorning).where((n) => n.id == 'attendance-unmarked'), isEmpty);
      expect(needsFor(UserRole.principal, {...eid, 'attendanceToday': {'notMarked': 40}}, now: eidMorning).where((n) => n.id == 'attendance-unmarked'), isEmpty);
    });

    test('has Urdu words for every new line, with the same {placeholders}', () {
      for (final k in [
        'No school today: {name}',
        'Today is a holiday: {name}',
        'Holidays',
        'Add holiday',
        'Change holiday',
        'Holiday saved',
        'Holiday name (e.g. Eid-ul-Fitr)',
        'Holiday name',
        'First day',
        'Last day',
        'Leave empty for a one-day holiday.',
        'The last day cannot be before the first day',
        'Remove this holiday?',
        '{name} ({when}) will count as ordinary school days again.',
        'Remove holiday',
        '{name} removed',
        'Change {name}',
        'Remove {name}',
        'Past holidays ({n})',
        '{from} to {to}',
        '{n} days',
      ]) {
        final ur = urduStrings[k];
        expect(ur, isNotNull, reason: k);
        final vars = RegExp(r'\{\w+\}');
        expect(vars.allMatches(ur!).map((m) => m[0]).toSet(), vars.allMatches(k).map((m) => m[0]).toSet(), reason: k);
      }
      expect(urduStrings['No school today: {name}'], 'آج {name} کی چھٹی ہے');
    });

    test('reads holiday rows earliest first and drops unusable ones', () {
      final rows = readHolidays([
        {'id': 'b', 'name': 'Pakistan Day', 'startDate': '2027-03-23', 'endDate': '2027-03-23'},
        {'id': 'x', 'name': '', 'startDate': '2027-01-01', 'endDate': '2027-01-01'},
        {'id': 'y', 'name': 'Bad', 'startDate': 'soon'},
        {'id': 'z', 'name': 'Backwards', 'startDate': '2027-02-02', 'endDate': '2027-02-01'},
        {'id': 'a', 'name': 'Eid-ul-Fitr', 'startDate': '2027-03-10T00:00:00.000Z', 'endDate': '2027-03-12'},
      ]);
      expect(rows.map((h) => (h.name, h.days, h.startKey, h.endKey)), [('Eid-ul-Fitr', 3, '2027-03-10', '2027-03-12'), ('Pakistan Day', 1, '2027-03-23', '2027-03-23')]);
    });
  });

  group('screens say the holiday name', () {
    testWidgets('parent: the child card says "No school today: Eid-ul-Fitr" (and in Urdu)', (tester) async {
      const child = <String, dynamic>{'id': 's1', 'firstName': 'Ali', 'lastName': 'Raza', 'stats': <String, dynamic>{}};
      await tester.pumpWidget(testApp(const Scaffold(body: SingleChildScrollView(child: ChildCard(child: child, features: [], restDay: true, holidayName: 'Eid-ul-Fitr'))), adapter: _adapter('PARENT', {})));
      await tester.pumpAndSettle();
      expect(find.text('No school today: Eid-ul-Fitr'), findsOneWidget);
      await tester.pumpWidget(testApp(const Scaffold(body: SingleChildScrollView(child: ChildCard(child: child, features: [], restDay: true, holidayName: 'عید الفطر'))), adapter: _adapter('PARENT', {}), locale: const Locale('ur')));
      await tester.pumpAndSettle();
      expect(find.text('آج عید الفطر کی چھٹی ہے'), findsOneWidget);
      // A plain weekly rest day keeps the plain words.
      await tester.pumpWidget(testApp(const Scaffold(body: SingleChildScrollView(child: ChildCard(child: child, features: [], restDay: true))), adapter: _adapter('PARENT', {})));
      await tester.pumpAndSettle();
      expect(find.text('No school today'), findsOneWidget);
    });

    testWidgets('teacher: the register names the holiday and can still be marked', (tester) async {
      final today = pakistanToday();
      final adapter = _adapter('TEACHER', {
        'GET ${ApiConstants.attendanceClassSheet}': (_) => (
              200,
              ok({
                'date': today,
                'isMarked': false,
                'editable': true,
                'schoolDay': {'date': today, 'isSchoolDay': false, 'holidayName': 'Eid-ul-Fitr', 'nextSchoolDay': _day(3)},
                'students': [
                  {'studentId': 's1', 'name': 'Ali Raza', 'status': null},
                ],
              })
            ),
      });
      const cs = ClassSection(classId: 'c1', sectionId: 'sec1', className: 'Class 5', sectionName: 'A');
      await tester.pumpWidget(testApp(const _SignedIn(child: MarkAttendanceScreen(classSection: cs)), adapter: adapter));
      await _settle(tester);
      expect(find.byKey(const Key('attendance-holiday')), findsOneWidget);
      expect(find.text('Today is a holiday: Eid-ul-Fitr'), findsOneWidget);
      expect(find.text('Mark anyway'), findsOneWidget);
    });
  });

  group('school settings: holidays card', () {
    final rows = [
      {'id': 'h2', 'name': 'Pakistan Day', 'startDate': _day(30), 'endDate': _day(30), 'days': 1},
      {'id': 'h1', 'name': 'Eid-ul-Fitr', 'startDate': _day(10), 'endDate': _day(12), 'days': 3},
      {'id': 'h0', 'name': 'Iqbal Day', 'startDate': _day(-40), 'endDate': _day(-40), 'days': 1},
    ];

    Future<FakeAdapter> open(WidgetTester tester, String role, {List<Map<String, Object>>? list, Map<String, _Route> more = const {}, Locale? locale}) async {
      final adapter = _adapter(role, {
        'GET ${ApiConstants.adminSettings}': (_) => (200, ok(<String, dynamic>{})),
        'GET ${ApiConstants.adminHolidays}': (_) => (200, ok(list ?? rows)),
        ...more,
      });
      tester.view.physicalSize = const Size(1080, 4200);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      await tester.pumpWidget(locale == null
          ? testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter)
          : testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter, locale: locale));
      await _settle(tester);
      await _reach(tester, find.byKey(const Key('holiday-add')));
      return adapter;
    }

    testWidgets('lists upcoming holidays earliest first with their length; past ones are folded away', (tester) async {
      await open(tester, 'ADMIN');
      expect(find.text('Eid-ul-Fitr'), findsOneWidget);
      expect(find.text('Pakistan Day'), findsOneWidget);
      expect(tester.getTopLeft(find.text('Eid-ul-Fitr')).dy, lessThan(tester.getTopLeft(find.text('Pakistan Day')).dy));
      expect(find.text('3 days'), findsOneWidget);
      expect(find.text('Iqbal Day'), findsNothing);
      await tester.tap(find.byKey(const Key('holidays-past')));
      await tester.pumpAndSettle();
      expect(find.text('Iqbal Day'), findsOneWidget);
    });

    testWidgets('empty: says so and offers the first step (Urdu)', (tester) async {
      await open(tester, 'PRINCIPAL', list: [], locale: const Locale('ur'));
      expect(find.text('چھٹیاں'), findsOneWidget);
      expect(find.textContaining('ابھی کوئی چھٹی شامل نہیں'), findsOneWidget);
      expect(find.text('چھٹی شامل کریں'), findsOneWidget);
    });

    testWidgets('principal changes a holiday: the form opens with its values and sends name and both days', (tester) async {
      final adapter = await open(tester, 'PRINCIPAL', more: {
        'PUT ${ApiConstants.adminHolidays}/h1': (r) => (200, ok({'id': 'h1', ...(r.data as Map)})),
      });
      await tester.tap(find.byKey(const Key('holiday-edit-h1')));
      await _settle(tester);
      expect(find.text('Change holiday'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextFormField, 'Eid-ul-Fitr'), 'Eid holidays');
      await tester.tap(find.text('Save'));
      await _settle(tester);
      final sent = adapter.to('${ApiConstants.adminHolidays}/h1').where((r) => r.method == 'PUT').single.data as Map;
      expect(sent, {'name': 'Eid holidays', 'startDate': _day(10), 'endDate': _day(12)});
      // Back on the settings screen with the list loaded again.
      expect(adapter.to(ApiConstants.adminHolidays).where((r) => r.method == 'GET').length, greaterThan(1));
    });

    testWidgets('adding needs a name and a first day; nothing is sent without them', (tester) async {
      final adapter = await open(tester, 'ADMIN', list: []);
      await tester.tap(find.byKey(const Key('holiday-add')));
      await _settle(tester);
      expect(find.text('Add holiday'), findsWidgets);
      await tester.tap(find.text('Save'));
      await _settle(tester);
      expect(adapter.to(ApiConstants.adminHolidays).where((r) => r.method == 'POST'), isEmpty);
      expect(find.textContaining('Please enter'), findsWidgets);
    });

    testWidgets('deleting asks first and names the holiday; "Cancel" sends nothing', (tester) async {
      final adapter = await open(tester, 'ADMIN', more: {
        'DELETE ${ApiConstants.adminHolidays}/h1': (_) => (200, ok({'deleted': true})),
      });
      await tester.tap(find.byKey(const Key('holiday-delete-h1')));
      await tester.pumpAndSettle();
      expect(find.text('Remove this holiday?'), findsOneWidget);
      expect(find.textContaining('Eid-ul-Fitr ('), findsOneWidget);
      await tester.tap(find.text('Cancel'));
      await tester.pumpAndSettle();
      expect(adapter.to('${ApiConstants.adminHolidays}/h1'), isEmpty);
      await tester.tap(find.byKey(const Key('holiday-delete-h1')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Remove holiday'));
      await _settle(tester);
      expect(adapter.to('${ApiConstants.adminHolidays}/h1').single.method, 'DELETE');
    });

    testWidgets('an older server without holidays hides the card; the rest of settings still works', (tester) async {
      final adapter = _adapter('ADMIN', {
        'GET ${ApiConstants.adminSettings}': (_) => (200, ok(<String, dynamic>{})),
        'GET ${ApiConstants.adminHolidays}': (_) => (404, {'success': false, 'message': 'Endpoint not found', 'error': {'code': 'NOT_FOUND'}}),
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: SchoolSettingsScreen()), adapter: adapter));
      await _settle(tester);
      expect(find.byKey(const Key('holidays-card')), findsNothing);
      expect(find.byKey(const Key('settings-save')), findsOneWidget);
    });
  });
}
