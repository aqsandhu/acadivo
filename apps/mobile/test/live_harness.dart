// Widget tests against a RUNNING Acadivo API: the app's real screens, repositories and actions,
// with real HTTP underneath.
//
// A widget test runs in fake time, where real sockets never answer. [LiveAdapter] therefore parks
// every request the app makes; [LiveApp.settle] pumps the screen and, whenever requests wait,
// sends them for real inside `tester.runAsync` and hands the true answers back to the app.
// The adapter keeps every call with its answer ([LiveAdapter.calls]) so a test can compare what
// is on screen with what the API said, and can break the line on purpose ([LiveAdapter.offline],
// [LiveAdapter.loseAnswers]).
import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/json.dart';
import 'package:acadivo/core/providers.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/core/settings.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart' show FakeRealtime, plainText;

/// One request the app made and what the server answered.
class LiveCall {
  LiveCall(this.method, this.path, this.query, this.body);
  final String method;
  final String path;
  final Map<String, dynamic> query;
  final Object? body;
  int? status;
  Object? answer;

  /// False when the line was cut before the request left the phone.
  bool sent = false;
  Json get data => asJson(asJson(answer)['data']);
  bool get ok => status != null && status! >= 200 && status! < 300;
  @override
  String toString() => '$method $path ${query.isEmpty ? '' : query} ${body ?? ''} → $status ${jsonEncode(answer)}';
}

class _Waiting {
  _Waiting(this.options, this.call);
  final RequestOptions options;
  final LiveCall call;
  final done = Completer<ResponseBody>();
}

class LiveAdapter implements HttpClientAdapter {
  final _waiting = <_Waiting>[];
  final calls = <LiveCall>[];

  /// No internet: nothing reaches the server.
  bool offline = false;

  /// The request reaches the server, but its answer is lost on the way back (writes only).
  bool loseAnswers = false;

  bool get hasWaiting => _waiting.isNotEmpty;

  Iterable<LiveCall> to(String method, String path) => calls.where((c) => c.method == method && c.path.endsWith(path));
  LiveCall last(String method, String path) => to(method, path).last;

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) {
    final call = LiveCall(options.method, options.uri.path, options.uri.queryParameters, options.data);
    calls.add(call);
    final w = _Waiting(options, call);
    _waiting.add(w);
    return w.done.future;
  }

  /// Sends what waits, for real. Call inside `tester.runAsync`.
  Future<void> flush() async {
    while (_waiting.isNotEmpty) {
      final w = _waiting.removeAt(0);
      final o = w.options;
      if (offline) {
        w.done.completeError(DioException.connectionError(requestOptions: o, reason: 'offline (test)'));
        continue;
      }
      final client = HttpClient();
      try {
        final req = await client.openUrl(o.method, o.uri);
        o.headers.forEach((k, v) {
          if (k.toLowerCase() != 'content-length' && v != null) req.headers.set(k, '$v');
        });
        if (o.data != null) {
          req.headers.contentType = ContentType.json;
          req.add(utf8.encode(jsonEncode(o.data)));
        }
        final res = await req.close();
        final bytes = Uint8List.fromList(await res.fold<List<int>>([], (a, b) => a..addAll(b)));
        w.call
          ..sent = true
          ..status = res.statusCode;
        final type = res.headers.contentType?.mimeType ?? '';
        if (type.contains('json')) {
          try {
            w.call.answer = jsonDecode(utf8.decode(bytes));
          } catch (_) {}
        }
        if (loseAnswers && o.method != 'GET') {
          w.done.completeError(DioException.connectionError(requestOptions: o, reason: 'answer lost (test)'));
        } else {
          w.done.complete(ResponseBody.fromBytes(bytes, res.statusCode, headers: {
            Headers.contentTypeHeader: [res.headers.value(Headers.contentTypeHeader) ?? 'application/octet-stream'],
          }));
        }
      } catch (e) {
        w.done.completeError(DioException.connectionError(requestOptions: o, reason: '$e'));
      } finally {
        client.close(force: true);
      }
    }
  }

  @override
  void close({bool force = false}) {}
}

/// The app, signed in as one account, on the live API.
class LiveApp {
  LiveApp(this.base, this.tester) {
    api = ApiClient(tokens: tokens, dio: Dio(BaseOptions(baseUrl: base))..httpClientAdapter = adapter);
  }
  final String base;
  final WidgetTester tester;
  final adapter = LiveAdapter();
  final tokens = MemoryTokenStore();
  final store = MemoryStore();
  late final ApiClient api;
  late ProviderContainer container;

