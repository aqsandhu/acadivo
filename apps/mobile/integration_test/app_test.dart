// The real app on a real Android (emulator or phone) against a real API with the demo data:
// every role signs in by typing, opens EVERY feature it has, and goes back; a teacher marks
// attendance; a notification sent by the principal reaches the teacher's phone; a driver starts a
// trip and shares GPS; the parent sees the van on the map with real map tiles.
//
//   flutter test integration_test/app_test.dart -d <device> \
//     --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 --dart-define=E2E_LANG=ur
//
// It changes data: use a throw-away database. Run by .github/workflows/system-check.yml.
import 'dart:async';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/features/transport/van_map.dart';
import 'package:acadivo/main.dart' as app;
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

const _lang = String.fromEnvironment('E2E_LANG', defaultValue: 'en');
const _password = String.fromEnvironment('E2E_PASSWORD', defaultValue: 'Acadivo@123');

/// Real map tiles need the internet; `false` skips only that check.
const _tiles = bool.fromEnvironment('E2E_MAP_TILES', defaultValue: true);

/// `false` where the phone's own services (GPS, notification tray) do not exist.
const _device = bool.fromEnvironment('E2E_DEVICE', defaultValue: true);

/// Only these roles, e.g. `teacher,driver` (default: all).
const _only = String.fromEnvironment('E2E_ROLES');

const _roles = {
  'super': 'SA-0001',
  'principal': 'PRN-LHR001-0001',
  'admin': 'ADM-LHR001-0001',
  'teacher': 'TCH-LHR001-0001',
  'student': 'STD-LHR001-0001',
  'parent': 'PRT-LHR001-0001',
  'driver': 'DRV-LHR001-0001',
  'alumni': 'ALM-LHR001-0031',
  // Cash office (docs/CASH_OFFICE_CONTRACT.md): the school's cashier and Acadivo's own.
  'cashier': 'CSH-LHR001-0001',
  'supercashier': 'SC-0001',
};

/// Also straight to the phone's log (tag `flutter`): the test framework keeps ordinary prints until the end.
void _say(String line) {
  Zone.root.print(line);
  debugPrint(line);
}

final _problems = <String>[];
String _where = 'start';

Future<Dio> _apiAs(String id) async {
  final dio = Dio(BaseOptions(baseUrl: ApiConstants.baseUrl));
  final r = await dio.post<Map<String, dynamic>>(ApiConstants.login, data: {'uniqueId': id, 'password': _password});
  final token = ((r.data!['data'] as Map)['tokens'] as Map)['accessToken'];
  dio.options.headers['authorization'] = 'Bearer $token';
  return dio;
}

extension on WidgetTester {
  /// Real time passes while frames are drawn (the app has endless animations, so no pumpAndSettle).
  Future<void> wait(int ms) async {
    final until = DateTime.now().add(Duration(milliseconds: ms));
    while (DateTime.now().isBefore(until)) {
      await pump(const Duration(milliseconds: 50));
    }
  }

  Future<bool> until(bool Function() ready, {int seconds = 25}) async {
    final end = DateTime.now().add(Duration(seconds: seconds));
    while (DateTime.now().isBefore(end)) {
      await pump(const Duration(milliseconds: 100));
      if (ready()) return true;
    }
    return ready();
  }

  Future<void> waitFor(Finder f, {int seconds = 25}) async {
    if (!await until(() => f.evaluate().isNotEmpty, seconds: seconds)) {
      final texts = widgetList<Text>(find.byType(Text)).map((t) => t.data).whereType<String>().take(30).join(' | ');
      fail('[$_where] not on screen after ${seconds}s: $f\nOn screen: $texts');
    }
  }

  Future<void> tapOn(Finder f) async {
    await waitFor(f);
    await ensureVisible(f.first);
    await wait(300);
    await tap(f.first);
    await wait(500);
  }

  Future<void> scrollTo(Finder f) async {
    final list = _page();
    for (var i = 0; i < 40 && f.evaluate().isEmpty; i++) {
      await drag(list, const Offset(0, -300));
      await wait(120);
    }
    await waitFor(f);
    await ensureVisible(f.first);
    await wait(250);
  }
}

/// The page of the open tab that scrolls up and down. Not a search box in it: a text field has a
/// (sideways) scroller of its own, and dragging that one moves nothing.
Finder _page() => find
    .descendant(
        of: find.byType(IndexedStack),
        matching: find.byWidgetPredicate((w) => w is Scrollable && axisDirectionToAxis(w.axisDirection) == Axis.vertical))
    .last;

Future<void> _signIn(WidgetTester t, String role) async {
  _where = '$role: sign-in';
  _say('E2E ▶ $_where');
  await t.waitFor(find.byType(LoginScreen));
  await t.enterText(find.byKey(const Key('login-id')), _roles[role]!);
  await t.enterText(find.byKey(const Key('login-password')), _password);
  FocusManager.instance.primaryFocus?.unfocus();
  await t.wait(500);
  await t.tapOn(find.byKey(const Key('login-submit')));
  await t.waitFor(find.byType(HomeShell), seconds: 40);
  await t.wait(1500);
}

