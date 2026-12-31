// Sample answers shaped exactly as docs/CASH_OFFICE_CONTRACT.md says, for the widget tests
// (test/cash_test.dart) and the pictures (test/cash_gallery_test.dart).
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/cash/cash_desk.dart';
import 'package:acadivo/features/cash/cash_drawer.dart';
import 'package:acadivo/features/cash/cash_office.dart';
import 'package:acadivo/features/cash/plan_desk.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'b3_fixtures.dart' show Shot;

String cashAgo({int days = 0, int hours = 0, int minutes = 0}) =>
    DateTime.now().subtract(Duration(days: days, hours: hours, minutes: minutes)).toUtc().toIso8601String();
String _day(int daysFromNow) => DateTime.now().add(Duration(days: daysFromNow)).toIso8601String().substring(0, 10);

const cashierUser = {'id': 'csh-1', 'uniqueId': 'CSH-LHR001-0001', 'name': 'Nadia Hussain'};
const superCashierUser = {'id': 'sc-1', 'uniqueId': 'SC-0001', 'name': 'Imran Qureshi'};

// ── Drawer ───────────────────────────────────────────────────────────────
Map<String, Object?> cashSession({String status = 'OPEN', Map<String, Object?> more = const {}, Map<String, Object?> cashier = cashierUser}) => {
      'id': 'ses-1', 'number': 'CD-LHR001-261231-01', 'status': status, 'cashier': cashier,
      'openedAt': cashAgo(hours: 5), 'closedAt': status == 'OPEN' ? null : cashAgo(minutes: 20),
      'openingFloat': 2000, 'cashIn': 48500, 'cashOut': 6200, 'expected': 44300,
      'counted': status == 'OPEN' ? null : 44250, 'difference': status == 'OPEN' ? null : -50,
      'denominations': status == 'OPEN' ? null : {'5000': 6, '1000': 12, '500': 4, '100': 2, '50': 1},
      'openingNote': null, 'closingNote': status == 'OPEN' ? null : 'Gave Rs 50 too much change',
      'receivedAmount': status == 'CONFIRMED' ? 44250 : null, 'confirmedAt': status == 'CONFIRMED' ? cashAgo(minutes: 5) : null,
      'confirmedBy': status == 'CONFIRMED' ? {'id': 'adm-1', 'name': 'Rashid Mahmood'} : null, 'confirmNote': null,
      'bySource': [
        {'source': 'FEE', 'direction': 'IN', 'amount': 44000, 'count': 9},
        {'source': 'CANTEEN_TOPUP', 'direction': 'IN', 'amount': 3500, 'count': 6},
        {'source': 'LIBRARY_FINE', 'direction': 'IN', 'amount': 1000, 'count': 4},
        {'source': 'EXPENSE', 'direction': 'OUT', 'amount': 1200, 'count': 1},
        {'source': 'BANK_DEPOSIT', 'direction': 'OUT', 'amount': 5000, 'count': 1},
      ],
      ...more,
    };

Map<String, Object?> cashEntry(String id, String direction, String source, num amount, String description, {String? party, String? reference, int minutes = 30}) => {
      'id': id, 'sessionId': 'ses-1', 'sessionNumber': 'CD-LHR001-261231-01', 'createdAt': cashAgo(minutes: minutes),
      'direction': direction, 'source': source, 'amount': amount, 'description': description, 'partyName': party,
      'reference': reference, 'voucherNumber': direction == 'OUT' ? 'CV-LHR001-2612-00$id' : null, 'paymentId': null, 'cashier': cashierUser,
    };

final cashEntries = [
  cashEntry('1', 'IN', 'FEE', 5500, 'Tuition fee, December', party: 'Sara Iqbal', minutes: 12),
  cashEntry('2', 'OUT', 'EXPENSE', 1200, 'Chalk and markers', party: 'Al-Noor Stationers', minutes: 40),
  cashEntry('3', 'IN', 'CANTEEN_TOPUP', 500, 'Canteen top-up', party: 'Hamza Tariq', minutes: 65),
  cashEntry('4', 'OUT', 'BANK_DEPOSIT', 5000, 'Deposited in the school account', reference: 'HBL-889120', minutes: 120),
  cashEntry('5', 'IN', 'LIBRARY_FINE', 250, 'Late return: Urdu Qaida', party: 'Bilal Ahmed', minutes: 150),
];

