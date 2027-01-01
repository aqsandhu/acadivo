// Shared tools of the feature tests (integration_test/features_*_test.dart): the real app, a real
// API with the demo data, every action done by taps and typing, the outcome checked on the server
// or as the other person.
//
//   flutter test integration_test/features_teacher_test.dart -d <device> \
//     --dart-define=API_BASE_URL=http://10.0.2.2:5000/api/v1 [--dart-define=E2E_LANG=ur] [--dart-define=E2E_WIDTH=360]
//
// On a machine without a phone: `-d flutter-tester --dart-define=E2E_DEVICE=false`; add
// `--dart-define=E2E_KEYBOARD=true` for a real phone's room: 411×731, status and gesture bars, and a
// keyboard that covers the lower 300 while a text box has the focus (as the Android emulator does).
// They change data: use a throw-away database with `npm run db:seed`.
import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/common/widgets.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/main.dart' as app;
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:integration_test/integration_test.dart';

const lang = String.fromEnvironment('E2E_LANG', defaultValue: 'en');
const password = String.fromEnvironment('E2E_PASSWORD', defaultValue: 'Acadivo@123');

/// `false` where the phone's own services (GPS, notification tray, file picker) do not exist.
const onDevice = bool.fromEnvironment('E2E_DEVICE', defaultValue: true);

/// Width of the screen in logical pixels on a machine without a phone (360 = a small phone).
const _width = int.fromEnvironment('E2E_WIDTH', defaultValue: withKeyboard ? 411 : 392);

/// Without a phone: act as if a keyboard slides up whenever a text box has the focus.
const withKeyboard = bool.fromEnvironment('E2E_KEYBOARD');
const _keyboardHeight = 300.0;

/// How the screen is named in the result rows.
const _screen = onDevice ? 'device' : '$_width${withKeyboard ? '-keyboard' : ''}';

/// Only the steps whose name contains one of these (comma separated); empty = all.
const _onlySteps = String.fromEnvironment('E2E_ONLY');

/// Where the result rows go on a machine without a phone (one JSON object per line).
const _resultsDir = String.fromEnvironment('E2E_RESULTS', defaultValue: 'build/e2e-results');

const ids = {
  'super': 'SA-0001',
  'principal': 'PRN-LHR001-0001',
  'admin': 'ADM-LHR001-0001',
  'teacher': 'TCH-LHR001-0001',
  'teacher2': 'TCH-LHR001-0002',
  'student': 'STD-LHR001-0001',
  'student2': 'STD-LHR001-0002',
  'parent': 'PRT-LHR001-0001',
  'parent2': 'PRT-LHR001-0002',
  'driver': 'DRV-LHR001-0001',
  'alumni': 'ALM-LHR001-0031',
};

/// The app's own translation of [en] in the language under test.
String tr(String en, [Map<String, Object?>? args]) => translate(lang, en, args);

/// A stamp that makes every name typed by a run unique ("E2E 4821 …").
final stamp = '${DateTime.now().millisecondsSinceEpoch % 100000}';

/// The same stamp in letters only, for people's names (the server takes no digits in a name).
final tag = String.fromCharCodes(stamp.codeUnits.map((c) => 'abcdefghij'.codeUnitAt(c - 48)));

/// Also straight to the phone's log (tag `flutter`): the test framework keeps ordinary prints until the end.
void say(String line) {
  Zone.root.print(line);
  if (onDevice) {
    debugPrint(line);
  } else {
    // `flutter test` shows a test's lines only when it ends: the progress file can be followed meanwhile.
    try {
      File('$_resultsDir/progress.log').writeAsStringSync('$line\n', mode: FileMode.append);
    } catch (_) {}
  }
}

String _where = 'start';
String _file = 'e2e';
final _failed = <String>[];
final _rows = <Map<String, String>>[];
final _renderProblems = <String>[];

/// Signed-in API clients, one per ID: for checking on the server what the app did.
final _clients = <String, Dio>{};

Future<Dio> apiAs(String id, {String? pass}) async {
  final known = _clients[id];
  if (known != null && pass == null) return known;
  final dio = Dio(BaseOptions(baseUrl: ApiConstants.baseUrl, validateStatus: (_) => true));
  final r = await dio.post<dynamic>(ApiConstants.login, data: {'uniqueId': id, 'password': pass ?? password});
  if (r.statusCode != 200) throw StateError('API sign-in as $id failed: ${r.statusCode} ${r.data}');
  final token = (((r.data as Map)['data'] as Map)['tokens'] as Map)['accessToken'];
  dio.options.headers['authorization'] = 'Bearer $token';
  if (pass == null) _clients[id] = dio;
  return dio;
}

/// How the server answers a sign-in with [id] and [pass]: 'OK', or its error code
/// ('PASSWORD_SETUP_REQUIRED' = the password is right but temporary, 'INVALID_CREDENTIALS', …).
Future<String> signInAnswer(String id, String pass) async {
  final dio = Dio(BaseOptions(baseUrl: ApiConstants.baseUrl, validateStatus: (_) => true));
  final r = await dio.post<dynamic>(ApiConstants.login, data: {'uniqueId': id, 'password': pass});
  if (r.statusCode == 200) return jsonEncode(r.data).contains('"requires2FA":true') ? 'SECURITY_CODE_NEEDED' : 'OK';
  final d = r.data;
  return d is Map && d['error'] is Map ? '${(d['error'] as Map)['code']}' : '${r.statusCode}';
}

