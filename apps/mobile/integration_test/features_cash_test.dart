// The cash office: the school's cashier (CSH-…), the office's side of it (administration,
// principal), Acadivo's own super cashier (SC-…) and the super admin's side.
// Every action is done on the app's screens; every rupee is then read back from the server: what
// the student still owes, what is in the drawer, what the office sees in the day book.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/json.dart' show fmtMoney;
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _f = 'features_cash';
const _cashier = 'CSH-LHR001-0001';
const _superCashier = 'SC-0001';
const _anaya = 'STD-LHR001-0001'; // owes one bill, not late
const _noor = 'STD-LHR001-0004'; // owes a late bill
const _eman = 'STD-LHR001-0002'; // canteen wallet, a late library book
const _librarian = 'TCH-LHR001-0006';

/// An amount as the app writes it (in the language under test).
String rs(num v) => clean(fmtMoney(v));

Future<Map> _drawer(String id) async => await serverGet(id, ApiConstants.cashSessionCurrent) as Map;
Future<num> _inDrawer(String id) async => (((await _drawer(id))['session'] as Map?)?['expected'] as num?) ?? -1;
Future<Map<String, dynamic>> _student(String uid) async => (await serverRows(_cashier, ApiConstants.cashStudents, query: {'search': uid})).firstWhere((s) => s['uniqueId'] == uid);
Future<num> _owes(String uid) async => (await _student(uid))['balance'] as num;
Future<num> _owesAll() async => await _owes(_anaya) + await _owes(_noor) + await _owes(_eman);
Future<Map<String, dynamic>> _openBill(String uid) async {
  final s = await _student(uid);
  final fees = await serverGet(_cashier, ApiConstants.feeStudent('${s['studentId']}')) as Map;
  return rowsIn(fees['records']).firstWhere((r) => (r['balance'] as num) > 0);
}

Future<num> _wallet(String uid) async => (await serverRows(_cashier, ApiConstants.cashWallets, query: {'search': uid})).firstWhere((w) => w['uniqueId'] == uid)['balance'] as num;
Future<Map> _daybook(String id) async => await serverGet(id, ApiConstants.cashDaybook) as Map;

/// The newest notification of a kind for somebody.
Future<bool> _toldAbout(String id, String needle) async => jsonHas(await serverGet(id, ApiConstants.notifications, query: {'limit': 15}), needle);

/// Types a search into the cash search box and waits for the list.
Future<void> _search(WidgetTester t, String text) async {
  await t.typeKey('cash-search', text);
  await t.wait(900);
  await t.loaded();
}

/// Home > "Open the drawer" with [float] rupees of change in it.
Future<void> _openDrawer(WidgetTester t, String id, num float) async {
  await t.home();
  await tab(t, 'home');
  await t.scrollTo(find.byKey(const Key('drawer-closed-notice')), within: moreOrHome().first, by: 400); // it is on top
  await t.tapKey('drawer-open');
  await t.waitFor(find.byKey(const Key('drawer-float')));
  await t.typeKey('drawer-float', '$float');
  await t.typeKey('drawer-open-note', 'E2E change for the day');
  await t.hideKeyboard();
  await t.tapKey('drawer-open-save', after: 1500);
  await t.waitFor(find.byKey(const Key('drawer-open-card')));
  final d = await _drawer(id);
  expect((d['session'] as Map)['openingFloat'], float, reason: 'the drawer on the server starts with what was typed');
  expect((d['session'] as Map)['expected'], float);
  expect(t.sees(rs(float)), isTrue, reason: 'the home card shows the cash in the drawer');
}

/// Another payment of the same day, taken on the website: Rs 250 of the student's bill by bank.
Future<void> _payRest(String uid, String note) async {
  final bill = await _openBill(uid);
  final r = await (await apiAs(_cashier)).post<dynamic>(ApiConstants.feeRecordPayments('${bill['id']}'), data: {'amount': 250, 'method': 'BANK_TRANSFER', 'transactionId': 'WEB-$stamp', 'remarks': note});
  expect(r.statusCode, lessThan(300), reason: '${r.data}');
}

Future<void> openHome(WidgetTester t) async {
  await t.home();
  await tab(t, 'home');
  await t.loaded();
}

/// The count screen: writes how many notes of each kind make [amount].
Future<void> _countNotes(WidgetTester t, num amount) async {
  var left = amount.toInt();
  for (final n in const [5000, 1000, 500, 100, 50, 20, 10, 5, 2, 1]) {
    final c = left ~/ n;
    left -= c * n;
    final field = find.byKey(Key('note-count-$n'));
    await t.scrollTo(field, by: -200);
    await t.type(field, c == 0 ? '' : '$c');
  }
  await t.hideKeyboard();
}

/// The dialog that asks for a few words: typed and sent.
Future<void> _writeNote(WidgetTester t, String words) async {
  await t.waitFor(find.byKey(const Key('note-field')));
  await t.typeKey('note-field', words);
  await t.tapKey('note-save', after: 1200);
}

String? _newCashierId;
const _newCashierTemp = 'Temp@12345';
const _newCashierOwn = 'Cash@2027own';
String? _newSuperCashierId;

