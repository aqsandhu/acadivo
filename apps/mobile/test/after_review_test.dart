// Fixes from the independent review of the redesign (ux-design/after-mobile.md): each bug gets the
// test that would have caught it.
import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/canteen/canteen_screens.dart';
import 'package:acadivo/features/chat/conversations.dart';
import 'package:acadivo/features/common/form_page.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/reports/report_screens.dart';
import 'package:acadivo/features/results/marks_entry.dart';
import 'package:acadivo/features/shell/dashboards.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/superadmin/manual_billing_screens.dart';
import 'package:acadivo/features/superadmin/plans_screens.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/l10n/plan_text.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:acadivo/models/class_section.dart';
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

FakeAdapter _adapter(String role, (int, Object?)? Function(RequestOptions r) routes) => FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
      return routes(r) ?? (200, ok(<String, dynamic>{}));
    });

Future<void> _phone(WidgetTester tester, [double height = 844]) async {
  tester.view.physicalSize = Size(390, height) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

final _none = FakeAdapter((r) => (200, ok(<String, dynamic>{})));

const _lri = '\u2066', _rli = '\u2067', _pdi = '\u2069';

void main() {
  group('bug 1: forward arrows', () {
    testWidgets('Chevron uses the icon Flutter mirrors by itself, in both directions (never flipped twice)', (tester) async {
      for (final dir in TextDirection.values) {
        await tester.pumpWidget(MaterialApp(home: Directionality(textDirection: dir, child: const Chevron())));
        final icon = tester.widget<Icon>(find.byType(Icon)).icon!;
        expect(icon, Icons.chevron_right_rounded, reason: '$dir');
        expect(icon.matchTextDirection, isTrue, reason: 'Flutter turns it round in Urdu');
      }
    });

    test('no screen picks a left/right arrow by the text direction (that flips a mirrored icon back)', () {
      final offenders = <String>[];
      for (final f in Directory('lib').listSync(recursive: true).whereType<File>().where((f) => f.path.endsWith('.dart'))) {
        final src = f.readAsStringSync();
        if (RegExp(r'(rtl|TextDirection\.rtl)\s*\?\s*Icons\.\w*(left|right|back|forward)').hasMatch(src)) offenders.add(f.path);
      }
      expect(offenders, isEmpty);
    });
  });

  group('bug 4: mixed Latin + Urdu lines', () {
    test('bidiIsolate seals a part in its own direction and never twice', () {
      expect(bidiIsolate('Class 10 - B'), '${_lri}Class 10 - B$_pdi');
      expect(bidiIsolate('3 حاضر'), '${_rli}3 حاضر$_pdi');
      expect(bidiIsolate('26'), '\u206826$_pdi');
      expect(bidiIsolate(bidiIsolate('Class 10 - B')), bidiIsolate('Class 10 - B'));
      expect(bidiIsolate(''), '');
    });

    test('joinDot: plain in English, every part sealed in an Urdu line; empty parts dropped', () {
      expect(joinDot(['Class 10 - B', '', null, '3 present']), 'Class 10 - B · 3 present');
      expect(joinDot(['Class 10 - B', '3 حاضر']), '${_lri}Class 10 - B$_pdi · ${_rli}3 حاضر$_pdi');
      expect(joinDot(['Class 10 - B', '26'], rtl: true), '${_lri}Class 10 - B · 26$_pdi', reason: 'no Urdu in it: one English phrase');
      expect(joinDot(['Mathematics', idText('STD-LHR001-0030')], rtl: true), '${_lri}Mathematics · STD-\u2060LHR001-\u20600030$_pdi');
      expect(joinDot(['Class 10 - B', '26 دسمبر 2026'], rtl: true), '${_lri}Class 10 - B$_pdi · ${_rli}26 دسمبر 2026$_pdi');
      expect(['a', 'b'].dots(false), 'a · b');
    });

    test('IDs and amounts cannot break across lines', () {
      expect(unbroken('STD-LHR001-0030'), 'STD-\u2060LHR001-\u20600030');
      expect(unbroken('Rs 54,000'), 'Rs\u00A054,000');
      expect(unbroken(unbroken('A-B')), unbroken('A-B'));
      expect(idText('STD-LHR001-0030'), '${_lri}STD-\u2060LHR001-\u20600030$_pdi');
      expect(plainText(idText('STD-LHR001-0030')), 'STD-LHR001-0030');
      expect(fmtMoney(54000), 'Rs\u00A054,000');
    });

    test('Urdu relative time says «پہلے»', () {
      final now = DateTime.now();
      expect(fmtAgo(now.subtract(const Duration(days: 2, minutes: 1)), 'ur'), '2 دن پہلے');
      expect(fmtAgo(now.subtract(const Duration(hours: 3, minutes: 1)), 'ur'), '3 گھنٹے پہلے');
      expect(fmtAgo(now.subtract(const Duration(minutes: 5, seconds: 5)), 'ur'), '5 منٹ پہلے');
      expect(fmtAgo(now.subtract(const Duration(days: 2, minutes: 1))), '2 d');
    });

    test('a Latin value dropped into an Urdu sentence is sealed; numbers and Urdu values are not', () {
      expect(translate('ur', '{name} and their parents', {'name': 'Ali Raza'}), '${_lri}Ali Raza$_pdi اور ان کے والدین');
      expect(translate('ur', '{name} and their parents', {'name': 'علی رضا'}), 'علی رضا اور ان کے والدین');
      expect(translate('ur', '{n} months', {'n': 3}), '3 ماہ');
      expect(translate('en', '{name} and their parents', {'name': 'Ali Raza'}), 'Ali Raza and their parents');
    });
  });

  group('bug 3: Urdu wording', () {
    test('the labels the review found in English have Urdu now', () {
      expect(urduStrings['In 3 days'], '3 دن میں');
      expect(urduStrings['In 1 week'], '1 ہفتے میں');
      expect(urduStrings['School office'], 'اسکول کا دفتر');
      expect(urduStrings['Completed'], 'مکمل');
      expect(urduStrings['Meet the teacher'], 'استاد سے ملاقات');
      for (final c in [...homeworkChoicesForTest, ...ContactGroup.values.map((g) => g.title)]) {
        expect(urduStrings.containsKey(c), isTrue, reason: c);
      }
    });

    test('the brand is spelled one way in Urdu (the website\'s «اکاڈیوو») and never left in Latin', () {
      for (final e in urduStrings.entries) {
        expect(e.value.contains('اکیڈیوو'), isFalse, reason: e.key);
        expect(e.value.contains('Acadivo'), isFalse, reason: e.key);
      }
    });

    test('no Urdu button says "PTM"', () {
      expect(urduStrings.values.where((v) => v.contains('PTM')), isEmpty);
    });

    test('built-in plan feature lines are shown in Urdu, the super admin\'s own text as written', () {
      expect(planText('Everything in Free', 'ur'), 'مفت پلان کی ہر چیز');
      expect(planText('SMS alerts', 'ur'), 'ایس ایم ایس اطلاعات');
      expect(planText('Everything in Free', 'en'), 'Everything in Free');
      expect(planText('Free swimming lessons', 'ur'), 'Free swimming lessons');
    });
  });

  group('bug 2: Record payment', () {
    test('cash gets a dated reference; the price follows the billing period', () {
      expect(cashReference(DateTime(2026, 12, 26, 14, 5)), 'CASH-20261226-1405');
      const plan = {'priceMonthly': 2999, 'priceYearly': 29990};
      expect(planPrice(plan, 'MONTHLY'), 2999);
      expect(planPrice(plan, 'YEARLY'), 29990);
      expect(planPrice(null, 'YEARLY'), 0);
    });

    test('the form values make a payment, or a free grant only when "Give free" was chosen', () {
      expect(paymentFromForm({'payKind': payKindPaid, 'paymentMethod': 'CASH', 'paymentReference': 'R-9', 'paymentAmount': 2999}),
          {'method': 'CASH', 'reference': 'R-9', 'amount': 2999});
      expect(() => paymentFromForm({'paymentMethod': 'CASH'}), throwsA(anything), reason: 'no silent free grant');
      expect(() => paymentFromForm({'payKind': payKindPaid, 'paymentMethod': 'CASH', 'paymentReference': 'R-9', 'paymentAmount': 0}), throwsA(anything),
          reason: 'a payment of Rs 0 is not a payment: free is its own choice');
      expect(paymentFromForm({'payKind': payKindFree}), isNull);
    });

    testWidgets('school plan: period price on the chips, amount prefilled, nothing saved without the reference, payment sent', (tester) async {
      await _phone(tester, 1400);
      final adapter = _adapter('SUPER_ADMIN', (r) {
        if (r.path == ApiConstants.superSchools) {
          return (200, ok([
            {'id': 's1', 'name': 'Iqra Model School', 'code': 'MUX001', 'city': 'Multan'},
            {'id': 's2', 'name': 'Allama Iqbal Public School', 'code': 'LHR001', 'city': 'Lahore'},
          ]));
        }
        if (r.path == ApiConstants.superPlans) {
          return (200, ok([
            {'id': 'p1', 'name': 'Basic', 'tier': 'BASIC', 'priceMonthly': 2999, 'priceYearly': 29990},
            {'id': 'p2', 'name': 'Standard', 'tier': 'STANDARD', 'priceMonthly': 6999, 'priceYearly': 69990},
          ]));
        }
        if (r.path == ApiConstants.superSchoolSubscription('s1')) return (201, ok({'change': 'UPGRADE', 'warnings': <String>[]}));
        return null;
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AssignPlanScreen()), adapter: adapter));
      await tester.pumpAndSettle();

      await tester.tap(find.byKey(const Key('field-schoolId-s1')));
      await tester.pumpAndSettle();
      expect(findPlain('Basic — Rs 29,990'), findsOneWidget, reason: 'yearly is chosen');
      await tester.tap(find.byKey(const Key('field-billingCycle-MONTHLY')));
      await tester.pumpAndSettle();
      expect(findPlain('Basic — Rs 2,999'), findsOneWidget, reason: 'the chips show the price of the chosen period');
      expect(findPlain('Basic — Rs 29,990'), findsNothing);
      await tester.tap(find.byKey(const Key('field-planId-p1')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('form-next')));
      await tester.pumpAndSettle();

      // Step 2: what is being paid for, the amount already filled in.
      expect(find.byKey(const Key('assign-summary')), findsOneWidget);
      expect(findPlainContaining('Iqra Model School · Basic (Monthly)\nRs 2,999'), findsOneWidget);
      expect(find.widgetWithText(TextFormField, '2999'), findsOneWidget);

      // Save with no reference: refused in words, nothing reaches the server.
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      expect(find.text('Please enter: Reference / transaction ID'), findsOneWidget);
      expect(adapter.to(ApiConstants.superSchoolSubscription('s1')), isEmpty);

      // The red message leaves as soon as the field is filled (review bug 6).
      await tester.enterText(find.widgetWithText(TextFormField, 'Reference / transaction ID'), 'TID-77');
      await tester.pumpAndSettle();
      expect(find.text('Please enter: Reference / transaction ID'), findsNothing);

      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      final body = adapter.to(ApiConstants.superSchoolSubscription('s1')).single.data as Map;
      expect(body['planId'], 'p1');
      expect(body['billingCycle'], 'MONTHLY');
      expect(body['payment'], {'method': 'BANK_TRANSFER', 'reference': 'TID-77', 'amount': 2999});
      // The success sheet says what was saved.
      expect(find.text('Payment recorded'), findsOneWidget);
      expect(findPlainContaining('Rs 2,999'), findsWidgets);
    });

    testWidgets('school plan: cash fills a reference; "Give free" hides the payment and sends none', (tester) async {
      await _phone(tester, 1400);
      final adapter = _adapter('SUPER_ADMIN', (r) {
        if (r.path == ApiConstants.superPlans) {
          return (200, ok([
            {'id': 'p1', 'name': 'Basic', 'tier': 'BASIC', 'priceMonthly': 2999, 'priceYearly': 29990},
            {'id': 'p2', 'name': 'Standard', 'tier': 'STANDARD', 'priceMonthly': 6999, 'priceYearly': 69990},
          ]));
        }
        if (r.path == ApiConstants.superSchoolSubscription('s9')) return (201, ok({'change': 'RENEWAL'}));
        return null;
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AssignPlanScreen(schoolId: 's9', schoolName: 'Iqra Model School')), adapter: adapter));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('field-planId-p2')));
      await tester.pumpAndSettle();
      await tester.tap(find.byKey(const Key('form-next')));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextFormField, '69990'), findsOneWidget);

      await tester.tap(find.byKey(const Key('field-paymentMethod-CASH')));
      await tester.pumpAndSettle();
      expect(find.byWidgetPredicate((w) => w is EditableText && w.controller.text.startsWith('CASH-20')), findsOneWidget);

      await tester.tap(find.byKey(const Key('field-payKind-FREE')));
      await tester.pumpAndSettle();
      expect(find.text('Amount received (Rs)'), findsNothing);
      expect(find.text('Reference / transaction ID'), findsNothing);
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      final body = adapter.to(ApiConstants.superSchoolSubscription('s9')).single.data as Map;
      expect(body.containsKey('payment'), isFalse);
      expect(find.text('Plan given free'), findsOneWidget);
      expect(find.textContaining('No payment was saved'), findsOneWidget);
    });

    testWidgets('student AI plan: a payment needs reference and amount; free is its own choice', (tester) async {
      await _phone(tester, 1800);
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.login) return (200, ok(loginPayload('SUPER_ADMIN')));
        if (r.method == 'GET') {
          return (200, ok({
            'student': {'id': 'u1', 'uniqueId': 'STD-LHR001-0001', 'firstName': 'Ali', 'lastName': 'Raza', 'isCurrent': true},
            'school': {'name': 'Allama Iqbal Public School'},
            'parents': <Object>[],
            'subscription': null,
            'plan': {'priceMonthly': 199, 'dailyLimit': 20, 'enabled': true},
          }));
        }
        return (201, ok({'extended': false, 'warnings': <String>[]}));
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: GrantStudentAiScreen(student: 'STD-LHR001-0001')), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('grant-student')), findsOneWidget);
      // price × months is filled in
      expect(tester.widget<TextField>(find.byKey(const Key('grant-amount'))).controller!.text, '199');
      await tester.tap(find.byKey(const Key('grant-months-3')));
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(find.byKey(const Key('grant-amount'))).controller!.text, '597');

      await tester.tap(find.byKey(const Key('grant-save')));
      await tester.pumpAndSettle();
      expect(find.text('Enter the payment reference (at least 2 characters).'), findsOneWidget);
      expect(adapter.requests.where((r) => r.method == 'POST' && r.path != ApiConstants.login), isEmpty, reason: 'no silent free grant');

      await tester.tap(find.byKey(const Key('grant-kind-FREE')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('grant-reference')), findsNothing);
      expect(find.byKey(const Key('grant-free-hint')), findsOneWidget);
      await tester.tap(find.byKey(const Key('grant-save')));
      await tester.pumpAndSettle();
      final post = adapter.requests.where((r) => r.method == 'POST' && r.path != ApiConstants.login).single.data as Map;
      expect(post.containsKey('payment'), isFalse);
      expect(post['months'], 3);
      expect(find.text('Student AI plan switched on'), findsOneWidget);
    });
  });

  group('bug 6: field errors clear while typing', () {
    testWidgets('after a refused Save the message goes as soon as the field is filled', (tester) async {
      await _phone(tester);
      await tester.pumpWidget(testApp(FormPage(
        title: 'T',
        fields: const [FieldSpec('name', 'Class name', minLength: 2), FieldSpec('room', 'Room', required: false)],
        onSubmit: (_, __) async {},
      ), adapter: _none));
      await tester.pumpAndSettle();
      await tester.enterText(find.widgetWithText(TextFormField, 'Class name'), '');
      expect(find.text('Please enter: Class name'), findsNothing, reason: 'no red before the first Save');
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      expect(find.text('Please enter: Class name'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextFormField, 'Class name'), 'Class 6');
      await tester.pumpAndSettle();
      expect(find.text('Please enter: Class name'), findsNothing);
    });

    testWidgets('a hidden field is neither checked nor sent; a self-filling field stops following once typed in', (tester) async {
      await _phone(tester);
      Map<String, dynamic>? sent;
      await tester.pumpWidget(testApp(FormPage(
        title: 'T',
        fields: [
          const FieldSpec('kind', 'Kind', type: FieldType.choice, initial: 'A', options: [Choice('A', 'Alpha'), Choice('B', 'Beta')], translateOptions: false),
          FieldSpec('extra', 'Extra', visibleWhen: (v) => v['kind'] == 'B'),
          FieldSpec('auto', 'Auto', type: FieldType.number, autoValue: (v, _) => v['kind'] == 'B' ? 20 : 10),
        ],
        onSubmit: (v, _) async => sent = v,
      ), adapter: _none));
      await tester.pumpAndSettle();
      expect(find.text('Extra'), findsNothing);
      await tester.tap(find.byKey(const Key('field-kind-B')));
      await tester.pumpAndSettle();
      expect(find.text('Extra'), findsOneWidget);
      expect(find.widgetWithText(TextFormField, '20'), findsOneWidget);
      await tester.enterText(find.widgetWithText(TextFormField, '20'), '15');
      await tester.tap(find.byKey(const Key('field-kind-A')));
      await tester.pumpAndSettle();
      expect(find.widgetWithText(TextFormField, '15'), findsOneWidget, reason: 'typed by hand: left alone');
      await tester.tap(find.byKey(const Key('form-submit')));
      await tester.pumpAndSettle();
      expect(sent, {'kind': 'A', 'auto': 15});
    });
  });

  group('bug 7: marks of a published term', () {
    testWidgets('the lock is shown on load: banner, read-only fields, no Save', (tester) async {
      await _phone(tester);
      const cs = ClassSection(classId: 'c10', sectionId: 'a', className: 'Class 10', sectionName: 'A', subjects: [(id: 'm', name: 'Maths')]);
      final adapter = _adapter('TEACHER', (r) {
        if (r.path == ApiConstants.exams) {
          return (200, ok([
            {'id': 'e1', 'name': 'First term', 'maxMarks': 100}
          ]));
        }
        if (r.path == ApiConstants.teacherClassStudents('c10')) {
          return (200, ok([
            {'id': 's1', 'firstName': 'Fahad', 'lastName': 'Chaudhry Muhammad Aslam', 'rollNumber': '7', 'uniqueId': 'STD-LHR001-0007'},
            {'id': 's2', 'firstName': 'Sara', 'lastName': 'Khan', 'rollNumber': '8'},
          ]));
        }
        if (r.path == ApiConstants.examMarksSheet('e1')) {
          return (200, ok({
            'lockedCount': 2,
            'students': [
              {'studentId': 's1', 'locked': true, 'obtainedMarks': 81, 'isAbsent': false},
              {'studentId': 's2', 'locked': true, 'obtainedMarks': null, 'isAbsent': true},
            ],
          }));
        }
        return null;
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: MarksEntryScreen(classSection: cs)), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('marks-locked')), findsOneWidget);
      final field = tester.widget<TextField>(find.byKey(const Key('marks-0')));
      expect(field.enabled, isFalse);
      expect(field.controller!.text, '81', reason: 'saved marks are shown');
      expect(find.text('Save marks'), findsNothing);
      expect(find.text('Nothing to save: these results are published.'), findsOneWidget);
      // The ID no longer squeezes the name: the roll number is on the tile.
      expect(find.textContaining('STD-LHR001-0007'), findsNothing);
      expect(tester.widget<Text>(find.text('Fahad Chaudhry Muhammad Aslam')).maxLines, 2);
    });
  });

  group('bug 9: report request', () {
    test('a teacher with a waiting request is skipped; the next free one is preselected', () {
      final teachers = [
        {'id': 't1', 'isClassTeacher': true},
        {'id': 't2'},
        {'id': 't3'},
      ];
      final asked = teachersAlreadyAsked([
        {'status': 'PENDING', 'teacherId': 't1'},
        {'status': 'COMPLETED', 'teacherId': 't2'},
        {'status': 'pending', 'teacher': {'id': 't9'}},
      ]);
      expect(asked, {'t1', 't9'});
      expect(defaultReportTeacher(teachers), 't1');
      expect(defaultReportTeacher(teachers, asked: asked), 't2');
      expect(defaultReportTeacher(teachers, asked: {'t1', 't2', 't3'}), isNull);
    });
  });

  group('bug 10: canteen', () {
    test('a day can be ordered for only when it is open and has a menu', () {
      expect(canOrderOn({'orderingOpen': true, 'items': [{'id': 'i1'}]}), isTrue);
      expect(canOrderOn({'orderingOpen': false, 'items': [{'id': 'i1'}]}), isFalse);
      expect(canOrderOn({'orderingOpen': true, 'items': <Object>[]}), isFalse);
    });

    test('what is already ordered per day leaves cancelled orders out', () {
      expect(
          orderedPerDay([
            {'forDate': '2026-12-28', 'total': 200, 'status': 'PLACED'},
            {'forDate': '2026-12-28T00:00:00.000Z', 'total': 70, 'status': 'READY'},
            {'forDate': '2026-12-28', 'total': 500, 'status': 'CANCELLED'},
            {'forDate': '2026-12-29', 'total': 50, 'status': 'PLACED'},
          ]),
          {'2026-12-28': 270, '2026-12-29': 50});
    });

    testWidgets('opens on the first open day and shows what is already ordered beside the limit', (tester) async {
      await _phone(tester, 1400);
      final adapter = _adapter('PARENT', (r) {
        if (r.path == ApiConstants.canteenWallet('c1')) return (200, ok({'balance': 1500, 'dailyLimit': 400, 'todaySpent': 0}));
        if (r.path == ApiConstants.canteenMenu) {
          final open = r.queryParameters['date'] == pkDay(2);
          return (200, ok({
            'orderingOpen': open,
            'cutoff': '09:00',
            'items': open
                ? [
                    {'id': 'i1', 'nameEn': 'Biryani', 'price': 180}
                  ]
                : <Object>[],
          }));
        }
        if (r.path == ApiConstants.canteenOrders) {
          return (200, ok([
            {'id': 'o1', 'forDate': pkDay(2), 'total': 270, 'status': 'PLACED'}
          ]));
        }
        return null;
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: CanteenFamilyScreen(studentId: 'c1', childName: 'Ali')), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('Biryani'), findsOneWidget, reason: 'today and tomorrow are closed: the day after is shown');
      expect(find.text('Ordering is closed for this day'), findsNothing);
      expect(find.byKey(const Key('canteen-day-spent')), findsOneWidget);
      expect(findPlainContaining('Already ordered for this day: Rs 270 · Rs 130 left of the daily limit'), findsOneWidget);
    });
  });

  group('P1 11: attendance class list', () {
    testWidgets('classes already marked today carry a tick and come last', (tester) async {
      await _phone(tester);
      final adapter = _adapter('TEACHER', (r) {
        if (r.path == ApiConstants.teacherClasses) {
          return (200, ok([
            {'classId': 'c5', 'className': 'Class 5', 'sectionId': 'a', 'sectionName': 'A', 'studentCount': 30},
            {'classId': 'c6', 'className': 'Class 6', 'sectionId': 'b', 'sectionName': 'B', 'studentCount': 28},
          ]));
        }
        if (r.path == ApiConstants.attendanceClassSheet) {
          return (200, ok({'isMarked': r.queryParameters['classId'] == 'c5', 'students': <Object>[]}));
        }
        return null;
      });
      await tester.pumpWidget(testApp(const _SignedIn(child: AttendanceClassPicker()), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('class-done-c5|a')), findsOneWidget);
      expect(find.byKey(const Key('class-done-c6|b')), findsNothing);
      expect(tester.getTopLeft(find.text('Class 6 - B')).dy, lessThan(tester.getTopLeft(find.text('Class 5 - A')).dy), reason: 'still to mark comes first');
      expect(find.text('1 of 2 classes still to mark today'), findsOneWidget);
    });
  });

  group('P1 12: office home', () {
    test('Fee collection and Add student lead the six daily tiles; teacher activity and meetings moved down', () {
      final office = AppUser.fromJson(userJson('ADMIN'));
      final sections = homeSections(UserRole.admin, featuresFor(office));
      expect(sections.first.primary, isTrue);
      expect(sections.first.features.map((f) => f.id).toList(), ['fee-collection', 'new-student', 'people', 'notify', 'attendance', 'notices']);
      final later = sections.skip(1).expand((s) => s.features).map((f) => f.id);
      expect(later, containsAll(['teacher-activity', 'ptm']));
      // Nothing is lost or shown twice.
      expect(sections.expand((s) => s.features).map((f) => f.id).toList()..sort(), featuresFor(office).map((f) => f.id).toList()..sort());
    });
  });

  group('P2', () {
    testWidgets('19: a toast floats above the fixed bottom bar of the page', (tester) async {
      await _phone(tester);
      late BuildContext page;
      await tester.pumpWidget(testApp(Scaffold(
        body: Column(children: [
          Expanded(child: Builder(builder: (c) {
            page = c;
            return const SizedBox.expand();
          })),
          const StickyBar(child: SizedBox(height: 60, child: Text('Save'))),
        ]),
      ), adapter: _none));
      await tester.pumpAndSettle();
      expect(StickyBarMark.stickyBarHeight(), greaterThanOrEqualTo(60));
      showToast(page, 'Marks cannot be more than 100', error: true);
      await tester.pumpAndSettle();
      final toastBottom = tester.getBottomLeft(find.text('Marks cannot be more than 100')).dy;
      final barTop = tester.getTopLeft(find.byType(StickyBar)).dy;
      expect(toastBottom, lessThanOrEqualTo(barTop), reason: 'the message must not cover the button');
    });

    test('25: the alumni home shows the earliest event that has not started yet', () {
      final now = DateTime(2026, 12, 26, 12);
      final posts = [
        {'id': 'old', 'eventAt': '2026-12-01T10:00:00.000Z'},
        {'id': 'later', 'eventAt': '2027-02-01T10:00:00.000Z'},
        {'id': 'next', 'eventAt': '2027-01-05T10:00:00.000Z'},
        {'id': 'news'},
      ];
      expect(nextUpcomingEvent(posts, now)?['id'], 'next');
      expect(nextUpcomingEvent([posts.first, posts.last], now), isNull);
    });

    testWidgets('21: a text box takes the direction of what is typed', (tester) async {
      final c = TextEditingController();
      await tester.pumpWidget(testApp(
          Scaffold(body: TypedDirection(controller: c, builder: (_, dir) => TextField(controller: c, textDirection: dir))),
          adapter: _none, locale: const Locale('ur')));
      await tester.pumpAndSettle();
      expect(tester.widget<TextField>(find.byType(TextField)).textDirection, isNull, reason: 'empty: the app direction');
      await tester.enterText(find.byType(TextField), 'When is the test?');
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).textDirection, TextDirection.ltr);
      await tester.enterText(find.byType(TextField), 'ٹیسٹ کب ہے؟');
      await tester.pump();
      expect(tester.widget<TextField>(find.byType(TextField)).textDirection, TextDirection.rtl);
    });
  });
}

/// The deadline chips of the homework form.
const homeworkChoicesForTest = ['Tomorrow', 'In 3 days', 'In 1 week'];