/// `data` of an API answer (a list or a map), whatever wraps it.
dynamic body(Response<dynamic> r) {
  final d = r.data;
  if (d is Map && d.containsKey('data')) return d['data'];
  return d;
}

/// The rows of a list answer: `data` itself or the first list inside it.
List<Map<String, dynamic>> rowsOf(Response<dynamic> r) {
  dynamic d = body(r);
  if (d is Map) {
    for (final k in ['items', 'rows', 'results', 'data', ...d.keys]) {
      if (d[k] is List) {
        d = d[k];
        break;
      }
    }
  }
  if (d is! List) return const [];
  return [for (final e in d) if (e is Map) Map<String, dynamic>.from(e)];
}

/// GET [path] as [id]; the rows of the answer.
Future<List<Map<String, dynamic>>> serverRows(String id, String path, {Map<String, dynamic>? query}) async => rowsOf(await _get(id, path, query));

Future<dynamic> serverGet(String id, String path, {Map<String, dynamic>? query}) async => body(await _get(id, path, query));

/// GET as [id]; signs the checking client in again once when its session was ended meanwhile
/// (a password change or sign-out everywhere done in the app).
Future<Response<dynamic>> _get(String id, String path, Map<String, dynamic>? query) async {
  var r = await (await apiAs(id)).get<dynamic>(path, queryParameters: query);
  if (r.statusCode == 401) {
    _clients.remove(id);
    r = await (await apiAs(id)).get<dynamic>(path, queryParameters: query);
  }
  if (r.statusCode != 200) throw StateError('GET $path as $id: ${r.statusCode} ${r.data}');
  return r;
}

/// [s] without the invisible marks the app puts around IDs and numbers inside Urdu text.
String clean(String s) => s.replaceAll(RegExp('[\u2060\u2066-\u2069\u200e\u200f\u202a-\u202e]'), '');

/// A piece of shown text that says exactly [text] (never a text box that holds the same words).
Finder label(String text) => find.byWidgetPredicate((w) => (w is Text && (w.data == text || w.textSpan?.toPlainText() == text)) || (w is SelectableText && w.data == text));

/// true when any value anywhere inside [json] contains [needle].
bool jsonHas(Object? json, String needle) => jsonEncode(json).contains(needle);

extension E2ETester on WidgetTester {
  /// Real time passes while frames are drawn (the app has endless animations, so no pumpAndSettle).
  Future<void> wait(int ms) async {
    final until = DateTime.now().add(Duration(milliseconds: ms));
    while (DateTime.now().isBefore(until)) {
      await pump(const Duration(milliseconds: 50));
    }
  }

  Future<bool> until(bool Function() ready, {int seconds = 20}) async {
    final end = DateTime.now().add(Duration(seconds: seconds));
    while (DateTime.now().isBefore(end)) {
      await pump(const Duration(milliseconds: 100));
      if (ready()) return true;
    }
    return ready();
  }

  /// Every text now on screen (for failure messages and the screen inventory).
  List<String> texts() {
    final out = <String>[];
    for (final e in find.byType(RichText).evaluate()) {
      final s = (e.widget as RichText).text.toPlainText().trim();
      if (s.isNotEmpty && s.runes.any((r) => r < 0xE000 || (r > 0xF8FF && r < 0xF0000))) out.add(s.replaceAll('\n', ' ⏎ '));
    }
    for (final e in find.byType(EditableText).evaluate()) {
      final s = (e.widget as EditableText).controller.text.trim();
      if (s.isNotEmpty) out.add('[typed: $s]');
    }
    return out;
  }

  bool sees(String text) => find.textContaining(text, findRichText: true).evaluate().isNotEmpty;

  Future<void> waitFor(Finder f, {int seconds = 20, String? why}) async {
    if (!await until(() => f.evaluate().isNotEmpty, seconds: seconds)) {
      fail('[$_where] not on screen after ${seconds}s: ${why ?? f.describeMatch(Plurality.many)}\nOn screen: ${texts().take(40).join(' | ')}');
    }
  }

  Future<void> waitText(String text, {int seconds = 20}) => waitFor(find.textContaining(text, findRichText: true), seconds: seconds, why: '"$text"');

  /// Loaded = no spinner or skeleton any more.
  Future<void> loaded({int seconds = 15}) async {
    await wait(400);
    await until(() => find.byType(SkeletonList).evaluate().isEmpty && find.byType(CircularProgressIndicator).evaluate().isEmpty, seconds: seconds);
    await wait(250);
  }

  /// Scrolls the list [f] is in until it shows. Never moves a row of tabs or pages sideways (a
  /// button in a bottom bar has the page view as its nearest scrolling parent).
  Future<void> show(Finder f) async {
    final e = f.evaluate();
    if (e.isEmpty) return;
    final list = Scrollable.maybeOf(e.first);
    if (list == null || axisDirectionToAxis(list.axisDirection) != Axis.vertical) return;
    await ensureVisible(f);
  }