Map<String, Object?> currentDrawer({bool open = true}) => {
      'session': open ? cashSession() : null,
      'entries': open ? cashEntries : const <Object>[],
      'lastClosed': open ? null : cashSession(status: 'CLOSED', more: {'id': 'ses-0', 'number': 'CD-LHR001-261230-01', 'openedAt': cashAgo(days: 1, hours: 6)}),
    };

// ── Receipts ─────────────────────────────────────────────────────────────
Map<String, Object?> receipt(String id, String source, num amount, String method, String name, String uid, String detail,
        {int minutes = 10, String status = 'COMPLETED', Map<String, Object?>? reversal, Map<String, Object?>? receivedBy = const {'id': 'csh-1', 'name': 'Nadia Hussain'}}) =>
    {
      'id': id, 'source': source, 'receiptNumber': 'RCP-LHR001-2612-00$id', 'paidAt': cashAgo(minutes: minutes), 'amount': amount, 'method': method,
      'status': status, 'payer': {'name': name, 'uniqueId': uid}, 'detail': detail, 'receivedBy': receivedBy, 'reversal': reversal,
    };

final feeReceipts = [
  receipt('41', 'FEE', 5500, 'CASH', 'Sara Iqbal', 'STD-LHR001-0001', 'Monthly tuition — Class 5 · 2026-12', minutes: 12),
  receipt('40', 'FEE', 12000, 'BANK_TRANSFER', 'Ahmed Raza', 'STD-LHR001-0014', 'Tuition fee', minutes: 35),
  receipt('39', 'CANTEEN_TOPUP', 500, 'CASH', 'Hamza Tariq', 'STD-LHR001-0022', 'Canteen top-up', minutes: 65),
  receipt('38', 'FEE', 5500, 'JAZZCASH', 'Fatima Noor', 'STD-LHR001-0007', 'Tuition fee', minutes: 90, reversal: {'id': 'rev-1', 'status': 'PENDING'}),
  receipt('37', 'LIBRARY_FINE', 250, 'CASH', 'Bilal Ahmed', 'STD-LHR001-0031', 'Late return: Urdu Qaida', minutes: 150),
  receipt('36', 'FEE', 3000, 'CASH', 'Zainab Ali', 'STD-LHR001-0019', 'Exam fee', minutes: 200, status: 'REVERSED', reversal: {'id': 'rev-0', 'status': 'APPROVED'}),
];

final cashierDashboard = {
  'session': cashSession(),
  'today': {'received': 26750, 'cash': 9250, 'nonCash': 17500, 'count': 6},
  'month': {'received': 684500, 'count': 141},
  'recent': feeReceipts,
  'pendingReversals': 1,
  'unconfirmedSessions': 0,
  'dues': {'students': 14, 'amount': 87500},
};

final dayBook = {
  'date': _day(0),
  'totals': {'received': 26750, 'cash': 9250, 'nonCash': 17500, 'expenses': 1200, 'deposits': 5000, 'refunds': 0, 'reversed': 3000},
  'byMethod': [
    {'method': 'CASH', 'amount': 9250, 'count': 4},
    {'method': 'BANK_TRANSFER', 'amount': 12000, 'count': 1},
    {'method': 'JAZZCASH', 'amount': 5500, 'count': 1},
  ],
  'bySource': [
    {'source': 'FEE', 'amount': 26000, 'count': 4},
    {'source': 'CANTEEN_TOPUP', 'amount': 500, 'count': 1},
    {'source': 'LIBRARY_FINE', 'amount': 250, 'count': 1},
  ],
  'byReceiver': [
    {'userId': 'csh-1', 'name': 'Nadia Hussain', 'uniqueId': 'CSH-LHR001-0001', 'role': 'CASHIER', 'amount': 21250, 'count': 5},
    {'userId': null, 'name': 'Online', 'uniqueId': null, 'role': null, 'amount': 5500, 'count': 1},
  ],
  'sessions': [cashSession()],
  'receipts': feeReceipts,
};

