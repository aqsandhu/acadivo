import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/providers.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/core/settings.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/core/theme.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

typedef FakeHandler = FutureOr<(int, Object?)> Function(RequestOptions request);

/// In-memory HTTP layer for Dio. Throw [offline] from the handler to
/// simulate "no internet".
class FakeAdapter implements HttpClientAdapter {
  FakeAdapter(this.handler);
  FakeHandler handler;
  final requests = <RequestOptions>[];

  static Never offline(RequestOptions o) =>
      throw DioException.connectionError(requestOptions: o, reason: 'offline (test)');

  Iterable<RequestOptions> to(String path) => requests.where((r) => r.path == path);

  @override
  Future<ResponseBody> fetch(RequestOptions options, Stream<Uint8List>? requestStream, Future<void>? cancelFuture) async {
    requests.add(options);
    final (status, body) = await handler(options);
    return ResponseBody.fromString(jsonEncode(body), status, headers: {
      Headers.contentTypeHeader: [Headers.jsonContentType],
    });
  }

  @override
  void close({bool force = false}) {}
}

Map<String, dynamic> ok(Object? data, {Map<String, dynamic>? meta}) =>
    {'success': true, 'message': 'OK', 'data': data, if (meta != null) 'meta': meta};

Map<String, dynamic> err(String message, {String code = 'ERROR'}) => {
      'success': false,
      'message': message,
      'error': {'code': code},
    };

ApiClient fakeApi(FakeAdapter adapter, {TokenStore? tokens}) => ApiClient(
      tokens: tokens ?? MemoryTokenStore(),
      dio: Dio(BaseOptions(baseUrl: 'https://test.local/api/v1'))..httpClientAdapter = adapter,
    );

/// A realtime service that never opens a socket; tests push events with
/// [emitLocal].
class FakeRealtime extends RealtimeService {
  FakeRealtime() : super(MemoryTokenStore());
  @override
  void connect() {}

  /// People whose presence the screen asked for.
  final watched = <String>[];
  @override
  void watchPresence(String userId) => watched.add(userId);
  @override
  void unwatchPresence(String userId) => watched.remove(userId);
}

Map<String, dynamic> userJson(String role, {String id = 'u-1', String uniqueId = 'STD-LHR001-0123'}) => {
      'id': id,
      'uniqueId': uniqueId,
      'role': role,
      'tenantId': 't-1',
      'firstName': 'Ayesha',
      'lastName': 'Khan',
      'tenant': {'name': 'Lahore Model School'},
    };

Map<String, dynamic> loginPayload(String role, {String uniqueId = 'STD-LHR001-0123'}) => {
      'user': userJson(role, uniqueId: uniqueId),
      'tokens': {'accessToken': 'access-1', 'refreshToken': 'refresh-1'},
    };

/// Wraps [child] like the real app (theme, locale, providers) for widget tests.
Widget testApp(
  Widget child, {
  required FakeAdapter adapter,
  KeyValueStore? store,
  TokenStore? tokens,
  Locale locale = const Locale('en'),
  bool online = true,
  List<Override> overrides = const [],
  ThemeMode themeMode = ThemeMode.light,
  TransitionBuilder? builder,
}) {
  final tokenStore = tokens ?? MemoryTokenStore();
  final kv = store ?? MemoryStore();
  return ProviderScope(
    overrides: [
      kvStoreProvider.overrideWithValue(kv),
      tokenStoreProvider.overrideWithValue(tokenStore),
      apiProvider.overrideWithValue(fakeApi(adapter, tokens: tokenStore)),
      onlineProvider.overrideWith((ref) => OnlineNotifier(listen: false)..set(online)),
      realtimeProvider.overrideWith((ref) => FakeRealtime()),
      settingsProvider.overrideWith((ref) => SettingsController(kv)..setLocale(locale)),
      ...overrides,
    ],
    child: MaterialApp(
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light(locale),
      darkTheme: AppTheme.dark(locale),
      themeMode: themeMode,
      builder: builder,
      locale: locale,
      supportedLocales: const [Locale('en'), Locale('ur')],
      localizationsDelegates: const [
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: child,
    ),
  );
}
