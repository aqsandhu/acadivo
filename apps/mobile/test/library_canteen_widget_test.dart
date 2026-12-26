import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/canteen/canteen_screens.dart';
import 'package:acadivo/features/library/library_screens.dart';
import 'package:acadivo/features/shell/features.dart';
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

Future<void> _tall(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 4200);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

void main() {
  test('every school role gets the library and canteen tiles', () {
    for (final role in ['PRINCIPAL', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT']) {
      final user = AppUser.fromJson(userJson(role));
      final ids = featuresFor(user, child: {'id': 'c1', 'firstName': 'Ali'}, canteenManager: true).map((f) => f.id).toList();
      expect(ids, containsAll(['library', 'canteen']), reason: role);
    }
  });

  test('a teacher gets the canteen tile only when the office made them a canteen manager (no dead-end page)', () {
    final teacher = AppUser.fromJson(userJson('TEACHER'));
    expect(featuresFor(teacher).map((f) => f.id), isNot(contains('canteen')));
    expect(featuresFor(teacher).map((f) => f.id), contains('library'));
    expect(featuresFor(teacher, canteenManager: true).map((f) => f.id), contains('canteen'));
  });

  testWidgets('student: my books show overdue + fine, catalogue reserves', (tester) async {
    await _tall(tester);
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.libraryAccess}': (_) => (200, ok({'canManage': false, 'canAdminister': false})),
      'GET ${ApiConstants.libraryMe}': (_) => (
            200,
            ok({
              'totals': {'onLoan': 1, 'overdue': 1, 'limit': 3, 'accruingFines': 40, 'unpaidFines': 0},
              'active': [
                {'id': 'l1', 'status': 'ACTIVE', 'isOverdue': true, 'overdueDays': 4, 'accruingFine': 40, 'dueDate': '2026-12-18', 'book': {'title': 'Raja Gidh'}}
              ],
              'holds': [],
              'history': [],
            })
          ),
      'GET ${ApiConstants.libraryBooks}': (_) => (
            200,
            ok([
              {'id': 'b1', 'title': 'Peer-e-Kamil', 'author': 'Umera Ahmed', 'language': 'Urdu', 'total': 1, 'available': 0}
            ])
          ),
      'POST ${ApiConstants.libraryHolds}': (_) => (201, ok({'id': 'h1', 'status': 'WAITING', 'position': 1})),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: LibraryScreen()), adapter: adapter));
    await _settle(tester);
    expect(find.text('Raja Gidh'), findsOneWidget);
    expect(find.text('Overdue'), findsWidgets);
    expect(findPlain('Rs 40'), findsWidgets);
    // overdue → no renew button
    expect(find.text('Renew'), findsNothing);
    // no desk for a student
    expect(find.text('Issue & return'), findsNothing);

    await tester.tap(find.text('Catalogue'));
    await _settle(tester);
    expect(find.text('All copies are out'), findsOneWidget);
    await tester.tap(find.text('Reserve'));
    await _settle(tester);
    expect((adapter.to(ApiConstants.libraryHolds).last.data as Map)['bookId'], 'b1');
  });

  testWidgets('librarian: issue by barcode and reader ID', (tester) async {
    await _tall(tester);
    final adapter = _adapter('TEACHER', {
      'GET ${ApiConstants.libraryAccess}': (_) => (200, ok({'canManage': true, 'canAdminister': false})),
      'GET ${ApiConstants.libraryMe}': (_) => (200, ok({'totals': {}, 'active': [], 'holds': [], 'history': []})),
      'GET ${ApiConstants.libraryLoans}': (_) => (200, ok([])),
      'POST ${ApiConstants.libraryLoans}': (_) => (201, ok({'id': 'l9', 'status': 'ACTIVE'})),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: LibraryScreen()), adapter: adapter));
    await _settle(tester);
    await tester.tap(find.text('Issue & return'));
    await _settle(tester);
    await tester.enterText(find.widgetWithText(TextField, 'Barcode or accession no.'), 'ACC-000007');
    await tester.enterText(find.widgetWithText(TextField, 'Reader ID'), 'std-lhr001-0001');
    await tester.tap(find.text('Issue book'));
    await _settle(tester);
    final body = adapter.to(ApiConstants.libraryLoans).where((r) => r.method == 'POST').last.data as Map;
    expect(body, {'copyCode': 'ACC-000007', 'borrowerCode': 'STD-LHR001-0001'});
  });

  testWidgets('parent: orders lunch for the child from the wallet (Urdu dish names)', (tester) async {
    await _tall(tester);
    final adapter = _adapter('PARENT', {
      'GET ${ApiConstants.canteenWallet('c1')}': (_) => (200, ok({'balance': 500, 'dailyLimit': 300, 'lowBalance': false})),
      'GET ${ApiConstants.canteenMenu}': (_) => (
            200,
            ok({
              'orderingOpen': true,
              'cutoff': '09:30',
              'items': [
                {'id': 'i1', 'nameEn': 'Biryani', 'nameUr': 'بریانی', 'price': 180, 'remaining': 1},
              ],
            })
          ),
      'POST ${ApiConstants.canteenOrders}': (_) => (201, ok({'id': 'o1', 'status': 'PLACED'})),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: CanteenFamilyScreen(studentId: 'c1', childName: 'Ali')), adapter: adapter, locale: const Locale('ur')));
    await _settle(tester);
    expect(find.text('بریانی'), findsOneWidget);
    await tester.tap(find.byTooltip('شامل کریں'));
    await _settle(tester);
    // stock of 1 reached → cannot add more
    expect(tester.widget<IconButton>(find.byKey(const Key('dish-add-i1'))).onPressed, isNull);
    // The total and the order button sit in a bar fixed at the bottom of the screen (no scrolling to find them).
    final bar = find.byKey(const Key('canteen-order-bar'));
    expect(bar, findsOneWidget);
    expect(find.descendant(of: bar, matching: find.text('آرڈر کریں')), findsOneWidget);
    expect(find.descendant(of: bar, matching: find.textContaining('180')), findsOneWidget);
    expect(tester.getBottomLeft(bar).dy, tester.view.physicalSize.height / tester.view.devicePixelRatio);
    await tester.tap(find.text('آرڈر کریں'));
    await _settle(tester);
    final body = adapter.to(ApiConstants.canteenOrders).lastWhere((r) => r.method == 'POST').data as Map;
    expect(body['studentId'], 'c1');
    expect(body['items'], [
      {'itemId': 'i1', 'quantity': 1}
    ]);
  });
}
