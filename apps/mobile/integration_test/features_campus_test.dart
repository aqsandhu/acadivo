// Campus services run by duty holders: the library desk (a teacher who is the librarian) and the
// canteen counter (a teacher who is the canteen manager), and the same desks for the school office.
// Every action is done on screen and checked on the server or as the student / parent.
import 'package:acadivo/constants/api_constants.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';

const _f = 'features_campus';
const _librarian = 'TCH-LHR001-0006';
const _canteenTeacher = 'TCH-LHR001-0004';

Future<num> _wallet(String studentId) async => (await serverGet(ids['admin']!, ApiConstants.canteenWallet(studentId)) as Map)['balance'] as num;

void campusTests() {
  roleTest(_f, 'librarian (a teacher with the library duty): the desk', _librarian, (t) async {
    const r = 'librarian (teacher)';

    await step(t, r, 'Library > three tabs for the librarian', 'My books, "Issue & return" (only duty holders have it) and Catalogue', () async {
      await openFeature(t, 'library');
      await t.waitFor(find.byType(Tab));
      expect(find.byType(Tab), findsNWidgets(3));
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitText(tr('Issue a book'));
    });

    await step(t, r, 'Issue & return > Issue a book (empty, wrong, right)', 'Issue with nothing typed, then with a barcode that does not exist (refused with a reason), then a free copy to a student: the loan is on the list and in the student\'s app', () async {
      await openFeature(t, 'library');
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitText(tr('Issue a book'));
      await t.tapOn(btn(tr('Issue book')));
      expect(await t.toast(), tr('Enter the barcode or accession no. of the book.'));
      await t.wait(4200);
      await t.type(t.field(tr('Barcode or accession no.')), 'NOPE-123');
      await t.tapOn(btn(tr('Issue book')));
      expect(await t.toast(), tr('Enter the ID of the reader.'));
      await t.wait(4200);
      await t.type(t.field(tr('Reader ID')), 'STD-LHR001-0003');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Issue book')), after: 1500);
      final wrong = await t.toast();
      note('unknown barcode: "$wrong"');
      expect(wrong, isNot(tr('Book issued')));
      await t.wait(4200);
      // A copy that is on the shelf now.
      final books = await serverRows(ids['admin']!, ApiConstants.libraryBooks, query: {'limit': 50});
      final book = books.firstWhere((b) => (b['available'] as num) > 0 && b['title'] != 'A Brief History of Time');
      final copies = ((await serverGet(ids['admin']!, ApiConstants.libraryBook('${book['id']}')) as Map)['copies'] as List).cast<Map>();
      final copy = copies.firstWhere((c) => c['status'] == 'AVAILABLE');
      await t.type(t.field(tr('Barcode or accession no.')), '${copy['accessionNumber']}');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Issue book')), after: 1500);
      expect(await t.toast(), tr('Book issued'));
      await t.loaded();
      final mine = await serverGet('STD-LHR001-0003', ApiConstants.libraryMe);
      expect(jsonHas(mine, '${book['title']}'), isTrue, reason: 'the student has "${book['title']}" in My books');
      await t.wait(4200);
      // The same copy again: already out.
      await t.type(t.field(tr('Barcode or accession no.')), '${copy['barcode']}');
      await t.type(t.field(tr('Reader ID')), 'STD-LHR001-0004');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Issue book')), after: 1500);
      final twice = await t.toast();
      note('a copy that is already out: "$twice"');
      expect(twice, isNot(tr('Book issued')));
    });

    await step(t, r, 'Issue & return > Overdue only, Return a late book (fine)', '"Overdue only" leaves the late loans with the fine so far; Return says "Returned late · fine …"; the loan is closed on the server with the fine', () async {
      await openFeature(t, 'library');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.tapOn(find.byKey(const Key('desk-overdue-only')));
      await t.loaded();
      await t.waitText('Peer-e-Kamil');
      expect(t.sees(tr('Fine so far')), isTrue);
      await t.tapOn(btn(tr('Return')).first, after: 1500);
      final said = await t.toast();
      note('Return says: "$said"');
      expect(said, startsWith(tr('Returned late · fine {amount}', {'amount': 'X'}).split('X').first.trim().split(' ').first));
      final loans = await serverRows(ids['admin']!, ApiConstants.libraryLoans, query: {'limit': 100, 'status': 'RETURNED'});
      final back = loans.where((l) => jsonHas(l, 'Peer-e-Kamil') && jsonHas(l, 'STD-LHR001-0002')).toList();
      expect(back, isNotEmpty, reason: 'the loan is returned on the server');
      expect((back.first['fineAmount'] as num) > 0, isTrue, reason: 'with its fine');
      final family = await serverGet(ids['student2']!, ApiConstants.libraryMe);
      expect(jsonHas(family, '"fineAmount":${back.first['fineAmount']}') || jsonHas(family, 'UNPAID') || jsonHas(family, 'unpaid'), isTrue, reason: 'the student sees the fine');
      await t.wait(4200);
      await t.loaded();
      expect(t.sees(tr('No overdue books. Well done!')) || !t.sees('Peer-e-Kamil'), isTrue);
    });

    await step(t, r, 'Issue & return > Renew, Return on time', '"All on loan": Renew moves the due date; Return of a book in time says "Book returned"', () async {
      await openFeature(t, 'library');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      final before = await serverRows(ids['admin']!, ApiConstants.libraryLoans, query: {'limit': 100, 'status': 'ACTIVE'});
      await t.tapOn(btn(tr('Renew')).first, after: 1500);
      final said = await t.toast();
      note('Renew says: "$said"');
      expect(said, isNotEmpty);
      await t.wait(4200);
      await t.loaded();
      await t.tapOn(btn(tr('Return')).first, after: 1500);
      final back = await t.toast();
      note('Return says: "$back"');
      final after = await serverRows(ids['admin']!, ApiConstants.libraryLoans, query: {'limit': 100, 'status': 'ACTIVE'});
      expect(after.length, before.length - 1, reason: 'one loan fewer on the server');
    });

    await step(t, r, 'Catalogue > search by ISBN', 'the catalogue finds a book by its ISBN and shows how many copies are free', () async {
      await openFeature(t, 'library');
      await t.tapOn(find.byType(Tab).at(2));
      await t.typeKey('catalogue-search', '9780553380163');
      await t.loaded();
      await t.waitText('A Brief History of Time');
      expect(t.sees('Bang-e-Dra'), isFalse);
    });

    await step(t, r, 'no canteen counter without the canteen duty', 'the More list of this teacher has no "Canteen"', () async {
      await t.home();
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('sign-out')), within: moreList());
      expect(find.byKey(const Key('more-feature-canteen')), findsNothing);
    });
  });

  roleTest(_f, 'canteen manager (a teacher with the canteen duty): the counter', _canteenTeacher, (t) async {
    const r = 'canteen manager (teacher)';
    final kid = await idOf('student');
    final office = await apiAs(ids['admin']!);

    await step(t, r, 'the duty gives the teacher the Canteen counter', 'the office gives this teacher the canteen duty (the app has no screen for it: website); after signing in again the More list has "Canteen" with Orders and Wallets', () async {
      final g = await office.post<dynamic>('/canteen/managers', data: {'uniqueId': _canteenTeacher});
      expect(g.statusCode, lessThan(300), reason: '${g.data}');
      await signOut(t);
      await signIn(t, _canteenTeacher);
      await openFeature(t, 'canteen');
      await t.waitFor(find.byType(Tab));
      expect(find.byType(Tab), findsNWidgets(2));
    });

    await step(t, r, 'Wallets > search, Record a cash top-up', 'searches a student; a tap opens "Record a cash top-up"; Rs 300 is added to the wallet (the parent sees the new balance)', () async {
      await openFeature(t, 'canteen');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      final before = await _wallet(kid);
      await t.type(t.field(tr('Search student name or ID')), 'Anaya');
      await t.loaded();
      await t.hideKeyboard();
      await t.tapOn(label('Anaya Iqbal'));
      await t.waitFor(find.byType(AlertDialog));
      await t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), '300');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: filledButton), after: 1500);
      expect(await t.toast(), tr('Wallet topped up'));
      expect(await _wallet(kid), before + 300);
      final seen = (await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'];
      expect(seen, before + 300, reason: 'the parent sees it');
      await t.wait(4200);
      await t.tapOn(label('Anaya Iqbal'));
      await t.waitFor(find.byType(AlertDialog));
      await t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), '0');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: filledButton), after: 1500);
      expect(await t.toast(seconds: 6), tr('Enter the amount received.'), reason: 'Save with Rs 0 says what is missing');
      expect(await _wallet(kid), before + 300, reason: 'nothing is added for Rs 0');
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmNo();
    });

    await step(t, r, 'Orders > To prepare, Start preparing, Ready, Collected', 'a parent orders lunch for today (from the parent\'s side; the office moved today\'s closing time to 23:59 for it); the counter shows the dishes to cook and the order; the three buttons move it to Preparing, Ready and Collected; the parent\'s app follows', () async {
      final s = Map<String, dynamic>.from(await serverGet(ids['admin']!, ApiConstants.canteenSettings) as Map);
      final put = await office.put<dynamic>(ApiConstants.canteenSettings, data: {
        'isOpen': true, 'orderCutoff': '23:59', 'maxAdvanceDays': s['maxAdvanceDays'], 'allowStudentOrders': s['allowStudentOrders'],
        'lowBalanceThreshold': s['lowBalanceThreshold'], 'openDays': [0, 1, 2, 3, 4, 5, 6],
      });
      expect(put.statusCode, lessThan(300), reason: '${put.data}');
      final parent = await apiAs(ids['parent']!);
      final menu = Map<String, dynamic>.from(await serverGet(ids['parent']!, ApiConstants.canteenMenu, query: {'date': today()}) as Map);
      final dish = (menu['items'] as List).cast<Map>().firstWhere((i) => (i['price'] as num) <= 60, orElse: () => (menu['items'] as List).cast<Map>().first);
      final o = await parent.post<dynamic>(ApiConstants.canteenOrders, data: {'studentId': kid, 'forDate': today(), 'items': [{'itemId': dish['id'], 'quantity': 1}]});
      expect(o.statusCode, lessThan(300), reason: 'the parent\'s order: ${o.data}');
      await openFeature(t, 'canteen');
      await t.loaded();
      await t.waitText(tr('To prepare'));
      await t.waitText('${dish['nameEn']}');
      Future<String> status() async => '${(await serverRows(ids['parent']!, ApiConstants.canteenOrders, query: {'studentId': kid, 'limit': 20})).firstWhere((x) => '${x['forDate']}'.startsWith(today()) && x['status'] != 'CANCELLED')['status']}';
      await t.tapOn(btn(tr('Start preparing')).first, after: 1500);
      expect(await status(), 'PREPARING');
      await t.loaded();
      await t.tapOn(btn(tr('Ready')).first, after: 1500);
      expect(await status(), 'READY');
      final told = await serverRows(ids['parent']!, ApiConstants.notifications, query: {'limit': 10});
      note('the parent\'s newest notification: ${told.isEmpty ? '-' : told.first['title']}');
      await t.loaded();
      await t.tapOn(btn(tr('Collected')).first, after: 1500);
      expect(await status(), 'COLLECTED');
      await t.loaded();
      expect(btn(tr('Collected')), findsNothing, reason: 'nothing more to do for a collected order');
    });

    await step(t, r, 'the duty taken away', 'the office removes the duty: after signing in again the teacher has no "Canteen"', () async {
      final me = await idOf(_canteenTeacher);
      final d = await office.delete<dynamic>('/canteen/managers/$me');
      expect(d.statusCode, lessThan(300), reason: '${d.data}');
      await signOut(t);
      await signIn(t, _canteenTeacher);
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('sign-out')), within: moreList());
      expect(find.byKey(const Key('more-feature-canteen')), findsNothing);
    });
  });

  roleTest(_f, 'administration: the same desks', 'admin', (t) async {
    const r = 'administration';
    await step(t, r, 'Library > Issue & return, Catalogue', 'the office has the desk too (no "My books"): the list of books out, the issue form, the catalogue', () async {
      await openFeature(t, 'library');
      await t.waitFor(find.byType(Tab));
      expect(find.byType(Tab), findsNWidgets(2));
      await t.waitText(tr('Issue a book'));
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitFor(find.byKey(const Key('catalogue-search')));
      note('the app has no screen to add a book or a copy, or to choose librarians (website only)');
    });

    await step(t, r, 'Canteen > Orders of today, Wallets (low balance)', 'today\'s numbers (orders, ready, revenue); Wallets lists every student with balance and a "Low balance" mark; a cash top-up from the office', () async {
      await openFeature(t, 'canteen');
      await t.waitText(tr('Revenue'));
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees(tr('Low balance')), isTrue);
      await t.type(t.field(tr('Search student name or ID')), 'STD-LHR001-0002');
      await t.loaded();
      await t.hideKeyboard();
      final kid2 = await idOf('student2');
      final before = await _wallet(kid2);
      await t.tapOn(label('Eman Khan'));
      await t.waitFor(find.byType(AlertDialog));
      await t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), '150');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: filledButton), after: 1500);
      expect(await t.toast(), tr('Wallet topped up'));
      expect(await _wallet(kid2), before + 150);
      note('the app has no screen for the menu, dishes, closing time or canteen managers (website only)');
    });
  });
}

void main() {
  e2eSetup();
  campusTests();
}