// ── Reversals ────────────────────────────────────────────────────────────
Map<String, Object?> reversal(String id, String status, {String kind = 'FEE', String name = 'Fatima Noor', String uid = 'STD-LHR001-0007', num amount = 5500, String reason = 'Wrong amount: the family paid Rs 5,000, not Rs 5,500.'}) => {
      'id': id, 'kind': kind, 'paymentId': 'pay-$id', 'receiptNumber': 'RCP-LHR001-2612-0038', 'amount': amount, 'method': 'JAZZCASH', 'paidAt': cashAgo(minutes: 90),
      'payer': {'name': name, 'uniqueId': uid}, 'detail': 'Tuition fee', 'reason': reason, 'status': status,
      'requestedBy': {'id': 'csh-1', 'name': 'Nadia Hussain'}, 'createdAt': cashAgo(minutes: 30),
      'decidedBy': status == 'PENDING' ? null : {'id': 'adm-1', 'name': 'Rashid Mahmood'}, 'decidedAt': status == 'PENDING' ? null : cashAgo(minutes: 5),
      'decisionNote': status == 'REJECTED' ? 'The bank slip shows Rs 5,500.' : null, 'planRolledBack': null,
    };

final reversals = [reversal('rev-1', 'PENDING'), reversal('rev-0', 'APPROVED', name: 'Zainab Ali', uid: 'STD-LHR001-0019', amount: 3000, reason: 'Receipt made for the wrong student.')];

// ── Cashier accounts ─────────────────────────────────────────────────────
final cashiers = [
  {
    'id': 'csh-1', 'uniqueId': 'CSH-LHR001-0001', 'firstName': 'Nadia', 'lastName': 'Hussain', 'name': 'Nadia Hussain', 'phone': '03001234567', 'email': null,
    'isActive': true, 'passwordSetupRequired': false, 'mustChangePassword': false, 'lastLoginAt': cashAgo(hours: 5), 'createdAt': cashAgo(days: 40),
    'openSession': {'id': 'ses-1', 'number': 'CD-LHR001-261231-01', 'openedAt': cashAgo(hours: 5), 'expected': 44300},
  },
  {
    'id': 'csh-2', 'uniqueId': 'CSH-LHR001-0002', 'firstName': 'Usman', 'lastName': 'Sheikh', 'name': 'Usman Sheikh', 'phone': '03219876543', 'email': null,
    'isActive': true, 'passwordSetupRequired': false, 'mustChangePassword': true, 'lastLoginAt': null, 'createdAt': cashAgo(days: 1), 'openSession': null,
  },
];

// ── The counter: students, fees, wallets, fines ──────────────────────────
final counterStudents = [
  {'studentId': 'st-1', 'name': 'Sara Iqbal', 'uniqueId': 'STD-LHR001-0001', 'rollNumber': '12', 'className': 'Class 5', 'sectionName': 'A', 'balance': 11000, 'overdue': 5500},
  {'studentId': 'st-2', 'name': 'Saad Iqbal', 'uniqueId': 'STD-LHR001-0044', 'rollNumber': '7', 'className': 'Class 2', 'sectionName': 'B', 'balance': 4500, 'overdue': 0},
  {'studentId': 'st-3', 'name': 'Sana Mirza', 'uniqueId': 'STD-LHR001-0052', 'rollNumber': '21', 'className': 'Class 8', 'sectionName': 'A', 'balance': 0, 'overdue': 0},
];

Map<String, Object?> feeRecord(String id, String name, String period, num balance, {num paid = 0, int dueIn = 5}) => {
      'id': id, 'studentId': 'st-1', 'period': period, 'status': paid > 0 ? 'PARTIAL' : (dueIn < 0 ? 'OVERDUE' : 'UNPAID'),
      'amount': balance + paid, 'finalAmount': balance + paid, 'paidAmount': paid, 'balance': balance, 'discountAmount': 0, 'fineAmount': 0,
      'dueDate': _day(dueIn), 'feeStructure': {'id': 'fs-1', 'name': name, 'feeType': 'TUITION'},
    };

