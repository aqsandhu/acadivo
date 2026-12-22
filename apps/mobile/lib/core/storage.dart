/// Local persistence: a tiny key/value interface (Hive in the app, memory in
/// tests) used for the offline cache, settings and the offline write queue,
/// plus a secure token store.
library;

import 'dart:convert';

import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:hive/hive.dart';

abstract class KeyValueStore {
  String? get(String key);
  Future<void> put(String key, String value);
  Future<void> delete(String key);
  Iterable<String> get keys;

  Future<void> deleteWhere(bool Function(String key) test) async {
    for (final k in keys.where(test).toList()) {
      await delete(k);
    }
  }

  dynamic getJson(String key) {
    final raw = get(key);
    if (raw == null) return null;
    try {
      return jsonDecode(raw);
    } catch (_) {
      return null;
    }
  }

  Future<void> putJson(String key, Object? value) => put(key, jsonEncode(value));
}

class MemoryStore extends KeyValueStore {
  final Map<String, String> _m = {};
  @override
  String? get(String key) => _m[key];
  @override
  Future<void> put(String key, String value) async => _m[key] = value;
  @override
  Future<void> delete(String key) async => _m.remove(key);
  @override
  Iterable<String> get keys => _m.keys;
}

class HiveStore extends KeyValueStore {
  HiveStore(this._box);
  final Box<String> _box;
  @override
  String? get(String key) => _box.get(key);
  @override
  Future<void> put(String key, String value) => _box.put(key, value);
  @override
  Future<void> delete(String key) => _box.delete(key);
  @override
  Iterable<String> get keys => _box.keys.cast<String>();
}

/// Access + refresh token storage.
abstract class TokenStore {
  String? get accessToken;
  String? get refreshToken;
  Future<void> load();
  Future<void> save({required String accessToken, String? refreshToken});
  Future<void> clear();
}

class MemoryTokenStore implements TokenStore {
  MemoryTokenStore({this.accessToken, this.refreshToken});
  @override
  String? accessToken;
  @override
  String? refreshToken;
  @override
  Future<void> load() async {}
  @override
  Future<void> save({required String accessToken, String? refreshToken}) async {
    this.accessToken = accessToken;
    if (refreshToken != null) this.refreshToken = refreshToken;
  }

  @override
  Future<void> clear() async {
    accessToken = null;
    refreshToken = null;
  }
}

/// Tokens live in the Android Keystore / iOS Keychain, never in plain prefs.
class SecureTokenStore implements TokenStore {
  SecureTokenStore([FlutterSecureStorage? storage])
      : _s = storage ??
            const FlutterSecureStorage(aOptions: AndroidOptions(encryptedSharedPreferences: true));
  final FlutterSecureStorage _s;
  static const _kAccess = 'acadivo.access';
  static const _kRefresh = 'acadivo.refresh';

  @override
  String? accessToken;
  @override
  String? refreshToken;

  @override
  Future<void> load() async {
    try {
      accessToken = await _s.read(key: _kAccess);
      refreshToken = await _s.read(key: _kRefresh);
    } catch (_) {
      // Corrupted keystore (e.g. after a device restore): start signed out.
      accessToken = null;
      refreshToken = null;
    }
  }

  @override
  Future<void> save({required String accessToken, String? refreshToken}) async {
    this.accessToken = accessToken;
    if (refreshToken != null) this.refreshToken = refreshToken;
    try {
      await _s.write(key: _kAccess, value: accessToken);
      if (refreshToken != null) await _s.write(key: _kRefresh, value: refreshToken);
    } catch (_) {}
  }

  @override
  Future<void> clear() async {
    accessToken = null;
    refreshToken = null;
    try {
      await _s.delete(key: _kAccess);
      await _s.delete(key: _kRefresh);
    } catch (_) {}
  }
}
