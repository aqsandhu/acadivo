// Faults found by looking at every picture of the app (30 Dec 2026 round), each pinned by a test.
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/ptm/ptm_screens.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

final _none = FakeAdapter((r) => (200, ok(<String, dynamic>{})));

void _phone(WidgetTester tester, {double width = 390, double height = 844, double? textScale}) {
  tester.view.physicalSize = Size(width, height) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
  if (textScale != null) {
    tester.platformDispatcher.textScaleFactorTestValue = textScale;
    addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
  }
}

void main() {
  testWidgets('a toast sits just above a page\'s bottom bar, not in the middle of the page', (tester) async {
    _phone(tester);
    late BuildContext page;
    await tester.pumpWidget(testApp(
      Scaffold(
        bottomNavigationBar: const StickyBar(child: SizedBox(height: 60, child: Text('Send'))),
        body: Builder(builder: (c) {
          page = c;
          return const SizedBox.expand();
        }),
      ),
      adapter: _none,
    ));
    await tester.pumpAndSettle();
    // The Scaffold lifts the toast above its own bottom bar; the bar must not be counted again.
    expect(StickyBarMark.stickyBarHeight(), 0);
    showToast(page, 'First choose who gets it', error: true);
    await tester.pumpAndSettle();
    final toastBottom = tester.getBottomLeft(find.byType(SnackBar)).dy;
    final barTop = tester.getTopLeft(find.byType(StickyBar)).dy;
    expect(toastBottom, lessThanOrEqualTo(barTop), reason: 'must not cover the button');
    expect(barTop - toastBottom, lessThan(40), reason: 'must not float in the middle of the page');
  });

  test('Urdu: "Step 1 of 2" keeps its order (not "2 / 1") and the PRT- prefix keeps its hyphen at the end', () {
    final step = translate('ur', 'Step {n} of {total}', {'n': 1, 'total': 2});
    expect(plainText(step), 'مرحلہ 1 / 2');
    expect(step, contains('\u20661 / 2\u2069'), reason: 'the two numbers are one left-to-right island');
    expect(translate('ur', 'Parent ID is on the admission slip (starts with PRT-).'), contains('\u2066PRT-\u2069'));
  });

  test('the ready-made report remarks are translated', () {
    for (final p in ['Works hard in class.', 'Is polite and helpful.', 'Should practise more at home.', 'Should take more part in class.']) {
      expect(urduStrings[p], isNotNull, reason: p);
      expect(translate('ur', p), isNot(p));
    }
  });

  test('English app: Urdu words (a name, a subject) are drawn in Nastaliq too', () {
    final en = AppTheme.light(const Locale('en'));
    expect(en.textTheme.bodyMedium!.fontFamilyFallback, contains(AppTheme.urduFont));
    expect(en.textTheme.titleMedium!.fontFamilyFallback, contains(AppTheme.urduFont));
    expect(en.textTheme.bodyMedium!.height, lessThan(1.6), reason: 'Latin line height stays');
  });

  testWidgets('home tiles: three per row, two on a narrow phone with large text', (tester) async {
    Widget grid() => testApp(
          Scaffold(
            body: Padding(
              padding: const EdgeInsets.all(16),
              child: FeatureTileGrid(children: [
                for (final l in ['Homework', 'Timetable', 'Attendance', 'Results'])
                  FeatureTile(key: Key(l), label: l, icon: Icons.home_rounded, area: Area.sky, onTap: () {}),
              ]),
            ),
          ),
          adapter: _none,
        );
    _phone(tester);
    await tester.pumpWidget(grid());
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.byKey(const Key('Attendance'))).dy, tester.getTopLeft(find.byKey(const Key('Homework'))).dy, reason: '3 in a row');

    _phone(tester, width: 320, textScale: 1.3);
    await tester.pumpWidget(grid());
    await tester.pumpAndSettle();
    expect(tester.getTopLeft(find.byKey(const Key('Timetable'))).dy, tester.getTopLeft(find.byKey(const Key('Homework'))).dy);
    expect(tester.getTopLeft(find.byKey(const Key('Attendance'))).dy, greaterThan(tester.getTopLeft(find.byKey(const Key('Homework'))).dy), reason: '2 in a row');
  });

  testWidgets('the number of a progress ring stays inside the ring with large text', (tester) async {
    _phone(tester, textScale: 1.3);
    await tester.pumpWidget(testApp(const Scaffold(body: Center(child: ProgressRing(percent: 75.2, label: '75.2%', size: 64))), adapter: _none));
    await tester.pumpAndSettle();
    final ring = tester.getRect(find.byType(ProgressRing));
    final number = tester.getRect(find.text('75.2%'));
    expect(number.left, greaterThanOrEqualTo(ring.left + 7));
    expect(number.right, lessThanOrEqualTo(ring.right - 7));
  });

  testWidgets('sign-in: the word Acadivo never breaks ("Acadi-vo") on a narrow phone with large text', (tester) async {
    _phone(tester, width: 320, height: 700, textScale: 1.3);
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: _none));
    await tester.pumpAndSettle();
    final mark = tester.getSize(find.byKey(const Key('login-wordmark')));
    expect(mark.height, lessThan(30 * 1.3 * 1.15 * 1.5), reason: 'one line');
    expect(tester.takeException(), isNull);
  });

  testWidgets('parent meeting card in Urdu: the class is written the Urdu way', (tester) async {
    _phone(tester);
    await tester.pumpWidget(testApp(
      Scaffold(
        body: ListView(children: [
          BookingCard(
            b: {
              'id': 'b1',
              'status': 'BOOKED',
              'startAt': DateTime.now().add(const Duration(days: 2)).toIso8601String(),
              'studentName': 'Sara Iqbal',
              'parentName': 'Khalid Iqbal',
              'studentClass': 'Class 5 - A',
              'mode': 'IN_PERSON',
            },
            viewer: 'TEACHER',
            onChanged: () {},
          ),
        ]),
      ),
      adapter: _none,
      locale: const Locale('ur'),
    ));
    await tester.pumpAndSettle();
    expect(findPlainContaining('کلاس 5 – A'), findsOneWidget);
    expect(findPlainContaining('Class 5 - A'), findsNothing);
  });
}