  double get _keyboard => view.viewInsets.bottom / view.devicePixelRatio;

  /// Waits until the keyboard has come ([up]) or gone and the screen has settled around it. While it
  /// slides up, the box being typed in is behind it for a moment, before the list scrolls it back.
  Future<void> keyboard({required bool up}) async {
    if (!onDevice && !withKeyboard) return;
    await until(() => _keyboard > 0 == up, seconds: up ? 2 : 4);
    var last = -1.0;
    for (var i = 0; i < 20 && last != _keyboard; i++) {
      last = _keyboard;
      await wait(200);
    }
  }

  /// Not there after a moment and nothing is loading: it may be further down a long list, or further up.
  Future<void> look(Finder f) async {
    if (!await until(() => f.evaluate().isNotEmpty, seconds: 3) && find.byType(CircularProgressIndicator).evaluate().isEmpty) {
      final lists = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).hitTestable();
      for (var i = 0; i < 25 && f.evaluate().isEmpty && lists.evaluate().isNotEmpty; i++) {
        await drag(lists.last, const Offset(0, -260), warnIfMissed: false);
        await wait(120);
      }
      // …or further up.
      for (var i = 0; i < 40 && f.evaluate().isEmpty && lists.evaluate().isNotEmpty; i++) {
        await drag(lists.last, const Offset(0, 260), warnIfMissed: false);
        await wait(120);
      }
    }
  }

  /// Brings [f] on screen (scrolling the list it is in) and taps it like a finger.
  Future<void> tapOn(Finder f, {int seconds = 20, int after = 500}) async {
    await look(f);
    await waitFor(f, seconds: seconds);
    final target = f.hitTestable().evaluate().isNotEmpty ? f.hitTestable().first : f.first;
    await show(target);
    await wait(250);
    // A message that slid up lies over the bottom of a small screen for a few seconds.
    if (f.hitTestable().evaluate().isEmpty && find.byType(SnackBar).evaluate().isNotEmpty) await toastGone();
    await tap(f.hitTestable().evaluate().isNotEmpty ? f.hitTestable().first : f.first, warnIfMissed: false);
    await wait(after);
  }

  Future<void> tapKey(String key, {int seconds = 20, int after = 500}) => tapOn(find.byKey(Key(key)), seconds: seconds, after: after);

  /// Taps the widget showing exactly [text] (already in the language under test).
  Future<void> tapText(String text, {int seconds = 20, int after = 500}) => tapOn(label(text), seconds: seconds, after: after);

  /// What the Text / SelectableText with [key] says, without the invisible direction marks.
  String textOf(String key) {
    if (find.byKey(Key(key)).evaluate().isEmpty) return '';
    var w = widget(find.byKey(Key(key)).first);
    if (w is! Text && w is! SelectableText) {
      // The key sits on the app's own widget (an amount, a card): the first text inside it.
      final inside = find.descendant(of: find.byKey(Key(key)).first, matching: find.byWidgetPredicate((x) => x is Text || x is SelectableText));
      if (inside.evaluate().isEmpty) return '';
      w = widget(inside.first);
    }
    final s = w is Text ? (w.data ?? w.textSpan?.toPlainText() ?? '') : w is SelectableText ? (w.data ?? '') : '';
    return clean(s);
  }

  /// Types [text] into the field [f] (a TextField / TextFormField or something around one).
  Future<void> type(Finder f, String text) async {
    await look(f);
    await waitFor(f);
    await show(f.first);
    await wait(150);
    Finder box() {
      final inner = find.descendant(of: f.first, matching: find.byType(EditableText), matchRoot: true);
      return inner.evaluate().isEmpty ? f.first : inner.first;
    }

    for (var attempt = 0; attempt < 3; attempt++) {
      // A finger first: after a dialog closed, the keyboard may still belong to another field.
      if (attempt > 0) {
        await tap(box(), warnIfMissed: false);
        await wait(300);
      }
      await enterText(box(), text);
      await wait(250);
      await keyboard(up: true);
      await until(() => f.evaluate().isNotEmpty, seconds: 3);
      if (f.evaluate().isEmpty) return; // the sixth digit of a code sends it: the page has gone on
      final w = box().evaluate().first.widget;
      if (w is! EditableText || w.controller.text == text) return;
    }
    fail('[$_where] could not type "$text"');
  }

  Future<void> typeKey(String key, String text) => type(find.byKey(Key(key)), text);

  /// The text field whose label (or hint) is [label].
  Finder field(String label) => find.byWidgetPredicate((w) => w is TextField && (w.decoration?.labelText == label || w.decoration?.hintText == label));

  Future<void> hideKeyboard() async {
    FocusManager.instance.primaryFocus?.unfocus();
    await wait(250);
    await keyboard(up: false);
  }

  /// Drags the last list on screen until [f] exists.
  Future<void> scrollTo(Finder f, {Finder? within, double by = -280}) async {
    final lists = within ?? find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).hitTestable();
    for (var i = 0; i < 50 && f.evaluate().isEmpty; i++) {
      if (lists.evaluate().isEmpty) {
        await wait(120); // the page is still sliding in
        continue;
      }
      await drag(lists.last, Offset(0, by), warnIfMissed: false);
      await wait(120);
    }
    await waitFor(f, seconds: 5);
    await show(f.first);
    await wait(200);
  }

  NavigatorState get _nav => state<NavigatorState>(find.byType(Navigator).first);

  /// The phone's Back.
  Future<void> back() async {
    await hideKeyboard();
    final b = find.byType(BackButton).hitTestable();
    if (b.evaluate().isNotEmpty) {
      await tap(b.first, warnIfMissed: false);
    } else if (_nav.canPop()) {
      _nav.pop();
    }
    await wait(500);
  }

  /// Back to the home screen from any depth (sheets and dialogs too).
  Future<void> home() async {
    await hideKeyboard();
    for (var i = 0; i < 8 && _nav.canPop(); i++) {
      _nav.pop();
      await wait(450);
    }
  }

  /// The message that slid up from the bottom (toast), or '' when none came.
  Future<String> toast({int seconds = 8}) async {
    final f = find.descendant(of: find.byType(SnackBar), matching: find.byType(Text));
    await until(() => f.evaluate().isNotEmpty, seconds: seconds);
    return f.evaluate().isEmpty ? '' : widget<Text>(f.first).data ?? '';
  }

  /// Waits until the last message has gone, so that the next one is the one read (an error stays longer).
  Future<void> toastGone() async {
    await until(() => find.byType(SnackBar).evaluate().isEmpty, seconds: 15);
    await wait(300);
  }

  /// "Yes" on the confirm dialog.
  Future<void> confirmYes() async {
    await waitFor(find.byType(AlertDialog));
    await tapOn(find.descendant(of: find.byType(AlertDialog), matching: find.byWidgetPredicate((w) => w is FilledButton)));
  }

  Future<void> confirmNo() async {
    await waitFor(find.byType(AlertDialog));
    await tapOn(find.descendant(of: find.byType(AlertDialog), matching: find.byWidgetPredicate((w) => w is TextButton)));
  }
}