  /// Pumps until the screen is quiet and no request waits.
  Future<void> settle({int rounds = 60}) async {
    var idle = 0;
    for (var i = 0; i < rounds && idle < 3; i++) {
      await tester.pump(const Duration(milliseconds: 150));
      if (adapter.hasWaiting) {
        await tester.runAsync(adapter.flush);
        idle = 0;
      } else {
        idle++;
      }
    }
    await tester.pump(const Duration(milliseconds: 450));
  }

  /// Shows [screen] signed in as [id] (the sign-in itself is the app's own, live).
  Future<void> open(Widget screen, {required String id, required String password, Locale locale = const Locale('en')}) async {
    // Tall, so a lazy list builds the whole form (the test font is wider than the real ones).
    tester.view.physicalSize = const Size(390, 2000) * 2;
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    await tester.pumpWidget(ProviderScope(
      key: UniqueKey(), // a second app in one test starts fresh
      overrides: [
        kvStoreProvider.overrideWithValue(store),
        tokenStoreProvider.overrideWithValue(tokens),
        apiProvider.overrideWithValue(api),
        onlineProvider.overrideWith((ref) => OnlineNotifier(listen: false)..set(true)),
        realtimeProvider.overrideWith((ref) => FakeRealtime()),
        settingsProvider.overrideWith((ref) => SettingsController(store)..setLocale(locale)),
      ],
      child: MaterialApp(
        debugShowCheckedModeBanner: false,
        theme: AppTheme.light(locale),
        locale: locale,
        supportedLocales: const [Locale('en'), Locale('ur')],
        localizationsDelegates: const [GlobalMaterialLocalizations.delegate, GlobalWidgetsLocalizations.delegate, GlobalCupertinoLocalizations.delegate],
        home: _Gate(id: id, password: password, onContainer: (c) => container = c, child: screen),
      ),
    ));
    await settle();
    expect(container.read(authProvider).isSignedIn, isTrue, reason: 'sign-in of $id: ${adapter.calls.lastOrNull}');
  }

  /// Ends a test: lets toasts and timers run out.
  Future<void> finish() async {
    await settle(rounds: 12);
    await tester.pump(const Duration(seconds: 6));
    await tester.pump(const Duration(seconds: 1));
  }

  Future<void> tap(Finder f, {bool settleAfter = true}) async {
    expect(f, findsWidgets, reason: 'nothing to tap: $f');
    await tester.ensureVisible(f.first);
    await tester.pump(const Duration(milliseconds: 50));
    await tester.tap(f.first, warnIfMissed: false);
    if (settleAfter) await settle();
  }

  Future<void> type(Finder f, String text) async {
    expect(f, findsWidgets, reason: 'nothing to type in: $f');
    await tester.ensureVisible(f.first);
    final field = find.descendant(of: f.first, matching: find.byType(EditableText));
    await tester.enterText(field.evaluate().isEmpty ? f.first : field.first, text);
    await settle(rounds: 12);
  }

  /// Every text on screen now, without the invisible direction marks.
  List<String> get texts => [
        for (final e in find.byType(Text).evaluate())
          plainText((e.widget as Text).data ?? (e.widget as Text).textSpan?.toPlainText() ?? ''),
      ];
  bool shows(String text) => texts.any((t) => t.contains(text));
  String textOf(Key key) {
    final f = find.byKey(key);
    expect(f, findsOneWidget, reason: 'no $key on screen; texts: $texts');
    final w = f.evaluate().single.widget;
    if (w is Text) return plainText(w.data ?? '');
    final inner = find.descendant(of: f, matching: find.byType(Text));
    return inner.evaluate().map((e) => plainText((e.widget as Text).data ?? '')).join(' ');
  }
}

class _Gate extends ConsumerStatefulWidget {
  const _Gate({required this.id, required this.password, required this.child, required this.onContainer});
  final String id;
  final String password;
  final Widget child;
  final ValueChanged<ProviderContainer> onContainer;
  @override
  ConsumerState<_Gate> createState() => _GateState();
}

class _GateState extends ConsumerState<_Gate> {
  @override
  void initState() {
    super.initState();
    widget.onContainer(ProviderScope.containerOf(context, listen: false));
    Future.microtask(() => ref.read(authProvider.notifier).login(widget.id, widget.password));
  }

  @override
  Widget build(BuildContext context) =>
      ref.watch(authProvider).isSignedIn ? widget.child : const Scaffold(body: Center(child: Text('signed out', key: Key('gate-signed-out'))));
}

/// Call first in `main()`: real sockets for this test file.
void useRealHttp() {
  TestWidgetsFlutterBinding.ensureInitialized();
  HttpOverrides.global = null;
}