Future<void> _tab(WidgetTester t, {required bool more}) async {
  final d = find.byType(NavigationDestination);
  await t.waitFor(d);
  await t.tap(more ? d.last : d.first);
  await t.wait(600);
}

Future<void> _back(WidgetTester t) async {
  final nav = t.state<NavigatorState>(find.byType(Navigator).first);
  nav.pop();
  await t.wait(500);
}

/// Back to the home screen from any depth.
Future<void> _home(WidgetTester t) async {
  final nav = t.state<NavigatorState>(find.byType(Navigator).first);
  for (var i = 0; i < 6 && nav.canPop(); i++) {
    nav.pop();
    await t.wait(600);
  }
}

Future<void> _signOut(WidgetTester t) async {
  await _tab(t, more: true);
  await t.scrollTo(find.byKey(const Key('sign-out')));
  await t.tap(find.byKey(const Key('sign-out')));
  await t.waitFor(find.byType(AlertDialog));
  await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: find.byType(FilledButton)));
  await t.waitFor(find.byType(LoginScreen));
  await t.wait(500);
}

/// Opens every row of "All features", waits for its data, and comes back.
Future<int> _walkFeatures(WidgetTester t, String role) async {
  await _tab(t, more: true);
  final seen = <String>{};
  final list = _page();
  bool isFeature(Widget w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('more-feature-');
  for (var step = 0; step < 60; step++) {
    final keys = [for (final w in t.widgetList(find.byWidgetPredicate(isFeature))) (w.key! as ValueKey<String>).value];
    final next = keys.where((k) => !seen.contains(k)).firstOrNull;
    if (next == null) {
      if (find.byKey(const Key('sign-out')).evaluate().isNotEmpty) break;
      await t.drag(list, const Offset(0, -300));
      await t.wait(150);
      continue;
    }
    seen.add(next);
    _where = '$role: ${next.replaceFirst('more-feature-', '')}';
    _say('E2E ▶ $_where');
    final row = find.byKey(ValueKey(next));
    await t.ensureVisible(row);
    await t.wait(200);
    await t.tap(row);
    // Loaded = no spinner or skeleton any more; then nothing may say "error".
    await t.wait(700);
    if (!await t.until(() => find.byType(SkeletonList).evaluate().isEmpty && find.byType(CircularProgressIndicator).evaluate().isEmpty, seconds: 15)) {
      _problems.add('[$_where] still loading after 15 s');
    }
    await t.wait(500);
    if (find.byType(ErrorState).evaluate().isNotEmpty) _problems.add('[$_where] shows an error screen');
    await _back(t);
    if (find.byKey(ValueKey(next)).evaluate().isEmpty) await t.waitFor(find.byType(HomeShell));
  }
  return seen.length;
}

Future<void> _markAttendance(WidgetTester t) async {
  _where = 'teacher: mark attendance';
  _say('E2E ▶ $_where');
  await _tab(t, more: false);
  await _tab(t, more: true);
  final row = find.byKey(const Key('more-feature-attendance'));
  await t.scrollTo(row);
  await t.tap(row);
  // More than one class: the list of classes comes first.
  await t.until(() => find.byType(ClassBadge).evaluate().isNotEmpty || find.byType(TeacherAttendanceScreen).evaluate().isNotEmpty);
  if (find.byType(ClassBadge).evaluate().isNotEmpty) await t.tapOn(find.byType(ClassBadge));
  final late = find.byKey(const Key('att-LATE'));
  final rest = find.byKey(const Key('attendance-holiday'));
  await t.until(() => late.evaluate().isNotEmpty || rest.evaluate().isNotEmpty);
  if (rest.evaluate().isNotEmpty) await t.tapOn(find.descendant(of: rest, matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)));
  await t.tapOn(late);
  await t.tapOn(find.byKey(const Key('attendance-save')));
  await t.waitFor(find.byWidgetPredicate((w) => w.key == const Key('attendance-next') || w.key == const Key('attendance-all-done')));
  await _home(t);
}

Future<void> _notificationArrives(WidgetTester t) async {
  _where = 'teacher: live notification';
  _say('E2E ▶ $_where');
  final title = 'E2E ${DateTime.now().millisecondsSinceEpoch}';
  final principal = await _apiAs(_roles['principal']!);
  await principal.post<dynamic>('/principal/notifications', data: {
    'title': title,
    'body': 'Staff meeting at 1:30',
    'audience': {'roles': ['TEACHER']},
  });
  final plugin = FlutterLocalNotificationsPlugin();
  var shown = false;
  for (var i = 0; i < 40 && !shown; i++) {
    await t.wait(500);
    shown = _device ? (await plugin.getActiveNotifications()).any((n) => n.title == title) : find.text(title).evaluate().isNotEmpty;
  }
  if (_device) expect(shown, isTrue, reason: 'the notification must reach the phone\'s own notification tray');
  // A teacher's bar holds the everyday pages; notifications are behind the bell on Home.
  await _tab(t, more: false);
  await t.tapOn(find.byKey(const Key('home-bell')));
  await t.wait(800);
  await t.waitFor(find.text(title));
  await _back(t);
}