final studentFees = {
  'student': {'studentId': 'st-1', 'name': 'Sara Iqbal', 'uniqueId': 'STD-LHR001-0001', 'rollNumber': '12', 'class': {'id': 'c5', 'name': 'Class 5'}, 'section': {'id': 'a', 'name': 'A'}},
  'totals': {'billed': 22000, 'paid': 11000, 'balance': 11000, 'overdue': 5500, 'discounts': 0},
  'nextDue': {'feeRecordId': 'fr-1', 'name': 'Tuition fee', 'period': '2026-11', 'dueDate': _day(-21), 'balance': 5500},
  'records': [
    feeRecord('fr-2', 'Tuition fee', '2026-12', 5500, dueIn: 9),
    feeRecord('fr-1', 'Tuition fee', '2026-11', 5500, dueIn: -21),
  ],
  'payments': [
    {'id': 'pay-9', 'amount': 5500, 'method': 'CASH', 'status': 'COMPLETED', 'receiptNumber': 'RCP-LHR001-2610-0012', 'paidAt': cashAgo(days: 62)},
    {'id': 'pay-8', 'amount': 5500, 'method': 'EASYPAYSA', 'status': 'COMPLETED', 'receiptNumber': 'RCP-LHR001-2609-0031', 'paidAt': cashAgo(days: 93)},
  ],
  'discounts': const <Object>[],
};

final feePaid = {
  'payment': {'id': 'pay-41', 'amount': 5500, 'method': 'CASH', 'status': 'COMPLETED', 'receiptNumber': 'RCP-LHR001-2612-0041', 'paidAt': cashAgo()},
  'record': feeRecord('fr-1', 'Tuition fee', '2026-11', 0, paid: 5500, dueIn: -21)..['status'] = 'PAID',
};

final defaulters = {
  'asOf': _day(0), 'total': 3, 'totalOutstanding': 20500,
  'items': [
    for (final (i, d) in [('Sara Iqbal', 'STD-LHR001-0001', 5500, 21, 'Class 5', 'A'), ('Hassan Javed', 'STD-LHR001-0063', 12000, 52, 'Class 9', 'B'), ('Maryam Siddiqui', 'STD-LHR001-0027', 3000, 1, 'Nursery', 'A')].indexed)
      {
        'studentId': 'st-${i + 1}', 'name': d.$1, 'uniqueId': d.$2, 'rollNumber': '${i + 3}', 'class': {'id': 'c', 'name': d.$5}, 'section': {'id': 's', 'name': d.$6},
        'amountDue': d.$3, 'records': 1, 'oldestDueDate': _day(-d.$4), 'daysOverdue': d.$4,
        'fees': [{'feeRecordId': 'fr-${i + 1}', 'name': 'Tuition fee', 'period': '2026-11', 'dueDate': _day(-d.$4), 'balance': d.$3}],
        'parents': [{'userId': 'p$i', 'name': 'Khalid Iqbal', 'phone': '03001234567', 'uniqueId': 'PRT-LHR001-0001', 'relation': 'FATHER', 'isPrimary': true}],
      },
  ],
};

final wallets = [
  {'studentId': 'st-1', 'name': 'Sara Iqbal', 'uniqueId': 'STD-LHR001-0001', 'className': 'Class 5', 'sectionName': 'A', 'balance': 120},
  {'studentId': 'st-4', 'name': 'Hamza Tariq', 'uniqueId': 'STD-LHR001-0022', 'className': 'Class 7', 'sectionName': 'B', 'balance': 640},
  {'studentId': 'st-5', 'name': 'Ayesha Malik', 'uniqueId': 'STD-LHR001-0035', 'className': 'Class 3', 'sectionName': 'A', 'balance': 0},
];

final fines = [
  {'loanId': 'ln-1', 'borrower': {'name': 'Bilal Ahmed', 'uniqueId': 'STD-LHR001-0031', 'role': 'STUDENT'}, 'book': 'Urdu Qaida', 'fine': 250, 'since': _day(-12)},
  {'loanId': 'ln-2', 'borrower': {'name': 'Ayesha Siddiqui', 'uniqueId': 'TCH-LHR001-0004', 'role': 'TEACHER'}, 'book': 'A Brief History of Time', 'fine': 100, 'since': _day(-3)},
];

