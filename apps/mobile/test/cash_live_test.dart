// The cash office against a running Acadivo API with the seeded demo data
// (docs/CASH_OFFICE_CONTRACT.md). Skipped unless ACADIVO_LIVE_API is set, e.g.
//   ACADIVO_LIVE_API=http://localhost:5200/api/v1 flutter test test/cash_live_test.dart
// Optional: ACADIVO_LIVE_SCHOOL=KHI001 (default LHR001: the accounts CSH-/PRN-/ADM-<school>-0001),
// ACADIVO_LIVE_SUPER_CASHIER=SC-0002 (default: the test appoints its own super cashier as SA-0001,
// does the first sign-in for it and remembers the ID in the system temp folder),
// ACADIVO_DEMO_PASSWORD.
//
// Two layers:
//  * the service layer (the app's own ApiClient, AuthController and AppActions) reads the fields
//    the screens read, so a wrong path, payload or field name fails here;
//  * the SCREENS themselves, driven like a cashier would (test/live_harness.dart: real widgets,
//    real HTTP): a whole day at the counter, the wrong turns, the office and the platform side.
//    What a screen shows is compared with what the API answered.
// It adds data (drawers, payments, take-back requests, a small expense, one cashier account);
// it deletes nothing. The drawers it opens are closed and confirmed again.
@Tags(['live'])
library;

import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/cash/cash_common.dart';
import 'package:acadivo/features/cash/cash_desk.dart';
import 'package:acadivo/features/cash/cash_drawer.dart';
import 'package:acadivo/features/cash/cash_office.dart';
import 'package:acadivo/features/cash/plan_desk.dart';
import 'package:acadivo/features/fees/fee_admin.dart' show feeCollectable;
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/models/user.dart';
import 'package:acadivo/services/app_actions.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart' show findPlain, plainText;
import 'live_harness.dart';

final _base = Platform.environment['ACADIVO_LIVE_API'] ?? '';
final _password = Platform.environment['ACADIVO_DEMO_PASSWORD'] ?? 'Acadivo@123';
final _school = Platform.environment['ACADIVO_LIVE_SCHOOL'] ?? 'LHR001';
final _cashier = 'CSH-$_school-0001';
final _principal = 'PRN-$_school-0001';
final _admin = 'ADM-$_school-0001';
const _owner = 'SA-0001';
final _sessions = <String, (ApiClient, AppUser)>{};

/// The super cashier of this run: from the environment, from an earlier run, or appointed now.
String _superCashier = Platform.environment['ACADIVO_LIVE_SUPER_CASHIER'] ?? '';
final _superCashierFile = File('${Directory.systemTemp.path}/acadivo_live_super_cashier_${Uri.parse(_base).port}.txt');

Future<String> _ownSuperCashier() async {
  if (_superCashier.isNotEmpty) return _superCashier;
  if (_superCashierFile.existsSync()) return _superCashier = _superCashierFile.readAsStringSync().trim();
  final (owner, _) = await _signIn(_owner);
  final stamp = DateTime.now().millisecondsSinceEpoch;
  const temporary = 'Temp@2026x';
  final created = await _act('appoint super cashier', () => AppActions(api: owner).createCashier({
        'firstName': 'Live',
        'lastName': 'Tester',
        'phone': '0301${stamp % 10000000}'.padRight(11, '0'),
        'email': 'live.cashier.$stamp@acadivo.test',
        'password': temporary,
      }));
  final id = jStr(created, ['uniqueId']);
  expect(id, startsWith('SC-'), reason: '$created');
  expect(jBool(created, ['mustChangePassword']) || jBool(created, ['passwordSetupRequired']), isTrue, reason: 'a password chosen by the admin is temporary');
  // First sign-in: the temporary password only opens "choose your own password".
  final tokens = MemoryTokenStore();
  final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
  final auth = AuthController(api: api, tokens: tokens, store: MemoryStore());
  final first = await auth.login(id, temporary);
  expect(first, isA<LoginNeedsPasswordSetup>(), reason: 'the temporary password must not sign in');
  final setup = first as LoginNeedsPasswordSetup;
  expect(setup.hasSetupToken, isTrue);
  expect(await auth.setPasswordWithSetupToken(uniqueId: id, setupToken: setup.setupToken, password: _password), isTrue);
  expect(await _refused(() => AuthController(api: ApiClient(tokens: MemoryTokenStore(), dio: Dio(BaseOptions(baseUrl: _base))), tokens: MemoryTokenStore(), store: MemoryStore()).login(id, temporary)), isNotNull,
      reason: 'the temporary password is dead after the first sign-in');
  _superCashierFile.writeAsStringSync(id);
  return _superCashier = id;
}

Future<(ApiClient, AppUser)> _signIn(String id) async {
  final cached = _sessions[id];
  if (cached != null) return cached;
  final tokens = MemoryTokenStore();
  final api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: _base)));
  final o = await AuthController(api: api, tokens: tokens, store: MemoryStore()).login(id, _password);
  expect(o, isA<LoginSuccess>(), reason: 'login $id (is the cashier seeded?)');
  return _sessions[id] = (api, (o as LoginSuccess).user);
}

Future<T> _act<T>(String what, Future<T> Function() run) async {
  try {
    return await run();
  } on ApiException catch (e) {
    fail('$what → ${e.statusCode} ${e.code}: ${e.message} ${e.details ?? ''}');
  }
}

Future<ApiResult> _get(ApiClient api, String path, {Map<String, dynamic>? query}) => _act('GET $path', () => api.get(path, query: query));

Future<String?> _refused(Future<dynamic> Function() run) async {
  try {
    await run();
    return null;
  } on ApiException catch (e) {
    return e.code ?? '${e.statusCode}';
  }
}

String plain(String s) => plainText(s);

/// One unpaid library fine of Rs 60 for [_school], straight in the demo database (the API has no
/// way to make one without the librarian's whole return flow). Needs `psql`; the connection
/// comes from ACADIVO_LIVE_PSQL (default: local demo database).
Future<void> _seedLibraryFine() async {
  final args = (Platform.environment['ACADIVO_LIVE_PSQL'] ?? '-h localhost -U postgres acadivo_dev').split(' ');
  if (!RegExp(r'^[A-Z0-9]+$').hasMatch(_school)) fail('school code "$_school" is not a plain code');
  final sql = '''
insert into "LibraryLoan" (id, "tenantId", "copyId", "bookId", "borrowerId", "borrowerRole", "issuedAt", "dueDate", "returnedAt", status, "fineAmount", "fineStatus", remarks, "updatedAt")
select gen_random_uuid()::text, l."tenantId", l."copyId", l."bookId", l."borrowerId", l."borrowerRole", now() - interval '30 days', now() - interval '16 days', now() - interval '10 days', 'RETURNED', 60, 'UNPAID', 'Live test: returned late', now()
from "LibraryLoan" l join "Tenant" t on t.id = l."tenantId" where t.code = '$_school' and l."borrowerRole" = 'STUDENT' limit 1''';
  final r = await Process.run('psql', [...args, '-v', 'ON_ERROR_STOP=1', '-c', sql],
      environment: {'PGPASSWORD': Platform.environment['PGPASSWORD'] ?? 'postgres'});
  if (r.exitCode != 0 || !'${r.stdout}'.contains('INSERT 0 1')) fail('could not create a library fine with psql: ${r.stdout} ${r.stderr}');
}