Future<void> _driverTrip(WidgetTester t) async {
  _where = 'driver: start a trip';
  _say('E2E ▶ $_where');
  await _tab(t, more: false);
  final start = find.byWidgetPredicate((w) => w is InkWell && w.onTap != null && w.child is ConstrainedBox);
  await t.tapOn(start);
  await t.waitFor(find.byKey(const Key('end-trip')), seconds: 40);
  if (!_device) return;
  // The phone's GPS: the green "sharing" strip, then a position on the server.
  final problem = find.byKey(const Key('gps-problem'));
  await t.until(() => find.byKey(const Key('gps-ok')).evaluate().isNotEmpty || problem.evaluate().isNotEmpty, seconds: 40);
  if (problem.evaluate().isNotEmpty) fail('[$_where] the app says: ${t.widget<Text>(problem).data}');
  await t.waitFor(find.byKey(const Key('gps-ok')));
  final driver = await _apiAs(_roles['driver']!);
  var last = '';
  for (var i = 0; i < 40 && last.isEmpty; i++) {
    await t.wait(1000);
    final me = (await driver.get<Map<String, dynamic>>('/transport/driver/me')).data!['data'] as Map;
    final trip = me['activeTrip'] as Map?;
    if (trip?['last'] != null) last = '${trip!['last']}';
  }
  _say('E2E   last position on the server: $last');
  expect(last, isNotEmpty, reason: 'the van position from the phone GPS must reach the server');
}

Future<void> _parentSeesVan(WidgetTester t) async {
  _where = 'parent: van on the map';
  _say('E2E ▶ $_where');
  await _tab(t, more: true);
  final row = find.byKey(const Key('more-feature-transport'));
  await t.scrollTo(row);
  await t.tap(row);
  await t.waitFor(find.byType(VanMap), seconds: 30);
  await t.ensureVisible(find.byType(VanMap));
  if (_tiles) {
    int loaded() => find.descendant(of: find.byType(VanMap), matching: find.byWidgetPredicate((w) => w is RawImage && w.image != null)).evaluate().length;
    final ok = await t.until(() => loaded() >= 2, seconds: 45);
    _say('E2E   map tiles drawn: ${loaded()}');
    expect(ok, isTrue, reason: 'real OpenStreetMap tiles must appear under the van');
  }
  await _back(t);
}

void main() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  binding.framePolicy = LiveTestWidgetsFlutterBindingFramePolicy.fullyLive;

  testWidgets('the whole app on a phone, every role', (t) async {
    // Collect layout and render errors from every screen instead of stopping at the first.
    final before = FlutterError.onError;
    FlutterError.onError = (d) {
      final first = d.exceptionAsString().split('\n').first;
      if (d.library == 'image resource service') return; // a picture that is not there has its own placeholder
      if (!_device && first.startsWith('SocketException')) return; // no system bus on a bare test machine
      _problems.add('[$_where] $first');
      _say('E2E ✗ [$_where] $first\n${d.stack.toString().split('\n').where((l) => l.contains('package:acadivo')).take(5).join('\n')}');
    };
    addTearDown(() => FlutterError.onError = before);

    await app.main();
    await t.waitFor(find.byType(LoginScreen), seconds: 60);

    var opened = 0;
    var first = true;
    for (final role in _roles.keys.where((r) => _only.isEmpty || _only.split(',').contains(r))) {
      await _signIn(t, role);
      if (first) {
        // Language is a setting of the phone, kept across sign-outs.
        await _tab(t, more: true);
        if (_lang == 'ur') {
          await t.tapOn(find.text('اردو'));
          expect(Directionality.of(t.element(find.byType(HomeShell))), TextDirection.rtl);
        }
        first = false;
      }
      if (role == 'teacher') {
        await _markAttendance(t);
        await _notificationArrives(t);
      }
      if (role == 'parent') {
        // The driver starts first (from another phone); the parent then follows the van.
        final driver = await _apiAs(_roles['driver']!);
        final trip = await driver.post<Map<String, dynamic>>('/transport/driver/trips', data: {'type': 'PICKUP'});
        final id = ((trip.data!['data'] as Map)['trip'] as Map? ?? trip.data!['data'] as Map)['id'];
        await driver.post<dynamic>('/transport/driver/trips/$id/location', data: {'lat': 31.5204, 'lng': 74.3587});
        await _parentSeesVan(t);
        await driver.post<dynamic>('/transport/driver/trips/$id/end');
      }
      final n = await _walkFeatures(t, role);
      _say('E2E ✓ $role: $n features opened');
      expect(n, greaterThan(0), reason: '$role has features');
      opened += n;
      if (role == 'driver') await _driverTrip(t);
      _where = '$role: sign-out';
      await _signOut(t);
    }
    _say('E2E ✓ all roles: $opened features opened, ${_problems.length} problems');
    FlutterError.onError = before;
    expect(_problems, isEmpty, reason: _problems.join('\n'));
  }, timeout: const Timeout(Duration(minutes: 25)));
}
