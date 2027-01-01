// Plan check, round 2 (31 Dec 2026): what the website offers the school office and the platform
// team and the app lacked: fee structures and grading schemes can be made and changed, a deleted
// school can be brought back, a school switched off, office staff edited and switched off.
// Also: an empty list shows its "add" button once, not twice.
import 'dart:convert';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/fees/fee_setup.dart';
import 'package:acadivo/features/homework/homework_screens.dart';
import 'package:acadivo/features/people/people_screens.dart';
import 'package:acadivo/features/results/results_admin.dart';
import 'package:acadivo/features/school/school_setup.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/superadmin/school_detail_screen.dart';
import 'package:acadivo/features/superadmin/super_screens.dart';
import 'package:acadivo/models/user.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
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

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(390, 844) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

/// Scrolls the page's list down until [f] is built and on screen.
Future<void> _reach(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(f, 160, scrollable: find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).first); // a list or a form
  await tester.pumpAndSettle();
  await tester.ensureVisible(f);
  await tester.pumpAndSettle();
}

Map<String, dynamic> _body(RequestOptions r) => (r.data is String ? jsonDecode(r.data as String) : r.data) as Map<String, dynamic>;

final _classes = [
  {'id': 'c5', 'name': 'Class 5', 'sections': <Object>[]},
  {'id': 'c6', 'name': 'Class 6', 'sections': <Object>[]},
];

final _structure = {
  'id': 'f1',
  'name': 'Monthly tuition fee',
  'feeType': 'TUITION',
  'classId': 'c5',
  'class': {'id': 'c5', 'name': 'Class 5'},
  'amount': 3500,
  'frequency': 'MONTHLY',
  'dueDay': 10,
  'lateFeePerDay': 50,
  'academicYear': '2026-2027',
  'isActive': true,
};

