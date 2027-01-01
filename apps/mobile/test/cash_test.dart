// The cash office on the phone (docs/CASH_OFFICE_CONTRACT.md): sums and words, then the
// screens of the school cashier, the super cashier and the office, driven as a person would,
// against answers shaped as the contract says (test/cash_fixtures.dart).
import 'dart:convert';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/cash/cash_common.dart';
import 'package:acadivo/features/cash/cash_desk.dart';
import 'package:acadivo/features/cash/cash_drawer.dart';
import 'package:acadivo/features/cash/cash_office.dart';
import 'package:acadivo/features/cash/plan_desk.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/services/app_actions.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'cash_fixtures.dart';
import 'helpers.dart';

const _people = {
  'CASHIER': ('CSH-LHR001-0001', 'Nadia', 'Hussain'),
  'SUPER_CASHIER': ('SC-0001', 'Imran', 'Qureshi'),
  'PRINCIPAL': ('PRN-LHR001-0001', 'Farooq', 'Ahmad'),
  'ADMIN': ('ADM-LHR001-0001', 'Rashid', 'Mahmood'),
  'SUPER_ADMIN': ('SA-0001', 'Abdul', 'Qadir'),
};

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

/// A fake API: GETs from [routes] (as the gallery does), writes from [writes] keyed
/// `"POST /path"`; a write handler may return `(status, body)` to refuse.
FakeAdapter _api(String role, Map<String, Object?> routes, {Map<String, Object? Function(RequestOptions q)> writes = const {}}) => FakeAdapter((q) {
      if (q.path == ApiConstants.login) {
        final p = _people[role]!;
        return (200, ok({
          'user': {'id': role == 'CASHIER' ? 'csh-1' : 'me', 'uniqueId': p.$1, 'role': role, 'tenantId': 't-1', 'firstName': p.$2, 'lastName': p.$3, 'tenant': {'name': 'Allama Iqbal Public School'}},
          'tokens': {'accessToken': 'a', 'refreshToken': 'r'},
        }));
      }
      if (q.method != 'GET') {
        final w = writes['${q.method} ${q.path}'];
        if (w == null) return (404, err('No such route in this test: ${q.method} ${q.path}', code: 'NOT_FOUND'));
        final r = w(q);
        return r is (int, Object?) ? r : (q.method == 'POST' ? 201 : 200, ok(r));
      }
      final hit = routes[q.path];
      if (hit != null) return (200, hit is Map && hit.containsKey('success') ? hit : ok(hit is Function ? hit(q) : hit));
      for (final e in routes.entries) {
        if (e.key.endsWith('*') && q.path.startsWith(e.key.substring(0, e.key.length - 1))) return (200, ok(e.value));
      }
      return (200, ok(<String, dynamic>{}));
    });

Future<void> _show(WidgetTester tester, FakeAdapter adapter, Widget screen, {Locale locale = const Locale('en'), ThemeMode theme = ThemeMode.light, Size size = const Size(390, 900), double? textScale}) async {
  tester.view.physicalSize = size * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  if (textScale != null) {
    tester.platformDispatcher.textScaleFactorTestValue = textScale;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }
  await tester.pumpWidget(testApp(_SignedIn(child: screen), adapter: adapter, locale: locale, themeMode: theme));
  await tester.pumpAndSettle();
}

Future<void> _tap(WidgetTester tester, String key) async {
  final f = find.byKey(Key(key));
  await tester.ensureVisible(f.first);
  await tester.pumpAndSettle();
  await tester.tap(f.first);
  await tester.pumpAndSettle();
}

/// The amount shown by the [Money] widget with [key] ("Rs 5,500").
String _money(WidgetTester tester, String key) =>
    plainText(tester.widget<Text>(find.descendant(of: find.byKey(Key(key)), matching: find.byType(Text))).data!);

/// Runs [body] and fails with where an overflow is (file and line of the widget), not only that there is one.
Future<void> _noOverflow(WidgetTester tester, Future<void> Function() body) async {
  final seen = <String>[];
  final before = FlutterError.onError;
  FlutterError.onError = (d) => seen.add(d.toString());
  try {
    await body();
  } finally {
    FlutterError.onError = before;
  }
  if (seen.isEmpty) return;
  final where = RegExp(r'(overflowed by [^\n]+)|(lib/features/[^\s]+\.dart:\d+)');
  fail({for (final s in seen) where.allMatches(s).map((m) => m.group(0)).take(2).join(' at ')}.join('\n'));
}

Map<String, dynamic> _body(FakeAdapter a, String method, String path) => Map<String, dynamic>.from(a.requests.lastWhere((r) => r.method == method && r.path == path).data as Map);
int _count(FakeAdapter a, String method, String path) => a.requests.where((r) => r.method == method && r.path == path).length;

Map<String, dynamic> get _bill => Map<String, dynamic>.from((studentFees['records']! as List)[1] as Map);