// ── The shell ──────────────────────────────────────────────────────────────

/// Home is the first cell and More the last. Messages and Alerts have a cell of their own for some
/// roles; for the others (their bar holds the everyday jobs) they are the first rows of More.
Future<void> tab(WidgetTester t, String which) async {
  final d = find.byType(NavigationDestination);
  await t.waitFor(d);
  final n = d.evaluate().length;
  Future<void> cell(int i) async {
    await t.tap(d.at(i), warnIfMissed: false);
    await t.wait(600);
  }

  if (which == 'home') return cell(0);
  if (which == 'more') return cell(n - 1);
  final word = tr(which == 'messages' ? 'Messages' : 'Alerts');
  final cells = t.widgetList<NavigationDestination>(d).toList();
  final i = cells.indexWhere((c) => c.label == word);
  if (i >= 0) return cell(i);
  await cell(n - 1);
  final row = find.byKey(Key(which == 'messages' ? 'more-messages' : 'more-notifications'));
  final list = find.descendant(of: find.byType(IndexedStack), matching: find.byType(Scrollable)).hitTestable();
  for (var k = 0; k < 4 && row.evaluate().isEmpty; k++) {
    await t.drag(list.last, const Offset(0, 2500), warnIfMissed: false);
    await t.wait(80);
  }
  await t.waitFor(row, seconds: 5, why: 'the row "$word" on top of More');
  await t.show(row);
  await t.tap(row, warnIfMissed: false);
  await t.wait(600);
  await t.loaded();
}

/// Opens a feature from the "All features" list of the More tab by its id (`more-feature-<id>`).
Future<void> openFeature(WidgetTester t, String id) async {
  await t.home();
  await tab(t, 'more');
  final row = find.byKey(Key('more-feature-$id'));
  final list = find.descendant(of: find.byType(IndexedStack), matching: find.byType(Scrollable)).hitTestable();
  // From the top: the list may have been left anywhere.
  for (var i = 0; i < 4 && row.evaluate().isEmpty; i++) {
    await t.drag(list.last, const Offset(0, 2500), warnIfMissed: false);
    await t.wait(80);
  }
  for (var i = 0; i < 60 && row.evaluate().isEmpty; i++) {
    await t.drag(list.last, const Offset(0, -300), warnIfMissed: false);
    await t.wait(100);
  }
  await t.waitFor(row, seconds: 5, why: 'the feature "$id" in the More list');
  await t.show(row);
  await t.wait(200);
  await t.tap(row, warnIfMissed: false);
  await t.loaded();
}

bool _hooked = false;

