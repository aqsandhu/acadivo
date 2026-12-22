/// Socket.io connection to the API origin (auth `{ auth: { token } }`).
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:socket_io_client/socket_io_client.dart' as io;

import '../constants/api_constants.dart';
import '../constants/shared_contract.dart';
import 'json.dart';
import 'providers.dart';
import 'storage.dart';

class RealtimeEvent {
  const RealtimeEvent(this.name, this.data);
  final String name;
  final Json data;
}

class RealtimeService {
  RealtimeService(this._tokens);
  final TokenStore _tokens;
  io.Socket? _socket;
  final _events = StreamController<RealtimeEvent>.broadcast();
  final connected = ValueNotifier<bool>(false);

  Stream<RealtimeEvent> get events => _events.stream;
  Stream<Json> on(String event) => _events.stream.where((e) => e.name == event).map((e) => e.data);

  static const _listen = [
    SocketEvents.messageNew,
    SocketEvents.messageRead,
    SocketEvents.notificationNew,
    SocketEvents.typing,
    SocketEvents.presence,
    SocketEvents.notificationRead,
    SocketEvents.sessionRevoked,
  ];

  /// Returns a valid access token (refreshing it through the API if needed).
  /// Set by the app shell; used when the server says the socket's token expired.
  Future<String?> Function()? freshToken;

  void connect() {
    final token = _tokens.accessToken;
    if (token == null || token.isEmpty || _socket != null) return;
    try {
      final s = io.io(
        ApiConstants.socketUrl,
        io.OptionBuilder()
            .setTransports(['websocket', 'polling'])
            .disableAutoConnect()
            .enableReconnection()
            .setReconnectionDelay(2000)
            .setReconnectionDelayMax(30000)
            .setAuth({'token': token})
            .build(),
      );
      s.onConnect((_) => connected.value = true);
      s.onDisconnect((_) => connected.value = false);
      // The access token may have been refreshed since the last attempt.
      s.onConnectError((_) => s.auth = {'token': _tokens.accessToken ?? ''});
      // The server warns before closing a socket whose token ran out: answer
      // with a fresh token and the connection simply continues.
      s.on(SocketEvents.authExpired, (_) async {
        try {
          final t = await freshToken?.call();
          if (t != null && t.isNotEmpty) s.emit(SocketEvents.authRefresh, {'token': t});
        } catch (_) {}
      });
      for (final name in _listen) {
        s.on(name, (data) => emitLocal(name, data));
      }
      s.connect();
      _socket = s;
    } catch (e) {
      debugPrint('[realtime] connect failed: $e');
    }
  }

  /// Feeds an event into the stream (also used by tests).
  void emitLocal(String name, dynamic data) {
    if (!_events.isClosed) _events.add(RealtimeEvent(name, asJson(data)));
  }

  void sendTyping(String receiverId, bool isTyping, {String conversationId = ''}) {
    if (!connected.value) return;
    _socket?.emit(SocketEvents.typing, {
      'to': receiverId,
      'isTyping': isTyping,
      if (conversationId.isNotEmpty) 'conversationId': conversationId,
    });
  }

  void disconnect() {
    _socket?.dispose();
    _socket = null;
    connected.value = false;
  }

  void dispose() {
    disconnect();
    _events.close();
  }
}

final realtimeProvider = Provider<RealtimeService>((ref) {
  final s = RealtimeService(ref.watch(tokenStoreProvider));
  ref.onDispose(s.dispose);
  return s;
});