void main() {
  group('rules', () {
    test('grade bands: the server\'s rules are checked before saving', () {
      expect(gradeBandsProblem(boardGradeBands), isNull);
      expect(gradeBandsProblem([boardGradeBands.first])!.text, 'Add at least two grades');
      final gap = [for (final b in boardGradeBands) if (b['grade'] != 'F') b];
      expect(gradeBandsProblem(gap)!.text, 'The lowest grade must start at 0%');
      final low = [for (final b in boardGradeBands) b['grade'] == 'A+' ? {...b, 'maxPercentage': 95} : b];
      expect(gradeBandsProblem(low)!.text, 'The top grade must reach 100%');
      final overlap = [for (final b in boardGradeBands) b['grade'] == 'B' ? {...b, 'maxPercentage': 75} : b];
      final p = gradeBandsProblem(overlap)!;
      expect(p.text, 'Grades {a} and {b} overlap');
      expect(p.args, {'a': 'B', 'b': 'A'});
      final twice = [for (final b in boardGradeBands) b['grade'] == 'E' ? {...b, 'grade': 'D'} : b];
      expect(gradeBandsProblem(twice)!.text, 'The grade {grade} is there twice');
      final upsideDown = [for (final b in boardGradeBands) b['grade'] == 'C' ? {...b, 'minPercentage': 59, 'maxPercentage': 50} : b];
      expect(gradeBandsProblem(upsideDown)!.args, {'grade': 'C'});
      final noName = [for (final b in boardGradeBands) b['grade'] == 'C' ? {...b, 'grade': ' '} : b];
      expect(gradeBandsProblem(noName)!.text, 'Every grade needs a name, like A or B');
    });

    test('fee structure: "all classes" and empty optional numbers go as null, like the website', () {
      final body = feeStructureBody({'name': 'Exam fee', 'feeType': 'EXAM', 'classId': '*', 'amount': 500, 'frequency': 'YEARLY', 'academicYear': '2026-2027'});
      expect(body['classId'], isNull);
      expect(body.containsKey('dueDay') && body['dueDay'] == null, isTrue);
      expect(body.containsKey('lateFeePerDay') && body['lateFeePerDay'] == null, isTrue);
      expect(body.containsKey('isActive'), isFalse);
      final edit = feeStructureBody({'classId': 'c5', 'dueDay': 10.0, 'isActive': false}, editing: true);
      expect(edit['classId'], 'c5');
      expect(edit['dueDay'], 10);
      expect(edit['isActive'], isFalse);
    });

    test('super admin team: also for a helper who holds SUPER_ADMINS_MANAGE (website and API allow it)', () {
      const sa = AppUser(id: 'sa', uniqueId: 'SA-0002', role: UserRole.superAdmin);
      expect(featuresFor(sa, permissions: {'SUPER_ADMINS_MANAGE'}).map((f) => f.id), ['team']);
      expect(featuresFor(sa, permissions: {'ADS_MANAGE'}).map((f) => f.id), isNot(contains('team')));
    });
  });

  group('fee structures', () {
    testWidgets('new: a wrong due day is named; then it is saved with the website\'s fields', (tester) async {
      await _phone(tester);
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.adminClasses) return (200, ok(_classes));
        if (r.path == ApiConstants.feeStructures && r.method == 'POST') return (201, ok({'id': 'new'}));
        return (200, ok(<Object>[]));
      });
      await tester.pumpWidget(testApp(const FeeStructureFormScreen(), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('New fee structure'), findsOneWidget);
      // Sensible answers are already chosen: tuition, all classes, monthly, day 10.
      expect(tester.widget<ChoiceChip>(find.byKey(const Key('field-feeType-TUITION'))).selected, isTrue);
      expect(tester.widget<ChoiceChip>(find.byKey(const Key('field-classId-*'))).selected, isTrue);

      await tester.enterText(find.widgetWithText(TextFormField, 'Fee name'), 'Monthly tuition fee');
      await tester.tap(find.byKey(const Key('field-classId-c5')));
      await tester.pumpAndSettle();
      await _reach(tester, find.widgetWithText(TextFormField, 'Amount (Rs)'));
      await tester.enterText(find.widgetWithText(TextFormField, 'Amount (Rs)'), '0');
      await _reach(tester, find.widgetWithText(TextFormField, 'Due day of the month (optional)'));
      await tester.enterText(find.widgetWithText(TextFormField, 'Due day of the month (optional)'), '31');
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      expect(find.text('The amount must be more than 0'), findsOneWidget);
      expect(find.text('Use a day from 1 to 28'), findsOneWidget);
      expect(adapter.requests.where((r) => r.method == 'POST'), isEmpty);

      await tester.enterText(find.widgetWithText(TextFormField, 'Amount (Rs)'), '3500');
      await _reach(tester, find.widgetWithText(TextFormField, 'Due day of the month (optional)'));
      await tester.enterText(find.widgetWithText(TextFormField, 'Due day of the month (optional)'), '5');
      expect(tester.widget<ChoiceChip>(find.byKey(const Key('field-frequency-MONTHLY'))).selected, isTrue);
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      final sent = _body(adapter.requests.singleWhere((r) => r.method == 'POST'));
      expect(sent['name'], 'Monthly tuition fee');
      expect(sent['feeType'], 'TUITION');
      expect(sent['classId'], 'c5');
      expect(sent['amount'], 3500);
      expect(sent['frequency'], 'MONTHLY');
      expect(sent['dueDay'], 5);
      expect(sent['lateFeePerDay'], isNull);
      expect(sent['academicYear'], matches(r'^\d{4}-\d{4}$'));
      // Says what was saved and what comes next.
      expect(find.text('Fee structure saved'), findsOneWidget);
      expect(find.textContaining('Fee collection'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('list: one add button when empty; a card opens the filled form; switch off and delete', (tester) async {
      await _phone(tester);
      var rows = <Object>[];
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.adminClasses) return (200, ok(_classes));
        if (r.path == ApiConstants.feeStructures) return (200, ok(rows));
        return (200, ok(<String, dynamic>{}));
      });
      await tester.pumpWidget(testApp(const FeeStructuresScreen(), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('No fee structures yet'), findsOneWidget);
      expect(find.text('New fee structure'), findsOneWidget, reason: 'one button, not two');

      rows = [_structure];
      await tester.pumpWidget(testApp(const FeeStructuresScreen(key: Key('again')), adapter: adapter, locale: const Locale('ur'), themeMode: ThemeMode.dark));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(testApp(const FeeStructuresScreen(key: Key('en')), adapter: adapter));
      await tester.pumpAndSettle();
      expect(findPlainContaining('Due on day 10'), findsOneWidget);
      await tester.tap(find.byKey(const Key('fee-structure-f1')));
      await tester.pumpAndSettle();
      expect(find.text('Edit fee structure'), findsOneWidget);
      expect(find.widgetWithText(TextFormField, 'Monthly tuition fee'), findsOneWidget);
      expect(tester.widget<ChoiceChip>(find.byKey(const Key('field-classId-c5'))).selected, isTrue);

      await _reach(tester, find.byKey(const Key('field-isActive')));
      await tester.tap(find.byKey(const Key('field-isActive')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      final put = adapter.requests.singleWhere((r) => r.method == 'PUT');
      expect(put.path, ApiConstants.feeStructure('f1'));
      expect(_body(put)['isActive'], isFalse);
      expect(_body(put)['amount'], 3500);
      expect(_body(put)['lateFeePerDay'], 50);

      // Delete asks first.
      await tester.tap(find.byKey(const Key('fee-structure-f1')));
      await tester.pumpAndSettle();
      await _reach(tester, find.byKey(const Key('fee-structure-delete')));
      await tester.tap(find.byKey(const Key('fee-structure-delete')));
      await tester.pumpAndSettle();
      expect(adapter.requests.where((r) => r.method == 'DELETE'), isEmpty);
      await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
      await tester.pumpAndSettle();
      expect(adapter.requests.singleWhere((r) => r.method == 'DELETE').path, ApiConstants.feeStructure('f1'));
      expect(tester.takeException(), isNull);
    });
  });

  group('grading scheme', () {
    testWidgets('new: starts from the standard scale, names an overlap, then saves as the scheme in use', (tester) async {
      await _phone(tester);
      final adapter = FakeAdapter((r) => (r.method == 'POST' ? 201 : 200, ok(<String, dynamic>{})));
      await tester.pumpWidget(testApp(const GradingSchemeFormScreen(), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('band-grade-0')), findsOneWidget);

      await _reach(tester, find.byKey(const Key('band-to-2')));
      await tester.enterText(find.byKey(const Key('band-to-2')), '75');
      await tester.tap(find.byKey(const Key('scheme-save')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('scheme-problem')), findsOneWidget);
      expect(findPlainContaining('Grades B and A overlap'), findsWidgets);
      expect(adapter.requests.where((r) => r.method == 'POST'), isEmpty);

      await tester.enterText(find.byKey(const Key('band-to-2')), '69.99');
      await tester.tap(find.byKey(const Key('scheme-save')));
      await tester.pumpAndSettle();
      final sent = _body(adapter.requests.singleWhere((r) => r.method == 'POST'));
      expect(sent['isDefault'], isTrue);
      expect(sent['passPercentage'], 33);
      expect(sent['requirePassInEachSubject'], isTrue);
      expect((sent['grades'] as List).length, 7);
      expect((sent['grades'] as List).first, {'grade': 'A+', 'minPercentage': 80, 'maxPercentage': 100, 'gpa': 4, 'remarks': 'Exceptional'});
      expect(tester.takeException(), isNull);
    });

    testWidgets('edit: bands of the scheme, add and remove a grade, delete asks first; Urdu dark lays out', (tester) async {
      await _phone(tester);
      final scheme = {
        'id': 'g1',
        'name': 'Our scale',
        'academicYear': '2026-2027',
        'passPercentage': 40,
        'requirePassInEachSubject': false,
        'isDefault': true,
        'grades': [
          {'grade': 'Pass', 'minPercentage': 40, 'maxPercentage': 100, 'gpa': 4},
          {'grade': 'Fail', 'minPercentage': 0, 'maxPercentage': 39.99, 'gpa': 0},
        ],
      };
      final adapter = FakeAdapter((r) => (200, ok(r.path == ApiConstants.gradingSchemes ? [scheme] : <String, dynamic>{})));
      await tester.pumpWidget(testApp(const GradingSchemesScreen(), adapter: adapter, locale: const Locale('ur'), themeMode: ThemeMode.dark));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('scheme-edit-g1')));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
      await tester.pumpWidget(const SizedBox());

      await tester.pumpWidget(testApp(const GradingSchemesScreen(key: Key('en')), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('add-grading-scheme')), findsOneWidget);
      await tester.tap(find.byKey(const Key('scheme-edit-g1')));
      await tester.pumpAndSettle();
      expect(find.text('Edit grading scheme'), findsOneWidget);
      expect(find.widgetWithText(TextField, 'Our scale'), findsOneWidget);
      expect(find.byKey(const Key('band-grade-2')), findsNothing);
      await _reach(tester, find.byKey(const Key('band-add')));
      await tester.tap(find.byKey(const Key('band-add')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('band-grade-2')), findsOneWidget);
      await _reach(tester, find.byKey(const Key('band-remove-2')));
      await tester.tap(find.byKey(const Key('band-remove-2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('scheme-save')));
      await tester.pumpAndSettle();
      final put = adapter.requests.singleWhere((r) => r.method == 'PUT');
      expect(put.path, ApiConstants.gradingScheme('g1'));
      expect(_body(put).containsKey('isDefault'), isFalse);
      expect(_body(put)['passPercentage'], 40);
      expect((_body(put)['grades'] as List).length, 2);

      await tester.tap(find.byKey(const Key('scheme-edit-g1')));
      await tester.pumpAndSettle();
      await tester.pump(const Duration(seconds: 6)); // the "saved" toast leaves
      await tester.pumpAndSettle();
      await _reach(tester, find.byKey(const Key('scheme-delete')));
      await tester.tap(find.byKey(const Key('scheme-delete')));
      await tester.pumpAndSettle();
      expect(adapter.requests.where((r) => r.method == 'DELETE'), isEmpty);
      await tester.tap(find.widgetWithText(FilledButton, 'Delete'));
      await tester.pumpAndSettle();
      expect(adapter.requests.singleWhere((r) => r.method == 'DELETE').path, ApiConstants.gradingScheme('g1'));
      expect(tester.takeException(), isNull);
    });
  });

  group('schools (super admin)', () {
    Map<String, dynamic> school({bool deleted = false, String status = 'ACTIVE'}) => {
          'id': 's1',
          'name': 'Noor School',
          'code': 'LHR001',
          'city': 'Lahore',
          'type': 'SCHOOL',
          'status': status,
          'isDeleted': deleted,
          'subscriptionPlan': 'FREE',
          'accounts': <Object>[],
        };

    testWidgets('a deleted school says so and can be brought back; nothing else is offered', (tester) async {
      await _phone(tester);
      var deleted = true;
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.superSchoolRestore('s1')) {
          deleted = false;
          return (200, ok(<String, dynamic>{}));
        }
        return (200, ok(school(deleted: deleted)));
      });
      await tester.pumpWidget(testApp(const SchoolDetailScreen(schoolId: 's1', name: 'Noor School'), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('This school was deleted'), findsOneWidget);
      expect(find.byKey(const Key('school-add-account')), findsNothing);
      expect(find.byKey(const Key('school-delete')), findsNothing);
      await tester.tap(find.byKey(const Key('school-restore')));
      await tester.pumpAndSettle();
      expect(adapter.to(ApiConstants.superSchoolRestore('s1')), isEmpty, reason: 'asks first');
      await tester.tap(find.widgetWithText(FilledButton, 'Bring back'));
      await tester.pumpAndSettle();
      expect(adapter.to(ApiConstants.superSchoolRestore('s1')), hasLength(1));
      expect(find.text('This school was deleted'), findsNothing);
      expect(find.byKey(const Key('school-add-account')), findsOneWidget);
      expect(tester.takeException(), isNull);
    });

    testWidgets('an active school can be switched off for now (INACTIVE), a switched-off one activated', (tester) async {
      await _phone(tester);
      var status = 'ACTIVE';
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.superSchoolStatus('s1')) {
          status = '${_body(r)['status']}';
          return (200, ok(<String, dynamic>{}));
        }
        return (200, ok(school(status: status)));
      });
      await tester.pumpWidget(testApp(const SchoolDetailScreen(schoolId: 's1', name: 'Noor School'), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('school-state')), findsNothing);
      await _reach(tester, find.byKey(const Key('school-switch-off')));
      await tester.tap(find.byKey(const Key('school-switch-off')));
      await tester.pumpAndSettle();
      expect(find.text('Switch off Noor School?'), findsOneWidget);
      await tester.tap(find.byKey(const Key('school-status-yes')));
      await tester.pumpAndSettle();
      expect(status, 'INACTIVE');
      await tester.drag(find.byType(ListView), const Offset(0, 3000));
      await tester.pumpAndSettle();
      expect(find.text('This school is switched off'), findsOneWidget);
      expect(find.byKey(const Key('school-switch-off')), findsNothing);
      await _reach(tester, find.byKey(const Key('school-activate')));
      await tester.tap(find.byKey(const Key('school-activate')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('school-status-yes')));
      await tester.pumpAndSettle();
      expect(status, 'ACTIVE');
      expect(tester.takeException(), isNull);
    });

    testWidgets('schools list: "Deleted schools" asks the server for them and offers only to bring one back', (tester) async {
      await _phone(tester);
      final adapter = FakeAdapter((r) {
        final withDeleted = '${r.queryParameters['includeDeleted']}' == 'true';
        return (200, ok([school(), if (withDeleted) {...school(deleted: true), 'id': 's2', 'name': 'Old School'}], meta: {'page': 1, 'total': withDeleted ? 2 : 1, 'totalPages': 1}));
      });
      await tester.pumpWidget(testApp(const SchoolsScreen(), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('Old School'), findsNothing);
      await tester.ensureVisible(find.text('Deleted schools'));
      await tester.tap(find.text('Deleted schools'));
      await tester.pumpAndSettle();
      expect(find.text('Old School'), findsOneWidget);
      expect(find.text('Noor School'), findsNothing);
      await tester.tap(find.text('Old School'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('school-restore')), findsOneWidget);
      expect(find.byKey(const Key('school-plan')), findsNothing);
      expect(find.byKey(const Key('school-suspend')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });

  group('office staff (principal)', () {
    final staff = [
      {'id': 'a1', 'uniqueId': 'ADM-LHR001-0002', 'firstName': 'Sana', 'lastName': 'Iqbal', 'phone': '03001112223', 'isActive': true, 'admin': {'department': 'Accounts'}},
      {'id': 'a2', 'uniqueId': 'ADM-LHR001-0003', 'firstName': 'Bilal', 'lastName': 'Aziz', 'phone': '03004445556', 'isActive': false, 'admin': <String, dynamic>{}},
    ];
    const tabs = <DirectoryTab>[(label: 'Office', path: ApiConstants.adminStaff, role: 'ADMIN')];

    FakeAdapter adapterFor(String role) => FakeAdapter((r) {
          if (r.path == ApiConstants.login) return (200, ok(loginPayload(role, uniqueId: role == 'PRINCIPAL' ? 'PRN-LHR001-0001' : 'ADM-LHR001-0001')));
          if (r.path == ApiConstants.adminStaff) return (200, ok(staff, meta: {'page': 1, 'total': 2, 'totalPages': 1}));
          return (200, ok(<String, dynamic>{}));
        });

    testWidgets('the principal edits an office person and switches the account off and on', (tester) async {
      await _phone(tester);
      final adapter = adapterFor('PRINCIPAL');
      await tester.pumpWidget(testApp(const _SignedIn(child: DirectoryScreen(tabs: tabs, canCreateStaff: true)), adapter: adapter));
      await tester.pumpAndSettle();
      expect(adapter.to(ApiConstants.adminStaff).first.queryParameters['status'], 'all', reason: 'switched-off accounts stay in the list');
      expect(find.text('Bilal Aziz'), findsOneWidget);

      await tester.tap(find.text('Sana Iqbal'));
      await tester.pumpAndSettle();
      await _reach(tester, find.byKey(const Key('person-edit')));
      await tester.tap(find.byKey(const Key('person-edit')));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextFormField, 'Accounts'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextFormField, 'Accounts'), 'Admissions');
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      final patch = adapter.requests.singleWhere((r) => r.method == 'PATCH');
      expect(patch.path, ApiConstants.adminStaffOne('a1'));
      expect(_body(patch)['department'], 'Admissions');
      expect(_body(patch)['firstName'], 'Sana');

      await tester.tap(find.text('Sana Iqbal'));
      await tester.pumpAndSettle();
      await _reach(tester, find.byKey(const Key('person-toggle')));
      await tester.tap(find.byKey(const Key('person-toggle')));
      await tester.pumpAndSettle();
      expect(adapter.to(ApiConstants.adminUserDeactivate('a1')), isEmpty, reason: 'asks first');
      await tester.tap(find.widgetWithText(FilledButton, 'Switch off'));
      await tester.pumpAndSettle();
      expect(adapter.to(ApiConstants.adminUserDeactivate('a1')), hasLength(1));

      await tester.tap(find.text('Bilal Aziz'));
      await tester.pumpAndSettle();
      expect(find.text('Switch account on'), findsOneWidget);
      await _reach(tester, find.byKey(const Key('person-toggle')));
      await tester.tap(find.byKey(const Key('person-toggle')));
      await tester.pumpAndSettle();
      expect(adapter.to(ApiConstants.adminUserActivate('a2')), hasLength(1));
      expect(tester.takeException(), isNull);
    });

    testWidgets('the office itself cannot edit or switch off a colleague', (tester) async {
      await _phone(tester);
      await tester.pumpWidget(testApp(const _SignedIn(child: DirectoryScreen(tabs: tabs)), adapter: adapterFor('ADMIN')));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Sana Iqbal'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('person-message')), findsOneWidget);
      expect(find.byKey(const Key('person-edit')), findsNothing);
      expect(find.byKey(const Key('person-toggle')), findsNothing);
    });
  });

  group('an empty list shows its add button once', () {
    testWidgets('classes, homework, people', (tester) async {
      await _phone(tester);
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.login) return (200, ok(loginPayload('ADMIN')));
        return (200, ok(<Object>[], meta: {'page': 1, 'total': 0, 'totalPages': 1}));
      });
      await tester.pumpWidget(testApp(const ClassesScreen(), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('No classes have been created yet'), findsOneWidget);
      expect(find.text('Add class'), findsOneWidget);

      await tester.pumpWidget(testApp(const TeacherHomeworkScreen(), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('You have not given any homework yet'), findsOneWidget);
      expect(find.text('Give homework'), findsOneWidget);

      await tester.pumpWidget(testApp(
          const _SignedIn(child: DirectoryScreen(canCreate: true, tabs: [(label: 'Students', path: ApiConstants.adminStudents, role: 'STUDENT')])),
          adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('No one here yet'), findsOneWidget);
      expect(find.text('Add student'), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  });
}
