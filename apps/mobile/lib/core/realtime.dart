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

/// Whether a person is using the app right now, or when they last were.
class Presence {
  const Presence({required this.online, this.lastSeen});
  final bool online;
  final DateTime? lastSeen;

  factory Presence.fromJson(Json j) => Presence(online: jBool(j, ['online', 'isOnline']), lastSeen: jDate(j, ['lastSeen', 'lastSeenAt']));
}

class RealtimeService {
  RealtimeService(this._tokens);
  final TokenStore _tokens;
  io.Socket? _socket;
  final _events = StreamController<RealtimeEvent>.broadcast();
  final connected = ValueNotifier<bool>(false);

  /// userId → presence, for the people being watched (see [watchPresence]).
  final presence = ValueNotifier<Map<String, Presence>>(const {});
  final _watched = <String, int>{};
  bool _disposed = false;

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
    SocketEvents.transportLocation,
    SocketEvents.transportTrip,
    SocketEvents.transportRider,
  ];

  /// vehicleId → how many screens follow it (live van map).
  final _vehicles = <String, int>{};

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
            // Never reuse a cached connection: after sign-out another account
            // may sign in on the same phone and must get its own socket.
            .enableForceNew()
            .enableReconnection()
            .setReconnectionDelay(2000)
            .setReconnectionDelayMax(30000)
            .setAuth({'token': token})
            .build(),
      );
      s.onConnect((_) {
        connected.value = true;
        _rejections = 0;
        // Presence rooms are per connection: ask again after every (re)connect.
        if (_watched.isNotEmpty) _subscribePresence(_watched.keys.toList());
        for (final id in _vehicles.keys) {
          _subscribeVehicle(id);
        }
      });
      s.onDisconnect((_) => connected.value = false);
      // The access token may have been refreshed since the last attempt.
      s.onConnectError((_) => s.auth = {'token': _tokens.accessToken ?? ''});
      // The server refused the handshake (usually: the access token ran out while the phone
      // was offline). socket_io_client reports that as `error` and never retries by itself,
      // so realtime would stay dead until the app restarts. Get a fresh token and reconnect.
      s.on('error', (_) => handshakeRejected(s));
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
  int _rejections = 0;
  Timer? _retry;

  /// Recovers from a refused handshake: drop the socket, refresh the token and connect again
  /// (backing off 2 s, 4 s … up to 60 s while the server keeps refusing). Does nothing once
  /// signed out (no token).
  @visibleForTesting
  Future<void> handshakeRejected([io.Socket? which]) async {
    if (_disposed || (which != null && !identical(which, _socket))) return;
    final s = _socket;
    _socket = null;
    connected.value = false;
    s?.dispose();
    String? token;
    try {
      token = await freshToken?.call();
    } catch (_) {}
    token ??= _tokens.accessToken;
    if (_disposed || _socket != null || token == null || token.isEmpty) return;
    final wait = Duration(seconds: (2 << _rejections.clamp(0, 5)).clamp(2, 60));
    _rejections++;
    _retry?.cancel();
    _retry = Timer(wait, connect);
  }

  void emitLocal(String name, dynamic data) {
    final j = asJson(data);
    if (name == SocketEvents.presence) _setPresence([j]);
    if (!_events.isClosed) _events.add(RealtimeEvent(name, j));
  }

  void _setPresence(List<Json> rows) {
    if (_disposed) return;
    final next = Map<String, Presence>.of(presence.value);
    for (final r in rows) {
      final id = jStr(r, ['userId', 'id']);
      if (id.isNotEmpty) next[id] = Presence.fromJson(r);
    }
    presence.value = next;
  }

  void _subscribePresence(List<String> ids) {
    final s = _socket;
    if (s == null || !connected.value || ids.isEmpty) return;
    // C→S `presence:subscribe {userIds}` → ack `{ok, presence: [{userId, online, lastSeen}]}`,
    // then live `presence` events for those users.
    s.emitWithAck(SocketEvents.presenceSubscribe, {'userIds': ids}, ack: (dynamic res) {
      final r = asJson(res);
      if (jBool(r, ['ok'])) _setPresence(jList(r['presence']));
    });
  }

  /// Start following someone's online / last-seen state (chat screen).
  /// The server only answers for people this user is allowed to message.
  void watchPresence(String userId) {
    if (userId.isEmpty) return;
    _watched[userId] = (_watched[userId] ?? 0) + 1;
    if (_watched[userId] == 1) _subscribePresence([userId]);
  }

  void unwatchPresence(String userId) {
    if (_disposed) return;
    final n = (_watched[userId] ?? 0) - 1;
    if (n > 0) {
      _watched[userId] = n;
      return;
    }
    if (_watched.remove(userId) == null) return;
    if (connected.value) _socket?.emit(SocketEvents.presenceUnsubscribe, {'userIds': [userId]});
    presence.value = Map.of(presence.value)..remove(userId);
  }

  void _subscribeVehicle(String vehicleId) {
    final s = _socket;
    if (s == null || !connected.value) return;
    // The server checks that this user may see the van; the ack carries the running trip (or null).
    s.emitWithAck(SocketEvents.transportSubscribe, {'vehicleId': vehicleId}, ack: (dynamic res) {
      final r = asJson(res);
      final trip = asJson(r['data']);
      if (jBool(r, ['ok']) && trip.isNotEmpty) emitLocal(SocketEvents.transportTrip, {...trip, 'event': 'snapshot'});
    });
  }

  /// Follow a school van live ([SocketEvents.transportLocation] / [SocketEvents.transportTrip]).
  void watchVehicle(String vehicleId) {
    if (vehicleId.isEmpty) return;
    _vehicles[vehicleId] = (_vehicles[vehicleId] ?? 0) + 1;
    if (_vehicles[vehicleId] == 1) _subscribeVehicle(vehicleId);
  }

  void unwatchVehicle(String vehicleId) {
    if (_disposed) return;
    final n = (_vehicles[vehicleId] ?? 0) - 1;
    if (n > 0) {
      _vehicles[vehicleId] = n;
      return;
    }
    if (_vehicles.remove(vehicleId) == null) return;
    if (connected.value) _socket?.emit(SocketEvents.transportUnsubscribe, {'vehicleId': vehicleId});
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
    _retry?.cancel();
    _retry = null;
    _rejections = 0;
    _socket?.dispose();
    _socket = null;
    connected.value = false;
    presence.value = const {};
    _vehicles.clear();
  }

  void dispose() {
    disconnect();
    _disposed = true;
    _events.close();
    presence.dispose();
  }
}

final realtimeProvider = Provider<RealtimeService>((ref) {
  final s = RealtimeService(ref.watch(tokenStoreProvider));
  ref.onDispose(s.dispose);
  return s;
});