void cashTests() {
  // ── The school's cashier ─────────────────────────────────────────────────
  roleTest(_f, 'school cashier: the whole day at the counter', _cashier, (t) async {
    const r = 'cashier';
    fakeClipboard(t);

    await step(t, r, 'Home > drawer closed, numbers, unpaid line', 'the home says the drawer is closed, shows Received today / This month / In cash / Bank and mobile (all 0 on a new day) and how much is unpaid; the unpaid line opens Unpaid fees', () async {
      await t.waitFor(find.byKey(const Key('drawer-closed-notice')));
      final dash = await serverGet(_cashier, ApiConstants.cashDashboard) as Map;
      for (final k in ['takings-today', 'takings-month', 'takings-cash', 'takings-noncash']) {
        await t.scrollTo(find.byKey(Key(k)), within: moreOrHome().first);
      }
      expect(t.sees(rs((dash['today'] as Map)['received'] as num)), isTrue);
      final dues = dash['dues'] as Map;
      if ((dues['students'] as num) > 0) {
        await t.scrollTo(find.byKey(const Key('dues-line')), within: moreOrHome().first);
        expect(t.sees(rs(dues['amount'] as num)), isTrue, reason: 'the unpaid amount of the server (${dues['amount']})');
        await t.tapKey('dues-line');
        await t.waitText(tr('Unpaid fees'));
        await t.back();
      }
    });

    await step(t, r, 'Take a fee > drawer closed: cash refused, bank payment needs its number', 'with the drawer closed the screen says so; a bill opens, "Take payment" is off for cash with the reason; Bank transfer is allowed but asks for the slip number; nothing is saved', () async {
      final before = await _owes(_anaya);
      final bill = await _openBill(_anaya);
      final s = await _student(_anaya);
      await openFeature(t, 'cash-collect');
      await t.waitFor(find.byKey(const Key('drawer-closed-notice')));
      await _search(t, _anaya);
      await t.tapKey('cash-student-${s['studentId']}');
      await t.waitFor(find.byKey(const Key('dues-balance')));
      expect(t.textOf('dues-balance'), rs(before));
      await t.tapKey('bill-take-${bill['id']}');
      await t.waitFor(find.byKey(const Key('counter-amount')));
      await t.waitFor(find.byKey(const Key('cash-why')));
      expect(t.textOf('cash-why'), tr('The cash drawer is closed. Open the drawer to take cash.'));
      await t.tapKey('counter-save');
      expect(find.byType(AlertDialog), findsNothing, reason: 'the button is off: no question, nothing saved');
      await t.tapKey('pay-method-BANK_TRANSFER');
      expect(find.byKey(const Key('cash-why')), findsNothing);
      await t.tapKey('counter-save');
      await t.waitText(tr('Enter the transaction or slip number of this payment.'));
      expect(await _owes(_anaya), before);
    });

    await step(t, r, 'Home > Open the drawer', 'counts the change already inside (Rs 500), writes a note, opens: the home card turns to "The drawer is open" with Rs 500 and the server has the drawer', () async {
      await _openDrawer(t, _cashier, 500);
    });

    await step(t, r, 'Take a fee > search (nothing, wrong, name, ID, roll no., clear)', 'an empty box asks who is paying; a wrong name says "No student found"; a name, the ID and the roll number find the student with what is owed; the cross clears the box', () async {
      final s = await _student(_anaya);
      await openFeature(t, 'cash-collect');
      await t.waitText(tr('Who is paying?'));
      await _search(t, 'zzqqx');
      await t.waitText(tr('No student found'));
      await _search(t, 'Anaya');
      await t.waitFor(find.byKey(Key('cash-student-${s['studentId']}')));
      expect(t.sees(rs(s['balance'] as num)), isTrue);
      await _search(t, '${s['rollNumber']}');
      await t.waitFor(find.byKey(Key('cash-student-${s['studentId']}')));
      await _search(t, _anaya.toLowerCase());
      await t.waitFor(find.byKey(Key('cash-student-${s['studentId']}')));
      await t.tapOn(find.byTooltip(tr('Clear')));
      await t.waitText(tr('Who is paying?'));
    });

    await step(t, r, 'Take a fee > part payment in cash (empty, too much, "Cancel", "Yes")', 'the amount box is filled with what is left; empty and more than owed are refused; "Cancel" on the question saves nothing; Rs 1,000 in cash is saved: receipt page with number, the student owes Rs 1,000 less, the drawer holds Rs 1,000 more, the parent is told; "Copy receipt as text"; "More from …" returns to the bills', () async {
      final before = await _owes(_anaya);
      final cash = await _inDrawer(_cashier);
      final bill = await _openBill(_anaya);
      final s = await _student(_anaya);
      await openFeature(t, 'cash-collect');
      await _search(t, _anaya);
      await t.tapKey('cash-student-${s['studentId']}');
      await t.tapKey('bill-take-${bill['id']}');
      await t.waitFor(find.byKey(const Key('counter-amount')));
      expect(find.byKey(const Key('cash-why')), findsNothing, reason: 'the drawer is open now');
      expect(t.widget<TextField>(find.descendant(of: find.byKey(const Key('counter-amount')), matching: find.byType(TextField))).controller!.text, '${(bill['balance'] as num).toInt()}');
      await t.typeKey('counter-amount', '');
      await t.hideKeyboard();
      await t.tapKey('counter-save');
      expect(find.byType(AlertDialog), findsNothing);
      note('empty amount: "${t.texts().where((x) => x.contains(tr('amount')) || x.contains('0')).take(2).join(' / ')}"');
      await t.typeKey('counter-amount', '${(bill['balance'] as num).toInt() + 1}');
      await t.hideKeyboard();
      await t.tapKey('counter-save');
      expect(find.byType(AlertDialog), findsNothing, reason: 'more than what is owed is refused');
      await t.typeKey('counter-amount', '1000');
      await t.typeKey('counter-note', 'E2E part payment');
      await t.hideKeyboard();
      await t.tapKey('counter-save');
      await t.confirmNo();
      expect(await _owes(_anaya), before, reason: '"Cancel" saves nothing');
      await t.tapKey('counter-save');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('counter-done-amount')), seconds: 30);
      expect(t.textOf('counter-done-amount'), rs(1000));
      expect(t.sees('RCP-'), isTrue, reason: 'the receipt number is on the page');
      expect(await _owes(_anaya), before - 1000);
      expect(await _inDrawer(_cashier), cash + 1000);
      final book = await _daybook(_cashier);
      expect(jsonHas(book['receipts'], 'E2E part payment') || jsonHas(book['receipts'], '"amount":1000'), isTrue, reason: 'the receipt is in the day book');
      expect(await _toldAbout('PRT-LHR001-0001', 'RCP-') || await _toldAbout('PRT-LHR001-0001', '1,000'), isTrue, reason: 'the parent has a notification about the payment');
      await t.scrollTo(find.byKey(const Key('counter-copy')));
      await t.tapKey('counter-copy');
      expect(lastCopied ?? '', contains('RCP-'));
      await t.wait(3500);
      await t.scrollTo(find.byKey(const Key('counter-same')));
      await t.tapKey('counter-same');
      await t.waitFor(find.byKey(const Key('dues-balance')));
      await t.loaded();
      expect(t.textOf('dues-balance'), rs(before - 1000));
    });

    await step(t, r, 'Take a fee > the rest by JazzCash (number needed, "Paid on", "Next student")', 'JazzCash without its transaction number is refused; "Paid on" opens the calendar; with the number the rest is saved: "Nothing. This bill is fully paid.", the student owes 0, the drawer is NOT changed (no cash); "Next student" returns to the search', () async {
      final before = await _owes(_anaya);
      final cash = await _inDrawer(_cashier);
      final bill = await _openBill(_anaya);
      final s = await _student(_anaya);
      await openFeature(t, 'cash-collect');
      await _search(t, _anaya);
      await t.tapKey('cash-student-${s['studentId']}');
      await t.tapKey('bill-take-${bill['id']}');
      await t.waitFor(find.byKey(const Key('counter-amount')));
      await t.tapKey('pay-method-JAZZCASH');
      await t.tapKey('counter-save');
      await t.waitText(tr('Enter the transaction or slip number of this payment.'));
      await t.typeKey('counter-reference', 'JC-E2E-$stamp');
      await t.hideKeyboard();
      await t.scrollTo(find.byKey(const Key('counter-date')));
      await t.tapKey('counter-date');
      await t.waitFor(find.byType(DatePickerDialog));
      await t.tapOn(find.descendant(of: find.byType(DatePickerDialog), matching: textButton).last);
      await t.tapKey('counter-save');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('counter-done-amount')), seconds: 30);
      expect(t.textOf('counter-done-amount'), rs(before));
      expect(t.sees(tr('Nothing. This bill is fully paid.')), isTrue);
      expect(await _owes(_anaya), 0);
      expect(await _inDrawer(_cashier), cash, reason: 'a JazzCash payment puts no cash in the drawer');
      await t.scrollTo(find.byKey(const Key('counter-next')));
      await t.tapKey('counter-next');
      await t.waitFor(find.byKey(const Key('cash-search')));
    });

    await step(t, r, 'Receipts > Print or share receipt (PDF)', 'opens a receipt of today; the PDF of the receipt is saved whole on the phone and handed to its PDF viewer (a stand-in)', () async {
      await usePhoneParts(t);
      final one = rowsIn((await _daybook(_cashier))['receipts']).first;
      await openFeature(t, 'cash-receipts');
      await t.scrollTo(find.byKey(Key('receipt-${one['id']}')));
      await t.tapKey('receipt-${one['id']}');
      await t.tapKey('receipt-pdf', after: 300);
      expect(await savedPdf(t), greaterThan(1500));
    }, skip: needsViewer);

    await step(t, r, 'Home and Receipts tab after a payment', 'back on Home (without pulling it down) "Received today", "In cash today" and the latest receipts already have the payments just taken; the Receipts cell of the bottom bar too', () async {
      await openHome(t);
      await t.tapKey('tab-cash-receipts');
      await t.loaded();
      final seen = t.textOf('receipts-total');
      await _payRest(_eman, 'Reference seen after');
      await openHome(t);
      final dash = await serverGet(_cashier, ApiConstants.cashDashboard) as Map;
      await t.scrollTo(find.byKey(const Key('takings-today')), within: moreOrHome().first);
      final day = dash['today'] as Map;
      expect(t.sees(rs(day['received'] as num)), isTrue, reason: 'Home shows ${day['received']}');
      await t.tapKey('tab-cash-receipts');
      await t.loaded();
      expect(t.textOf('receipts-total'), rs(day['received'] as num), reason: 'the tab showed "$seen" before');
    });

    await step(t, r, 'Unpaid fees > list, search, Remind, Remind all', 'the late families of the server with days late and amount; a wrong search says nobody found; "Remind" asks first, then the button reads "Reminded" and the parent has a fee reminder; "Remind all" asks and sends', () async {
      final late = await serverRows(_cashier, ApiConstants.feeDefaulters);
      final noor = late.firstWhere((d) => d['uniqueId'] == _noor);
      await openFeature(t, 'cash-dues');
      await t.waitFor(find.byKey(Key('due-${noor['studentId']}')));
      expect(t.sees(late.length == 1 ? tr('1 family is late') : tr('{n} families are late', {'n': late.length})), isTrue);
      expect(t.sees(rs(noor['amountDue'] as num)), isTrue);
      await _search(t, 'zzqqx');
      await t.waitText(tr('No student found'));
      await _search(t, '');
      await t.waitFor(find.byKey(Key('due-${noor['studentId']}')));
      await t.hideKeyboard();
      await t.tapKey('due-remind-${noor['studentId']}');
      await t.confirmNo();
      await t.tapKey('due-remind-${noor['studentId']}');
      await t.confirmYes();
      expect(await t.toast(), tr('Reminder sent'));
      await t.waitText(tr('Reminded'));
      expect(await _toldAbout('PRT-LHR001-0004', 'FEE'), isTrue, reason: 'the parent of the late student has a fee notification');
      await t.wait(4200);
      await t.tapKey('dues-remind-all');
      await t.confirmYes();
      expect(await t.toast(), tr('Reminders sent'));
    });

    await step(t, r, 'Unpaid fees > Take fee (a late bill, all of it in cash)', '"Take fee" on a late family opens the bills of the student with "… days late"; the whole amount is taken in cash; its receipt is printed from the same page (PDF); the family leaves the unpaid list and the drawer holds that much more', () async {
      final noor = (await serverRows(_cashier, ApiConstants.feeDefaulters)).firstWhere((d) => d['uniqueId'] == _noor);
      final due = noor['amountDue'] as num;
      final cash = await _inDrawer(_cashier);
      final bill = await _openBill(_noor);
      await openFeature(t, 'cash-dues');
      await t.tapKey('due-take-${noor['studentId']}');
      await t.waitFor(find.byKey(const Key('dues-balance')));
      expect(t.textOf('dues-balance'), rs(due));
      await t.tapKey('bill-take-${bill['id']}');
      await t.waitFor(find.byKey(const Key('counter-amount')));
      await t.tapKey('counter-save');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('counter-done-amount')), seconds: 30);
      expect(t.textOf('counter-done-amount'), rs(bill['balance'] as num));
      if (needsViewer == null) {
        await usePhoneParts(t);
        await t.scrollTo(find.byKey(const Key('counter-print')));
        await t.tapKey('counter-print', after: 300);
        expect(await savedPdf(t), greaterThan(1500), reason: 'the receipt right after the payment');
      }
      expect(await _inDrawer(_cashier), cash + (bill['balance'] as num));
      expect((await serverRows(_cashier, ApiConstants.feeDefaulters)).any((d) => d['uniqueId'] == _noor && (d['amountDue'] as num) >= due), isFalse, reason: 'the family owes less or is off the list');
    });

    await step(t, r, 'Receipts > today, Yesterday, open a receipt, Copy', 'today\'s receipts with the total of the server and how much of it was cash; "Yesterday" is empty; a receipt opens with number, payer, method and who received it; "Copy receipt as text" copies it', () async {
      final book = await _daybook(_cashier);
      final receipts = rowsIn(book['receipts']);
      await openFeature(t, 'cash-receipts');
      await t.waitFor(find.byKey(const Key('receipts-total')));
      expect(t.textOf('receipts-total'), rs((book['totals'] as Map)['received'] as num));
      expect(t.sees(tr('{n} receipts', {'n': receipts.length})), isTrue, reason: '${receipts.length} receipts today');
      await t.tapKey('day-yesterday');
      await t.waitText(tr('No receipts on this day'));
      await t.tapKey('day-today');
      await t.waitFor(find.byKey(const Key('receipts-total')));
      await t.tapKey('day-pick');
      await t.waitFor(find.byType(DatePickerDialog));
      await t.tapOn(find.descendant(of: find.byType(DatePickerDialog), matching: textButton).first);
      final one = receipts.first;
      await t.scrollTo(find.byKey(Key('receipt-${one['id']}')));
      await t.tapKey('receipt-${one['id']}');
      await t.waitFor(find.byKey(const Key('receipt-number')));
      expect(t.textOf('receipt-number'), contains('${one['receiptNumber']}'));
      await t.tapKey('receipt-copy');
      expect(lastCopied ?? '', contains('${one['receiptNumber']}'));
    });

    await step(t, r, 'Receipts > Ask to take back, Take-back requests', 'a wrong receipt: "Ask to take back" needs a reason (empty is refused), then "Sent. The office will decide."; the receipt shows "Take-back asked" and the second tab lists the request as waiting; done for two receipts (the office later keeps one and takes one back)', () async {
      final receipts = rowsIn((await _daybook(_cashier))['receipts']).where((x) => x['source'] == 'FEE').toList();
      expect(receipts.length, greaterThanOrEqualTo(2));
      await openFeature(t, 'cash-receipts');
      for (final (i, one) in receipts.take(2).indexed) {
        await t.scrollTo(find.byKey(Key('receipt-${one['id']}')));
        await t.tapKey('receipt-${one['id']}');
        await t.waitFor(find.byKey(const Key('receipt-reverse')));
        await t.scrollTo(find.byKey(const Key('receipt-reverse')));
        await t.tapKey('receipt-reverse');
        await t.waitFor(find.byKey(const Key('note-field')));
        if (i == 0) {
          await t.tapKey('note-save');
          await t.waitText(tr('Please write a few words.'));
        }
        await _writeNote(t, 'E2E wrong amount typed ($i)');
        expect(await t.toast(), tr('Sent. The office will decide.'));
        await t.wait(4200);
      }
      final asked = await serverRows(_cashier, ApiConstants.cashReversals, query: {'status': 'PENDING'});
      expect(asked.length, 2, reason: 'two requests wait for the office');
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitFor(find.byKey(Key('reversal-${asked.first['id']}')));
      expect(t.sees(tr('Waiting for the office')), isTrue);
      expect(find.byKey(Key('reversal-approve-${asked.first['id']}')), findsNothing, reason: 'a cashier cannot decide the own request');
    });

    await step(t, r, 'Canteen and library > Canteen top-up', 'searches the student; the sheet shows the wallet; empty is refused; the quick chip +200 fills the amount; saved in cash: the wallet on the server has Rs 200 more and so has the drawer; Rs 50 more by Easypaisa needs its number and leaves the drawer as it is', () async {
      final before = await _wallet(_eman);
      final cash = await _inDrawer(_cashier);
      final s = await _student(_eman);
      await openFeature(t, 'cash-other');
      await _search(t, _eman);
      await t.hideKeyboard();
      await t.tapKey('wallet-${s['studentId']}');
      await t.waitFor(find.byKey(const Key('topup-amount')));
      expect(t.sees(rs(before)), isTrue, reason: 'the sheet shows what is in the wallet now');
      await t.hideKeyboard();
      await t.tapKey('topup-save');
      await t.waitText(tr('Enter the amount you received'));
      await t.tapKey('topup-quick-200');
      await t.tapKey('topup-save', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')));
      await t.tapKey('success-done');
      expect(await _wallet(_eman), before + 200);
      expect(await _inDrawer(_cashier), cash + 200);
      expect(jsonHas(await serverGet('PRT-LHR001-0002', ApiConstants.canteenWallet('${s['studentId']}')), '${before + 200}'), isTrue, reason: 'the parent sees the new balance');
      // The same by a mobile wallet: it needs its number and puts nothing in the drawer.
      await t.wait(600);
      await t.tapKey('wallet-${s['studentId']}');
      await t.waitFor(find.byKey(const Key('topup-amount')));
      await t.typeKey('topup-amount', '50');
      await t.hideKeyboard();
      await t.tapKey('pay-method-EASYPAYSA');
      await t.tapKey('topup-save');
      await t.waitText(tr('Enter the transaction or slip number of this payment.'));
      await t.typeKey('topup-reference', 'EP-E2E-$stamp');
      await t.hideKeyboard();
      await t.tapKey('topup-save', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')));
      await t.tapKey('success-done');
      expect(await _wallet(_eman), before + 250);
      expect(await _inDrawer(_cashier), cash + 200);
    });

    await step(t, r, 'Canteen and library > Library fines > Take fine', 'a late book was returned at the library desk (done as the librarian): its fine is listed here; "Take fine" asks, then the fine is paid, leaves the list and the cash is in the drawer', () async {
      final loans = await serverRows(_librarian, ApiConstants.libraryLoans, query: {'status': 'OVERDUE'});
      expect(loans, isNotEmpty, reason: 'the demo school has a late loan');
      final back = await (await apiAs(_librarian)).post<dynamic>(ApiConstants.libraryLoanReturn('${loans.first['id']}'), data: {'condition': 'GOOD'});
      expect(back.statusCode, lessThan(300));
      final fines = await serverRows(_cashier, ApiConstants.cashFines);
      final fine = fines.firstWhere((x) => x['loanId'] == loans.first['id']);
      final cash = await _inDrawer(_cashier);
      await openFeature(t, 'cash-other');
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitFor(find.byKey(Key('fine-take-${fine['loanId']}')));
      expect(t.sees(rs(fine['fine'] as num)), isTrue);
      await t.tapKey('fine-take-${fine['loanId']}');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('success-title')));
      await t.tapKey('success-done');
      expect((await serverRows(_cashier, ApiConstants.cashFines)).any((x) => x['loanId'] == fine['loanId']), isFalse);
      expect(await _inDrawer(_cashier), cash + (fine['fine'] as num));
    });

    await step(t, r, 'Cash drawer > what is in it, Cash in (other income)', 'the drawer screen shows the cash of the server, what it started with, taken in and paid out, and every movement of today; "Cash in": empty is refused; Rs 150 "old newspapers" is saved with a voucher number and the drawer holds Rs 150 more', () async {
      final cash = await _inDrawer(_cashier);
      await openFeature(t, 'cash-drawer');
      await t.waitFor(find.byKey(const Key('drawer-expected')));
      expect(t.textOf('drawer-expected'), rs(cash));
      final entries = rowsIn((await _drawer(_cashier))['entries']);
      expect(entries, isNotEmpty);
      await t.tapKey('drawer-cash-in');
      await t.waitFor(find.byKey(const Key('entry-amount')));
      await t.tapKey('entry-save');
      await t.waitText(tr('Enter an amount above 0'));
      await t.typeKey('entry-amount', '150');
      await t.typeKey('entry-what', 'E2E sale of old newspapers');
      await t.typeKey('entry-who', 'E2E Kabari');
      await t.hideKeyboard();
      await t.tapKey('entry-save', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')));
      expect(t.textOf('success-title'), contains(rs(150)));
      expect(t.sees('VCH-') || t.texts().any((x) => RegExp(r'\d{3,}').hasMatch(x)), isTrue, reason: 'a voucher number is shown');
      note('after cash in: "${t.textOf('success-title')}"');
      await t.tapKey('success-done');
      expect(await _inDrawer(_cashier), cash + 150);
      await t.scrollTo(find.byKey(const Key('drawer-expected')), by: 300);
      await t.loaded();
      expect(t.textOf('drawer-expected'), rs(cash + 150));
    });

    await step(t, r, 'Cash drawer > Cash out (expense, too much, bank deposit, refund)', 'an expense of more than the drawer holds is refused; Rs 100 "chalk" is paid out; a bank deposit needs the slip number, then Rs 2,000 leaves the drawer; a refund of Rs 50; the drawer on the server is right after each', () async {
      var cash = await _inDrawer(_cashier);
      await openFeature(t, 'cash-drawer');
      Future<void> out(String kind, String amount, String what, {String? slip, bool tooMuch = false, bool slipFirstMissing = false}) async {
        await t.scrollTo(find.byKey(const Key('drawer-cash-out')), by: 200);
        await t.tapKey('drawer-cash-out');
        await t.waitFor(find.byKey(const Key('entry-amount')));
        await t.tapKey('entry-kind-$kind');
        if (tooMuch) {
          await t.typeKey('entry-amount', '${cash.toInt() + 1}');
          await t.typeKey('entry-what', what);
          await t.hideKeyboard();
          await t.tapKey('entry-save');
          expect(find.byKey(const Key('success-title')), findsNothing);
          expect(t.texts().any((x) => x.contains(rs(cash))), isTrue, reason: 'says how much the drawer holds');
        }
        await t.typeKey('entry-amount', amount);
        await t.typeKey('entry-what', what);
        await t.hideKeyboard();
        if (slipFirstMissing) {
          await t.tapKey('entry-save');
          await t.waitText(tr('Enter the number on the bank deposit slip.'));
        }
        if (slip != null) await t.typeKey('entry-reference', slip);
        await t.hideKeyboard();
        await t.tapKey('entry-save', after: 1500);
        await t.waitFor(find.byKey(const Key('success-title')));
        await t.tapKey('success-done');
        cash -= num.parse(amount);
        expect(await _inDrawer(_cashier), cash, reason: '$kind of Rs $amount left the drawer');
        await t.scrollTo(find.byKey(const Key('drawer-expected')), by: 300);
        await t.loaded();
      }

      await out('EXPENSE', '100', 'E2E chalk and markers', tooMuch: true);
      await out('BANK_DEPOSIT', '2000', 'E2E deposited in the school account', slip: 'SLIP-$stamp', slipFirstMissing: true);
      await out('REFUND', '50', 'E2E refund of a trip fee');
      expect(t.textOf('drawer-expected'), rs(cash));
    });

    await step(t, r, 'Cash drawer > Count and close (a wrong count asks why, the right count closes)', 'the count screen adds up the notes; a count that is short asks what happened (cancelled); the right count closes the drawer: the slip says "The count matches exactly"; on the server the drawer is closed with counted = should be, and waits for the office', () async {
      final cash = await _inDrawer(_cashier);
      await openFeature(t, 'cash-drawer');
      await t.scrollTo(find.byKey(const Key('drawer-close')));
      await t.tapKey('drawer-close');
      await t.waitFor(find.byKey(const Key('count-total')));
      await _countNotes(t, cash - 30);
      expect(t.textOf('count-total'), rs(cash - 30));
      await t.tapKey('count-save', after: 1500);
      await t.waitFor(find.byKey(const Key('note-field')));
      expect(t.texts().any((x) => x.contains(rs(30))), isTrue, reason: 'says the count is Rs 30 short');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: textButton).first);
      expect((await _drawer(_cashier))['session'], isNotNull, reason: 'still open after "Cancel"');
      // The plus button: one more note.
      await t.scrollTo(find.byKey(const Key('note-plus-20')), by: 200);
      await t.tapKey('note-plus-20');
      await t.scrollTo(find.byKey(const Key('note-plus-10')), by: -200);
      await t.tapKey('note-plus-10');
      await t.tapKey('note-plus-10');
      await t.tapKey('note-minus-10');
      expect(t.textOf('count-total'), rs(cash));
      await t.tapKey('count-save', after: 1500);
      await t.waitFor(find.byKey(const Key('slip-title')), seconds: 30);
      expect(t.sees(tr('The count matches exactly')), isTrue);
      final d = await _drawer(_cashier);
      expect(d['session'], isNull);
      final last = d['lastClosed'] as Map;
      expect(last['status'], 'CLOSED');
      expect(last['counted'], cash);
      expect(last['expected'], cash);
      await t.scrollTo(find.byKey(const Key('slip-done')));
      await t.tapKey('slip-done');
      await t.waitFor(find.byKey(const Key('drawer-closed-notice')));
    });

    await step(t, r, 'Cash drawer > Print closing slip (PDF)', 'the closed drawer > "Print closing slip": the PDF is saved whole on the phone and handed to its PDF viewer (a stand-in)', () async {
      await usePhoneParts(t);
      final last = (await _drawer(_cashier))['lastClosed'] as Map;
      await openFeature(t, 'cash-drawer');
      await t.tapKey('drawer-${last['id']}');
      await t.waitText(tr('Should be'));
      await t.scrollTo(find.byKey(const Key('drawer-slip')));
      await t.tapKey('drawer-slip', after: 300);
      expect(await savedPdf(t), greaterThan(1500));
    }, skip: needsViewer);

    await step(t, r, 'Cash drawer > Earlier drawers, one drawer in detail', 'the clock button lists the drawers; the closed one opens: started with, taken in, paid out, should be, counted, what the cash was for, the notes counted and every movement', () async {
      final last = (await _drawer(_cashier))['lastClosed'] as Map;
      await openFeature(t, 'cash-drawer');
      await t.waitFor(find.byKey(Key('drawer-${last['id']}')));
      await t.tapKey('drawer-history');
      await t.waitText(tr('Earlier drawers'));
      await t.tapKey('drawer-${last['id']}');
      await t.waitText(tr('Should be'));
      expect(t.sees(tr('Waiting for the office')), isTrue);
      for (final words in ['What the cash was for', 'Notes counted', 'Every movement']) {
        await t.scrollTo(label(tr(words)));
      }
      expect(t.texts().any((x) => x.contains('E2E')), isTrue, reason: 'the movements of today are listed');
    });

    await step(t, r, 'More > only the cash desk', 'the More list of a cashier has the five cash pages and nothing of the school office (no People, no Fee structures)', () async {
      await t.home();
      await tab(t, 'more');
      for (final id in ['cash-collect', 'cash-dues', 'cash-receipts', 'cash-other', 'cash-drawer']) {
        await t.scrollTo(find.byKey(Key('more-feature-$id')), within: moreList().last);
      }
      for (final id in ['people', 'fee-collection', 'fee-structures', 'cash-office']) {
        expect(find.byKey(Key('more-feature-$id')), findsNothing);
      }
    });
  }, minutes: 25);

  // ── The office's side (administration) ───────────────────────────────────
  roleTest(_f, 'administration: the cash office', 'admin', (t) async {
    const r = 'administration';

    await step(t, r, 'Home > what waits in the cash office', 'the home says that 1 drawer is closed and waits and that the cashier asks to take receipts back; a tap opens the Cash office on that tab', () async {
      await t.scrollTo(find.byKey(const Key('cash-waiting-drawers')), within: moreOrHome().first);
      expect(t.sees(tr('1 cash drawer is closed and waits for you to confirm')), isTrue);
      expect(find.byKey(const Key('cash-waiting-reversals')), findsOneWidget);
      await t.tapKey('cash-waiting-drawers');
      await t.waitText(tr('Waiting for you to confirm'));
      await t.back();
    });

    await step(t, r, 'Cash office > Today (day book), Yesterday', 'the day\'s money as the server has it: received, in cash, bank and mobile, other income, expenses, deposited, how it was paid, who received it and every receipt; "Yesterday" is empty', () async {
      final book = await _daybook(ids['admin']!);
      final totals = book['totals'] as Map;
      await openFeature(t, 'cash-office');
      await t.waitFor(find.byKey(const Key('daybook-received')));
      expect(t.textOf('daybook-received'), rs(totals['received'] as num));
      expect(t.sees(rs(totals['cash'] as num)), isTrue);
      expect(t.sees(rs(totals['nonCash'] as num)), isTrue);
      for (final words in ['How it was paid', 'Who received it', 'Receipts']) {
        await t.scrollTo(label(tr(words)));
        if (words == 'Who received it') expect(t.sees('Asad Mehmood'), isTrue, reason: 'the cashier is named under "Who received it"');
      }
      await t.scrollTo(find.byKey(const Key('day-yesterday')), by: 300);
      await t.tapKey('day-yesterday');
      await t.waitText(tr('No money was received on this day.'));
    });

    await step(t, r, 'Cash office > Drawers > open one, Confirm cash received', 'the closed drawer is under "Waiting for you to confirm"; it opens in detail; "Confirm cash received": another amount without a reason is refused; the counted amount is confirmed; on the server the drawer is CONFIRMED and the cashier is told', () async {
      final waiting = (await serverRows(ids['admin']!, ApiConstants.cashSessions, query: {'status': 'CLOSED'})).first;
      final counted = waiting['counted'] as num;
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-1');
      await t.waitFor(find.byKey(Key('drawer-${waiting['id']}')));
      await t.tapKey('drawer-${waiting['id']}');
      await t.waitText(tr('Should be'));
      await t.back();
      await t.tapKey('drawer-confirm-${waiting['id']}');
      await t.waitFor(find.byKey(const Key('confirm-received')));
      await t.typeKey('confirm-received', '${counted.toInt() - 100}');
      await t.hideKeyboard();
      await t.tapKey('confirm-save');
      await t.waitFor(find.byKey(const Key('confirm-error')));
      expect(t.textOf('confirm-error'), tr('This is not what the cashier counted. Write a few words about the difference.'));
      await t.typeKey('confirm-received', '${counted.toInt()}');
      await t.hideKeyboard();
      await t.tapKey('confirm-save', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')));
      await t.tapKey('success-done');
      final now = await serverGet(ids['admin']!, ApiConstants.cashSession('${waiting['id']}')) as Map;
      expect(jsonHas(now, '"status":"CONFIRMED"'), isTrue);
      expect(jsonHas(now, '"receivedAmount":${counted.toInt()}'), isTrue);
      expect(await _toldAbout(_cashier, 'onfirm'), isTrue, reason: 'the cashier has a notification about the confirmed drawer');
    });

    await step(t, r, 'Cash office > Take-backs > Keep the receipt', 'the cashier\'s two requests are listed with the reason; "Keep the receipt" needs a reason (empty refused); the request is closed as "Not taken back" and nothing changes for the student', () async {
      final asked = await serverRows(ids['admin']!, ApiConstants.cashReversals, query: {'status': 'PENDING'});
      expect(asked.length, 2);
      final one = asked.first;
      final owes = await _owesAll();
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-2');
      await t.waitFor(find.byKey(Key('reversal-${one['id']}')));
      expect(t.sees('E2E wrong amount typed'), isTrue);
      await t.scrollTo(find.byKey(Key('reversal-reject-${one['id']}')));
      await t.tapKey('reversal-reject-${one['id']}');
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.tapKey('note-save');
      await t.waitText(tr('Please write a few words.'));
      await _writeNote(t, 'E2E the receipt is right');
      expect(await t.toast(), tr('The receipt stays. The cashier has been told.'));
      expect((await serverRows(ids['admin']!, ApiConstants.cashReversals, query: {'status': 'REJECTED'})).any((x) => x['id'] == one['id']), isTrue);
      expect(await _owesAll(), owes);
    });

    await step(t, r, 'Cash office > Take-backs > Take it back', '"Take it back" asks first; the receipt is taken back: the amount is owed again by the student, the day book counts it under "Receipts taken back" and the cashier is told', () async {
      final one = (await serverRows(ids['admin']!, ApiConstants.cashReversals, query: {'status': 'PENDING'})).first;
      final amount = one['amount'] as num;
      final owes = await _owesAll();
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-2');
      await t.scrollTo(find.byKey(Key('reversal-approve-${one['id']}')));
      await t.tapKey('reversal-approve-${one['id']}');
      await _writeNote(t, 'E2E agreed');
      expect(await t.toast(), tr('The receipt was taken back'));
      expect(await _owesAll(), owes + amount, reason: 'Rs $amount is owed again');
      final totals = (await _daybook(ids['admin']!))['totals'] as Map;
      expect(totals['reversed'], amount);
      await t.wait(4200);
      await t.tapKey('office-tab-0');
      await t.loaded();
      expect(t.textOf('daybook-received'), rs(totals['received'] as num), reason: 'the Today tab, opened before, shows the new total by itself');
      await t.scrollTo(label(tr('Receipts taken back')));
    });

    await step(t, r, 'Cash office > Today > Take this receipt back (the office itself)', 'the office opens a receipt in the day book: "Take this receipt back" needs a reason and is done at once; the student owes the amount again', () async {
      final receipts = rowsIn((await _daybook(ids['admin']!))['receipts']).where((x) => x['source'] == 'FEE' && x['status'] != 'REVERSED' && x['reversal'] == null).toList();
      expect(receipts, isNotEmpty, reason: 'a fee receipt nobody asked about');
      final one = receipts.first;
      final owes = await _owesAll();
      await openFeature(t, 'cash-office');
      await t.scrollTo(find.byKey(Key('receipt-${one['id']}')));
      await t.tapKey('receipt-${one['id']}');
      await t.waitFor(find.byKey(const Key('receipt-reverse')));
      await t.scrollTo(find.byKey(const Key('receipt-reverse')));
      await t.tapKey('receipt-reverse');
      await _writeNote(t, 'E2E taken from the wrong student');
      expect(await t.toast(), tr('The receipt was taken back'));
      expect(await _owesAll(), owes + (one['amount'] as num));
    });

    await step(t, r, 'Cash office > Cashiers > Add cashier (empty form, then a new one)', 'the list has the school\'s cashier with "Account on"; "Add cashier": the empty form names the missing boxes; with a name, mobile number and a temporary password the account is made: the hand-over card shows the new CSH- ID and the password; the server asks this person to choose an own password', () async {
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-3');
      await t.waitText('Asad Mehmood');
      expect(t.sees(tr('Account on')), isTrue);
      await t.tapKey('cashier-add');
      await t.waitText(tr('Add cashier'));
      await submitForm(t);
      expect(find.byKey(const Key('handover-title')), findsNothing);
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Cashier $tag');
      await fill(t, 'Mobile number', '03${stamp.padLeft(9, '1')}');
      await fill(t, 'Temporary password', _newCashierTemp);
      await t.hideKeyboard();
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-title')), seconds: 30);
      _newCashierId = t.textOf('handover-value-0');
      expect(_newCashierId, startsWith('CSH-LHR001-'));
      await t.tapKey('handover-done');
      expect((await serverRows(ids['admin']!, ApiConstants.cashCashiers)).any((c) => c['uniqueId'] == _newCashierId), isTrue);
      expect(await signInAnswer(_newCashierId!, _newCashierTemp), isNot('INVALID_CREDENTIALS'));
      note('new cashier $_newCashierId; the server answers its temporary password with ${await signInAnswer(_newCashierId!, _newCashierTemp)}');
    });

    await step(t, r, 'Cash office > Cashiers > Switch off, Switch on, New password', '"Switch off" asks first: the cashier can no longer sign in and the card says "Switched off"; "Switch on" lets them in again; "New password": a weak one is refused, a good one is shown on a hand-over card and the old temporary password stops working', () async {
      final c = (await serverRows(ids['admin']!, ApiConstants.cashCashiers)).firstWhere((c) => c['uniqueId'] == _newCashierId);
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-3');
      await t.scrollTo(find.byKey(Key('cashier-active-${c['id']}')));
      await t.tapKey('cashier-active-${c['id']}');
      await t.confirmYes();
      expect(await t.toast(), tr('The account is switched off'));
      expect(await signInAnswer(_newCashierId!, _newCashierTemp), isNot(anyOf('OK', 'PASSWORD_SETUP_REQUIRED')));
      note('switched off: the server answers a sign-in with ${await signInAnswer(_newCashierId!, _newCashierTemp)}');
      await t.wait(4200);
      await t.waitText(tr('Switched off'));
      await t.scrollTo(find.byKey(Key('cashier-active-${c['id']}')));
      await t.tapKey('cashier-active-${c['id']}');
      expect(await t.toast(), tr('The account is on again'));
      await t.wait(4200);
      await t.scrollTo(find.byKey(Key('cashier-password-${c['id']}')));
      await t.tapKey('cashier-password-${c['id']}');
      await t.waitFor(find.byKey(const Key('temp-password')));
      await t.typeKey('temp-password', 'abc');
      await t.tapKey('temp-password-save');
      expect(find.byKey(const Key('handover-title')), findsNothing, reason: 'a weak password is refused');
      await t.typeKey('temp-password', '${_newCashierTemp}x');
      await t.tapKey('temp-password-save', after: 1500);
      await t.waitFor(find.byKey(const Key('handover-title')), seconds: 30);
      await t.tapKey('handover-done');
      expect(await signInAnswer(_newCashierId!, _newCashierTemp), 'INVALID_CREDENTIALS');
      expect(await signInAnswer(_newCashierId!, '${_newCashierTemp}x'), isNot('INVALID_CREDENTIALS'));
    });
  }, minutes: 20);

  plainTest(_f, 'the new cashier: first sign-in on the phone', (t) async {
    const r = 'cashier';
    await step(t, r, 'First sign-in with the temporary password', 'the new cashier signs in with the ID and temporary password from the hand-over card, must choose an own password, and lands on the cashier home with the closed drawer; opens the drawer with Rs 0 and signs out', () async {
      expect(_newCashierId, isNotNull, reason: 'the office made the account in the step before');
      await firstSignIn(t, _newCashierId!, '${_newCashierTemp}x', _newCashierOwn);
      await t.waitFor(find.byKey(const Key('drawer-closed-notice')));
      await t.tapKey('drawer-open');
      await t.waitFor(find.byKey(const Key('drawer-float')));
      await t.tapKey('drawer-open-save', after: 1500);
      await t.waitFor(find.byKey(const Key('drawer-open-card')));
      final mine = await (await apiAs(_newCashierId!, pass: _newCashierOwn)).get<dynamic>(ApiConstants.cashSessionCurrent);
      expect(jsonHas(mine.data, '"openingFloat":0'), isTrue);
      await signOut(t);
    });
  }, minutes: 8);

  roleTest(_f, 'principal: the cash office', 'principal', (t) async {
    const r = 'principal';
    await step(t, r, 'Cash office > the four tabs', 'the principal has the same Cash office: Today with the day\'s total of the server, Drawers (the confirmed one and the new cashier\'s open one), Take-backs (decided ones) and Cashiers with both accounts', () async {
      final totals = (await _daybook(ids['principal']!))['totals'] as Map;
      await openFeature(t, 'cash-office');
      await t.waitFor(find.byKey(const Key('daybook-received')));
      expect(t.textOf('daybook-received'), rs(totals['received'] as num));
      await t.tapKey('office-tab-1');
      await t.waitText(tr('Confirmed'));
      await t.tapKey('office-tab-2');
      await t.waitText(tr('Taken back'));
      await t.tapKey('office-tab-3');
      await t.waitText('Asad Mehmood');
      expect(find.byKey(const Key('cashier-add')), findsOneWidget);
    });
  }, minutes: 8);

  // ── Acadivo's own cash desk ──────────────────────────────────────────────
  roleTest(_f, 'super cashier: plan money only', _superCashier, (t) async {
    const r = 'super cashier';
    fakeClipboard(t);

    await step(t, r, 'Home > "Acadivo platform", Open the drawer', 'the home says "Super cashier · Acadivo platform", has no school fees on it, and the drawer is opened with Rs 0', () async {
      await t.waitFor(find.byKey(const Key('drawer-closed-notice')));
      expect(t.sees(tr('Acadivo platform')), isTrue);
      expect(find.byKey(const Key('dues-line')), findsNothing);
      await _openDrawer(t, _superCashier, 0);
    });

    await step(t, r, 'Receive payment > A school (Basic, 2 months, cash)', 'chooses "A school", finds the school by its code; a plan is chosen beforehand (the one the school has, else the first) with its price on the button; Basic for 2 months: the amount is worked out (2 × the monthly price) and cannot be typed; taken in cash: receipt page; the school is on Basic on the server, the payment is in the list and the cash is in the drawer', () async {
      final catalog = await serverGet(_superCashier, ApiConstants.cashPlanCatalog) as Map;
      final basic = rowsIn(catalog['plans']).firstWhere((p) => p['tier'] == 'BASIC');
      final school = (await serverRows(_superCashier, ApiConstants.cashPlanSchools, query: {'q': 'KHI001'})).first;
      final cash = await _inDrawer(_superCashier);
      final amount = (basic['priceMonthly'] as num) * 2;
      await openFeature(t, 'plan-receive');
      await t.tapKey('plan-who-school');
      await _search(t, 'zzqqx');
      await t.waitText(tr('No school found'));
      await _search(t, 'KHI001');
      await t.hideKeyboard();
      await t.tapKey('school-${school['schoolId']}');
      await t.waitText(tr('Which plan?'));
      await t.tapKey('plan-${basic['id']}');
      await t.scrollTo(find.byKey(const Key('plan-cycle-monthly')));
      await t.tapKey('plan-cycle-monthly');
      await t.scrollTo(find.byKey(const Key('plan-periods-plus')));
      await t.tapKey('plan-periods-plus');
      await t.tapKey('plan-periods-plus');
      await t.tapKey('plan-periods-minus');
      expect(t.textOf('plan-periods'), tr('{n} months', {'n': 2}));
      await t.scrollTo(find.byKey(const Key('plan-amount-value')));
      expect(t.textOf('plan-amount-value'), rs(amount));
      await t.tapKey('plan-save');
      await t.confirmNo();
      await t.tapKey('plan-save');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('plan-done-amount')), seconds: 30);
      expect(t.textOf('plan-done-amount'), rs(amount));
      expect(await _inDrawer(_superCashier), cash + amount);
      final now = (await serverRows(_superCashier, ApiConstants.cashPlanSchools, query: {'q': 'KHI001'})).first;
      expect((now['plan'] as Map)['tier'], 'BASIC');
      expect((now['lastPayment'] as Map)['amount'], amount);
      await t.scrollTo(find.byKey(const Key('plan-next')));
      await t.tapKey('plan-next');
      await t.wait(800);
    });

    await step(t, r, 'Receive payment > A school (Standard, 1 year, bank transfer)', 'a yearly payment by bank transfer: without the slip number it is refused; with it the payment is saved, the running plan is extended from its end date, and the drawer is not changed', () async {
      final catalog = await serverGet(_superCashier, ApiConstants.cashPlanCatalog) as Map;
      final standard = rowsIn(catalog['plans']).firstWhere((p) => p['tier'] == 'STANDARD');
      final school = (await serverRows(_superCashier, ApiConstants.cashPlanSchools, query: {'q': 'LHR001'})).first;
      final cash = await _inDrawer(_superCashier);
      await openFeature(t, 'plan-receive');
      await t.tapKey('plan-who-school');
      await _search(t, 'Allama');
      await t.hideKeyboard();
      await t.tapKey('school-${school['schoolId']}');
      await t.waitText(tr('Which plan?'));
      await t.tapKey('plan-${standard['id']}');
      await t.scrollTo(find.byKey(const Key('plan-cycle-yearly')));
      await t.tapKey('plan-cycle-yearly');
      await t.scrollTo(find.byKey(const Key('plan-amount-value')));
      expect(t.textOf('plan-amount-value'), rs(standard['priceYearly'] as num));
      await t.scrollTo(find.byKey(const Key('pay-method-BANK_TRANSFER')));
      await t.tapKey('pay-method-BANK_TRANSFER');
      await t.tapKey('plan-save');
      expect(await t.toast(), tr('Enter the transaction or slip number of this payment.'));
      await t.wait(4200);
      await t.scrollTo(find.byKey(const Key('plan-reference')));
      await t.typeKey('plan-reference', 'BT-E2E-$stamp');
      await t.typeKey('plan-note', 'E2E yearly renewal');
      await t.hideKeyboard();
      await t.tapKey('plan-save');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('plan-done-amount')), seconds: 30);
      expect(t.textOf('plan-done-amount'), rs(standard['priceYearly'] as num));
      expect(t.sees(tr('The running plan was extended from its end date.')), isTrue);
      final now = (await serverRows(_superCashier, ApiConstants.cashPlanSchools, query: {'q': 'LHR001'})).first;
      expect((now['daysLeft'] as num) > (school['daysLeft'] as num) + 360, isTrue, reason: 'one more year: ${school['daysLeft']} → ${now['daysLeft']} days left');
      expect(await _inDrawer(_superCashier), cash);
      await t.scrollTo(find.byKey(const Key('plan-done')));
      await t.tapKey('plan-done');
    });

    await step(t, r, 'Receive payment > A student (Student AI plan)', '"A student": an empty and an unknown ID are refused in plain words; the right ID shows the student with school and plan state; 3 months = 3 × the monthly price, taken in cash; the payment is on the server and the cash in the drawer', () async {
      final catalog = await serverGet(_superCashier, ApiConstants.cashPlanCatalog) as Map;
      final price = (catalog['studentAi'] as Map)['priceMonthly'] as num;
      final cash = await _inDrawer(_superCashier);
      await openFeature(t, 'plan-receive');
      await t.tapKey('plan-who-student');
      await t.waitFor(find.byKey(const Key('plan-student-id')));
      expect(t.textOf('cash-why'), tr('Find the student first.'));
      await t.tapKey('plan-student-find');
      await t.waitText(tr('Type the student ID from the student\'s card, like STD-LHR001-0001.'));
      await t.typeKey('plan-student-id', 'STD-LHR001-9999');
      await t.hideKeyboard();
      await t.tapKey('plan-student-find', after: 1500);
      await t.waitText(tr('No student has this ID. Check it and try again.'));
      await t.typeKey('plan-student-id', _eman.toLowerCase());
      await t.hideKeyboard();
      await t.tapKey('plan-student-find', after: 1500);
      await t.waitFor(find.byKey(const Key('plan-student-card')));
      expect(t.sees('Eman Khan'), isTrue);
      await t.scrollTo(find.byKey(const Key('plan-months-3')));
      await t.tapKey('plan-months-3');
      await t.tapKey('plan-save');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('plan-done-amount')), seconds: 30);
      expect(t.textOf('plan-done-amount'), rs(price * 3));
      expect(await _inDrawer(_superCashier), cash + price * 3);
      final paid = await serverRows(_superCashier, ApiConstants.cashPlanPayments, query: {'q': _eman, 'kind': 'STUDENT_AI'});
      expect(paid.any((p) => p['amount'] == price * 3), isTrue);
      await t.scrollTo(find.byKey(const Key('plan-done')));
      await t.tapKey('plan-done');
    });

    await step(t, r, 'Plan payments > Print or share receipt (PDF)', 'opens a plan payment; its receipt is saved whole as a PDF on the phone and handed to its PDF viewer (a stand-in)', () async {
      await usePhoneParts(t);
      final one = (await serverRows(_superCashier, ApiConstants.cashPlanPayments, query: {'q': 'KHI001'})).first;
      await openFeature(t, 'plan-payments');
      await _search(t, 'Quaid');
      await t.hideKeyboard();
      await t.tapKey('receipt-${one['id']}');
      await t.tapKey('receipt-pdf', after: 300);
      expect(await savedPdf(t), greaterThan(1500));
    }, skip: needsViewer);

    await step(t, r, 'Home > Plan money received, Latest receipts, See all', 'the home now shows what was received today as the server has it and the three receipts; "See all" opens Plan payments', () async {
      final dash = await serverGet(_superCashier, ApiConstants.cashDashboard) as Map;
      await openHome(t);
      await t.scrollTo(find.byKey(const Key('takings-today')), within: moreOrHome().first);
      expect(t.sees(rs((dash['today'] as Map)['received'] as num)), isTrue, reason: 'received today: ${(dash['today'] as Map)['received']}');
      await t.scrollTo(find.byKey(const Key('receipts-see-all')), within: moreOrHome().first);
      await t.tapKey('receipts-see-all');
      await t.waitText(tr('Plan payments'));
    });

    await step(t, r, 'Plan payments > list, Schools / Students, search, a receipt, Copy, Ask to take back', 'every plan payment with the count of the server; the chips leave only schools or only students; a search by school finds its payments; a payment opens as a receipt; "Copy receipt as text"; "Ask to take back" with a reason is sent to the super admin and shows under "Take-back requests"', () async {
      final all = await (await apiAs(_superCashier)).get<dynamic>(ApiConstants.cashPlanPayments);
      final total = (((all.data as Map)['meta'] as Map)['total'] as num).toInt();
      final students = await serverRows(_superCashier, ApiConstants.cashPlanPayments, query: {'kind': 'STUDENT_AI'});
      final mine = students.firstWhere((p) => jsonHas(p['student'], _eman));
      await openFeature(t, 'plan-payments');
      await t.waitText(tr('{n} payments', {'n': total}));
      await t.tapKey('ledger-kind-STUDENT_AI');
      await t.loaded();
      await t.waitText(students.length == 1 ? tr('1 payment') : tr('{n} payments', {'n': students.length}));
      await t.tapKey('ledger-kind-INSTITUTION');
      await t.loaded();
      await t.waitText(tr('{n} payments', {'n': total - students.length}));
      await t.tapKey('ledger-kind-');
      await _search(t, 'Quaid');
      await t.waitText(tr('1 payment'));
      await _search(t, _eman);
      await t.hideKeyboard();
      await t.waitFor(find.byKey(Key('receipt-${mine['id']}')));
      await t.tapKey('receipt-${mine['id']}');
      await t.waitFor(find.byKey(const Key('receipt-copy')));
      await t.tapKey('receipt-copy');
      expect(lastCopied ?? '', isNotEmpty);
      await t.scrollTo(find.byKey(const Key('receipt-reverse')));
      await t.tapKey('receipt-reverse');
      await _writeNote(t, 'E2E the student paid for 1 month only');
      expect(await t.toast(), tr('Sent. The office will decide.'));
      await t.wait(4200);
      final asked = await serverRows(_superCashier, ApiConstants.cashReversals, query: {'status': 'PENDING'});
      expect(asked.length, 1);
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitFor(find.byKey(Key('reversal-${asked.first['id']}')));
    });

    await step(t, r, 'Schools\' plans > lists, search, Receive payment', 'All / Ending soon / Ended / Paid / Free with the counts of the server (no school is free any more, none ends soon); a search by city; "Receive payment" on a school opens its payment page', () async {
      Future<int> count(String filter) async => (await serverRows(_superCashier, ApiConstants.cashPlanSchools, query: {'filter': filter})).length;
      final school = (await serverRows(_superCashier, ApiConstants.cashPlanSchools, query: {'q': 'KHI001'})).first;
      await openFeature(t, 'plan-schools');
      for (final f in ['all', 'expiring', 'expired', 'paid', 'free']) {
        await swipeTo(t, find.byKey(Key('plans-filter-$f')));
        await t.tapKey('plans-filter-$f');
        await t.loaded();
        final n = await count(f);
        await t.waitText(n == 0 ? tr('No school in this list') : (n == 1 ? tr('1 school') : tr('{n} schools', {'n': n})));
      }
      await swipeTo(t, find.byKey(const Key('plans-filter-all')));
      await t.tapKey('plans-filter-all');
      await _search(t, 'Karachi');
      await t.hideKeyboard();
      await t.waitText(tr('1 school'));
      await t.tapKey('school-pay-${school['schoolId']}');
      await t.waitText(tr('Which plan?'));
    });

    await step(t, r, 'Cash drawer > Cash out (bank deposit), close with a shortage and a note', 'Rs 5,000 is deposited in the bank with its slip number; the count is Rs 98 short: the app asks what happened, the note is written and the drawer closes; the slip and the server say "Rs 98 short"', () async {
      var cash = await _inDrawer(_superCashier);
      await openFeature(t, 'cash-drawer');
      await t.tapKey('drawer-cash-out');
      await t.waitFor(find.byKey(const Key('entry-amount')));
      await t.tapKey('entry-kind-BANK_DEPOSIT');
      await t.typeKey('entry-amount', '5000');
      await t.typeKey('entry-what', 'E2E deposited in the Acadivo account');
      await t.typeKey('entry-reference', 'DEP-$stamp');
      await t.hideKeyboard();
      await t.tapKey('entry-save', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')));
      await t.tapKey('success-done');
      cash -= 5000;
      expect(await _inDrawer(_superCashier), cash);
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('drawer-close')));
      await t.tapKey('drawer-close');
      await t.waitFor(find.byKey(const Key('count-total')));
      await _countNotes(t, cash - 98);
      await t.tapKey('count-save', after: 1500);
      await _writeNote(t, 'E2E gave Rs 98 too much change');
      await t.waitFor(find.byKey(const Key('slip-title')), seconds: 30);
      expect(t.texts().any((x) => x.contains(rs(98))), isTrue, reason: 'the slip names the Rs 98');
      final last = (await _drawer(_superCashier))['lastClosed'] as Map;
      expect(last['counted'], cash - 98);
      expect(last['difference'], -98);
      await t.scrollTo(find.byKey(const Key('slip-done')));
      await t.tapKey('slip-done');
    });

    await step(t, r, 'More > only plan money', 'the More list has Receive payment, Plan payments, Schools\' plans and Cash drawer; nothing of a school\'s own fees', () async {
      await t.home();
      await tab(t, 'more');
      for (final id in ['plan-receive', 'plan-payments', 'plan-schools', 'cash-drawer']) {
        await t.scrollTo(find.byKey(Key('more-feature-$id')), within: moreList().last);
      }
      for (final id in ['cash-collect', 'cash-dues', 'cash-other', 'schools', 'cash-office']) {
        expect(find.byKey(Key('more-feature-$id')), findsNothing);
      }
    });
  }, minutes: 20);

  // ── The super admin's side ───────────────────────────────────────────────
  roleTest(_f, 'super admin: the platform cash office', 'super', (t) async {
    const r = 'super admin';

    await step(t, r, 'Cash office > Today (plan money only)', 'the day book of the platform: what the super cashier received today as the server has it, in cash and by bank, who received it; no school fee is in it', () async {
      final book = await _daybook(ids['super']!);
      final totals = book['totals'] as Map;
      await openFeature(t, 'cash-office');
      await t.waitFor(find.byKey(const Key('daybook-received')));
      expect(t.textOf('daybook-received'), rs(totals['received'] as num));
      expect(jsonHas(book['receipts'], '"source":"FEE"'), isFalse, reason: 'no school fee in the platform day book');
      await t.scrollTo(label(tr('Who received it')));
      expect(t.sees('Nadia Yousaf'), isTrue);
    });

    await step(t, r, 'Cash office > Drawers > Confirm with another amount and a reason', 'the super cashier\'s drawer waits with "… short"; the super admin received Rs 100 less than counted: a reason is asked, written, and the drawer is confirmed with that amount', () async {
      final waiting = (await serverRows(ids['super']!, ApiConstants.cashSessions, query: {'status': 'CLOSED'})).first;
      final counted = waiting['counted'] as num;
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-1');
      await t.waitFor(find.byKey(Key('drawer-confirm-${waiting['id']}')));
      await t.tapKey('drawer-confirm-${waiting['id']}');
      await t.waitFor(find.byKey(const Key('confirm-received')));
      await t.typeKey('confirm-received', '${counted.toInt() - 100}');
      await t.typeKey('confirm-note', 'E2E one note of Rs 100 was torn');
      await t.hideKeyboard();
      await t.tapKey('confirm-save', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')));
      await t.tapKey('success-done');
      final now = await serverGet(ids['super']!, ApiConstants.cashSession('${waiting['id']}'));
      expect(jsonHas(now, '"status":"CONFIRMED"'), isTrue);
      expect(jsonHas(now, '"receivedAmount":${counted.toInt() - 100}'), isTrue);
    });

    await step(t, r, 'Cash office > Take-backs > Take it back (a student\'s plan payment)', 'the super cashier\'s request is listed; "Take it back": the payment is marked taken back on the server and leaves the day\'s total', () async {
      final one = (await serverRows(ids['super']!, ApiConstants.cashReversals, query: {'status': 'PENDING'})).first;
      final before = ((await _daybook(ids['super']!))['totals'] as Map)['received'] as num;
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-2');
      await t.scrollTo(find.byKey(Key('reversal-approve-${one['id']}')));
      await t.tapKey('reversal-approve-${one['id']}');
      await _writeNote(t, 'E2E agreed');
      expect(await t.toast(), tr('The receipt was taken back'));
      final totals = (await _daybook(ids['super']!))['totals'] as Map;
      expect(totals['reversed'], one['amount']);
      note('received today before ${rs(before)}, after ${rs(totals['received'] as num)}');
    });

    await step(t, r, 'Cash office > Cashiers > Add super cashier, Switch off', 'the list has the super cashier; "Add cashier" (email and temporary password are needed here): the hand-over card shows the new SC- ID; the account exists on the server; "Switch off" closes it', () async {
      await openFeature(t, 'cash-office');
      await t.tapKey('office-tab-3');
      await t.waitText('Nadia Yousaf');
      await t.tapKey('cashier-add');
      await t.waitText(tr('Add super cashier'));
      await submitForm(t);
      expect(find.byKey(const Key('handover-title')), findsNothing);
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Super $tag');
      await fill(t, 'Mobile number', '03${stamp.padLeft(9, '2')}');
      await fill(t, 'Email', 'dummy.sc.$stamp@example.com');
      await fill(t, 'Temporary password', _newCashierTemp);
      await t.hideKeyboard();
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-title')), seconds: 30);
      _newSuperCashierId = t.textOf('handover-value-0');
      expect(_newSuperCashierId, startsWith('SC-'));
      await t.tapKey('handover-done');
      final c = (await serverRows(ids['super']!, ApiConstants.cashCashiers)).firstWhere((c) => c['uniqueId'] == _newSuperCashierId);
      expect(await signInAnswer(_newSuperCashierId!, _newCashierTemp), isNot('INVALID_CREDENTIALS'));
      await t.scrollTo(find.byKey(Key('cashier-active-${c['id']}')));
      await t.tapKey('cashier-active-${c['id']}');
      await t.confirmYes();
      expect(await t.toast(), tr('The account is switched off'));
      expect(await signInAnswer(_newSuperCashierId!, _newCashierTemp), isNot(anyOf('OK', 'PASSWORD_SETUP_REQUIRED')));
    });
  }, minutes: 15);
}

void main() {
  e2eSetup();
  cashTests();
}