void main() {
  final skip = _base.isEmpty ? 'set ACADIVO_LIVE_API to run' : null;
  if (_base.isNotEmpty) useRealHttp();

  test('school cashier: signs in as CASHIER with the five counter features', () async {
    final (api, user) = await _signIn(_cashier);
    expect(user.role, UserRole.cashier);
    expect(featuresFor(user).map((f) => f.id), ['cash-collect', 'cash-dues', 'cash-receipts', 'cash-other', 'cash-drawer']);
    final dash = (await _get(api, ApiConstants.cashDashboard)).map;
    for (final k in ['today', 'month', 'recent', 'pendingReversals', 'unconfirmedSessions', 'dues']) {
      expect(dash.containsKey(k), isTrue, reason: 'dashboard.$k');
    }
    expect(jNum(dash, ['today.received']), isNotNull);
    // What a cashier may not touch stays refused.
    expect(await _refused(() => api.post(ApiConstants.feeStructures, body: const <String, dynamic>{})), isNotNull);
    expect(await _refused(() => api.get(ApiConstants.cashCashiers)), isNotNull, reason: 'cashier accounts are for the office');
    expect(await _refused(() => api.get(ApiConstants.cashPlanSchools)), isNotNull, reason: 'plans belong to the platform');
  }, skip: skip);

  test('school cashier: open the drawer, take a fee in cash, receipt, ask to take it back; the office decides', () async {
    final (api, _) = await _signIn(_cashier);
    final actions = AppActions(api: api);
    var current = (await _get(api, ApiConstants.cashSessionCurrent)).map;
    if (!drawerIsOpen(current)) {
      // Cash is refused while the drawer is closed.
      final students = (await _get(api, ApiConstants.cashStudents, query: {'search': 'a'})).list();
      expect(students, isNotEmpty);
      await _act('open drawer', () => actions.openCashDrawer(1000, note: 'live test'));
      current = (await _get(api, ApiConstants.cashSessionCurrent)).map;
    }
    expect(drawerIsOpen(current), isTrue);
    expect(jStr(current, ['session.number']), startsWith('CD-'));
    final before = jNum(current, ['session.expected'])!;

    // Find a student who owes something.
    Json? owing;
    for (final q in ['a', 'e', 'i', 's']) {
      final rows = (await _get(api, ApiConstants.cashStudents, query: {'search': q})).list();
      owing = rows.where((s) => (jNum(s, ['balance']) ?? 0) > 0).firstOrNull;
      if (owing != null) break;
    }
    expect(owing, isNotNull, reason: 'the demo school needs a student with an unpaid bill');
    for (final k in ['studentId', 'name', 'uniqueId', 'className', 'sectionName', 'balance']) {
      expect(owing!.containsKey(k), isTrue, reason: 'students[].$k');
    }
    final fees = (await _get(api, ApiConstants.feeStudent(jStr(owing, ['studentId'])))).map;
    final bill = jList(fees['records']).firstWhere(feeCollectable);
    final amount = (jNum(bill, ['balance'])! >= 100) ? 100 : jNum(bill, ['balance'])!;

    // Another method without its reference is refused.
    expect(await _refused(() => actions.takeFee(jId(bill), amount: amount, method: 'BANK_TRANSFER')), 'REFERENCE_REQUIRED');
    final paid = await _act('take fee', () => actions.takeFee(jId(bill), amount: amount, method: 'CASH', remarks: 'live test'));
    final paymentId = jStr(paid, ['payment.id']);
    expect(jStr(paid, ['payment.receiptNumber']), isNotEmpty);
    expect(jNum(paid, ['record.balance']), jNum(bill, ['balance'])! - amount);
    final after = (await _get(api, ApiConstants.cashSessionCurrent)).map;
    expect(jNum(after, ['session.expected']), before + amount, reason: 'the cash is in the drawer');
    expect(jList(after['entries']).any((e) => jStr(e, ['paymentId']) == paymentId && jStr(e, ['source']) == 'FEE'), isTrue);

    // The receipt is in today's day book and has its PDF.
    final book = (await _get(api, ApiConstants.cashDaybook)).map;
    final receipt = jList(book['receipts']).firstWhere((r) => jStr(r, ['id']) == paymentId);
    expect(jStr(receipt, ['source']), 'FEE');
    expect(jStr(receipt, ['payer.name']), isNotEmpty);
    expect(canAskReversal(receipt), isTrue);
    final pdf = File('${Directory.systemTemp.path}/acadivo_cash_live_$paymentId.pdf');
    await _act('receipt pdf', () => api.download(receiptPdfPath(receipt)!, pdf.path));
    expect(String.fromCharCodes(pdf.readAsBytesSync().take(4)), '%PDF');
    pdf.deleteSync();

    // Ask to take it back; a second ask is refused; the office keeps the receipt.
    final asked = await _act('ask reversal', () => actions.requestReversal(paymentId, 'Live test: wrong amount'));
    expect(jStr(asked, ['status']), 'PENDING');
    expect(await _refused(() => actions.requestReversal(paymentId, 'again')), 'REVERSAL_EXISTS');
    expect(await _refused(() => actions.decideReversal(jId(asked), approve: true)), isNotNull, reason: 'a cashier never decides');
    final (office, _) = await _signIn(_admin);
    final waiting = (await _get(office, ApiConstants.cashReversals, query: {'status': 'PENDING'})).list();
    expect(waiting.map(jId), contains(jId(asked)));
    final decided = await _act('reject reversal', () => AppActions(api: office).decideReversal(jId(asked), approve: false, note: 'Live test: the receipt is right'));
    expect(jStr(decided, ['status']), 'REJECTED');

    // A small expense leaves the drawer with a voucher; a bank deposit needs its slip number.
    final out = await _act('expense', () => actions.addCashEntry(source: 'EXPENSE', amount: 10, description: 'Live test: photocopies'));
    expect(jStr(out, ['voucherNumber']), isNotEmpty);
    expect(await _refused(() => actions.addCashEntry(source: 'BANK_DEPOSIT', amount: 10, description: 'Live test deposit')), isNotNull);
  }, skip: skip);

  test('school cashier: dues, wallets, fines, earlier drawers', () async {
    final (api, _) = await _signIn(_cashier);
    final dues = await _get(api, ApiConstants.feeDefaulters, query: {'page': 1, 'limit': 5});
    for (final d in dues.list(const ['items'])) {
      expect(jStr(d, ['studentId']), isNotEmpty);
      expect(jNum(d, ['amountDue']), isNotNull);
      expect(jStr(d, ['fees.0.feeRecordId']), isNotEmpty, reason: 'the reminder needs a bill');
    }
    for (final w in (await _get(api, ApiConstants.cashWallets, query: {'limit': 5})).list()) {
      expect(jStr(w, ['studentId']), isNotEmpty);
      expect(jNum(w, ['balance']), isNotNull);
    }
    for (final f in (await _get(api, ApiConstants.cashFines, query: {'limit': 5})).list()) {
      expect(jStr(f, ['loanId']), isNotEmpty);
      expect(jNum(f, ['fine']), isNotNull);
    }
    final sessions = (await _get(api, ApiConstants.cashSessions, query: {'limit': 5})).list();
    expect(sessions, isNotEmpty);
    final one = (await _get(api, ApiConstants.cashSession(jId(sessions.first)))).map;
    expect(one['entries'], isA<List>());
    expect(one['bySource'], isA<List>());
  }, skip: skip);

  test('the office: day book, drawers, cashier accounts', () async {
    for (final id in [_principal, _admin]) {
      final (api, user) = await _signIn(id);
      expect(featuresFor(user).map((f) => f.id), contains('cash-office'));
      final book = (await _get(api, ApiConstants.cashDaybook)).map;
      for (final k in ['received', 'cash', 'nonCash', 'expenses', 'deposits', 'refunds', 'reversed']) {
        expect(jNum(book, ['totals.$k']), isNotNull, reason: 'totals.$k');
      }
      expect(book['byReceiver'], isA<List>());
      await _get(api, ApiConstants.cashSessions, query: {'status': 'CLOSED', 'limit': 1});
      final cashiers = (await _get(api, ApiConstants.cashCashiers)).list();
      expect(cashiers.map((c) => jStr(c, ['uniqueId'])), contains(_cashier));
      // The office never opens a drawer of its own.
      expect(await _refused(() => AppActions(api: api).openCashDrawer(0)), isNotNull);
    }
  }, skip: skip);

  test('super cashier: plan money only', () async {
    final (api, user) = await _signIn(await _ownSuperCashier());
    expect(user.role, UserRole.superCashier);
    expect(featuresFor(user).map((f) => f.id), ['plan-receive', 'plan-payments', 'plan-schools', 'cash-drawer']);
    final dash = (await _get(api, ApiConstants.cashDashboard)).map;
    expect(dash.containsKey('expiring'), isTrue);
    final catalog = (await _get(api, ApiConstants.cashPlanCatalog)).map;
    final plans = jList(catalog['plans']);
    expect(plans, isNotEmpty);
    expect(jNum(plans.first, ['priceMonthly']), isNotNull);
    expect(jNum(catalog, ['studentAi.priceMonthly']), isNotNull);
    for (final f in ['all', 'expiring', 'expired', 'paid', 'free']) {
      final rows = (await _get(api, ApiConstants.cashPlanSchools, query: {'filter': f, 'limit': 5})).list();
      for (final s in rows) {
        expect(jStr(s, ['schoolId']), isNotEmpty);
        expect(jStr(s, ['plan.tier']), isNotEmpty);
      }
    }
    await _get(api, ApiConstants.cashPlanPayments, query: {'limit': 5});
    await _get(api, ApiConstants.cashPlanSummary);
    await _get(api, ApiConstants.cashSessionCurrent);
    final found = (await _get(api, ApiConstants.cashPlanStudentLookup, query: {'student': 'STD-$_school-0001'})).map;
    expect(jStr(found, ['student.name']), isNotEmpty);
    expect(jNum(found, ['priceMonthly']), isNotNull);
    // A wrong amount is refused with what is due; no payment is recorded by this test.
    final schools = (await _get(api, ApiConstants.cashPlanSchools, query: {'filter': 'all', 'q': _school, 'limit': 1})).list();
    expect(schools, isNotEmpty);
    // The dearest plan: a cheaper one than the running plan is refused for another reason.
    expect(
        await _refused(() => AppActions(api: api).receiveSchoolPlanPayment(
            schoolId: jStr(schools.first, ['schoolId']), planId: jId(plans.last), billingCycle: 'MONTHLY', periods: 1, method: 'BANK_TRANSFER', amount: 1, reference: 'LIVE-TEST')),
        'AMOUNT_MISMATCH');
    // Payments from before the cash office have no receipt number and no `sold`: they still read.
    for (final p in (await _get(api, ApiConstants.cashPlanPayments, query: {'limit': 50})).list()) {
      expect(jNum(p, ['amount']), isNotNull);
      expect(jStr(p, ['school.name']), isNotEmpty);
      expect(canAskReversal(p), jStr(p, ['status']) == 'COMPLETED' && p['reversal'] == null && !paidOnline(p), reason: 'take-back rule for $p');
    }
    // Never a school's own money.
    for (final path in [ApiConstants.feeDefaulters, ApiConstants.cashStudents, ApiConstants.cashWallets, ApiConstants.feeRecords]) {
      expect(await _refused(() => api.get(path)), isNotNull, reason: path);
    }
  }, skip: skip);

  test('super admin: the platform\'s cash office', () async {
    final (api, user) = await _signIn(_owner);
    expect(featuresFor(user).map((f) => f.id), contains('cash-office'));
    await _get(api, ApiConstants.cashDaybook);
    await _get(api, ApiConstants.cashSessions, query: {'limit': 5});
    await _get(api, ApiConstants.cashReversals, query: {'limit': 5});
    final cashiers = (await _get(api, ApiConstants.cashCashiers)).list();
    expect(cashiers.map((c) => jStr(c, ['uniqueId'])), contains(await _ownSuperCashier()));
  }, skip: skip);

  // ════════════════════════════════════════════════════════════════════════
  // The screens themselves, driven like a person at the counter.
  // ════════════════════════════════════════════════════════════════════════

  Finder key(String k) => find.byKey(Key(k));
  Finder keyStarts(String prefix) => find.byWidgetPredicate((w) {
        final k = w.key;
        return k is ValueKey<String> && k.value.startsWith(prefix);
      }, description: 'key starting with $prefix');
  int posts(LiveApp app, String pathEnd) => app.adapter.to('POST', pathEnd).where((c) => c.sent).length;
  String rs(num? v) => plain(fmtMoney(v));

  /// A closed drawer at the start of a counter test (an earlier run may have stopped half-way).
  Future<void> closedDrawer(String id) async {
    final (api, _) = await _signIn(id);
    final now = (await _get(api, ApiConstants.cashSessionCurrent)).map;
    if (!drawerIsOpen(now)) return;
    await _act('tidy: close drawer', () => AppActions(api: api).closeCashDrawer(countedAmount: jNum(now, ['session.expected']) ?? 0, note: 'Live test: tidy up'));
  }

  // What one test leaves for the next (they run in order).
  var studentId = '';
  var studentUid = '';
  var studentName = '';
  var cashPaymentId = '';
  var closedSessionId = '';
  var reversalId = '';
  var planPaymentId = '';
  var planReversalId = '';
  var platformSessionId = '';

  testWidgets('counter: closed drawer, wrong amounts, no reference, double taps, then cash and a bank transfer', (tester) async {
    await tester.runAsync(() => closedDrawer(_cashier));
    final app = LiveApp(_base, tester);
    await app.open(const TakeFeeScreen(), id: _cashier, password: _password);
    expect(key('drawer-closed-notice'), findsOneWidget, reason: 'a closed drawer is said in plain words at once');

    // Find the student: the rows show the API's numbers.
    await app.type(key('cash-search'), 'a');
    expect(app.adapter.to('GET', '/cash/students'), isEmpty, reason: 'one letter does not search');
    await app.type(key('cash-search'), 'am');
    await app.settle();
    var rows = jList(asJson(app.adapter.last('GET', '/cash/students').answer)['data']);
    if (!rows.any((s) => (jNum(s, ['balance']) ?? 0) >= 3100)) {
      await app.type(key('cash-search'), 'an');
      await app.settle();
      rows = jList(asJson(app.adapter.last('GET', '/cash/students').answer)['data']);
    }
    final student = rows.firstWhere((s) => (jNum(s, ['balance']) ?? 0) >= 3100, orElse: () => fail('no student owes Rs 3,100 or more: $rows'));
    studentId = jStr(student, ['studentId']);
    studentUid = jStr(student, ['uniqueId']);
    studentName = jStr(student, ['name']);
    for (final s in rows) {
      final row = find.descendant(of: key('cash-student-${jStr(s, ['studentId'])}'), matching: find.byType(Text));
      final shown = row.evaluate().map((e) => plain((e.widget as Text).data ?? '')).toList();
      expect(shown, contains(jStr(s, ['name'])));
      expect(shown, contains((jNum(s, ['balance']) ?? 0) > 0 ? rs(jNum(s, ['balance'])) : 'All paid'), reason: 'balance of ${jStr(s, ['name'])}');
    }

    // What the student owes.
    await app.tap(key('cash-student-$studentId'));
    final fees = app.adapter.last('GET', '/fee/student/$studentId').data;
    expect(app.textOf(const Key('dues-balance')), rs(jNum(fees, ['totals.balance'])));
    final bill = jList(fees['records']).where(feeCollectable).reduce((a, b) => jStr(a, ['dueDate']).compareTo(jStr(b, ['dueDate'])) <= 0 ? a : b);
    final owed = jNum(bill, ['balance'])!;
    final payPath = '/fee/records/${jId(bill)}/payments';
    await app.tap(key('bill-take-${jId(bill)}'));

    // 1. Cash while the drawer is closed: the button says why and nothing is sent.
    expect(plain((tester.widget(key('cash-why')) as Text).data!), 'The cash drawer is closed. Open the drawer to take cash.');
    await app.tap(key('counter-save'));
    expect(find.byType(AlertDialog), findsNothing);
    expect(posts(app, payPath), 0);

    // 2. Another method without its reference.
    await app.tap(key('pay-method-BANK_TRANSFER'));
    await app.tap(key('counter-save'));
    expect(app.shows('Enter the transaction or slip number of this payment.'), isTrue, reason: '${app.texts}');
    expect(posts(app, payPath), 0);

    // 3. More than is owed.
    await app.type(key('counter-reference'), 'LIVE-${DateTime.now().millisecondsSinceEpoch}');
    await app.type(key('counter-amount'), '${owed + 1}');
    await app.tap(key('counter-save'));
    expect(find.byType(AlertDialog), findsNothing, reason: 'an amount above the balance never reaches the question');
    expect(app.texts.any((t) => t.contains(rs(owed)) && t.toLowerCase().contains('more')), isTrue, reason: 'says how much can be paid at most: ${app.texts}');
    expect(posts(app, payPath), 0);

    // 4. The bank transfer itself (the drawer is still closed: only cash needs it).
    await app.type(key('counter-amount'), '1000');
    await app.tap(key('counter-save'));
    expect(find.byType(AlertDialog), findsOneWidget);
    await app.tap(find.text('Yes, received'));
    expect(posts(app, payPath), 1);
    var paid = app.adapter.last('POST', payPath);
    expect(paid.status, 201, reason: '$paid');
    expect(jStr(paid.data, ['payment.method']), 'BANK_TRANSFER');
    expect(app.textOf(const Key('counter-done-amount')), rs(jNum(paid.data, ['payment.amount'])));
    expect(app.shows(jStr(paid.data, ['payment.receiptNumber'])), isTrue);
    expect(app.shows(rs(jNum(paid.data, ['record.balance']))), isTrue, reason: 'still to pay is the API\'s: ${app.texts}');
    expect(app.shows('Bank transfer'), isTrue);
    await app.tap(key('counter-same'));
    expect(app.textOf(const Key('dues-balance')), rs(jNum(app.adapter.last('GET', '/fee/student/$studentId').data, ['totals.balance'])));

    // 5. Cash: open the drawer from the notice (two quick taps open one drawer).
    await app.tap(key('bill-take-${jId(bill)}'));
    await app.tap(key('drawer-open'));
    await app.type(key('drawer-float'), '500');
    await tester.tap(key('drawer-open-save'));
    await tester.pump(const Duration(milliseconds: 30));
    await tester.tap(key('drawer-open-save'), warnIfMissed: false);
    await app.settle();
    expect(posts(app, '/cash/session/open'), 1);
    expect(app.adapter.last('POST', '/cash/session/open').status, 201);
    expect(key('drawer-closed-notice'), findsNothing);
    expect(key('cash-why'), findsNothing);

    // Two quick taps on Save and on "Yes, received": one payment.
    await app.type(key('counter-amount'), '1500');
    await tester.tap(key('counter-save'));
    await tester.pump(const Duration(milliseconds: 60));
    await tester.tap(key('counter-save'), warnIfMissed: false);
    await app.settle();
    expect(find.byType(AlertDialog), findsOneWidget, reason: 'one question, not two');
    await tester.tap(find.text('Yes, received'));
    await tester.pump(const Duration(milliseconds: 30));
    await tester.tap(find.text('Yes, received'), warnIfMissed: false);
    await app.settle();
    expect(posts(app, payPath), 2, reason: 'the bank transfer and ONE cash payment');
    paid = app.adapter.last('POST', payPath);
    expect(paid.status, 201, reason: '$paid');
    cashPaymentId = jStr(paid.data, ['payment.id']);
    expect(jNum(paid.data, ['payment.amount']), 1500);
    expect(app.textOf(const Key('counter-done-amount')), rs(1500));
    expect(app.shows(jStr(paid.data, ['payment.receiptNumber'])), isTrue);
    expect(jNum(paid.data, ['record.balance']), owed - 2500);
    expect(key('counter-print'), findsOneWidget);
    expect(key('counter-next'), findsOneWidget);
    await app.finish();
  }, skip: skip != null);

  testWidgets('counter: the internet breaks in the middle and nothing is recorded twice; an expired session', (tester) async {
    final app = LiveApp(_base, tester);
    await app.open(StudentDuesScreen(student: {'studentId': studentId, 'name': studentName, 'uniqueId': studentUid}), id: _cashier, password: _password);
    var fees = app.adapter.last('GET', '/fee/student/$studentId').data;
    final bill = jList(fees['records']).where(feeCollectable).first;
    final owed = jNum(bill, ['balance'])!;
    final payPath = '/fee/records/${jId(bill)}/payments';

    // A. The payment reaches the server, its answer is lost.
    await app.tap(key('bill-take-${jId(bill)}'));
    await app.type(key('counter-amount'), '200');
    app.adapter.loseAnswers = true;
    await app.tap(key('counter-save'));
    await app.tap(find.text('Yes, received'));
    expect(posts(app, payPath), 1, reason: 'the server got it');
    expect(key('counter-done-amount'), findsNothing, reason: 'the phone does not know');
    expect(key('unsure-notice'), findsOneWidget, reason: 'a clear message stays on the form: ${app.texts}');
    app.adapter.loseAnswers = false;
    await app.tap(key('counter-save'));
    await app.tap(find.text('Yes, received'));
    expect(posts(app, payPath), 1, reason: 'the second tap looked first and did not pay again');
    expect(app.textOf(const Key('counter-done-amount')), rs(200));
    final lost = app.adapter.to('POST', payPath).first;
    expect(app.shows(jStr(lost.data, ['payment.receiptNumber'])), isTrue, reason: 'the receipt of the payment the server saved: ${app.texts}');
    await app.tap(key('counter-same'));
    fees = app.adapter.last('GET', '/fee/student/$studentId').data;
    expect(jNum(jList(fees['records']).firstWhere((r) => jId(r) == jId(bill)), ['balance']), owed - 200, reason: 'Rs 200 once');

    // B. No internet at all: nothing is sent; when it is back the payment is taken once.
    await app.tap(key('bill-take-${jId(bill)}'));
    await app.type(key('counter-amount'), '300');
    app.adapter.offline = true;
    await app.tap(key('counter-save'));
    await app.tap(find.text('Yes, received'));
    expect(posts(app, payPath), 1);
    expect(key('unsure-notice'), findsOneWidget);
    await app.tap(key('counter-save'));
    await app.tap(find.text('Yes, received'));
    expect(app.shows('Still no internet. Nothing new was saved. Connect and try again.'), isTrue, reason: '${app.texts}');
    expect(posts(app, payPath), 1);
    app.adapter.offline = false;
    await tester.pump(const Duration(seconds: 5)); // the toast goes
    await app.tap(key('counter-save'));
    await app.tap(find.text('Yes, received'));
    expect(posts(app, payPath), 2, reason: 'checked, nothing was saved, paid once');
    expect(app.textOf(const Key('counter-done-amount')), rs(300));

    // C. The session's access token has run out: the app renews it without a word.
    await app.tokens.save(accessToken: 'expired.token.value');
    final before = app.adapter.calls.length;
    await app.tap(key('counter-same'));
    final after = app.adapter.calls.skip(before).toList();
    expect(after.any((c) => c.status == 401), isTrue);
    expect(after.any((c) => c.path.endsWith(ApiConstants.refresh) && c.ok), isTrue, reason: '$after');
    expect(app.textOf(const Key('dues-balance')), rs(jNum(app.adapter.last('GET', '/fee/student/$studentId').data, ['totals.balance'])));

    // D. The whole session is over (refresh token refused): the app goes back to the sign-in.
    await app.tokens.save(accessToken: 'expired.token.value', refreshToken: 'not-a-refresh-token');
    await app.tap(keyStarts('bill-take-'));
    await app.tap(key('pay-method-BANK_TRANSFER'));
    await app.type(key('counter-reference'), 'LIVE-EXPIRED');
    await app.type(key('counter-amount'), '50');
    await app.tap(key('counter-save'));
    await app.tap(find.text('Yes, received'));
    expect(posts(app, payPath), 3);
    expect(app.adapter.last('POST', payPath).status, 401);
    expect(app.container.read(authProvider).isSignedIn, isFalse, reason: 'signed out');
    await app.finish();
    // Nothing was recorded by the refused request.
    final (api, _) = (await tester.runAsync(() => _signIn(_cashier)))!;
    final now = (await tester.runAsync(() => _get(api, ApiConstants.feeStudent(studentId))))!.map;
    expect(jNum(jList(now['records']).firstWhere((r) => jId(r) == jId(bill)), ['balance']), owed - 500);
  }, skip: skip != null);

  testWidgets('counter: receipts of the day, ask to take one back, canteen top-up, library fine', (tester) async {
    final app = LiveApp(_base, tester);
    await app.open(const CashReceiptsScreen(), id: _cashier, password: _password);
    final book = app.adapter.last('GET', '/cash/daybook').data;
    expect(app.textOf(const Key('receipts-total')), rs(jNum(book, ['totals.received'])));
    final mine = jList(book['receipts']).firstWhere((r) => jStr(r, ['id']) == cashPaymentId, orElse: () => fail('the cash payment is not in the day book'));
    expect(jStr(mine, ['receivedBy.name']), isNotEmpty);
    await app.tap(key('receipt-$cashPaymentId'));
    expect(app.textOf(const Key('receipt-number')), contains(jStr(mine, ['receiptNumber'])));
    expect(app.shows(rs(1500)), isTrue);
    await app.tap(key('receipt-reverse'));
    await app.tap(key('note-save'));
    expect(app.shows('Please write a few words.'), isTrue, reason: 'a take-back needs its reason');
    expect(posts(app, '/cash/reversals'), 0);
    await app.type(key('note-field'), 'Live test: took the fee from the wrong student');
    await app.tap(key('note-save'));
    final asked = app.adapter.last('POST', '/cash/reversals');
    expect(asked.status, 201, reason: '$asked');
    reversalId = jStr(asked.data, ['id']);
    expect(jStr(asked.data, ['status']), 'PENDING');
    await app.settle();
    expect(find.descendant(of: key('receipt-$cashPaymentId'), matching: find.text('Take-back asked')), findsOneWidget, reason: '${app.texts}');
    await app.tap(find.text('Take-back requests'));
    expect(key('reversal-$reversalId'), findsOneWidget);
    expect(find.descendant(of: key('reversal-$reversalId'), matching: find.text('Waiting for the office')), findsOneWidget);
    expect(keyStarts('reversal-approve-'), findsNothing, reason: 'a cashier never decides');
    await app.finish();

    // Canteen top-up (with a lost answer in the middle) and the library fine.
    final other = LiveApp(_base, tester);
    await other.open(const CashOtherScreen(), id: _cashier, password: _password);
    await other.type(key('cash-search'), studentUid);
    await other.settle();
    final wallet = jList(asJson(other.adapter.last('GET', '/cash/wallets').answer)['data']).firstWhere((w) => jStr(w, ['studentId']) == studentId);
    final had = jNum(wallet, ['balance'])!;
    expect(find.descendant(of: key('wallet-$studentId'), matching: findPlain(rs(had))), findsOneWidget);
    await other.tap(key('wallet-$studentId'));
    await other.tap(key('topup-save'));
    expect(other.shows('Enter the amount you received'), isTrue);
    await other.tap(key('topup-quick-200'));
    other.adapter.loseAnswers = true;
    await other.tap(key('topup-save'));
    final topPath = '/cash/wallets/$studentId/topup';
    expect(posts(other, topPath), 1);
    expect(key('unsure-notice'), findsOneWidget);
    other.adapter.loseAnswers = false;
    await other.tap(key('topup-save'));
    expect(posts(other, topPath), 1, reason: 'not added twice');
    expect(other.shows('Canteen wallet now: ${rs(had + 200)}'), isTrue, reason: '${other.texts}');
    await other.tap(key('success-done'));
    await other.settle();
    expect(find.descendant(of: key('wallet-$studentId'), matching: findPlain(rs(had + 200))), findsOneWidget, reason: 'the list shows the new balance');

    await other.tap(find.text('Library fines'));
    var fines = jList(asJson(other.adapter.last('GET', '/cash/fines').answer)['data']);
    if (fines.isEmpty) {
      // The demo data has no unpaid fine: put one on a returned loan of this school, then reload.
      await tester.runAsync(_seedLibraryFine);
      await other.type(key('cash-search'), 'a');
      await other.type(key('cash-search'), '');
      await other.settle();
      fines = jList(asJson(other.adapter.last('GET', '/cash/fines').answer)['data']);
    }
    expect(fines, isNotEmpty, reason: 'create one unpaid library fine for $_school first (see the brief)');
    final fine = fines.first;
    final loan = jStr(fine, ['loanId']);
    expect(find.descendant(of: key('fine-$loan'), matching: findPlain(rs(jNum(fine, ['fine'])))), findsOneWidget);
    expect(find.descendant(of: key('fine-$loan'), matching: findPlain(jStr(fine, ['borrower.name']))), findsOneWidget);
    await other.tap(key('fine-take-$loan'));
    await other.tap(find.text('Yes, received'));
    final finePaid = other.adapter.last('POST', '/cash/fines/$loan/pay');
    expect(finePaid.status, anyOf(200, 201), reason: '$finePaid');
    expect(jNum(finePaid.data, ['amount']), jNum(fine, ['fine']));
    await other.tap(key('success-done'));
    await other.settle();
    expect(key('fine-$loan'), findsNothing, reason: 'a paid fine leaves the list');
    await other.finish();
  }, skip: skip != null);

  testWidgets('counter: the drawer, an expense, too much cash out, close with a difference and a note', (tester) async {
    final app = LiveApp(_base, tester);
    await app.open(const CashDrawerScreen(), id: _cashier, password: _password);
    var now = app.adapter.last('GET', '/cash/session/current').data;
    final session = asJson(now['session']);
    final expected = jNum(session, ['expected'])!;
    expect(app.textOf(const Key('drawer-expected')), rs(expected));
    expect(expected, jNum(session, ['openingFloat'])! + jNum(session, ['cashIn'])! - jNum(session, ['cashOut'])!);
    for (final k in ['openingFloat', 'cashIn', 'cashOut']) {
      expect(app.shows(rs(jNum(session, [k]))), isTrue, reason: '$k on screen');
    }
    for (final e in jList(now['entries'])) {
      expect(key('entry-${jId(e)}'), findsOneWidget, reason: 'entry ${jStr(e, ['source'])}');
    }
    expect(jList(now['entries']).map((e) => jStr(e, ['source'])).toSet(), containsAll(['FEE', 'CANTEEN_TOPUP', 'LIBRARY_FINE']));

    // More than the drawer holds cannot leave it.
    await app.tap(key('drawer-cash-out'));
    await app.type(key('entry-amount'), '${expected + 1}');
    await app.type(key('entry-what'), 'Live test: markers and chalk');
    await app.tap(key('entry-save'));
    expect(app.shows('There is only ${rs(expected)} in the drawer. Enter that or less.'), isTrue, reason: '${app.texts}');
    expect(posts(app, '/cash/entries'), 0);
    // The expense; two quick taps save one.
    await app.type(key('entry-amount'), '150');
    await tester.tap(key('entry-save'));
    await tester.pump(const Duration(milliseconds: 30));
    await tester.tap(key('entry-save'), warnIfMissed: false);
    await app.settle();
    expect(posts(app, '/cash/entries'), 1);
    final entry = app.adapter.last('POST', '/cash/entries');
    expect(entry.status, 201, reason: '$entry');
    expect(app.shows(jStr(entry.data, ['voucherNumber'])) || app.texts.any((t) => t.contains(jStr(entry.data, ['voucherNumber']))), isTrue, reason: 'voucher number on screen: ${app.texts}');
    await app.tap(key('success-done'));
    await app.settle();
    now = app.adapter.last('GET', '/cash/session/current').data;
    expect(jNum(now, ['session.expected']), expected - 150);
    expect(app.textOf(const Key('drawer-expected')), rs(expected - 150));

    // Count and close: Rs 50 short needs a note.
    final should = expected - 150;
    await app.tap(key('drawer-close'));
    var left = (should - 50).toInt();
    for (final d in kDenominations) {
      final n = left ~/ d;
      if (n > 0) await app.type(key('note-count-$d'), '$n');
      left -= n * d;
    }
    expect(app.textOf(const Key('count-total')), rs(should - 50));
    await tester.tap(key('count-save'));
    await tester.pump(const Duration(milliseconds: 30));
    await tester.tap(key('count-save'), warnIfMissed: false);
    await app.settle();
    expect(posts(app, '/cash/session/close'), 1);
    final refused = app.adapter.last('POST', '/cash/session/close');
    expect(refused.status, 400);
    expect(jStr(refused.answer, ['error.code']), 'DIFFERENCE_NOTE_REQUIRED');
    expect(app.shows('Your count is ${rs(50)} short'), isTrue, reason: '${app.texts}');
    expect(app.texts.any((t) => t.contains(rs(should)) && t.contains(rs(should - 50))), isTrue, reason: 'counted and expected in the question: ${app.texts}');
    await app.type(key('note-field'), 'Live test: gave Rs 50 too much change');
    await app.tap(key('note-save'));
    final closed = app.adapter.last('POST', '/cash/session/close');
    expect(closed.status, 200, reason: '$closed');
    closedSessionId = jStr(closed.data, ['id']);
    expect(jStr(closed.data, ['status']), 'CLOSED');
    expect(jNum(closed.data, ['difference']), -50);
    expect(key('slip-title'), findsOneWidget);
    expect(app.shows(rs(jNum(closed.data, ['counted']))), isTrue);
    expect(app.shows(rs(jNum(closed.data, ['expected']))), isTrue);
    expect(app.shows('${rs(50)} short'), isTrue, reason: '${app.texts}');
    await app.tap(key('slip-done'));
    await app.settle();
    expect(key('drawer-closed-notice'), findsOneWidget);
    expect(key('drawer-$closedSessionId'), findsOneWidget, reason: 'the last drawer waits for the office');
    await app.finish();
  }, skip: skip != null);

  testWidgets('principal: day book, confirms the drawer, takes the receipt back', (tester) async {
    final app = LiveApp(_base, tester);
    await app.open(const CashOfficeScreen(), id: _principal, password: _password);
    final book = app.adapter.last('GET', '/cash/daybook').data;
    expect(app.textOf(const Key('daybook-received')), rs(jNum(book, ['totals.received'])));
    for (final k in ['cash', 'nonCash', 'expenses']) {
      expect(app.shows(rs(jNum(book, ['totals.$k']))), isTrue, reason: 'totals.$k = ${jNum(book, ['totals.$k'])}: ${app.texts}');
    }
    for (final r in jList(book['byReceiver'])) {
      if (jStr(r, ['name']).isNotEmpty) expect(app.shows(jStr(r, ['name'])), isTrue, reason: 'receiver ${r['name']}');
    }

    await app.tap(key('office-tab-1'));
    expect(app.shows('Waiting for you to confirm'), isTrue);
    await app.tap(key('drawer-confirm-$closedSessionId'));
    final session = jList(asJson(app.adapter.last('GET', '/cash/sessions').answer)['data']).firstWhere((x) => jId(x) == closedSessionId);
    final counted = jNum(session, ['counted'])!;
    expect((tester.widget(find.descendant(of: key('confirm-received'), matching: find.byType(EditableText))) as EditableText).controller.text, plainAmount(counted), reason: 'filled in with the cashier\'s count');
    // Another amount than counted needs a note.
    await app.type(key('confirm-received'), '${counted - 10}');
    await app.tap(key('confirm-save'));
    expect(key('confirm-error'), findsOneWidget);
    expect(posts(app, '/cash/sessions/$closedSessionId/confirm'), 0);
    await app.type(key('confirm-received'), plainAmount(counted));
    await app.tap(key('confirm-save'));
    final confirmed = app.adapter.last('POST', '/cash/sessions/$closedSessionId/confirm');
    expect(confirmed.status, 200, reason: '$confirmed');
    expect(jStr(confirmed.data, ['status']), 'CONFIRMED');
    expect(jNum(confirmed.data, ['receivedAmount']), counted);
    await app.tap(key('success-done'));
    await app.settle();
    expect(key('drawer-confirm-$closedSessionId'), findsNothing);

    await app.tap(key('office-tab-2'));
    expect(key('reversal-$reversalId'), findsOneWidget);
    await app.tap(key('reversal-approve-$reversalId'));
    await app.tap(key('note-save'));
    final approved = app.adapter.last('POST', '/cash/reversals/$reversalId/approve');
    expect(approved.status, 200, reason: '$approved');
    expect(jStr(approved.data, ['status']), 'APPROVED');
    await app.settle();
    expect(keyStarts('reversal-approve-$reversalId'), findsNothing);
    expect(find.descendant(of: key('reversal-$reversalId'), matching: find.text('Taken back')), findsOneWidget, reason: '${app.texts}');
    await app.finish();
  }, skip: skip != null);

  testWidgets('super cashier: sells a school plan in cash and a student plan by bank, asks to take one back, closes', (tester) async {
    final id = (await tester.runAsync(_ownSuperCashier))!;
    await tester.runAsync(() => closedDrawer(id));
    final app = LiveApp(_base, tester);
    await app.open(const PlanReceiveScreen(), id: id, password: _password);
    await app.tap(key('plan-who-school'));
    await app.type(key('cash-search'), _school);
    await app.settle();
    final school = jList(asJson(app.adapter.last('GET', '/cash/plans/schools').answer)['data']).firstWhere((s) => jStr(s, ['code']) == _school);
    final schoolId = jStr(school, ['schoolId']);
    await app.tap(key('school-$schoolId'));
    final catalog = app.adapter.last('GET', '/cash/plans/catalog').data;
    final plans = jList(catalog['plans']);
    // The plan the school has (or the first one) is chosen; a cheaper one would need a super admin.
    final plan = plans.firstWhere((p) => jId(p) == jStr(school, ['plan.id']), orElse: () => plans.first);
    expect(app.textOf(const Key('plan-amount-value')), rs(jNum(plan, ['priceMonthly'])));
    // Cash with a closed drawer: said in words, with the button that opens it.
    expect(key('cash-why'), findsOneWidget);
    await app.tap(key('plan-save'));
    expect(posts(app, '/cash/plans/school-payments'), 0);
    await app.tap(key('drawer-open'));
    await app.tap(key('drawer-open-save'));
    expect(app.adapter.last('POST', '/cash/session/open').status, 201);
    // Two months.
    await app.tap(key('plan-periods-plus'));
    expect(app.textOf(const Key('plan-periods')), '2 months');
    expect(app.textOf(const Key('plan-amount-value')), rs(jNum(plan, ['priceMonthly'])! * 2));
    await tester.tap(key('plan-save'));
    await tester.pump(const Duration(milliseconds: 60));
    await tester.tap(key('plan-save'), warnIfMissed: false);
    await app.settle();
    expect(find.byType(AlertDialog), findsOneWidget);
    await app.tap(find.text('Yes, received'));
    expect(posts(app, '/cash/plans/school-payments'), 1);
    final sold = app.adapter.last('POST', '/cash/plans/school-payments');
    expect(sold.status, anyOf(200, 201), reason: '$sold');
    planPaymentId = jStr(sold.data, ['payment.id']);
    expect(asJson(sold.data['payment'])['sold'], {'unit': 'MONTH', 'count': 2});
    expect(app.textOf(const Key('plan-done-amount')), rs(jNum(sold.data, ['payment.amount'])));
    expect(app.shows(jStr(sold.data, ['payment.receiptNumber'])), isTrue);
    expect(app.shows('2 months'), isTrue, reason: 'how long it was paid for: ${app.texts}');
    await app.tap(key('plan-done'));
    await app.settle();

    // A student's AI plan, three months, by bank transfer.
    await app.tap(key('plan-who-student'));
    await app.tap(key('plan-save'));
    expect(posts(app, '/cash/plans/student-payments'), 0, reason: 'no student yet');
    await app.type(key('plan-student-id'), 'STD-$_school-9999');
    await app.tap(key('plan-student-find'));
    expect(app.shows('No student has this ID. Check it and try again.'), isTrue, reason: '${app.texts}');
    await app.type(key('plan-student-id'), 'std-${_school.toLowerCase()}-0002');
    await app.tap(key('plan-student-find'));
    final found = app.adapter.last('GET', '/cash/plans/students/lookup').data;
    expect(app.shows(jStr(found, ['student.name'])), isTrue);
    expect(app.shows(jStr(found, ['school.name'])), isTrue);
    await app.tap(key('plan-months-3'));
    final price = jNum(found, ['priceMonthly'])!;
    expect(app.textOf(const Key('plan-amount-value')), rs(price * 3));
    await app.tap(key('pay-method-BANK_TRANSFER'));
    await app.tap(key('plan-save'));
    expect(app.shows('Enter the transaction or slip number of this payment.'), isTrue);
    expect(posts(app, '/cash/plans/student-payments'), 0);
    await tester.pump(const Duration(seconds: 5));
    await app.type(key('plan-reference'), 'LIVE-AI-${DateTime.now().millisecondsSinceEpoch}');
    await app.tap(key('plan-save'));
    await app.tap(find.text('Yes, received'));
    final ai = app.adapter.last('POST', '/cash/plans/student-payments');
    expect(ai.status, anyOf(200, 201), reason: '$ai');
    expect(asJson(ai.data['payment'])['sold'], {'unit': 'MONTH', 'count': 3});
    expect(app.textOf(const Key('plan-done-amount')), rs(price * 3));
    expect(app.shows('3 months'), isTrue);
    await app.finish();

    // The ledger: new and old payments (old ones have no receipt number and no `sold`).
    final ledger = LiveApp(_base, tester);
    await ledger.open(const PlanPaymentsScreen(), id: id, password: _password);
    final payments = jList(asJson(ledger.adapter.last('GET', '/cash/plans/payments').answer)['data']);
    for (final p in payments.take(6)) {
      expect(key('receipt-${jId(p)}'), findsOneWidget);
      expect(find.descendant(of: key('receipt-${jId(p)}'), matching: findPlain(rs(jNum(p, ['amount'])))), findsOneWidget);
    }
    expect(ledger.texts.any((t) => t.contains('2 months')), isTrue, reason: '${ledger.texts}');
    expect(ledger.texts.any((t) => t.contains('Student AI plan') && t.contains('3 months')), isTrue, reason: '${ledger.texts}');
    // A payment from before the cash office (no receipt number, no `sold`): found by its
    // reference, it shows and opens like any other.
    final (sc, _) = (await tester.runAsync(() => _signIn(id)))!;
    final all = (await tester.runAsync(() => _get(sc, ApiConstants.cashPlanPayments, query: {'limit': 100})))!.list();
    final old = all.where((p) => p['receiptNumber'] == null && p['sold'] == null && jStr(p, ['reference']).isNotEmpty).firstOrNull;
    expect(old, isNotNull, reason: 'the demo data has plan payments from before the cash office');
    await ledger.type(key('cash-search'), jStr(old, ['reference']));
    await ledger.settle();
    expect(find.descendant(of: key('receipt-${jId(old)}'), matching: findPlain(rs(jNum(old, ['amount'])))), findsOneWidget);
    await ledger.tap(key('receipt-${jId(old)}'));
    expect(key('receipt-number'), findsNothing);
    expect(ledger.shows(jStr(old, ['reference'])), isTrue, reason: '${ledger.texts}');
    expect(ledger.texts.any((t) => t.contains('null')), isFalse);
    await tester.tapAt(const Offset(20, 60));
    await ledger.settle();
    await ledger.type(key('cash-search'), '');
    await ledger.settle();
    // Ask to take the school plan back.
    await ledger.tap(key('receipt-$planPaymentId'));
    await ledger.tap(key('receipt-reverse'));
    await ledger.type(key('note-field'), 'Live test: the school paid twice');
    await ledger.tap(key('note-save'));
    final asked = ledger.adapter.last('POST', '/cash/reversals');
    expect(asked.status, 201, reason: '$asked');
    planReversalId = jStr(asked.data, ['id']);
    expect(jStr(asked.data, ['kind']), 'PLAN');
    await ledger.finish();

    // Urdu: the period reads as Urdu, never the API's English.
    final urdu = LiveApp(_base, tester);
    await urdu.open(const PlanPaymentsScreen(), id: id, password: _password, locale: const Locale('ur'));
    expect(urdu.texts.any((t) => t.contains('3 ماہ')), isTrue, reason: '${urdu.texts}');
    expect(urdu.texts.any((t) => RegExp(r'\bmonths?\b|\byears?\b').hasMatch(t)), isFalse, reason: '${urdu.texts}');
    await urdu.finish();

    // Close the platform drawer: the count matches exactly.
    final drawer = LiveApp(_base, tester);
    await drawer.open(const CashDrawerScreen(), id: id, password: _password);
    final expected = jNum(drawer.adapter.last('GET', '/cash/session/current').data, ['session.expected'])!;
    expect(expected, jNum(sold.data, ['payment.amount']), reason: 'only the cash plan payment is in the drawer');
    expect(drawer.textOf(const Key('drawer-expected')), rs(expected));
    await drawer.tap(key('drawer-close'));
    var left = expected.toInt();
    for (final d in kDenominations) {
      final n = left ~/ d;
      if (n > 0) await drawer.type(key('note-count-$d'), '$n');
      left -= n * d;
    }
    await drawer.tap(key('count-save'));
    final closed = drawer.adapter.last('POST', '/cash/session/close');
    expect(closed.status, 200, reason: '$closed');
    platformSessionId = jStr(closed.data, ['id']);
    expect(drawer.shows('The count matches exactly'), isTrue, reason: '${drawer.texts}');
    await drawer.finish();
  }, skip: skip != null);

  testWidgets('super admin: confirms the platform drawer and decides the plan take-back', (tester) async {
    final app = LiveApp(_base, tester);
    await app.open(const CashOfficeScreen(), id: _owner, password: _password);
    final book = app.adapter.last('GET', '/cash/daybook').data;
    expect(app.textOf(const Key('daybook-received')), rs(jNum(book, ['totals.received'])));
    await app.tap(key('office-tab-1'));
    await app.tap(key('drawer-confirm-$platformSessionId'));
    await app.tap(key('confirm-save'));
    final confirmed = app.adapter.last('POST', '/cash/sessions/$platformSessionId/confirm');
    expect(confirmed.status, 200, reason: '$confirmed');
    await app.tap(key('success-done'));
    await app.settle();

    await app.tap(key('office-tab-2'));
    // Keeping a receipt needs a reason for the cashier.
    await app.tap(key('reversal-reject-$planReversalId'));
    await app.tap(key('note-save'));
    expect(app.shows('Please write a few words.'), isTrue);
    await tester.tap(find.text('Cancel'));
    await app.settle();
    await app.tap(key('reversal-approve-$planReversalId'));
    await app.tap(key('note-save'));
    final approved = app.adapter.last('POST', '/cash/reversals/$planReversalId/approve');
    expect(approved.status, 200, reason: '$approved');
    expect(jStr(approved.data, ['status']), 'APPROVED');
    expect(approved.data['planRolledBack'], isNotNull);
    await app.settle();
    expect(find.descendant(of: key('reversal-$planReversalId'), matching: find.text('Taken back')), findsOneWidget);
    await app.tap(key('office-tab-3'));
    final cashiers = jList(asJson(app.adapter.last('GET', '/cash/cashiers').answer)['data']);
    for (final c in cashiers) {
      expect(key('cashier-${jId(c)}'), findsOneWidget);
      expect(app.shows(jStr(c, ['name'])), isTrue);
    }
    await app.finish();
  }, skip: skip != null);
}