/// Starts the app (once per test) and leaves it on the sign-in screen in the language under test.
Future<void> start(WidgetTester t, {String file = 'e2e'}) async {
  _file = file;
  _where = 'start';
  if (!_hooked) {
    _hooked = true;
    final before = FlutterError.onError;
    FlutterError.onError = (d) {
      final first = d.exceptionAsString().split('\n').first;
      if (d.library == 'Flutter test framework' || d.exception is TestFailure) return before?.call(d); // a failed check ends the test
      if (d.library == 'image resource service') return; // a picture that is not there has its own placeholder
      if (!onDevice && first.startsWith('SocketException')) return; // no system bus on a bare test machine
      _renderProblems.add('[$_where] $first');
      // Where it is drawn: "The relevant error-causing widget was: Column Column:file:///…/x.dart:12:3".
      final where = d.toString().split('\n').where((l) => l.contains('.dart:') && (l.contains('package:acadivo') || l.contains('/lib/'))).take(4).join(' ; ');
      say('E2E ✗ [$_where] $first\nE2E   at $where\n${d.stack.toString().split('\n').where((l) => l.contains('package:acadivo')).take(5).join('\n')}');
    };
    addTearDown(() {
      FlutterError.onError = before;
      _hooked = false;
    });
  }
  if (!onDevice && withKeyboard) {
    _phoneWithKeyboard(t);
  } else if (!onDevice) {
    await t.binding.setSurfaceSize(Size(_width.toDouble(), 800));
    addTearDown(() => t.binding.setSurfaceSize(null));
  }
  if (!onDevice) Directory(_resultsDir).createSync(recursive: true);
  await app.main();
  await t.until(() => find.byType(LoginScreen).evaluate().isNotEmpty || find.byType(HomeShell).evaluate().isNotEmpty, seconds: 60);
  if (find.byType(HomeShell).evaluate().isNotEmpty) await signOut(t); // a phone keeps the last sign-in
  await t.waitFor(find.byType(LoginScreen), seconds: 30);
  await useLanguage(t, lang);
}

/// The room of a real phone: the bars of the system, and the keyboard. It moves in two jumps,
/// sooner or later after the focus enters a text box (a slow phone draws few frames of the slide);
/// it goes when the focus leaves, e.g. into a dialog, and comes back after it.
void _phoneWithKeyboard(WidgetTester t) {
  const dpr = 2.625;
  const top = 24.0, bottom = 24.0;
  t.view
    ..devicePixelRatio = dpr
    ..physicalSize = const Size(_width * dpr, 731 * dpr)
    ..viewPadding = const FakeViewPadding(top: top * dpr, bottom: bottom * dpr)
    ..padding = const FakeViewPadding(top: top * dpr, bottom: bottom * dpr);
  var height = 0.0, moves = 0;
  Timer? slide;
  void focusMoved() {
    final box = FocusManager.instance.primaryFocus?.context?.findAncestorStateOfType<EditableTextState>();
    final goal = box != null && !box.widget.readOnly ? _keyboardHeight : 0.0;
    slide?.cancel();
    if (goal == height) return;
    var late = const [5, 10, 4, 18, 6, 12][moves++ % 6]; // × 40 ms
    slide = Timer.periodic(const Duration(milliseconds: 40), (timer) {
      if (late-- > 0) return;
      height = goal > height ? height + 150 : height - 150;
      t.view
        ..viewInsets = FakeViewPadding(bottom: height * dpr)
        ..padding = FakeViewPadding(top: top * dpr, bottom: (height > bottom ? 0 : bottom - height) * dpr);
      if (height == goal) timer.cancel();
    });
  }

  FocusManager.instance.addListener(focusMoved);
  addTearDown(() {
    FocusManager.instance.removeListener(focusMoved);
    slide?.cancel();
    t.view.reset();
  });
}

/// On the sign-in screen: taps the language switch when the other language is on.
Future<void> useLanguage(WidgetTester t, String code) async {
  bool urduNow() => Directionality.of(t.element(find.byType(LoginScreen))) == TextDirection.rtl;
  if (urduNow() != (code == 'ur')) {
    await t.tapOn(find.descendant(of: find.byType(LanguageToggle), matching: find.text(code == 'ur' ? 'اردو' : 'English')));
    await t.wait(500);
  }
  expect(urduNow(), code == 'ur', reason: 'the language switch on the sign-in screen');
}

Future<void> signIn(WidgetTester t, String role, {String? pass, bool expectHome = true}) async {
  final id = ids[role] ?? role;
  _where = '$role: sign-in';
  await t.waitFor(find.byType(LoginScreen));
  await t.typeKey('login-id', id);
  await t.typeKey('login-password', pass ?? password);
  await t.hideKeyboard();
  await t.tapKey('login-submit');
  if (!expectHome) return;
  await t.waitFor(find.byType(HomeShell), seconds: 40);
  await t.wait(1200);
}

/// First sign-in with the temporary password that was handed over: the app asks for an own
/// password, saves it and returns to the sign-in screen; then signs in with the new one.
Future<void> firstSignIn(WidgetTester t, String id, String temporary, String own) async {
  await signIn(t, id, pass: temporary, expectHome: false);
  await t.waitFor(find.byKey(const Key('otp-temp-password-notice')), seconds: 30);
  await t.typeKey('otp-password', own);
  await t.type(t.field(tr('Type the password again')), own);
  await t.hideKeyboard();
  await t.tapKey('otp-save', after: 1000);
  // The app signs in with the new password itself, or goes back to the sign-in screen.
  await t.until(() => find.byType(HomeShell).evaluate().isNotEmpty || find.byType(LoginScreen).evaluate().isNotEmpty, seconds: 30);
  if (find.byType(HomeShell).evaluate().isEmpty) await signIn(t, id, pass: own);
  await t.waitFor(find.byType(HomeShell), seconds: 30);
  await t.wait(1000);
}