void main() {
  group('sums and words', () {
    test('a note-by-note count adds up', () {
      expect(countedTotal({5000: 6, 1000: 12, 500: 4, 100: 2, 50: 1}), 44250);
      expect(countedTotal({}), 0);
      expect(countedTotal({75: 2, 1: 3, 5000: -4}), 153);
      expect(kDenominations, [5000, 1000, 500, 100, 75, 50, 20, 10, 5, 2, 1]);
    });
    test('money boxes', () {
      expect(parseAmount('5,500'), 5500);
      expect(parseAmount(' 12.5 '), 12.5);
      expect(parseAmount('0'), isNull);
      expect(parseAmount('abc'), isNull);
      expect(plainAmount(5500), '5500');
      expect(plainAmount(5500.0), '5500');
      expect(plainAmount(12.5), '12.5');
    });
    test('cash needs an open drawer, every other method its reference', () {
      expect(counterPaymentProblem(method: 'CASH', reference: '', drawerOpen: true), isNull);
      expect(counterPaymentProblem(method: 'CASH', reference: '', drawerOpen: false), contains('drawer is closed'));
      expect(counterPaymentProblem(method: 'BANK_TRANSFER', reference: ' ', drawerOpen: false), contains('transaction or slip number'));
      expect(counterPaymentProblem(method: 'CHEQUE', reference: 'CHQ-1', drawerOpen: false), isNull);
    });
    test('a plan payment is the plan price × periods, never typed', () {
      final standard = (planCatalog['plans']! as List)[1] as Map<String, dynamic>;
      expect(planAmount(standard, yearly: false, periods: 3), 20997);
      expect(planAmount(standard, yearly: true, periods: 2), 139980);
      expect(planAmount(const {}, yearly: false, periods: 5), 0);
    });
    test('difference and plan end in words', () {
      expect(differenceWords(0).$2, Tone.good);
      expect(differenceWords(-50), ('{amount} short', Tone.bad));
      expect(differenceWords(20), ('{amount} over', Tone.warn));
      expect(planEndWords(-3).$1, 'Ended {n} days ago');
      expect(planEndWords(-3).$2, {'n': 3});
      expect(planEndWords(-3).$3, Tone.bad);
      expect(planEndWords(0).$1, 'Ends today');
      expect(planEndWords(4).$3, Tone.warn);
      expect(planEndWords(212).$3, Tone.good);
      expect(planEndWords(null).$1, 'No end date');
    });
    test('which receipts a cashier may ask to take back', () {
      expect(canAskReversal(feeReceipts[0]), isTrue);
      expect(canAskReversal(feeReceipts[2]), isFalse, reason: 'canteen top-up');
      expect(canAskReversal(feeReceipts[3]), isFalse, reason: 'already asked');
      expect(canAskReversal(feeReceipts[5]), isFalse, reason: 'already reversed');
      expect(canAskReversal({...feeReceipts[0], 'gateway': 'jazzcash'}), isFalse, reason: 'online payments are refunded at the gateway');
      expect(canAskReversal(planPayments[0]), isTrue, reason: 'a plan payment row has kind, no source');
      expect(receiptPdfPath(feeReceipts[0]), '/fee/payments/41/receipt.pdf');
      expect(receiptPdfPath(planPayments[0]), '/cash/plans/payments/71/receipt.pdf');
      expect(receiptPdfPath(feeReceipts[2]), isNull);
    });
    test('both spellings of EasyPaisa read the same; states have words', () {
      expect(payMethodLabel('EASYPAYSA'), payMethodLabel('EASYPAISA'));
      expect(feePayMethods.map((m) => m.$1), contains('EASYPAYSA'));
      expect(planPayMethods.map((m) => m.$1), containsAll(['EASYPAISA', 'OTHER']));
      expect(drawerStatus('CONFIRMED').$2, Tone.good);
      expect(reversalStatus('PENDING').$2, Tone.warn);
      for (final lang in ['en', 'ur']) {
        expect(translate(lang, cashSourceLabel('BANK_DEPOSIT')), isNotEmpty);
      }
      expect(translate('ur', 'Cash drawer'), 'کیش دراز');
      expect(translate('ur', 'Take a fee'), 'فیس لیں');
    });
  });

  group('what the app sends (contract bodies)', () {
    late FakeAdapter a;
    late AppActions actions;
    setUp(() {
      a = FakeAdapter((q) => (200, ok(<String, dynamic>{})));
      actions = AppActions(api: fakeApi(a));
    });
    Map<String, dynamic> sent() => jsonDecode(jsonEncode(a.requests.last.data)) as Map<String, dynamic>;

    test('drawer: open, cash out, close by notes, confirm', () async {
      await actions.openCashDrawer(2000, note: ' change ');
      expect(a.requests.last.path, '/cash/session/open');
      expect(sent(), {'openingFloat': 2000, 'note': 'change'});
      await actions.addCashEntry(source: 'BANK_DEPOSIT', amount: 5000, description: 'Deposited', reference: 'HBL-1');
      expect(sent(), {'source': 'BANK_DEPOSIT', 'amount': 5000, 'description': 'Deposited', 'reference': 'HBL-1'});
      await actions.closeCashDrawer(denominations: {5000: 6, 1000: 0, 50: 1}, note: 'short');
      expect(a.requests.last.path, '/cash/session/close');
      expect(sent(), {'denominations': {'5000': 6, '50': 1}, 'note': 'short'});
      await actions.closeCashDrawer(denominations: {5000: 0});
      expect(sent(), {'countedAmount': 0}, reason: 'an empty drawer is a counted sum of 0, not an empty note list');
      await actions.confirmCashDrawer('ses-1', 44250);
      expect(a.requests.last.path, '/cash/sessions/ses-1/confirm');
      expect(sent(), {'receivedAmount': 44250});
    });
    test('fee at the counter: cash has no reference and no date; a transfer carries both', () async {
      await actions.takeFee('fr-1', amount: 5500, method: 'CASH', paidAt: DateTime(2026, 12, 1));
      expect(a.requests.last.path, '/fee/records/fr-1/payments');
      expect(sent(), {'amount': 5500, 'method': 'CASH'});
      await actions.takeFee('fr-1', amount: 5500, method: 'BANK_TRANSFER', reference: 'TXN-9', paidAt: DateTime.utc(2026, 12, 1));
      expect(sent(), {'amount': 5500, 'method': 'BANK_TRANSFER', 'transactionId': 'TXN-9', 'paidAt': '2026-12-01T00:00:00.000Z'});
    });
    test('reversals, plans, wallets', () async {
      await actions.requestReversal('pay-1', ' wrong amount ');
      expect(sent(), {'paymentId': 'pay-1', 'reason': 'wrong amount'});
      await actions.decideReversal('rev-1', approve: false, note: 'slip is right');
      expect(a.requests.last.path, '/cash/reversals/rev-1/reject');
      await actions.receiveSchoolPlanPayment(schoolId: 'sch-1', planId: 'pl-standard', billingCycle: 'MONTHLY', periods: 3, method: 'CASH', amount: 20997);
      expect(sent(), {'schoolId': 'sch-1', 'planId': 'pl-standard', 'billingCycle': 'MONTHLY', 'periods': 3, 'payment': {'method': 'CASH', 'amount': 20997}});
      await actions.receiveStudentPlanPayment(student: 'std-lhr001-0001', months: 3, method: 'EASYPAISA', amount: 1497, reference: 'EP-1');
      expect(sent(), {'student': 'STD-LHR001-0001', 'months': 3, 'payment': {'method': 'EASYPAISA', 'amount': 1497, 'reference': 'EP-1'}});
      await actions.cashTopUpWallet('st-4', amount: 500, method: 'CASH');
      expect(a.requests.last.path, '/cash/wallets/st-4/topup');
      await actions.payLibraryFine('ln-1');
      expect(a.requests.last.path, '/cash/fines/ln-1/pay');
    });
  });

  group('school cashier', () {
    testWidgets('home: the drawer first, then the jobs, takings and receipts; no chat, no offers', (tester) async {
      final a = _api('CASHIER', cashRoutes());
      await _show(tester, a, const HomeShell(), size: const Size(390, 1600));
      expect(find.byKey(const Key('drawer-open-card')), findsOneWidget);
      expect(findPlain('Rs 44,300'), findsOneWidget);
      for (final id in ['cash-collect', 'cash-dues', 'cash-receipts', 'cash-other', 'cash-drawer']) {
        expect(find.byKey(Key('feature-$id')), findsOneWidget, reason: id);
      }
      expect(find.text('1 take-back request is with the office'), findsOneWidget);
      expect(findPlainContaining('unpaid by 14 students'), findsOneWidget);
      expect(findPlain('Rs 26,750'), findsOneWidget);
      expect(findPlain('Rs 684,500'), findsOneWidget);
      expect(find.byKey(const Key('receipt-41')), findsOneWidget);
      // The website's phone bar: Home, Take a fee, Receipts, Drawer, More. No Messages tab, no
      // unread-messages call, no Offers row; alerts are behind the bell.
      expect(find.byType(NavigationDestination), findsNWidgets(5));
      expect(find.text('Messages'), findsNothing);
      expect(a.to(ApiConstants.messagesUnread), isEmpty);
      await tester.tap(find.text('More'));
      await tester.pumpAndSettle();
      expect(findPlain('CSH-LHR001-0001'), findsOneWidget);
      expect(find.text('Cashier'), findsWidgets);
      expect(find.byKey(const Key('more-offers')), findsNothing);
      expect(find.byKey(const Key('more-feature-cash-drawer')), findsOneWidget);
    });

    testWidgets('home with the drawer closed says so in plain words and opens it from there', (tester) async {
      var open = false;
      final routes = cashRoutes(open: false);
      final a = _api('CASHIER', {
        ...routes,
        ApiConstants.cashDashboard: (RequestOptions q) => {...cashierDashboard, 'session': open ? cashSession() : null},
      }, writes: {
        'POST /cash/session/open': (q) {
          open = true;
          return cashSession(more: {'expected': 1500, 'openingFloat': 1500});
        },
      });
      await _show(tester, a, const HomeShell(), size: const Size(390, 1400));
      expect(find.text('The cash drawer is closed'), findsOneWidget);
      await _tap(tester, 'drawer-open');
      await tester.enterText(find.byKey(const Key('drawer-float')), '1500');
      await _tap(tester, 'drawer-open-save');
      expect(_body(a, 'POST', '/cash/session/open'), {'openingFloat': 1500});
      expect(find.byKey(const Key('drawer-open-card')), findsOneWidget, reason: 'the home reloads and shows the open drawer');
    });

    // In Urdu the notice was so tall that the student found lay behind the keyboard.
    testWidgets('take a fee with the drawer closed: the student found shows above the keyboard', (tester) async {
      final a = _api('CASHIER', cashRoutes(open: false));
      await _show(tester, a, const TakeFeeScreen(), locale: const Locale('ur'), size: const Size(411, 731));
      expect(find.byKey(const Key('drawer-closed-notice')), findsOneWidget);
      await tester.tap(find.byKey(const Key('cash-search')));
      tester.view.viewInsets = const FakeViewPadding(bottom: 300 * 2);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('drawer-closed-notice')), findsOneWidget, reason: 'still told while nothing is typed');
      await tester.enterText(find.byKey(const Key('cash-search')), 'sa');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      final row = tester.getRect(find.byKey(const Key('cash-student-st-1')));
      expect(row.bottom, lessThanOrEqualTo(731 - 300), reason: 'the whole row is above the keyboard');
      tester.view.viewInsets = FakeViewPadding.zero;
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('drawer-closed-notice')), findsOneWidget, reason: 'back when the keyboard is gone');
      expect(tester.widget<EditableText>(find.byType(EditableText)).controller.text, 'sa');
    });

    testWidgets('take a fee: search → dues → amount → yes → receipt → next student', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {'POST /fee/records/fr-1/payments': (q) => feePaid});
      await _show(tester, a, const TakeFeeScreen());
      expect(find.text('Who is paying?'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('cash-search')), 'sa');
      await tester.pump(const Duration(milliseconds: 400));
      await tester.pumpAndSettle();
      expect(a.to(ApiConstants.cashStudents).last.queryParameters, {'search': 'sa'});
      expect(find.text('Sara Iqbal'), findsOneWidget);
      expect(find.text('All paid'), findsOneWidget, reason: 'Sana owes nothing');
      await _tap(tester, 'cash-student-st-1');
      // Dues: the oldest bill first, with the solid button.
      expect(findPlain('Rs 11,000'), findsOneWidget);
      expect(find.text('2 bills to pay'), findsOneWidget);
      final bills = tester.widgetList(find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('bill-fr-'))).map((w) => (w.key! as ValueKey<String>).value).toList();
      expect(bills, ['bill-fr-1', 'bill-fr-2']);
      expect(tester.widget(find.byKey(const Key('bill-take-fr-1'))), isA<FilledButton>());
      await _tap(tester, 'bill-take-fr-1');
      // The amount is filled in; cash is chosen; one clear yes.
      expect(tester.widget<TextFormField>(find.descendant(of: find.byKey(const Key('counter-amount')), matching: find.byType(TextFormField))).controller!.text, '5500');
      await _tap(tester, 'counter-save');
      expect(findPlainContaining('Take Rs 5,500 from Sara Iqbal?'), findsOneWidget);
      expect(_count(a, 'POST', '/fee/records/fr-1/payments'), 0, reason: 'nothing is sent before the yes');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_body(a, 'POST', '/fee/records/fr-1/payments'), {'amount': 5500, 'method': 'CASH'});
      // The receipt: tick, amount, number, print, next student.
      expect(find.byType(DrawnTick), findsOneWidget);
      expect(_money(tester, 'counter-done-amount'), 'Rs 5,500');
      expect(findPlain('RCP-LHR001-2612-0041'), findsOneWidget);
      expect(find.byKey(const Key('counter-print')), findsOneWidget);
      await _tap(tester, 'counter-next');
      expect(find.byKey(const Key('cash-search')), findsOneWidget, reason: 'back at the search for the next student');
      expect(_count(a, 'POST', '/fee/records/fr-1/payments'), 1);
    });

    testWidgets('a part payment over what is left is refused on the form; a second tap never pays twice', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {'POST /fee/records/fr-1/payments': (q) => feePaid});
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]));
      await tester.enterText(find.descendant(of: find.byKey(const Key('counter-amount')), matching: find.byType(TextFormField)), '9000');
      await _tap(tester, 'counter-save');
      expect(findPlainContaining('more than what is left'), findsOneWidget);
      expect(find.text('Yes, received'), findsNothing);
      await tester.enterText(find.descendant(of: find.byKey(const Key('counter-amount')), matching: find.byType(TextFormField)), '2000');
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_body(a, 'POST', '/fee/records/fr-1/payments')['amount'], 2000);
      expect(_count(a, 'POST', '/fee/records/fr-1/payments'), 1);
    });

    testWidgets('drawer closed: cash is stopped up front with one button; a bank payment still goes with its reference', (tester) async {
      var open = false;
      final a = _api('CASHIER', {...cashRoutes(open: false), ApiConstants.cashSessionCurrent: (RequestOptions q) => currentDrawer(open: open)}, writes: {
        'POST /fee/records/fr-1/payments': (q) => feePaid,
        'POST /cash/session/open': (q) {
          open = true;
          return cashSession();
        },
      });
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]), size: const Size(390, 1100));
      expect(find.byKey(const Key('drawer-closed-notice')), findsOneWidget);
      expect(find.byKey(const Key('cash-why')), findsOneWidget);
      expect(tester.widget<FilledButton>(find.descendant(of: find.byKey(const Key('counter-save')), matching: find.byType(FilledButton))).onPressed, isNull, reason: 'it does not fail at the end');
      // Another method needs its reference, not the drawer.
      await _tap(tester, 'pay-method-BANK_TRANSFER');
      expect(find.byKey(const Key('drawer-closed-notice')), findsNothing);
      await _tap(tester, 'counter-save');
      expect(find.text('Enter the transaction or slip number of this payment.'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('counter-reference')), 'HBL-778');
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_body(a, 'POST', '/fee/records/fr-1/payments'), {'amount': 5500, 'method': 'BANK_TRANSFER', 'transactionId': 'HBL-778'});
    });

    testWidgets('drawer closed → "Open the drawer" on the pay page → cash can be taken', (tester) async {
      var open = false;
      final a = _api('CASHIER', {...cashRoutes(open: false), ApiConstants.cashSessionCurrent: (RequestOptions q) => currentDrawer(open: open)}, writes: {
        'POST /cash/session/open': (q) {
          open = true;
          return cashSession();
        },
      });
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]), size: const Size(390, 1100));
      await _tap(tester, 'drawer-open');
      await _tap(tester, 'drawer-open-save');
      expect(find.byKey(const Key('drawer-closed-notice')), findsNothing);
      expect(find.byKey(const Key('cash-why')), findsNothing);
      expect(tester.widget<FilledButton>(find.descendant(of: find.byKey(const Key('counter-save')), matching: find.byType(FilledButton))).onPressed, isNotNull);
    });

    testWidgets('the server\'s refusal (drawer closed meanwhile) is shown, nothing is marked paid', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {
        'POST /fee/records/fr-1/payments': (q) => (409, err('The cash drawer is closed. Open the drawer to take cash.', code: 'CASH_DRAWER_CLOSED')),
      });
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]));
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('The cash drawer is closed. Open the drawer to take cash.'), findsWidgets);
      expect(find.byType(DrawnTick), findsNothing);
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });

    testWidgets('unpaid fees: remind one family, then all; take the fee from the row', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {'POST /fee/records/fr-1/remind': (q) => {'sent': 1}, 'POST /fee/reminders/send': (q) => {'sent': 3}});
      await _show(tester, a, const CashDuesScreen());
      expect(find.text('3 families are late'), findsOneWidget);
      expect(findPlain('Rs 12,000'), findsOneWidget);
      await _tap(tester, 'due-remind-st-1');
      await tester.tap(find.text('Send reminder'));
      await tester.pumpAndSettle(const Duration(seconds: 5));
      expect(_count(a, 'POST', '/fee/records/fr-1/remind'), 1);
      expect(find.text('Reminded'), findsOneWidget);
      await _tap(tester, 'dues-remind-all');
      await tester.tap(find.text('Send to all'));
      await tester.pumpAndSettle(const Duration(seconds: 5));
      expect(_count(a, 'POST', '/fee/reminders/send'), 1);
      await _tap(tester, 'due-take-st-1');
      expect(find.text('2 bills to pay'), findsOneWidget);
    });

    testWidgets('receipts: the day\'s list; ask to take one back needs a reason', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {'POST /cash/reversals': (q) => reversal('rev-2', 'PENDING')});
      await _show(tester, a, const CashReceiptsScreen(), size: const Size(390, 1100));
      expect(a.to(ApiConstants.cashDaybook).last.queryParameters['date'], matches(r'^\d{4}-\d{2}-\d{2}$'));
      expect(_money(tester, 'receipts-total'), 'Rs 26,750');
      expect(find.text('Take-back asked'), findsOneWidget);
      expect(find.text('Taken back'), findsOneWidget);
      // A canteen top-up cannot be taken back; a fee receipt can.
      await _tap(tester, 'receipt-39');
      expect(find.byKey(const Key('receipt-reverse')), findsNothing);
      await tester.tapAt(const Offset(20, 20));
      await tester.pumpAndSettle();
      await _tap(tester, 'receipt-41');
      expect(find.byKey(const Key('receipt-pdf')), findsOneWidget);
      await _tap(tester, 'receipt-reverse');
      await _tap(tester, 'note-save');
      expect(find.text('Please write a few words.'), findsOneWidget);
      expect(_count(a, 'POST', '/cash/reversals'), 0);
      await tester.enterText(find.byKey(const Key('note-field')), 'Wrong student');
      await _tap(tester, 'note-save');
      expect(_body(a, 'POST', '/cash/reversals'), {'paymentId': '41', 'reason': 'Wrong student'});
      await tester.pumpAndSettle(const Duration(seconds: 5));
      // The requests tab shows how the office decided; a cashier has no approve button.
      await tester.tap(find.text('Take-back requests'));
      await tester.pumpAndSettle();
      expect(find.text('Waiting for the office'), findsOneWidget);
      expect(find.byKey(const Key('reversal-approve-rev-1')), findsNothing);
    });

    testWidgets('canteen top-up and a library fine', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {
        'POST /cash/wallets/st-4/topup': (q) => {'transactionId': 'tx-1', 'balance': 1140},
        'POST /cash/fines/ln-1/pay': (q) => {'loanId': 'ln-1', 'amount': 250},
      });
      await _show(tester, a, const CashOtherScreen());
      await _tap(tester, 'wallet-st-4');
      await _tap(tester, 'topup-save');
      expect(find.text('Enter the amount you received'), findsOneWidget);
      await _tap(tester, 'topup-quick-500');
      await _tap(tester, 'topup-save');
      expect(_body(a, 'POST', '/cash/wallets/st-4/topup'), {'amount': 500, 'method': 'CASH'});
      expect(findPlainContaining('Canteen wallet now: Rs 1,140'), findsOneWidget);
      await _tap(tester, 'success-done');
      await tester.tap(find.text('Library fines'));
      await tester.pumpAndSettle();
      await _tap(tester, 'fine-take-ln-1');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_count(a, 'POST', '/cash/fines/ln-1/pay'), 1);
      expect(find.text('The library fine is paid.'), findsOneWidget);
    });

    testWidgets('drawer: cash out to the bank needs the slip number', (tester) async {
      final a = _api('CASHIER', cashRoutes(), writes: {'POST /cash/entries': (q) => cashEntry('9', 'OUT', 'BANK_DEPOSIT', 5000, 'Deposited', reference: 'HBL-1')});
      await _show(tester, a, const CashDrawerScreen(), size: const Size(390, 1400));
      expect(_money(tester, 'drawer-expected'), 'Rs 44,300');
      expect(find.byKey(const Key('entry-2')), findsOneWidget);
      await _tap(tester, 'drawer-cash-out');
      await _tap(tester, 'entry-kind-BANK_DEPOSIT');
      await tester.enterText(find.descendant(of: find.byKey(const Key('entry-amount')), matching: find.byType(TextFormField)), '5000');
      await tester.enterText(find.byKey(const Key('entry-what')), 'Deposited in the school account');
      await _tap(tester, 'entry-save');
      expect(find.text('Enter the number on the bank deposit slip.'), findsOneWidget);
      expect(_count(a, 'POST', '/cash/entries'), 0);
      await tester.enterText(find.byKey(const Key('entry-reference')), 'HBL-889120');
      await _tap(tester, 'entry-save');
      expect(_body(a, 'POST', '/cash/entries'), {'source': 'BANK_DEPOSIT', 'amount': 5000, 'description': 'Deposited in the school account', 'reference': 'HBL-889120'});
      expect(findPlainContaining('Voucher no. CV-LHR001-2612-009'), findsOneWidget);
    });

    testWidgets('close: count note by note; a difference asks for a note; then the slip', (tester) async {
      var calls = 0;
      final a = _api('CASHIER', cashRoutes(), writes: {
        'POST /cash/session/close': (q) {
          calls++;
          final body = q.data as Map;
          if (body['note'] == null) {
            return (400, {
              'success': false,
              'message': 'A difference needs a note',
              'error': {'code': 'DIFFERENCE_NOTE_REQUIRED', 'details': {'expected': 44300, 'counted': 44250, 'difference': -50}},
            });
          }
          return cashSession(status: 'CLOSED');
        },
      });
      await _show(tester, a, CloseDrawerScreen(session: cashSession()), size: const Size(390, 1100));
      // Blind count: what the drawer should hold is not shown while counting.
      expect(findPlain('Rs 44,300'), findsNothing);
      await tester.enterText(find.byKey(const Key('note-count-5000')), '6');
      await tester.enterText(find.byKey(const Key('note-count-1000')), '12');
      await tester.enterText(find.byKey(const Key('note-count-500')), '4');
      await _tap(tester, 'note-plus-100');
      await _tap(tester, 'note-plus-100');
      await _tap(tester, 'note-plus-50');
      await _tap(tester, 'note-plus-20');
      await _tap(tester, 'note-minus-20');
      expect(_money(tester, 'count-total'), 'Rs 44,250');
      await _tap(tester, 'count-save');
      expect(findPlainContaining('Your count is Rs 50 short'), findsOneWidget);
      expect(findPlainContaining('You counted Rs 44,250. The drawer should hold Rs 44,300.'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('note-field')), 'Gave Rs 50 too much change');
      await _tap(tester, 'note-save');
      expect(calls, 2);
      expect(_body(a, 'POST', '/cash/session/close'), {'denominations': {'5000': 6, '1000': 12, '500': 4, '100': 2, '50': 1}, 'note': 'Gave Rs 50 too much change'});
      expect(find.byKey(const Key('slip-title')), findsOneWidget);
      expect(findPlain('Rs 50 short'), findsOneWidget);
      expect(find.byKey(const Key('slip-pdf')), findsOneWidget);
    });
  });

  group('super cashier', () {
    testWidgets('home: plan money only', (tester) async {
      final a = _api('SUPER_CASHIER', cashRoutes(platform: true));
      await _show(tester, a, const HomeShell(), size: const Size(390, 1600));
      for (final id in ['plan-receive', 'plan-payments', 'plan-schools', 'cash-drawer']) {
        expect(find.byKey(Key('feature-$id')), findsOneWidget, reason: id);
      }
      expect(find.byKey(const Key('feature-cash-collect')), findsNothing);
      expect(find.byKey(const Key('dues-line')), findsNothing, reason: 'never a school\'s student fees');
      expect(find.text('3 school plans end soon'), findsOneWidget);
      expect(find.text('Plan money received'), findsOneWidget);
      expect(find.byType(NavigationDestination), findsNWidgets(5));
      expect(a.requests.where((r) => r.path.startsWith('/fee')), isEmpty);
    });

    testWidgets('a school pays: plan → months → the amount is worked out → receipt', (tester) async {
      final a = _api('SUPER_CASHIER', cashRoutes(platform: true), writes: {'POST /cash/plans/school-payments': (q) => schoolPlanPaid});
      await _show(tester, a, SchoolPlanPayScreen(school: planSchools[0]), size: const Size(390, 1300));
      // The school's own plan is preselected; one month.
      expect(_money(tester, 'plan-amount-value'), 'Rs 6,999');
      await _tap(tester, 'plan-periods-plus');
      await _tap(tester, 'plan-periods-plus');
      expect(find.text('3 months'), findsOneWidget);
      expect(_money(tester, 'plan-amount-value'), 'Rs 20,997');
      await _tap(tester, 'plan-cycle-yearly');
      expect(find.text('3 years'), findsOneWidget);
      expect(tester.widget<IconButton>(find.byKey(const Key('plan-periods-plus'))).onPressed, isNull, reason: 'yearly: at most 3');
      await _tap(tester, 'plan-cycle-monthly');
      await _tap(tester, 'plan-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_body(a, 'POST', '/cash/plans/school-payments'),
          {'schoolId': 'sch-1', 'planId': 'pl-standard', 'billingCycle': 'MONTHLY', 'periods': 3, 'payment': {'method': 'CASH', 'amount': 20997}});
      expect(_money(tester, 'plan-done-amount'), 'Rs 20,997');
      expect(findPlain('ACD-261231-0072'), findsOneWidget);
      expect(findPlain('3 months'), findsWidgets, reason: 'how long was paid for, from sold');
      expect(find.text('The running plan was extended from its end date.'), findsOneWidget);
      expect(find.byKey(const Key('plan-next')), findsOneWidget);
    });

    testWidgets('a student pays: find by ID, months, amount from the price; a transfer needs its reference', (tester) async {
      final a = _api('SUPER_CASHIER', cashRoutes(platform: true), writes: {
        'POST /cash/plans/student-payments': (q) => {'payment': planPayment('73', 'STUDENT_AI', 1497, 'JAZZCASH', student: {'uniqueId': 'STD-LHR001-0001', 'name': 'Sara Iqbal'}), 'periodEnd': '2027-04-11', 'extended': true},
      });
      await _show(tester, a, const StudentPlanPayScreen(), size: const Size(390, 1300));
      expect(find.text('Find the student first.'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('plan-student-id')), 'std-lhr001-0001');
      await _tap(tester, 'plan-student-find');
      expect(a.to(ApiConstants.cashPlanStudentLookup).last.queryParameters, {'student': 'STD-LHR001-0001'});
      expect(find.byKey(const Key('plan-student-card')), findsOneWidget);
      await _tap(tester, 'plan-months-3');
      expect(_money(tester, 'plan-amount-value'), 'Rs 1,497');
      await _tap(tester, 'pay-method-JAZZCASH');
      await _tap(tester, 'plan-save');
      expect(find.text('Yes, received'), findsNothing, reason: 'the reference is missing');
      await tester.pumpAndSettle(const Duration(seconds: 5));
      await tester.enterText(find.byKey(const Key('plan-reference')), 'JC-5512');
      await _tap(tester, 'plan-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_body(a, 'POST', '/cash/plans/student-payments'), {'student': 'STD-LHR001-0001', 'months': 3, 'payment': {'method': 'JAZZCASH', 'amount': 1497, 'reference': 'JC-5512'}});
      expect(find.byType(DrawnTick), findsOneWidget);
    });

    testWidgets('schools\' plans: the five lists', (tester) async {
      final a = _api('SUPER_CASHIER', cashRoutes(platform: true));
      await _show(tester, a, const SchoolPlansScreen(), size: const Size(390, 1200));
      for (final f in ['all', 'expiring', 'expired', 'paid', 'free']) {
        expect(find.byKey(Key('plans-filter-$f')), findsOneWidget);
      }
      expect(find.text('Ends in 4 days'), findsOneWidget);
      expect(find.text('Ended 3 days ago'), findsOneWidget);
      await _tap(tester, 'plans-filter-expiring');
      expect(a.to(ApiConstants.cashPlanSchools).last.queryParameters['filter'], 'expiring');
      expect(find.text('1 school'), findsOneWidget);
    });

    testWidgets('payments ledger: search by kind, a receipt, ask to take it back', (tester) async {
      final a = _api('SUPER_CASHIER', cashRoutes(platform: true), writes: {'POST /cash/reversals': (q) => reversal('rev-3', 'PENDING', kind: 'PLAN')});
      await _show(tester, a, const PlanPaymentsScreen(), size: const Size(390, 1200));
      expect(find.text('5 payments'), findsOneWidget);
      await _tap(tester, 'ledger-kind-STUDENT_AI');
      expect(a.to(ApiConstants.cashPlanPayments).last.queryParameters['kind'], 'STUDENT_AI');
      await _tap(tester, 'receipt-71');
      await _tap(tester, 'receipt-reverse');
      await tester.enterText(find.byKey(const Key('note-field')), 'Recorded twice');
      await _tap(tester, 'note-save');
      expect(_body(a, 'POST', '/cash/reversals'), {'paymentId': '71', 'reason': 'Recorded twice'});
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });
  });

  group('the office', () {
    testWidgets('principal: today\'s day book', (tester) async {
      final a = _api('PRINCIPAL', cashRoutes());
      await _show(tester, a, const CashOfficeScreen(), size: const Size(390, 1700));
      expect(_money(tester, 'daybook-received'), 'Rs 26,750');
      expect(find.text('Nadia Hussain'), findsWidgets);
      expect(find.text('Paid online'), findsOneWidget);
      expect(find.text('Deposited in the bank'), findsOneWidget);
      expect(find.byKey(const Key('receipt-41')), findsOneWidget);
      for (final t in ['Today', 'Drawers', 'Take-backs', 'Cashiers']) {
        expect(find.widgetWithText(Tab, t), findsOneWidget, reason: t);
      }
    });

    testWidgets('administration confirms a closed drawer; a different amount needs a note', (tester) async {
      final a = _api('ADMIN', cashRoutes(), writes: {'POST /cash/sessions/ses-2/confirm': (q) => cashSession(status: 'CONFIRMED')});
      await _show(tester, a, const CashOfficeScreen(initialTab: 1), size: const Size(390, 1200));
      expect(find.text('Waiting for you to confirm'), findsOneWidget);
      expect(find.text('Open now'), findsOneWidget);
      expect(find.byKey(const Key('drawer-confirm-ses-3')), findsNothing, reason: 'an open drawer cannot be confirmed');
      await _tap(tester, 'drawer-confirm-ses-2');
      final field = find.descendant(of: find.byKey(const Key('confirm-received')), matching: find.byType(TextFormField));
      expect(tester.widget<TextFormField>(field).controller!.text, '44250', reason: 'filled in with what the cashier counted');
      await tester.enterText(field, '44000');
      await tester.pump();
      await _tap(tester, 'confirm-save');
      expect(find.byKey(const Key('confirm-error')), findsOneWidget);
      expect(_count(a, 'POST', '/cash/sessions/ses-2/confirm'), 0);
      await tester.enterText(find.byKey(const Key('confirm-note')), 'One note of 250 was torn');
      await _tap(tester, 'confirm-save');
      expect(_body(a, 'POST', '/cash/sessions/ses-2/confirm'), {'receivedAmount': 44000, 'note': 'One note of 250 was torn'});
      expect(find.text('The drawer is confirmed. The cashier has been told.'), findsOneWidget);
    });

    testWidgets('take-backs: approve asks first; keeping the receipt needs a reason', (tester) async {
      final a = _api('PRINCIPAL', cashRoutes(), writes: {
        'POST /cash/reversals/rev-1/approve': (q) => reversal('rev-1', 'APPROVED'),
        'POST /cash/reversals/rev-1/reject': (q) => reversal('rev-1', 'REJECTED'),
      });
      await _show(tester, a, const CashOfficeScreen(initialTab: 2), size: const Size(390, 1200));
      expect(find.byKey(const Key('reversal-approve-rev-0')), findsNothing, reason: 'already decided');
      await _tap(tester, 'reversal-reject-rev-1');
      await _tap(tester, 'note-save');
      expect(find.text('Please write a few words.'), findsOneWidget);
      await tester.enterText(find.byKey(const Key('note-field')), 'The bank slip shows Rs 5,500');
      await _tap(tester, 'note-save');
      expect(_body(a, 'POST', '/cash/reversals/rev-1/reject'), {'note': 'The bank slip shows Rs 5,500'});
      await tester.pumpAndSettle(const Duration(seconds: 5));
      await _tap(tester, 'reversal-approve-rev-1');
      expect(findPlainContaining('Rs 5,500 from Fatima Noor will be owed again'), findsOneWidget);
      await _tap(tester, 'note-save');
      expect(_count(a, 'POST', '/cash/reversals/rev-1/approve'), 1);
      await tester.pumpAndSettle(const Duration(seconds: 5));
    });

    testWidgets('cashier accounts: switching off is refused while the drawer is open; otherwise done', (tester) async {
      final a = _api('ADMIN', cashRoutes(), writes: {
        'PATCH /cash/cashiers/csh-1': (q) => (409, err('Close this cashier\'s drawer first.', code: 'DRAWER_STILL_OPEN')),
        'PATCH /cash/cashiers/csh-2': (q) => {...cashiers[1], 'isActive': false},
      });
      await _show(tester, a, const CashOfficeScreen(initialTab: 3), size: const Size(390, 1300));
      expect(findPlainContaining('Drawer open: Rs 44,300'), findsOneWidget);
      expect(find.text('Has not chosen a password yet'), findsOneWidget);
      // Switching off a cashier whose drawer is open is refused by the server: the reason is shown.
      await _tap(tester, 'cashier-active-csh-1');
      await tester.tap(find.widgetWithText(FilledButton, 'Switch off'));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 300));
      expect(find.text('Close this cashier\'s drawer first.'), findsOneWidget);
      await tester.pumpAndSettle(const Duration(seconds: 5));
      await _tap(tester, 'cashier-active-csh-2');
      await tester.tap(find.widgetWithText(FilledButton, 'Switch off'));
      await tester.pumpAndSettle(const Duration(seconds: 5));
      expect(_body(a, 'PATCH', '/cash/cashiers/csh-2'), {'isActive': false});
    });

    testWidgets('cashier accounts: add one and hand over the ID and the temporary password', (tester) async {
      final a = _api('ADMIN', cashRoutes(), writes: {'POST /cash/cashiers': (q) => {...cashiers[1], 'uniqueId': 'CSH-LHR001-0003', 'name': 'Hina Baig'}});
      await _show(tester, a, const CashOfficeScreen(initialTab: 3), size: const Size(390, 1300));
      await _tap(tester, 'cashier-add');
      // First name, last name, mobile number, email, temporary password.
      expect(find.byType(EditableText), findsNWidgets(5));
      await tester.enterText(find.byType(EditableText).at(0), 'Hina');
      await tester.enterText(find.byType(EditableText).at(2), '03001112233');
      await tester.enterText(find.byType(EditableText).at(4), 'Welcome123');
      await tester.ensureVisible(find.text('Create account'));
      await tester.tap(find.text('Create account'));
      await tester.pumpAndSettle();
      expect(_body(a, 'POST', '/cash/cashiers'), {'firstName': 'Hina', 'phone': '03001112233', 'password': 'Welcome123'});
      expect(find.byKey(const Key('handover-title')), findsOneWidget);
      expect(tester.widget<SelectableText>(find.byKey(const Key('handover-value-0'))).data, 'CSH-LHR001-0003');
      expect(tester.widget<SelectableText>(find.byKey(const Key('handover-value-1'))).data, 'Welcome123');
    });

    testWidgets('super admin: the platform\'s cash office; accounts only with SUPER_ADMINS_MANAGE', (tester) async {
      final a = _api('SUPER_ADMIN', cashRoutes(platform: true));
      await _show(tester, a, const CashOfficeScreen(canManageAccounts: false), size: const Size(390, 1500));
      expect(find.widgetWithText(Tab, 'Cashiers'), findsNothing);
      expect(find.widgetWithText(Tab, 'Take-backs'), findsOneWidget);
      expect(find.text('Imran Qureshi'), findsWidgets);
      expect(a.to(ApiConstants.cashCashiers), isEmpty);
    });

    testWidgets('home screens tell the office what waits in the cash office', (tester) async {
      final a = _api('ADMIN', {
        ...cashRoutes(),
        ApiConstants.cashSessions: {'success': true, 'data': [cashSession(status: 'CLOSED')], 'meta': {'page': 1, 'limit': 1, 'total': 2, 'totalPages': 2}},
        ApiConstants.cashReversals: {'success': true, 'data': [reversal('rev-1', 'PENDING')], 'meta': {'page': 1, 'limit': 1, 'total': 1, 'totalPages': 1}},
      });
      await _show(tester, a, const HomeShell(), size: const Size(390, 1800));
      expect(find.text('2 cash drawers are closed and wait for you to confirm'), findsOneWidget);
      expect(find.text('1 receipt: the cashier asks to take it back'), findsOneWidget);
      expect(a.to(ApiConstants.cashSessions).first.queryParameters, {'status': 'CLOSED', 'limit': 1});
      expect(find.byKey(const Key('feature-cash-office')), findsOneWidget);
      await _tap(tester, 'cash-waiting-reversals');
      expect(find.byKey(const Key('reversal-approve-rev-1')), findsOneWidget, reason: 'lands on the take-backs tab');
    });

    testWidgets('nothing waiting, or a school whose API has no cash office yet: the home stays quiet', (tester) async {
      final a = FakeAdapter((q) {
        if (q.path == ApiConstants.login) return (200, ok(loginPayload('PRINCIPAL', uniqueId: 'PRN-LHR001-0001')));
        if (q.path.startsWith('/cash')) return (404, err('Not found', code: 'NOT_FOUND'));
        return (200, ok(<String, dynamic>{}));
      });
      await _show(tester, a, const HomeShell(), size: const Size(390, 1800));
      expect(find.byKey(const Key('cash-office-waiting')), findsNothing);
      expect(tester.takeException(), isNull);
    });
  });

  group('small phone, Urdu, dark, large text: nothing overflows', () {
    final screens = <(String, String, Widget Function())>[
      ('cashier home', 'CASHIER', () => const HomeShell()),
      ('take fee', 'CASHIER', () => StudentDuesScreen(student: counterStudents[0])),
      ('pay', 'CASHIER', () => CounterPayScreen(record: _bill, student: counterStudents[0])),
      ('dues', 'CASHIER', () => const CashDuesScreen()),
      ('receipts', 'CASHIER', () => const CashReceiptsScreen()),
      ('other', 'CASHIER', () => const CashOtherScreen()),
      ('drawer', 'CASHIER', () => const CashDrawerScreen()),
      ('count', 'CASHIER', () => CloseDrawerScreen(session: cashSession())),
      ('drawer detail', 'CASHIER', () => const DrawerDetailScreen(sessionId: 'ses-2')),
      ('super cashier home', 'SUPER_CASHIER', () => const HomeShell()),
      ('school plan', 'SUPER_CASHIER', () => SchoolPlanPayScreen(school: planSchools[1])),
      ('schools', 'SUPER_CASHIER', () => const SchoolPlansScreen()),
      ('plan payments', 'SUPER_CASHIER', () => const PlanPaymentsScreen()),
      ('office today', 'PRINCIPAL', () => const CashOfficeScreen()),
      ('office drawers', 'ADMIN', () => const CashOfficeScreen(initialTab: 1)),
      ('office take-backs', 'ADMIN', () => const CashOfficeScreen(initialTab: 2)),
      ('office cashiers', 'ADMIN', () => const CashOfficeScreen(initialTab: 3)),
    ];
    for (final (name, role, build) in screens) {
      for (final (lang, theme, scale) in [('ur', ThemeMode.dark, 1.3), ('en', ThemeMode.light, 1.3)]) {
        testWidgets('$name · $lang · 360 dp · text ×$scale', (tester) async {
          final a = _api(role, cashRoutes(platform: role.startsWith('SUPER')));
          await _noOverflow(tester, () async {
            await _show(tester, a, build(), locale: Locale(lang), theme: theme, size: const Size(360, 720), textScale: scale);
            // Scroll to the end: rows further down must fit as well.
            final lists = find.byType(Scrollable);
            if (lists.evaluate().isNotEmpty) {
              await tester.drag(lists.last, const Offset(0, -1500), warnIfMissed: false);
              await tester.pumpAndSettle();
            }
          });
        });
      }
    }
  });

  test('errors the cash office explains itself keep the server\'s words (they arrive localised)', () {
    final e = ApiException('دراز بند ہے', statusCode: 409, code: 'CASH_DRAWER_CLOSED');
    expect(e.toString(), 'دراز بند ہے');
  });

  group('answers as the real API gives them (found against the live API)', () {
    test('a counter plan payment has gateway OFFLINE and can be asked back; an online one cannot', () {
      final counter = planPayment('90', 'INSTITUTION', 2999, 'CASH');
      expect(counter['gateway'], 'OFFLINE');
      expect(paidOnline(counter), isFalse);
      expect(canAskReversal(counter), isTrue);
      expect(canAskReversal({...counter, 'gateway': 'JAZZCASH'}), isFalse);
      expect(canAskReversal({'source': 'FEE', 'id': 'p', 'status': 'COMPLETED', 'gateway': null, 'reversal': null}), isTrue);
      expect(canAskReversal({...counter, 'reversal': {'id': 'r', 'status': 'REJECTED'}}), isFalse);
    });

    testWidgets('the paid period reads in the app language from `sold`, never the English `period`', (tester) async {
      final a = _api('SUPER_CASHIER', cashRoutes(platform: true));
      await _show(tester, a, const PlanPaymentsScreen(), locale: const Locale('ur'), size: const Size(390, 1200));
      expect(findPlainContaining('1 سال'), findsOneWidget);
      expect(findPlainContaining('3 ماہ'), findsOneWidget);
      expect(findPlainContaining('months'), findsNothing);
      expect(findPlainContaining('year'), findsNothing);
      // A payment from before the cash office: no receipt number, no `sold`, still a clean row.
      expect(find.byKey(const Key('receipt-52')), findsOneWidget);
      await _tap(tester, 'receipt-52');
      expect(find.byKey(const Key('receipt-number')), findsNothing);
      expect(findPlainContaining('null'), findsNothing);
    });

    testWidgets('a day-book receipt names the fee month and the plan in the app language', (tester) async {
      late BuildContext c;
      await tester.pumpWidget(testApp(Builder(builder: (context) {
        c = context;
        return const SizedBox();
      }), adapter: _api('CASHIER', cashRoutes()), locale: const Locale('ur')));
      expect(plainText(receiptDetail(c, {'source': 'FEE', 'detail': 'Exam fee · 2026-12'})), contains('دسمبر 2026'));
      expect(receiptDetail(c, {'source': 'PLAN_PAYMENT', 'detail': 'BASIC'}), c.tr('Basic'));
      expect(receiptDetail(c, {'source': 'PLAN_PAYMENT', 'detail': 'Student AI'}), c.tr('Student AI plan'));
      expect(receiptDetail(c, {'source': 'CANTEEN_TOPUP', 'detail': ''}), '');
    });
  });

  group('the internet breaks in the middle: nothing is recorded twice', () {
    testWidgets('fee: the answer is lost, the next tap finds the saved payment and does not pay again', (tester) async {
      var lose = true;
      var saved = false;
      final routes = cashRoutes();
      routes[ApiConstants.feeStudent('st-1')] = (RequestOptions q) {
        final fees = jsonDecode(jsonEncode(studentFees)) as Map<String, dynamic>;
        if (saved) {
          final r = (fees['records'] as List)[1] as Map<String, dynamic>;
          r['balance'] = (r['balance'] as num) - 500;
          (fees['payments'] as List).insert(0, {'id': 'pay-new', 'feeRecordId': r['id'], 'amount': 500, 'method': 'CASH', 'status': 'COMPLETED', 'receiptNumber': 'RCP-LHR001-261231-0099', 'paidAt': cashAgo()});
        }
        return fees;
      };
      final a = _api('CASHIER', routes, writes: {
        'POST ${ApiConstants.feeRecordPayments(_bill['id'] as String)}': (q) {
          saved = true;
          if (lose) FakeAdapter.offline(q);
          return {'payment': {'id': 'dup'}, 'record': {'balance': 0}};
        },
      });
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]));
      await tester.enterText(find.descendant(of: find.byKey(const Key('counter-amount')), matching: find.byType(EditableText)), '500');
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('unsure-notice')), findsOneWidget);
      expect(find.byKey(const Key('counter-done-amount')), findsNothing);
      lose = false;
      await tester.pump(const Duration(seconds: 5));
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_count(a, 'POST', ApiConstants.feeRecordPayments(_bill['id'] as String)), 1, reason: 'not paid twice');
      expect(_money(tester, 'counter-done-amount'), 'Rs 500');
      expect(findPlain('RCP-LHR001-261231-0099'), findsOneWidget);
      await tester.pump(const Duration(seconds: 5));
    });

    testWidgets('fee: nothing was saved, so the second tap pays once', (tester) async {
      var down = true;
      final a = _api('CASHIER', cashRoutes(), writes: {
        'POST ${ApiConstants.feeRecordPayments(_bill['id'] as String)}': (q) {
          if (down) FakeAdapter.offline(q);
          return {'payment': {'id': 'p1', 'amount': 500, 'receiptNumber': 'RCP-1', 'method': 'CASH'}, 'record': {'balance': 5000}};
        },
      });
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]));
      await tester.enterText(find.descendant(of: find.byKey(const Key('counter-amount')), matching: find.byType(EditableText)), '500');
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('unsure-notice')), findsOneWidget);
      down = false;
      await tester.pump(const Duration(seconds: 5));
      await _tap(tester, 'counter-save');
      await tester.tap(find.text('Yes, received'));
      await tester.pumpAndSettle();
      expect(_count(a, 'POST', ApiConstants.feeRecordPayments(_bill['id'] as String)), 2, reason: 'one lost before it left, one saved');
      expect(_money(tester, 'counter-done-amount'), 'Rs 500');
      await tester.pump(const Duration(seconds: 5));
    });

    testWidgets('a second quick tap beside the question does not make it vanish', (tester) async {
      final a = _api('CASHIER', cashRoutes());
      await _show(tester, a, CounterPayScreen(record: _bill, student: counterStudents[0]));
      await _tap(tester, 'counter-save');
      expect(find.byType(AlertDialog), findsOneWidget);
      await tester.tapAt(const Offset(195, 870)); // where the Save button is, under the barrier
      await tester.pumpAndSettle();
      expect(find.byType(AlertDialog), findsOneWidget);
    });

    testWidgets('cash out: more than the drawer holds is refused on the form', (tester) async {
      final a = _api('CASHIER', cashRoutes());
      await _show(tester, a, const CashEntryScreen(out: true, inDrawer: 1000));
      await tester.enterText(find.descendant(of: find.byKey(const Key('entry-amount')), matching: find.byType(EditableText)), '1001');
      await tester.enterText(find.byKey(const Key('entry-what')), 'Chalk and markers');
      await _tap(tester, 'entry-save');
      expect(findPlainContaining('There is only Rs 1,000 in the drawer.'), findsOneWidget);
      expect(_count(a, 'POST', ApiConstants.cashEntries), 0);
    });
  });
}