// ── Plans sold by Acadivo ────────────────────────────────────────────────
final planCatalog = {
  'plans': [
    {'id': 'pl-basic', 'name': 'Basic', 'tier': 'BASIC', 'priceMonthly': 2999, 'priceYearly': 29990},
    {'id': 'pl-standard', 'name': 'Standard', 'tier': 'STANDARD', 'priceMonthly': 6999, 'priceYearly': 69990},
    {'id': 'pl-premium', 'name': 'Premium', 'tier': 'PREMIUM', 'priceMonthly': 14999, 'priceYearly': 149990},
  ],
  'studentAi': {'priceMonthly': 499, 'enabled': true},
};

Map<String, Object?> planSchool(String id, String name, String code, String city, String tier, int? daysLeft, {num? last}) => {
      'schoolId': id, 'name': name, 'code': code, 'city': city,
      'plan': {'id': 'pl-${tier.toLowerCase()}', 'name': tier[0] + tier.substring(1).toLowerCase(), 'tier': tier},
      'expiresAt': daysLeft == null ? null : _day(daysLeft), 'daysLeft': daysLeft,
      'lastPayment': last == null ? null : {'amount': last, 'paidAt': cashAgo(days: 26)},
    };

final planSchools = [
  planSchool('sch-1', 'Allama Iqbal Public School', 'LHR001', 'Lahore', 'STANDARD', 4, last: 6999),
  planSchool('sch-2', 'The Learning Tree Grammar School and College', 'KHI014', 'Karachi', 'PREMIUM', -3, last: 14999),
  planSchool('sch-3', 'Bright Future Academy', 'ISB003', 'Islamabad', 'BASIC', 212, last: 29990),
  planSchool('sch-4', 'Al-Huda Model School', 'MUL002', 'Multan', 'FREE', null),
];

// As the API answers: `sold` says how long was bought (null on payments from before the cash
// office, which also have no receipt number), `period` is the same in English and is not
// shown; a counter payment has gateway OFFLINE; a student's plan has no tier or plan name.
Map<String, Object?> planPayment(String id, String kind, num amount, String method,
        {Map<String, Object?>? student, String tier = 'STANDARD', String status = 'COMPLETED', Map<String, Object?>? reversal, int days = 0, (String, int)? sold = ('MONTH', 1), bool old = false}) =>
    {
      'id': id, 'receiptNumber': old ? null : 'ACD-261231-00$id', 'kind': kind, 'school': {'id': 'sch-1', 'name': 'Allama Iqbal Public School', 'code': 'LHR001'},
      'student': student, 'tier': kind == 'STUDENT_AI' ? null : tier, 'planName': kind == 'STUDENT_AI' ? null : tier[0] + tier.substring(1).toLowerCase(),
      'sold': old || sold == null ? null : {'unit': sold.$1, 'count': sold.$2},
      'period': old || sold == null ? null : '${sold.$2} ${sold.$1 == 'YEAR' ? 'year' : 'month'}${sold.$2 == 1 ? '' : 's'}',
      'amount': amount, 'method': method, 'reference': method == 'CASH' ? null : 'TXN-88120$id', 'note': null, 'status': status, 'gateway': 'OFFLINE',
      'paidAt': cashAgo(days: days, minutes: 25), 'recordedBy': {'id': 'sc-1', 'name': 'Imran Qureshi', 'uniqueId': 'SC-0001'}, 'reversal': reversal,
    };

final planPayments = [
  planPayment('71', 'INSTITUTION', 69990, 'BANK_TRANSFER', sold: ('YEAR', 1)),
  planPayment('70', 'STUDENT_AI', 499, 'CASH', student: {'uniqueId': 'STD-LHR001-0001', 'name': 'Sara Iqbal'}),
  planPayment('69', 'INSTITUTION', 14999, 'CHEQUE', tier: 'PREMIUM', days: 1, reversal: {'id': 'rev-9', 'status': 'PENDING'}),
  planPayment('68', 'STUDENT_AI', 1497, 'EASYPAISA', student: {'uniqueId': 'STD-KHI014-0102', 'name': 'Omar Farooq'}, days: 2, sold: ('MONTH', 3)),
  planPayment('52', 'INSTITUTION', 29990, 'BANK_TRANSFER', tier: 'BASIC', days: 125, old: true),
];

