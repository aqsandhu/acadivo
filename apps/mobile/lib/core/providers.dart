/// App-wide dependency providers. `main.dart` overrides the stores with the
/// real Hive / secure-storage implementations; tests use the memory defaults.
library;

import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'api_client.dart';
import 'storage.dart';

final kvStoreProvider = Provider<KeyValueStore>((ref) => MemoryStore());
final tokenStoreProvider = Provider<TokenStore>((ref) => MemoryTokenStore());

final apiProvider = Provider<ApiClient>((ref) => ApiClient(tokens: ref.watch(tokenStoreProvider)));

/// true = device has a network connection.
class OnlineNotifier extends StateNotifier<bool> {
  OnlineNotifier({bool listen = true}) : super(true) {
    if (listen) _start();
  }
  StreamSubscription<List<ConnectivityResult>>? _sub;

  Future<void> _start() async {
    try {
      final c = Connectivity();
      _apply(await c.checkConnectivity());
      _sub = c.onConnectivityChanged.listen(_apply, onError: (_) {});
    } catch (_) {
      // Plugin not available (tests / unsupported platform): assume online.
    }
  }

  void _apply(List<ConnectivityResult> r) {
    if (!mounted) return;
    state = r.any((e) => e != ConnectivityResult.none);
  }

  void set(bool online) => state = online;

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}

final onlineProvider = StateNotifierProvider<OnlineNotifier, bool>((ref) => OnlineNotifier());
