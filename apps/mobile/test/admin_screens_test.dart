// The management screens: add a student in two steps with a hand-over card, send a notification with the
// audience in words and a last look, the payments ledger's total and "Record payment", dangerous actions last.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/compose/compose_notification.dart';
import 'package:acadivo/features/people/people_screens.dart';
import 'package:acadivo/features/school/admin_parts.dart';
import 'package:acadivo/features/superadmin/manual_billing_screens.dart';
import 'package:acadivo/features/superadmin/super_screens.dart';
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

final _classes = [
  {
    'id': 'c5', 'name': 'Class 5',
    'sections': [
      {'id': 'c5a', 'name': 'A'},
      {'id': 'c5b', 'name': 'B'},
    ],
  },
];

FakeAdapter _adapter(String role, (int, Object?)? Function(RequestOptions r) routes) => FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
      return routes(r) ?? (200, ok(<String, dynamic>{}));
    });

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(390, 844) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

void main() {
  test('audience in words: groups, a class, one person', () {
    expect(audienceWords(audience: 'everyone').text, 'Everyone in the school: teachers, students and parents');
    expect(audienceWords(audience: 'parents').text, 'All parents of the school');
    final cls = audienceWords(audience: 'classGroup', className: 'Class 5 - B', classWho: 'PARENTS');
    expect(cls.text, 'The parents of {class}');
    expect(cls.vars, {'class': 'Class 5 - B'});
    expect(audienceWords(audience: 'classGroup', className: 'Class 5', classWho: 'BOTH').text, 'The students of {class} and their parents');
    expect(audienceWords(audience: 'person', personName: 'Ali Raza').text, 'Only {name}');
    expect(audienceWords(audience: 'person', personName: 'Ali Raza', includeParents: true).vars, {'name': 'Ali Raza'});
  });

  test('ledger total counts completed payments only', () {
    expect(completedTotal([
      {'amount': 199, 'status': 'COMPLETED'},
      {'amount': 69990},
      {'amount': 2999, 'status': 'PENDING'},
    ]), 70189);
    expect(completedTotal(const []), 0);
  });

  testWidgets('add student: two short steps, the error names the field, IDs are handed over', (tester) async {
    await _phone(tester);
    final adapter = _adapter('ADMIN', (r) {
      if (r.path == ApiConstants.adminClasses) return (200, ok(_classes));
      if (r.path == ApiConstants.adminStudents && r.method == 'POST') {
        return (201, ok({'id': 's9', 'uniqueId': 'STD-LHR001-0032', 'parentUniqueId': 'PRT-LHR001-0032'}, meta: {'uniqueId': 'STD-LHR001-0032', 'parentUniqueId': 'PRT-LHR001-0032'}));
      }
      return null;
    });
    bool? again;
    await tester.pumpWidget(testApp(_SignedIn(child: CreateStudentScreen(onHandedOver: (a) => again = a)), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('Step 1 of 2'), findsOneWidget);
    expect(find.text('Parent mobile number'), findsNothing, reason: 'the parent comes on the second step');

    // Next without a name: the problem is named and the form stays on step 1.
    await tester.tap(find.byKey(const Key('form-next')));
    await tester.pumpAndSettle();
    expect(find.text('Please enter: First name'), findsOneWidget);
    expect(find.text('Please choose: Class'), findsOneWidget);
    expect(find.text('Step 1 of 2'), findsOneWidget);

    await tester.enterText(find.widgetWithText(TextFormField, 'First name'), 'Ali');
    await tester.tap(find.text('Class 5 - B'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('form-next')));
    await tester.pumpAndSettle();
    expect(find.text('Step 2 of 2'), findsOneWidget);
    expect(tester.takeException(), isNull);

    await tester.enterText(find.widgetWithText(TextFormField, 'Parent / guardian name'), 'Imran Raza');
    await tester.enterText(find.widgetWithText(TextFormField, 'Parent mobile number'), '03001234567');
    await tester.tap(find.byKey(const Key('form-submit')));
    // The form's button keeps spinning behind the hand-over card: pump, don't settle.
    for (var i = 0; i < 20; i++) {
      await tester.pump(const Duration(milliseconds: 50));
    }

    final sent = adapter.to(ApiConstants.adminStudents).where((r) => r.method == 'POST').single.data as Map;
    expect(sent['firstName'], 'Ali');
    expect(sent['classId'], 'c5');
    expect(sent['sectionId'], 'c5b');
    expect(find.byKey(const Key('handover-card')), findsOneWidget);
    expect(find.text('Ali is admitted'), findsOneWidget);
    expect(find.text('STD-LHR001-0032'), findsOneWidget);
    expect(find.text('PRT-LHR001-0032'), findsOneWidget);
    await tester.tap(find.byKey(const Key('handover-next')));
    await tester.pumpAndSettle();
    expect(again, isTrue, reason: '"Add another student" was chosen');
  });

  testWidgets('send notification: audience in words, a last look for a group, then the success sheet', (tester) async {
    await _phone(tester);
    final adapter = _adapter('PRINCIPAL', (r) {
      if (r.path == ApiConstants.principalClasses) return (200, ok(_classes));
      if (r.path == ApiConstants.notify) return (200, ok({'recipients': 42}));
      return null;
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: ComposeNotificationScreen()), adapter: adapter));
    await tester.pumpAndSettle();
    // Nothing is chosen for the principal: Send points at step 1 and sends nothing.
    expect(find.text('First choose who gets it'), findsOneWidget);
    await tester.tap(find.byKey(const Key('notify-send')));
    await tester.pump();
    expect(adapter.to(ApiConstants.notify), isEmpty);
    await tester.pump(const Duration(seconds: 6)); // the toast leaves
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('aud-everyone')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('aud-everyone')));
    await tester.pumpAndSettle();
    expect(find.text('Goes to: Everyone in the school: teachers, students and parents'), findsOneWidget);

    await tester.tap(find.byKey(const Key('aud-classGroup')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('notify-who')), findsOneWidget);
    expect(find.text('Choose the class'), findsOneWidget, reason: 'the bar says what is still missing');
    await tester.tap(find.text('Class 5 - B'));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('notify-who-PARENTS')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('notify-who-PARENTS')));
    await tester.pumpAndSettle();
    expect(find.text('Goes to: The parents of Class 5 - B'), findsOneWidget);

    // Nothing is sent without a message, and nothing without the last look.
    await tester.tap(find.byKey(const Key('notify-send')));
    await tester.pumpAndSettle();
    expect(find.text('Please enter: Title'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('notify-title')), 'Parent meeting');
    await tester.enterText(find.byKey(const Key('notify-body')), 'Please come on Saturday at 10.');
    await tester.tap(find.byKey(const Key('notify-send')));
    await tester.pumpAndSettle();
    expect(adapter.to(ApiConstants.notify), isEmpty);
    expect(find.byKey(const Key('notify-confirm-who')), findsOneWidget);
    expect(find.text('The parents of Class 5 - B'), findsOneWidget);

    await tester.tap(find.byKey(const Key('notify-confirm')));
    await tester.pumpAndSettle();
    final body = adapter.to(ApiConstants.notify).single.data as Map;
    expect(body['roles'], ['PARENT']);
    expect(body['classId'], 'c5');
    expect(body['sectionId'], 'c5b');
    expect(body['priority'], 'NORMAL');
    expect(find.text('Notification sent to 42 people'), findsOneWidget);
  });

  testWidgets('person sheet: everyday actions first, reset password last and apart', (tester) async {
    await _phone(tester);
    final adapter = _adapter('ADMIN', (r) {
      if (r.path == ApiConstants.adminStudents) {
        return (200, ok([
          {'id': 's1', 'uniqueId': 'STD-LHR001-0027', 'firstName': 'Ahmed', 'lastName': 'Malik', 'class': {'name': 'Class 10'}, 'section': {'name': 'B'}}
        ]));
      }
      if (r.path == ApiConstants.adminUserResetPassword('s1')) return (200, ok({}));
      return (200, ok([]));
    });
    await tester.pumpWidget(testApp(
        const _SignedIn(child: DirectoryScreen(canCreate: true, tabs: [(label: 'Students', path: ApiConstants.adminStudents, role: 'STUDENT')])),
        adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('people-add')), findsOneWidget);
    await tester.tap(find.text('Ahmed Malik'));
    await tester.pumpAndSettle();
    final message = tester.getTopLeft(find.byKey(const Key('person-message'))).dy;
    final notify = tester.getTopLeft(find.byKey(const Key('person-notify'))).dy;
    final reset = tester.getTopLeft(find.byKey(const Key('person-reset'))).dy;
    expect(message < notify && notify < reset, isTrue);
    expect(reset - notify, greaterThan(60), reason: 'a gap sets the dangerous action apart');

    await tester.tap(find.byKey(const Key('person-reset')));
    await tester.pumpAndSettle();
    expect(adapter.to(ApiConstants.adminUserResetPassword('s1')), isEmpty, reason: 'asks first');
    await tester.tap(find.widgetWithText(FilledButton, 'Reset password'));
    await tester.pumpAndSettle();
    expect(adapter.to(ApiConstants.adminUserResetPassword('s1')), hasLength(1));
  });

  testWidgets('payments: total on top, Record payment asks what was paid for', (tester) async {
    await _phone(tester);
    final adapter = _adapter('SUPER_ADMIN', (r) {
      if (r.path == ApiConstants.superPayments) {
        return (200, ok([
          {'id': 'y1', 'kind': 'STUDENT_AI', 'amount': 199, 'status': 'COMPLETED', 'school': {'name': 'Allama Iqbal Public School'}},
          {'id': 'y2', 'kind': 'INSTITUTION', 'tier': 'STANDARD', 'amount': 69990, 'status': 'COMPLETED', 'school': {'name': 'Allama Iqbal Public School'}},
          {'id': 'y3', 'kind': 'INSTITUTION', 'tier': 'BASIC', 'amount': 2999, 'status': 'PENDING', 'school': {'name': 'Iqra Model School'}},
        ], meta: {'page': 1, 'limit': 20, 'total': 3, 'totalPages': 1}));
      }
      return (200, ok([]));
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: PaymentsLedgerScreen()), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('payments-total')), findsOneWidget);
    expect(findPlain('Rs 70,189'), findsOneWidget);
    expect(find.text('received in 2 payments'), findsOneWidget);

    await tester.tap(find.byKey(const Key('record-payment')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('record-school')), findsOneWidget);
    await tester.tap(find.byKey(const Key('record-student')));
    await tester.pumpAndSettle();
    expect(find.byType(GrantStudentAiScreen), findsOneWidget);
  });

  testWidgets('schools: suspend sits last in the sheet and asks for a reason first', (tester) async {
    await _phone(tester);
    final adapter = _adapter('SUPER_ADMIN', (r) {
      if (r.path == ApiConstants.superSchools) {
        return (200, ok([
          {'id': 'k2', 'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'city': 'Lahore', 'type': 'SCHOOL', 'subscriptionPlan': 'STANDARD', 'status': 'ACTIVE'}
        ], meta: {'page': 1, 'totalPages': 1}));
      }
      return null;
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: SchoolsScreen()), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('Suspend'), findsNothing, reason: 'not on the list itself');
    await tester.tap(find.text('Allama Iqbal Public School'));
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.byKey(const Key('school-plan'))).dy, lessThan(tester.getTopLeft(find.byKey(const Key('school-suspend'))).dy));
    expect(find.byKey(const Key('school-activate')), findsNothing);
    await tester.tap(find.byKey(const Key('school-suspend')));
    await tester.pumpAndSettle();
    expect(find.text('Suspend Allama Iqbal Public School?'), findsOneWidget);
    expect(adapter.to(ApiConstants.superSchoolStatus('k2')), isEmpty);
  });

  testWidgets('hand-over card: every value with its own copy button, and copy all', (tester) async {
    await tester.pumpWidget(testApp(
        const Scaffold(
            body: HandOverCard(
                title: 'School added',
                message: 'Give these to the principal.',
                warning: 'Copy the password now.',
                lines: [(label: 'Principal ID', value: 'PRN-LHR009-0001'), (label: 'Temporary password', value: 'Temp#12345')])),
        adapter: FakeAdapter((o) => (404, null))));
    await tester.pumpAndSettle();
    expect(find.byTooltip('Copy'), findsNWidgets(2));
    expect(find.text('Copy all'), findsOneWidget);
    expect(find.text('Copy the password now.'), findsOneWidget);
    expect(find.byKey(const Key('handover-done')), findsOneWidget);
  });

  testWidgets('send notification in Urdu: class chips and the audience line show the class in Urdu', (tester) async {
    await _phone(tester);
    final adapter = _adapter('PRINCIPAL', (r) {
      if (r.path == ApiConstants.principalClasses) return (200, ok(_classes));
      return null;
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: ComposeNotificationScreen()), adapter: adapter, locale: const Locale('ur')));
    await tester.pumpAndSettle();
    await tester.ensureVisible(find.byKey(const Key('aud-classGroup')));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('aud-classGroup')));
    await tester.pumpAndSettle();
    expect(find.text('کلاس 5 – B'), findsOneWidget);
    expect(find.text('Class 5 - B'), findsNothing, reason: 'the stored English name is not shown in Urdu mode');
    expect(find.textContaining('Class 5'), findsNothing);
    // The choice still works by its key (the stored ids), not by the shown name.
    await tester.tap(find.text('کلاس 5 – B'));
    await tester.pumpAndSettle();
    expect(find.textContaining('کلاس 5 – B'), findsWidgets);
    expect(tester.takeException(), isNull);
  });

  testWidgets('ScreenBanner: headline, detail, facts as numbers, the warning; nothing extra when left out', (tester) async {
    await _phone(tester);
    Widget host(Widget child, {Locale locale = const Locale('en'), ThemeMode mode = ThemeMode.light}) => testApp(
        Scaffold(body: Padding(padding: const EdgeInsets.all(16), child: child)),
        adapter: FakeAdapter((r) => (404, err('none'))),
        locale: locale,
        themeMode: mode);
    await tester.pumpWidget(host(const ScreenBanner(
      area: Area.pine,
      icon: Icons.class_rounded,
      headline: 'Your school at a glance',
      detail: 'Tap a section to set its class teacher.',
      facts: [(value: '12', label: 'Classes'), (value: '24', label: 'Sections'), (value: '1,250', label: 'Students')],
      warning: '3 without a class teacher',
    )));
    await tester.pumpAndSettle();
    expect(find.text('Your school at a glance'), findsOneWidget);
    expect(find.text('Tap a section to set its class teacher.'), findsOneWidget);
    expect(find.byType(BigNumber), findsNWidgets(3));
    expect(find.text('1,250'), findsOneWidget);
    expect(find.text('3 without a class teacher'), findsOneWidget);
    expect(find.byIcon(Icons.error_outline_rounded), findsOneWidget);
    // Numbers stay left-to-right in Urdu.
    expect(tester.widget<Text>(find.text('1,250')).textDirection, TextDirection.ltr);

    await tester.pumpWidget(host(const ScreenBanner(area: Area.rose, icon: Icons.push_pin_rounded, headline: 'بورڈ پر 3 نوٹس'), locale: const Locale('ur'), mode: ThemeMode.dark));
    await tester.pumpAndSettle();
    expect(find.text('بورڈ پر 3 نوٹس'), findsOneWidget);
    expect(find.byType(BigNumber), findsNothing);
    expect(find.byIcon(Icons.error_outline_rounded), findsNothing);
    expect(tester.takeException(), isNull, reason: 'no overflow on a phone in Urdu, dark');
  });
}