List<Map<String, Object?>> get planReceipts => [
      for (final p in planPayments)
        {
          'id': p['id'], 'source': 'PLAN_PAYMENT', 'receiptNumber': p['receiptNumber'], 'paidAt': p['paidAt'], 'amount': p['amount'], 'method': p['method'], 'status': p['status'],
          'payer': p['student'] ?? {'name': 'Allama Iqbal Public School', 'uniqueId': 'LHR001'}, 'detail': p['kind'] == 'STUDENT_AI' ? 'Student AI' : p['tier'], 'receivedBy': {'id': 'sc-1', 'name': 'Imran Qureshi'}, 'reversal': p['reversal'],
        },
    ];

final superCashierDashboard = {
  'session': cashSession(cashier: superCashierUser, more: {'number': 'CD-SYSTEM-261231-01', 'openingFloat': 0, 'cashIn': 499, 'cashOut': 0, 'expected': 499, 'bySource': const <Object>[]}),
  'today': {'received': 7498, 'cash': 499, 'nonCash': 6999, 'count': 2},
  'month': {'received': 412300, 'count': 58},
  'recent': planReceipts,
  'pendingReversals': 1,
  'unconfirmedSessions': 1,
  'expiring': {'schools': 3},
};

final studentLookup = {
  'student': {'id': 'st-1', 'uniqueId': 'STD-LHR001-0001', 'name': 'Sara Iqbal', 'className': 'Class 5', 'sectionName': 'A', 'isCurrent': true},
  'school': {'name': 'Allama Iqbal Public School', 'code': 'LHR001'},
  'plan': {'active': true, 'periodEnd': _day(11)},
  'priceMonthly': 499,
  'enabled': true,
};

final schoolPlanPaid = {
  'payment': planPayment('72', 'INSTITUTION', 20997, 'CASH', sold: ('MONTH', 3)),
  'subscription': {'planName': 'Standard', 'tier': 'STANDARD', 'endDate': _day(94)},
  'extended': true,
};

Map<String, Object?> _paged(List<Object?> rows, [Map<String, Object?> more = const {}]) =>
    {'success': true, 'message': 'OK', 'data': rows, 'meta': {'page': 1, 'limit': 20, 'total': rows.length, 'totalPages': 1, ...more}};

/// Every cash-office GET a screen can make, answered from the fixtures. [open] = the drawer.
Map<String, Object?> cashRoutes({bool open = true, bool platform = false}) => {
      ApiConstants.cashDashboard: platform ? superCashierDashboard : {...cashierDashboard, if (!open) 'session': null},
      ApiConstants.cashSessionCurrent: platform ? {'session': superCashierDashboard['session'], 'entries': const <Object>[], 'lastClosed': null} : currentDrawer(open: open),
      ApiConstants.cashDaybook: platform ? {...dayBook, 'receipts': planReceipts, 'byReceiver': [{'userId': 'sc-1', 'name': 'Imran Qureshi', 'uniqueId': 'SC-0001', 'role': 'SUPER_CASHIER', 'amount': 7498, 'count': 2}]} : dayBook,
      ApiConstants.cashReversals: _paged(reversals),
      ApiConstants.cashCashiers: cashiers,
      ApiConstants.cashStudents: counterStudents,
      ApiConstants.feeStudent('st-1'): studentFees,
      ApiConstants.feeDefaulters: {'success': true, 'data': defaulters, 'meta': {'page': 1, 'limit': 20, 'total': 3, 'totalPages': 1}},
      ApiConstants.cashWallets: _paged(wallets),
      ApiConstants.cashFines: _paged(fines),
      ApiConstants.cashSessions: _paged([
        cashSession(status: 'CLOSED', more: {'id': 'ses-2', 'number': 'CD-LHR001-261230-01', 'openedAt': cashAgo(days: 1, hours: 6)}),
        cashSession(more: {'cashier': {'id': 'csh-2', 'uniqueId': 'CSH-LHR001-0002', 'name': 'Usman Sheikh'}, 'id': 'ses-3', 'number': 'CD-LHR001-261231-02', 'expected': 8200}),
        cashSession(status: 'CONFIRMED', more: {'id': 'ses-4', 'number': 'CD-LHR001-261229-01', 'openedAt': cashAgo(days: 2, hours: 6), 'difference': 0, 'counted': 44300, 'receivedAmount': 44300}),
      ]),
      '${ApiConstants.cashSessions}/*': {...cashSession(status: 'CLOSED'), 'entries': cashEntries},
      ApiConstants.cashPlanCatalog: planCatalog,
      ApiConstants.cashPlanSchools: (RequestOptions q) => q.queryParameters['filter'] == 'expiring' ? [planSchools[0]] : planSchools,
      ApiConstants.cashPlanPayments: _paged(planPayments, {'totalAmount': 23994}),
      ApiConstants.cashPlanStudentLookup: studentLookup,
      ApiConstants.notificationsUnread: {'count': 2},
    };

