import 'package:acadivo/app.dart';
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/providers.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

Widget _app(FakeAdapter adapter, {required KeyValueStore store, required TokenStore tokens}) => ProviderScope(
      overrides: [
        kvStoreProvider.overrideWithValue(store),
        tokenStoreProvider.overrideWithValue(tokens),
        apiProvider.overrideWithValue(fakeApi(adapter, tokens: tokens)),
        onlineProvider.overrideWith((ref) => OnlineNotifier(listen: false)),
        realtimeProvider.overrideWith((ref) => FakeRealtime()),
      ],
      child: const AcadivoApp(),
    );

void main() {
  testWidgets('whole app: starts at sign-in, signs in, opens the role dashboard, signs out', (tester) async {
    // Tall enough for the principal's full "More" list (fees, timetable, results …) plus the Offers row.
    tester.view.physicalSize = const Size(1080, 7200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final store = MemoryStore();
    final tokens = MemoryTokenStore();
    final adapter = FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload('PRINCIPAL', uniqueId: 'PRN-LHR001-0001')));
      if (r.path == ApiConstants.principalDashboard) {
        return (200, ok({
          'school': {'name': 'Lahore Model School'},
          'counts': {'students': 480, 'teachers': 31},
          'attendanceToday': {'present': 440, 'absent': 30, 'late': 10, 'notMarked': 0, 'percentage': 91.7},
          'fees': {'collectedThisMonth': 950000, 'outstanding': 120000, 'defaulters': 14},
        }));
      }
      return (200, ok(<String, dynamic>{}));
    });

    await tester.pumpWidget(_app(adapter, store: store, tokens: tokens));
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);

    await tester.enterText(find.byKey(const Key('login-id')), 'PRN-LHR001-0001');
    await tester.enterText(find.byKey(const Key('login-password')), 'Secret123');
    await tester.tap(find.byKey(const Key('login-submit')));
    await tester.pumpAndSettle();

    expect(find.byType(HomeShell), findsOneWidget);
    expect(find.byType(LoginScreen), findsNothing);
    expect(find.text('480'), findsOneWidget);
    expect(find.text('91.7%'), findsOneWidget);
    expect(find.byKey(const Key('feature-notify')), findsOneWidget);
    expect(find.byKey(const Key('feature-defaulters')), findsOneWidget);

    // More tab → language switch to Urdu flips the whole app to RTL.
    await tester.tap(find.text('More'));
    await tester.pumpAndSettle();
    // Ads live here, not on the dashboard: under the settings and the feature list.
    // (The list itself: the "Find a feature" box inside it is a scrollable too.)
    final moreList = find.descendant(of: find.byKey(const Key('more-list')), matching: find.byType(Scrollable)).first;
    await tester.scrollUntilVisible(find.byKey(const Key('more-offers')), 400, scrollable: moreList);
    expect(find.byKey(const Key('more-offers')), findsOneWidget);
    await tester.drag(moreList, const Offset(0, 5000)); // back to the top: the language switch
    await tester.pumpAndSettle();
    await tester.tap(find.text('اردو'));
    await tester.pumpAndSettle();
    expect(find.text('ترتیبات'), findsOneWidget);
    expect(Directionality.of(tester.element(find.byType(HomeShell))), TextDirection.rtl);

    // Sign out → back to the sign-in screen, tokens gone.
    // The More list is long (every feature of the role); scroll it until Sign out is built and on screen.
    await tester.scrollUntilVisible(find.byKey(const Key('sign-out')), 400, scrollable: moreList);
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('sign-out')));
    await tester.pumpAndSettle();
    await tester.tap(find.widgetWithText(FilledButton, 'سائن آؤٹ'));
    await tester.pumpAndSettle();
    expect(find.byType(LoginScreen), findsOneWidget);
    expect(tokens.accessToken, isNull);
  });

  testWidgets('a saved session opens the dashboard directly (also without internet)', (tester) async {
    tester.view.physicalSize = const Size(1080, 4800);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final store = MemoryStore();
    final tokens = MemoryTokenStore(accessToken: 'a', refreshToken: 'r');
    await store.putJson('auth.user', userJson('TEACHER', uniqueId: 'TCH-LHR001-0001'));
    await tester.pumpWidget(_app(FakeAdapter(FakeAdapter.offline), store: store, tokens: tokens));
    await tester.pumpAndSettle();
    expect(find.byType(HomeShell), findsOneWidget);
    expect(find.byType(LoginScreen), findsNothing);
  });
}