Future<void> signOut(WidgetTester t) async {
  _where = 'sign-out';
  await t.home();
  await tab(t, 'more');
  await t.scrollTo(find.byKey(const Key('sign-out')), within: find.descendant(of: find.byType(IndexedStack), matching: find.byType(Scrollable)).hitTestable());
  await t.tap(find.byKey(const Key('sign-out')), warnIfMissed: false);
  await t.confirmYes();
  await t.waitFor(find.byType(LoginScreen));
  await t.wait(400);
}

// ── Steps and their result rows ────────────────────────────────────────────

/// One feature, operated: [what] says what is done and checked. A failure is written down, the app
/// goes back to the home screen and the next step still runs; [finish] fails the test at the end.
Future<void> step(WidgetTester t, String role, String feature, String what, Future<void> Function() run, {bool needsDevice = false, String? skip}) async {
  final name = '$role: $feature';
  if (_onlySteps.isNotEmpty && !_onlySteps.split(',').any(name.contains)) return;
  _where = name;
  if (needsDevice && !onDevice) {
    _row(role, feature, what, 'SKIPPED', 'needs a real phone (GPS, notification tray or file picker)');
    return;
  }
  if (skip != null) {
    _row(role, feature, what, 'SKIPPED', skip);
    return;
  }
  say('E2E ▶ $name');
  final problemsBefore = _renderProblems.length;
  try {
    await run();
    final drawn = _renderProblems.sublist(problemsBefore);
    if (drawn.isNotEmpty) {
      _failed.add('$name: drawing error: ${drawn.first}');
      _row(role, feature, what, 'FAULT', 'worked, but a drawing error: ${drawn.join('; ')}');
    } else {
      _row(role, feature, what, 'OK', '');
    }
  } catch (e, st) {
    final msg = '$e'.split('\n').where((l) => l.trim().isNotEmpty).take(4).join(' / ');
    _failed.add('$name: $msg');
    say('E2E ✗ $name: $msg');
    if (e is! TestFailure) say('E2E   at ${'$st'.split('\n').where((l) => l.contains('integration_test/')).take(4).join(' ; ')}');
    _row(role, feature, what, 'FAULT', msg);
    // Whatever is open (sheet, dialog, form) is closed; a role signed out by mistake stays so.
    try {
      await t.wait(300);
      if (find.byType(HomeShell).evaluate().isNotEmpty) await t.home();
    } catch (_) {}
  }
}

/// Writes down something seen during a step that is not a failure of the step itself.
void note(String text) => say('E2E   · [$_where] $text');

void _row(String role, String feature, String what, String result, String detail) {
  final row = {'file': _file, 'lang': lang, 'width': _screen, 'role': role, 'feature': feature, 'what': what, 'result': result, 'detail': detail};
  _rows.add(row);
  say('E2E ROW ${jsonEncode(row)}');
}

/// End of a test: the rows go to a file (machine without a phone) and any failed step fails the test.
void finish() {
  if (!onDevice) {
    try {
      final f = File('$_resultsDir/$_file.$lang.$_screen.jsonl');
      f.parent.createSync(recursive: true);
      f.writeAsStringSync(_rows.map(jsonEncode).join('\n') + (_rows.isEmpty ? '' : '\n'), mode: FileMode.append);
    } catch (_) {}
  }
  final ok = _rows.where((r) => r['result'] == 'OK').length;
  say('E2E ✓ $_file: ${_rows.length} steps, $ok OK, ${_failed.length} failed');
  final failed = List<String>.from(_failed);
  _rows.clear();
  _failed.clear();
  _renderProblems.clear();
  expect(failed, isEmpty, reason: failed.join('\n'));
}

/// The usual frame of a feature test file.
void e2eSetup() {
  final binding = IntegrationTestWidgetsFlutterBinding.ensureInitialized();
  binding.framePolicy = LiveTestWidgetsFlutterBindingFramePolicy.fullyLive;
}

/// A test that starts the app, signs in as [role], runs [run] (made of [step]s) and signs out.
void roleTest(String file, String title, String role, Future<void> Function(WidgetTester t) run, {int minutes = 12}) {
  testWidgets(title, (t) async {
    await start(t, file: file);
    await signIn(t, role);
    try {
      await run(t);
      _where = '$role: sign-out';
      if (find.byType(HomeShell).evaluate().isNotEmpty) await signOut(t);
    } finally {
      finish();
    }
  }, timeout: Timeout(Duration(minutes: onDevice ? minutes * 2 : minutes))); // an emulator draws slowly
}

/// What the app last put on the clipboard. A machine without a phone has none, and a real Android
/// does not let the test read it back: the two clipboard calls are answered here, the phone gets
/// every other one (vibration, system bars…).
String? lastCopied;
void fakeClipboard(WidgetTester t) {
  final messenger = t.binding.defaultBinaryMessenger;
  const channel = SystemChannels.platform;
  lastCopied = null;
  messenger.setMockMessageHandler(channel.name, (message) async {
    final call = channel.codec.decodeMethodCall(message);
    switch (call.method) {
      case 'Clipboard.setData':
        lastCopied = (call.arguments as Map)['text'] as String?;
        return channel.codec.encodeSuccessEnvelope(null);
      case 'Clipboard.getData':
        return channel.codec.encodeSuccessEnvelope({'text': lastCopied});
      case 'Clipboard.hasStrings':
        return channel.codec.encodeSuccessEnvelope({'value': (lastCopied ?? '').isNotEmpty});
      default:
        return onDevice ? messenger.delegate.send(channel.name, message) : channel.codec.encodeSuccessEnvelope(null);
    }
  });
  addTearDown(() => messenger.setMockMessageHandler(channel.name, null));
}

