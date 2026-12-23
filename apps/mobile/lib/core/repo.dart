/// Data access with an offline cache and a small offline write queue.
///
/// Reads: network first; every good answer is saved. When the network is
/// unreachable the last saved answer is returned (marked `fromCache`).
/// Writes marked `queueable` are stored when offline and sent on reconnect.
library;

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../features/auth/auth_controller.dart';
import 'api_client.dart';
import 'files.dart';
import 'json.dart';
import 'providers.dart';
import 'storage.dart';

class Cached {
  const Cached({required this.data, this.meta = const {}, this.fromCache = false, this.savedAt});
  final dynamic data;
  final Json meta;
  final bool fromCache;
  final DateTime? savedAt;

  Json get map => asJson(data);
  List<Json> list([List<String> hints = const []]) => jList(data, hints);
  int get totalPages => jInt(meta, ['totalPages', 'pages'], 1);
}

class DataRepo {
  DataRepo({required this.api, required this.store, required this.userId});
  final ApiClient api;
  final KeyValueStore store;

  /// Cache entries are namespaced per account so a shared phone never shows
  /// one user's data to another.
  final String userId;

  static const cachePrefix = 'cache.';
  static const queueKeyPrefix = 'queue.';

  String cacheKey(String path, [Map<String, dynamic>? query]) {
    final q = (query ?? {}).entries.where((e) => e.value != null && '${e.value}'.isNotEmpty).toList()
      ..sort((a, b) => a.key.compareTo(b.key));
    return '$cachePrefix$userId.$path?${q.map((e) => '${e.key}=${e.value}').join('&')}';
  }

  /// Last saved answer, if any (used to paint instantly before the network replies).
  Cached? peek(String path, {Map<String, dynamic>? query}) {
    final j = store.getJson(cacheKey(path, query));
    if (j is! Map) return null;
    return Cached(
      data: j['d'],
      meta: asJson(j['m']),
      fromCache: true,
      savedAt: DateTime.tryParse('${j['t']}'),
    );
  }

  Future<Cached> fetch(String path, {Map<String, dynamic>? query, bool cache = true}) async {
    try {
      final r = await api.get(path, query: query);
      if (cache) {
        await store.putJson(cacheKey(path, query), {
          // Signed file links expire after ~15 min: keep the stable addresses (core/files.dart).
          'd': stripSignedFileUrls(r.data),
          'm': r.meta,
          't': DateTime.now().toIso8601String(),
        });
      }
      return Cached(data: r.data, meta: r.meta);
    } on ApiException catch (e) {
      if (e.isNetwork && cache) {
        final c = peek(path, query: query);
        if (c != null) return c;
      }
      rethrow;
    }
  }

  // ── Offline write queue ────────────────────────────────────────────────
  String get _queueKey => '$queueKeyPrefix$userId';

  List<Json> get pendingWrites => jList(store.getJson(_queueKey));

  /// Sends a write. Returns `true` when the server accepted it, `false` when
  /// the device is offline and the write was queued for later.
  Future<bool> write(String method, String path, {Object? body, bool queueable = false, String label = ''}) async {
    try {
      await api.request(method, path, body: body);
      return true;
    } on ApiException catch (e) {
      if (e.isNetwork && queueable) {
        final q = pendingWrites
          ..add({'method': method, 'path': path, 'body': body, 'label': label, 'at': DateTime.now().toIso8601String()});
        await store.putJson(_queueKey, q);
        return false;
      }
      rethrow;
    }
  }

  /// Flushes running right now, per account. Coming back online and the app
  /// resuming usually happen together; without this both would send the first
  /// queued write (a sheet marked twice, absence alerts checked twice).
  static final Map<String, Future<int>> _flushing = {};

  /// Tries to send queued writes in order. Returns how many were sent.
  /// Stops at the first network failure or temporary server problem (5xx, 429)
  /// and keeps the rest; drops writes the server rejects (4xx).
  /// A call made while a flush is running joins that flush.
  Future<int> flushQueue() {
    final running = _flushing[userId];
    if (running != null) return running;
    // Block body: returning the removed future from whenComplete would make it wait on itself.
    final f = _flush().whenComplete(() {
      _flushing.remove(userId);
    });
    _flushing[userId] = f;
    return f;
  }

  Future<int> _flush() async {
    final q = pendingWrites;
    var sent = 0;
    while (q.isNotEmpty) {
      final w = q.first;
      try {
        await api.request(jStr(w, ['method'], 'POST'), jStr(w, ['path']), body: w['body']);
        sent++;
      } on ApiException catch (e) {
        final status = e.statusCode ?? 0;
        if (e.isNetwork || status >= 500 || status == 429) break;
      }
      q.removeAt(0);
      await store.putJson(_queueKey, q);
    }
    return sent;
  }

  /// Removes this user's cached data (called on sign-out).
  static Future<void> clearAll(KeyValueStore store) =>
      store.deleteWhere((k) => k.startsWith(cachePrefix) || k.startsWith(queueKeyPrefix));
}

final repoProvider = Provider<DataRepo>((ref) {
  final userId = ref.watch(authProvider.select((s) => s.user?.id ?? 'anon'));
  return DataRepo(api: ref.watch(apiProvider), store: ref.watch(kvStoreProvider), userId: userId);
});