// ── Pictures ─────────────────────────────────────────────────────────────
Future<void> _tap(WidgetTester t, String key) async {
  await t.tap(find.byKey(Key(key)).first);
  await t.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
}

final cashShots = <Shot>[
  // School cashier
  Shot('cash-01-home-open', const HomeShell(), cashRoutes(), role: 'CASHIER', height: 1500),
  Shot('cash-02-home-closed', const HomeShell(), cashRoutes(open: false), role: 'CASHIER', height: 1300),
  Shot('cash-03-take-fee-search', const TakeFeeScreen(), cashRoutes(), role: 'CASHIER', act: (t) async {
    await t.enterText(find.byKey(const Key('cash-search')), 'sa');
    await t.pump(const Duration(milliseconds: 500));
  }),
  Shot('cash-04-student-dues', StudentDuesScreen(student: counterStudents[0]), cashRoutes(), role: 'CASHIER', height: 900),
  Shot('cash-05-pay', CounterPayScreen(record: (studentFees['records']! as List)[1] as Map<String, dynamic>, student: counterStudents[0]), cashRoutes(), role: 'CASHIER', height: 900),
  Shot('cash-06-pay-drawer-closed', CounterPayScreen(record: (studentFees['records']! as List)[1] as Map<String, dynamic>, student: counterStudents[0]), cashRoutes(open: false), role: 'CASHIER', height: 1000),
  Shot('cash-07-pay-bank', CounterPayScreen(record: (studentFees['records']! as List)[1] as Map<String, dynamic>, student: counterStudents[0]), cashRoutes(), role: 'CASHIER', height: 1000,
      act: (t) => _tap(t, 'pay-method-BANK_TRANSFER')),
  Shot('cash-08-paid', CounterPayScreen(record: (studentFees['records']! as List)[1] as Map<String, dynamic>, student: counterStudents[0]),
      {...cashRoutes(), ApiConstants.feeRecordPayments('fr-1'): feePaid}, role: 'CASHIER', height: 900, act: (t) async {
    await _tap(t, 'counter-save');
    await t.tap(find.byType(FilledButton).last);
    await t.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
  }),
  Shot('cash-09-dues', const CashDuesScreen(), cashRoutes(), role: 'CASHIER'),
  Shot('cash-10-receipts', const CashReceiptsScreen(), cashRoutes(), role: 'CASHIER', height: 1000),
  Shot('cash-11-receipt-sheet', const CashReceiptsScreen(), cashRoutes(), role: 'CASHIER', height: 1000, act: (t) => _tap(t, 'receipt-41')),
  Shot('cash-12-take-backs', const CashReceiptsScreen(), cashRoutes(), role: 'CASHIER', act: (t) async {
    await t.tap(find.byType(Tab).last);
    await t.pumpAndSettle();
  }),
  Shot('cash-13-canteen', const CashOtherScreen(), cashRoutes(), role: 'CASHIER'),
  Shot('cash-14-topup', const CashOtherScreen(), cashRoutes(), role: 'CASHIER', act: (t) => _tap(t, 'wallet-st-4')),
  Shot('cash-15-fines', const CashOtherScreen(), cashRoutes(), role: 'CASHIER', act: (t) async {
    await t.tap(find.byType(Tab).last);
    await t.pumpAndSettle();
  }),
  Shot('cash-16-drawer-open', const CashDrawerScreen(), cashRoutes(), role: 'CASHIER', height: 1350),
  Shot('cash-17-drawer-closed', const CashDrawerScreen(), cashRoutes(open: false), role: 'CASHIER'),
  Shot('cash-18-open-sheet', const CashDrawerScreen(), cashRoutes(open: false), role: 'CASHIER', act: (t) => _tap(t, 'drawer-open')),
  Shot('cash-19-cash-out', const CashEntryScreen(out: true), cashRoutes(), role: 'CASHIER', act: (t) => _tap(t, 'entry-kind-BANK_DEPOSIT')),
  Shot('cash-20-count', CloseDrawerScreen(session: cashSession()), cashRoutes(), role: 'CASHIER', height: 1000, act: (t) async {
    await t.enterText(find.byKey(const Key('note-count-5000')), '6');
    await t.enterText(find.byKey(const Key('note-count-1000')), '12');
    await t.enterText(find.byKey(const Key('note-count-500')), '4');
    await t.pump();
  }),
  Shot('cash-21-closed-slip', CloseDrawerScreen(session: cashSession()), {...cashRoutes(), ApiConstants.cashSessionClose: cashSession(status: 'CLOSED')}, role: 'CASHIER', height: 900,
      act: (t) => _tap(t, 'count-save')),
  Shot('cash-22-drawer-detail', const DrawerDetailScreen(sessionId: 'ses-2'), cashRoutes(), role: 'CASHIER', height: 1500),
  // Super cashier
  Shot('plan-01-home', const HomeShell(), cashRoutes(platform: true), role: 'SUPER_CASHIER', height: 1500),
  Shot('plan-02-who', const PlanReceiveScreen(), cashRoutes(platform: true), role: 'SUPER_CASHIER'),
  Shot('plan-03-school-pay', SchoolPlanPayScreen(school: planSchools[0]), cashRoutes(platform: true), role: 'SUPER_CASHIER', height: 1150, act: (t) async {
    await _tap(t, 'plan-periods-plus');
    await _tap(t, 'plan-periods-plus');
  }),
  Shot('plan-04-school-paid', SchoolPlanPayScreen(school: planSchools[0]), {...cashRoutes(platform: true), ApiConstants.cashPlanSchoolPayments: schoolPlanPaid}, role: 'SUPER_CASHIER', height: 900,
      act: (t) async {
    await _tap(t, 'plan-save');
    await t.tap(find.byType(FilledButton).last);
    await t.pumpAndSettle(const Duration(milliseconds: 100), EnginePhase.sendSemanticsUpdate, const Duration(seconds: 5));
  }),
  Shot('plan-05-student-pay', const StudentPlanPayScreen(), cashRoutes(platform: true), role: 'SUPER_CASHIER', height: 1150, act: (t) async {
    await t.enterText(find.byKey(const Key('plan-student-id')), 'STD-LHR001-0001');
    await _tap(t, 'plan-student-find');
    await _tap(t, 'plan-months-3');
  }),
  Shot('plan-06-payments', const PlanPaymentsScreen(), cashRoutes(platform: true), role: 'SUPER_CASHIER'),
  Shot('plan-07-schools', const SchoolPlansScreen(), cashRoutes(platform: true), role: 'SUPER_CASHIER', height: 1100),
  // The office
  Shot('office-01-today', const CashOfficeScreen(), cashRoutes(), role: 'PRINCIPAL', height: 1500),
  Shot('office-02-drawers', const CashOfficeScreen(initialTab: 1), cashRoutes(), role: 'ADMIN', height: 1000),
  Shot('office-03-confirm', const CashOfficeScreen(initialTab: 1), cashRoutes(), role: 'ADMIN', height: 1000, act: (t) => _tap(t, 'drawer-confirm-ses-2')),
  Shot('office-04-take-backs', const CashOfficeScreen(initialTab: 2), cashRoutes(), role: 'PRINCIPAL'),
  Shot('office-05-cashiers', const CashOfficeScreen(initialTab: 3), cashRoutes(), role: 'ADMIN'),
  Shot('office-06-add-cashier', const CreateCashierScreen(platform: false), cashRoutes(), role: 'ADMIN', height: 900),
  Shot('office-07-platform', const CashOfficeScreen(), cashRoutes(platform: true), role: 'SUPER_ADMIN', height: 1400),
];