// ── Forms (features/common/form_page.dart) ─────────────────────────────────

/// A form's text box by its English label (required or optional).
Finder formField(String enLabel) {
  final a = tr(enLabel);
  final optional = '$a (${tr('optional')})';
  return find.byWidgetPredicate((w) => w is TextField && (w.decoration?.labelText == a || w.decoration?.labelText == optional));
}

Future<void> fill(WidgetTester t, String enLabel, String value) => t.type(formField(enLabel), value);

/// Picks [value] of the choice field [key]: a chip, or the sheet with search for long lists.
Future<void> choose(WidgetTester t, String key, String value) async {
  final chip = find.byKey(Key('field-$key-$value'));
  final sheetField = find.byKey(Key('field-$key'));
  await t.until(() => chip.evaluate().isNotEmpty || sheetField.evaluate().isNotEmpty, seconds: 15);
  if (chip.evaluate().isNotEmpty) return t.tapOn(chip, after: 300);
  await t.tapOn(sheetField);
  await pickFromSheet(t, value);
}

/// In the open choice sheet: scrolls to the row of [value] and taps it.
Future<void> pickFromSheet(WidgetTester t, String value) async {
  final row = find.byKey(Key('choice-$value'));
  await t.waitFor(find.byKey(const Key('choice-search')));
  final list = find.descendant(of: find.byType(BottomSheet), matching: find.byType(Scrollable));
  for (var i = 0; i < 40 && row.evaluate().isEmpty; i++) {
    await t.drag(list.last, const Offset(0, -300), warnIfMissed: false);
    await t.wait(100);
  }
  await t.tapOn(row);
}

/// The chip (choice or filter) that shows [enText] in the language under test.
Finder chipOf(String enText) => find.ancestor(of: label(tr(enText)), matching: find.byWidgetPredicate((w) => w is ChoiceChip || w is FilterChip || w is InputChip || w is ActionChip));

Future<void> tapChip(WidgetTester t, String enText) async {
  await t.waitFor(chipOf(enText));
  await swipeTo(t, chipOf(enText).first);
  await t.tapOn(chipOf(enText).first, after: 700);
}

/// A chip further along a row that is wider than the phone: swiped into view, as a finger does.
Future<void> swipeTo(WidgetTester t, Finder f) async {
  await t.waitFor(f);
  final row = Scrollable.maybeOf(f.evaluate().first);
  if (row == null || axisDirectionToAxis(row.axisDirection) != Axis.horizontal) return;
  await t.ensureVisible(f);
  await t.wait(300);
}

/// Taps the text [en] as the app shows it now.
Future<void> tapTr(WidgetTester t, String en, {int after = 500}) => t.tapText(tr(en), after: after);

Future<void> submitForm(WidgetTester t) async {
  await t.hideKeyboard();
  await t.tapKey('form-submit', after: 800);
}

Future<void> nextStep(WidgetTester t) async {
  await t.hideKeyboard();
  await t.tapKey('form-next', after: 600);
}

/// A piece of shown text that contains [part] (never a text box).
Finder labelHas(String part) => find.byWidgetPredicate((w) => (w is Text && ((w.data ?? w.textSpan?.toPlainText() ?? '').contains(part))) || (w is SelectableText && (w.data ?? '').contains(part)));

// ── Looking things up (IDs differ on every seeded database) ─────────────────

/// The server's own id of the person with sign-in ID [roleOrId] (a key of [ids] or an ID).
Future<String> idOf(String roleOrId) async => '${(await serverGet(ids[roleOrId] ?? roleOrId, ApiConstants.me) as Map)['id']}';

/// (classId, sectionId) of [className] / [section] among the classes of the teacher [role].
Future<(String, String)> classOf(String role, String className, String section) async {
  final rows = await serverRows(ids[role] ?? role, ApiConstants.teacherClasses);
  final c = rows.firstWhere((c) => c['className'] == className && c['sectionName'] == section);
  return ('${c['classId']}', '${c['sectionId']}');
}

/// Today as the API writes it (the school's day).
String today() => DateTime.now().toUtc().add(const Duration(hours: 5)).toIso8601String().substring(0, 10);

/// The list of rows inside an answer that is a map (first list found) or a list.
List<Map<String, dynamic>> rowsIn(dynamic d) {
  if (d is Map) {
    for (final k in ['students', 'items', 'rows', 'results', 'data', ...d.keys]) {
      if (d[k] is List) {
        d = d[k];
        break;
      }
    }
  }
  return d is List ? [for (final e in d) if (e is Map) Map<String, dynamic>.from(e)] : const [];
}

/// A class name ("Class 5 - A") / subject as the app writes it in the language under test.
String cls(String name) => displayClass(name, lang);
String subj(String name) => displaySubject(name, lang);

