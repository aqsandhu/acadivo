// The cash office against a running Acadivo API with the seeded demo data
// (docs/CASH_OFFICE_CONTRACT.md). Skipped unless ACADIVO_LIVE_API is set, e.g.
//   ACADIVO_LIVE_API=http://localhost:5200/api/v1 flutter test test/cash_live_test.dart
// Everything goes through the app's own service layer and reads the fields the screens read,
// so a wrong path, payload or field name fails here and not at a school's counter.
// It adds data (a drawer, one fee payment, a take-back request that is rejected again, a small
// expense); it deletes nothing and leaves the drawer open.
@Tags(['live'])
library;

import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/cash/cash_common.dart';
import 'package:acadivo/features/fees/fee_admin.dart' show feeCollectable;
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/models/user.dart';
import 'package:acadivo/services/app_actions.dart';
import 'package:dio/dio.dart';
import 'package:flutter_test/flutter_test.dart';

final _base = Platform.environment['ACADIVO_LIVE_API'] ?? '';
final _password = Platform.environment['ACADIVO_DEMO_PASSWORD'] ?? 'Acadivo@123';
final _sessions = <String, (ApiClient, AppUser)>{};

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

void main() {
  final skip = _base.isEmpty ? 'set ACADIVO_LIVE_API to run' : null;

  test('school cashier: signs in as CASHIER with the five counter features', () async {
    final (api, user) = await _signIn('CSH-LHR001-0001');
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
    final (api, _) = await _signIn('CSH-LHR001-0001');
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
    final (office, _) = await _signIn('ADM-LHR001-0001');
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
    final (api, _) = await _signIn('CSH-LHR001-0001');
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
    for (final id in ['PRN-LHR001-0001', 'ADM-LHR001-0001']) {
      final (api, user) = await _signIn(id);
      expect(featuresFor(user).map((f) => f.id), contains('cash-office'));
      final book = (await _get(api, ApiConstants.cashDaybook)).map;
      for (final k in ['received', 'cash', 'nonCash', 'expenses', 'deposits', 'refunds', 'reversed']) {
        expect(jNum(book, ['totals.$k']), isNotNull, reason: 'totals.$k');
      }
      expect(book['byReceiver'], isA<List>());
      await _get(api, ApiConstants.cashSessions, query: {'status': 'CLOSED', 'limit': 1});
      final cashiers = (await _get(api, ApiConstants.cashCashiers)).list();
      expect(cashiers.map((c) => jStr(c, ['uniqueId'])), contains('CSH-LHR001-0001'));
      // The office never opens a drawer of its own.
      expect(await _refused(() => AppActions(api: api).openCashDrawer(0)), isNotNull);
    }
  }, skip: skip);

  test('super cashier: plan money only', () async {
    final (api, user) = await _signIn('SC-0001');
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
    final found = (await _get(api, ApiConstants.cashPlanStudentLookup, query: {'student': 'STD-LHR001-0001'})).map;
    expect(jStr(found, ['student.name']), isNotEmpty);
    expect(jNum(found, ['priceMonthly']), isNotNull);
    // A wrong amount is refused with what is due; no payment is recorded by this test.
    final schools = (await _get(api, ApiConstants.cashPlanSchools, query: {'filter': 'all', 'limit': 1})).list();
    expect(
        await _refused(() => AppActions(api: api).receiveSchoolPlanPayment(
            schoolId: jStr(schools.first, ['schoolId']), planId: jId(plans.first), billingCycle: 'MONTHLY', periods: 1, method: 'BANK_TRANSFER', amount: 1, reference: 'LIVE-TEST')),
        'AMOUNT_MISMATCH');
    // Never a school's own money.
    for (final path in [ApiConstants.feeDefaulters, ApiConstants.cashStudents, ApiConstants.cashWallets, ApiConstants.feeRecords]) {
      expect(await _refused(() => api.get(path)), isNotNull, reason: path);
    }
  }, skip: skip);

  test('super admin: the platform\'s cash office', () async {
    final (api, user) = await _signIn('SA-0001');
    expect(featuresFor(user).map((f) => f.id), contains('cash-office'));
    await _get(api, ApiConstants.cashDaybook);
    await _get(api, ApiConstants.cashSessions, query: {'limit': 5});
    await _get(api, ApiConstants.cashReversals, query: {'limit': 5});
    final cashiers = (await _get(api, ApiConstants.cashCashiers)).list();
    expect(cashiers.map((c) => jStr(c, ['uniqueId'])), contains('SC-0001'));
  }, skip: skip);
}