/// The scrolling list of the More tab.
Finder moreList() => find.descendant(of: find.byType(IndexedStack), matching: find.byType(Scrollable)).hitTestable();

/// Opens the calendar of the form's date field [enLabel] and chooses day [day] of next month.
Future<void> pickDate(WidgetTester t, String enLabel, {int day = 15}) async {
  final a = tr(enLabel);
  final field = find.byWidgetPredicate((w) => w is InputDecorator && (w.decoration.labelText == a || w.decoration.labelText == '$a (${tr('optional')})'));
  await t.tapOn(field.first);
  await pickDay(t, day: day);
}

/// In the open calendar: next month, [day], OK.
Future<void> pickDay(WidgetTester t, {int day = 15, bool nextMonth = true}) async {
  await t.waitFor(find.byType(DatePickerDialog));
  final words = MaterialLocalizations.of(t.element(find.byType(DatePickerDialog)));
  if (nextMonth) await t.tapOn(find.byTooltip(words.nextMonthTooltip), after: 600);
  await t.tapOn(find.descendant(of: find.byType(DatePickerDialog), matching: find.text(words.formatDecimal(day))).first, after: 300);
  await t.tapOn(find.descendant(of: find.byType(DatePickerDialog), matching: find.widgetWithText(TextButton, words.okButtonLabel)), after: 500);
}

/// The card (the app's own `AppCard`) around [inner].
Finder cardOf(Finder inner) => find.ancestor(of: inner, matching: find.byType(AppCard)).first;

/// The button (filled, outlined or text, with or without an icon) that shows [shown].
Finder btn(String shown) => find.ancestor(of: label(shown), matching: find.byWidgetPredicate((w) => w is ButtonStyleButton));

/// The scrolling list of the open tab (Home, More…).
Finder moreOrHome() => find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).hitTestable();

/// A test that starts the app on the sign-in screen and runs [run] (made of [step]s).
void plainTest(String file, String title, Future<void> Function(WidgetTester t) run, {int minutes = 12}) {
  testWidgets(title, (t) async {
    await start(t, file: file);
    try {
      await run(t);
      if (find.byType(HomeShell).evaluate().isNotEmpty) await signOut(t);
    } finally {
      finish();
    }
  }, timeout: Timeout(Duration(minutes: onDevice ? minutes * 2 : minutes))); // an emulator draws slowly
}

/// The file the test API writes its stand-in text messages to (`[SMS:mock] to +92…: text`); empty
/// where the test cannot read it (an emulator against an API in Docker).
const smsLog = String.fromEnvironment('E2E_SMS_LOG');

/// Why a step that needs a texted code is skipped, or null when the texts can be read.
String? get needsSms => smsLog.isEmpty ? 'needs the texted code: run with --dart-define=E2E_SMS_LOG=<the API log> (stand-in SMS)' : null;

/// The API's log as it is now: a file, or an address when the app under test runs on a phone.
Future<List<int>> _smsText() async {
  if (!smsLog.startsWith('http')) return File(smsLog).readAsBytes();
  final client = HttpClient();
  try {
    final r = await (await client.getUrl(Uri.parse(smsLog))).close();
    return r.fold<List<int>>(<int>[], (all, part) => all..addAll(part));
  } finally {
    client.close();
  }
}

/// The newest 6-digit code texted after [since] (to a number ending in [phoneEnd] when given).
Future<String> textedCode(WidgetTester t, {String phoneEnd = '', int seconds = 15}) async {
  final from = await smsMark();
  return textedCodeFrom(t, from - 4000 < 0 ? 0 : from - 4000, phoneEnd: phoneEnd, seconds: seconds);
}

Future<String> textedCodeFrom(WidgetTester t, int offset, {String phoneEnd = '', int seconds = 15}) async {
  final end = DateTime.now().add(Duration(seconds: seconds));
  while (DateTime.now().isBefore(end)) {
    final all = await _smsText();
    final text = utf8.decode(all.sublist(offset.clamp(0, all.length)), allowMalformed: true);
    final hits = RegExp(r'\[SMS:mock\] to (\+?\d+): Acadivo: (\d{6}) is your code').allMatches(text).where((m) => phoneEnd.isEmpty || m.group(1)!.endsWith(phoneEnd)).toList();
    if (hits.isNotEmpty) return hits.last.group(2)!;
    await t.wait(500);
  }
  fail('no texted code in $smsLog');
}

/// How long the stand-in SMS file is now (to read only what comes after).
Future<int> smsMark() async => smsLog.isEmpty ? 0 : (await _smsText()).length;

/// Why a step is not run by a machine at all.
const byHand = "needs a person with the phone in hand (the phone's own camera / file picker, or another app opens: browser, PDF viewer, dialer)";

/// Any button (filled, outlined or text, with or without an icon).
final Finder anyButton = find.byWidgetPredicate((w) => w is ButtonStyleButton);

/// The filled (main) button, e.g. "Save" in a dialog; the quiet text button, e.g. "Cancel".
final Finder filledButton = find.byWidgetPredicate((w) => w is FilledButton);
final Finder textButton = find.byWidgetPredicate((w) => w is TextButton);
