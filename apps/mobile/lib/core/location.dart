/// GPS for the van driver's trip.
///
/// Only a DRIVER's phone ever asks for location, and only while a trip the driver started is
/// running. On Android a foreground service with a visible "trip in progress" notification keeps
/// GPS alive when the screen is off; on iOS the blue location indicator shows.
///
/// Battery: the OS reports a new position only after the van moved ~10 m, positions are sent
/// every ~12 s while moving and every ~30 s when slow or parked, and nothing is requested at all
/// outside a trip. Points collected without internet are kept (max 60) and sent as one batch.
library;

import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../features/auth/auth_controller.dart';
import '../services/app_actions.dart';
import 'api_client.dart';
import 'json.dart';

class GeoPoint {
  const GeoPoint({required this.lat, required this.lng, this.speed, this.heading, this.accuracy, required this.at});
  final double lat;
  final double lng;

  /// Metres per second, when the device knows it.
  final double? speed;
  final double? heading;
  final double? accuracy;
  final DateTime at;

  GeoPoint copyAt(DateTime time) => GeoPoint(lat: lat, lng: lng, speed: 0, heading: heading, accuracy: accuracy, at: time);

  Json toJson() => {
        'lat': lat,
        'lng': lng,
        if (speed != null && speed!.isFinite && speed! >= 0) 'speed': double.parse(speed!.clamp(0, 70).toStringAsFixed(1)),
        if (heading != null && heading!.isFinite && heading! >= 0 && heading! <= 360) 'heading': heading!.roundToDouble(),
        if (accuracy != null && accuracy!.isFinite && accuracy! >= 0) 'accuracy': accuracy!.clamp(0, 10000).roundToDouble(),
        'recordedAt': at.toUtc().toIso8601String(),
      };
}

enum LocationAccess {
  granted,

  /// The user said no this time (can be asked again).
  denied,

  /// The user said "never": only the phone's settings can change it.
  deniedForever,

  /// Location (GPS) is switched off on the phone.
  serviceOff,
}

/// Where positions come from. The app uses [GeolocatorSource]; tests use a fake.
abstract class LocationSource {
  /// Checks the phone's location switch and the app permission, asking the user when allowed.
  Future<LocationAccess> ensureAccess();

  /// Positions while a trip runs. [title] / [text] label the Android "trip in progress" notification.
  Stream<GeoPoint> positions({required String title, required String text});

  /// Opens the phone's settings for the app (permission) or for location (GPS switch).
  Future<void> openSettings(LocationAccess reason);
}

class GeolocatorSource implements LocationSource {
  const GeolocatorSource();

  static const _phone = MethodChannel('acadivo/location');

  /// True when Google Play services say "off" while the phone's own GPS is on (some phones do, and
  /// so does "No thanks" on Google's accuracy question). Positions then come from Android directly.
  static bool _direct = false;

  Future<bool> _gpsOn() async {
    _direct = false;
    try {
      if (await Geolocator.isLocationServiceEnabled()) return true;
    } on PlatformException {
      // Play services could not answer: ask the phone below.
    }
    return _useDirect();
  }

  /// Turns to Android's own GPS when that is on.
  Future<bool> _useDirect() async {
    if (defaultTargetPlatform != TargetPlatform.android) return false;
    try {
      _direct = await _phone.invokeMethod<bool>('gpsOn') ?? false;
    } on Exception {
      _direct = false;
    }
    return _direct;
  }

  @override
  Future<LocationAccess> ensureAccess() async {
    try {
      if (!await _gpsOn()) return LocationAccess.serviceOff;
      var p = await Geolocator.checkPermission();
      if (p == LocationPermission.denied) p = await Geolocator.requestPermission();
      return switch (p) {
        LocationPermission.always || LocationPermission.whileInUse => LocationAccess.granted,
        LocationPermission.deniedForever => LocationAccess.deniedForever,
        _ => LocationAccess.denied,
      };
    } catch (_) {
      // Plugin missing (unsupported platform): treat as "no location".
      return LocationAccess.denied;
    }
  }

  @override
  Stream<GeoPoint> positions({required String title, required String text}) {
    StreamSubscription<GeoPoint>? sub;
    late final StreamController<GeoPoint> out;
    void listen() {
      sub = _positions(title, text).listen(out.add, onError: (Object e, StackTrace st) async {
        if (e is LocationServiceDisabledException && !_direct && await _useDirect()) {
          await sub?.cancel();
          if (out.hasListener) listen();
        } else if (!out.isClosed) {
          out.addError(e, st);
        }
      });
    }

    out = StreamController(onListen: listen, onCancel: () => sub?.cancel());
    return out.stream;
  }

  Stream<GeoPoint> _positions(String title, String text) {
    const filter = 10; // metres: no callbacks (and no GPS wake-ups) while the van stands still
    final LocationSettings settings = switch (defaultTargetPlatform) {
      TargetPlatform.android => AndroidSettings(
          accuracy: LocationAccuracy.high,
          distanceFilter: filter,
          intervalDuration: const Duration(seconds: 10),
          forceLocationManager: _direct,
          foregroundNotificationConfig: ForegroundNotificationConfig(
            notificationTitle: title,
            notificationText: text,
            notificationChannelName: title,
            enableWakeLock: true,
            setOngoing: true,
          ),
        ),
      TargetPlatform.iOS => AppleSettings(
          accuracy: LocationAccuracy.high,
          activityType: ActivityType.automotiveNavigation,
          distanceFilter: filter,
          pauseLocationUpdatesAutomatically: true,
          showBackgroundLocationIndicator: true,
          allowBackgroundLocationUpdates: true,
        ),
      _ => const LocationSettings(accuracy: LocationAccuracy.high, distanceFilter: filter),
    };
    return Geolocator.getPositionStream(locationSettings: settings).map((p) => GeoPoint(
          lat: p.latitude,
          lng: p.longitude,
          speed: p.speed,
          heading: p.heading,
          accuracy: p.accuracy,
          at: p.timestamp,
        ));
  }

  @override
  Future<void> openSettings(LocationAccess reason) async {
    try {
      if (reason == LocationAccess.serviceOff) {
        await Geolocator.openLocationSettings();
      } else {
        await Geolocator.openAppSettings();
      }
    } catch (_) {}
  }
}

class TrackerState {
  const TrackerState({this.tripId = '', this.access = LocationAccess.granted, this.last, this.lastSentAt, this.queued = 0, this.tripEnded = false});

  /// The trip being shared ('' = not sharing).
  final String tripId;
  final LocationAccess access;
  final GeoPoint? last;
  final DateTime? lastSentAt;

  /// Points waiting for internet.
  final int queued;

  /// The server said the trip is over (ended by the office, or closed automatically).
  final bool tripEnded;

  bool get sharing => tripId.isNotEmpty;

  TrackerState copyWith({String? tripId, LocationAccess? access, GeoPoint? last, DateTime? lastSentAt, int? queued, bool? tripEnded}) => TrackerState(
        tripId: tripId ?? this.tripId,
        access: access ?? this.access,
        last: last ?? this.last,
        lastSentAt: lastSentAt ?? this.lastSentAt,
        queued: queued ?? this.queued,
        tripEnded: tripEnded ?? this.tripEnded,
      );
}

/// Shares the phone's position with the server while a trip is active.
class TripTracker {
  TripTracker({required this.source, required this.send, DateTime Function()? clock}) : _now = clock ?? DateTime.now;

  final LocationSource source;

  /// Posts points for a trip (AppActions.sendTripLocations).
  final Future<void> Function(String tripId, List<Json> points) send;
  final DateTime Function() _now;

  static const movingInterval = Duration(seconds: 12);
  static const slowInterval = Duration(seconds: 30);

  /// While parked no new GPS point arrives; repeat the last one so parents see "updated just now".
  static const heartbeat = Duration(seconds: 60);
  static const maxQueued = 60;
  static const _movingSpeed = 1.5; // m/s ≈ 5 km/h

  final state = ValueNotifier<TrackerState>(const TrackerState());
  StreamSubscription<GeoPoint>? _sub;
  Timer? _beat;
  final _queue = <GeoPoint>[];
  bool _sending = false;

  Duration intervalFor(GeoPoint p) => (p.speed ?? 0) >= _movingSpeed ? movingInterval : slowInterval;

  /// Starts sharing for [tripId]. Returns the access result; nothing is shared unless it is
  /// [LocationAccess.granted] (the trip itself still works: boarding can be marked without GPS).
  Future<LocationAccess> start(String tripId, {required String title, required String text}) async {
    if (state.value.tripId == tripId && _sub != null) return LocationAccess.granted;
    await stop();
    final access = await source.ensureAccess();
    state.value = TrackerState(tripId: access == LocationAccess.granted ? tripId : '', access: access);
    if (access != LocationAccess.granted) return access;
    _sub = source.positions(title: title, text: text).listen(_onPoint, onError: (Object _) {
      // GPS switched off mid-trip: keep the trip, show the reason, try again on the next start.
      state.value = state.value.copyWith(access: LocationAccess.serviceOff);
    });
    _beat = Timer.periodic(heartbeat, (_) => _onHeartbeat());
    return access;
  }

  void _onPoint(GeoPoint p) {
    if (!state.value.sharing) return;
    final lastSent = state.value.lastSentAt;
    state.value = state.value.copyWith(last: p, access: LocationAccess.granted);
    final due = lastSent == null || _now().difference(lastSent) >= intervalFor(p);
    if (!due && _queue.isEmpty) return;
    if (due) _enqueue(p);
    unawaited(flush());
  }

  void _onHeartbeat() {
    final s = state.value;
    final last = s.last;
    if (!s.sharing || last == null) return;
    if (s.lastSentAt != null && _now().difference(s.lastSentAt!) < heartbeat) return;
    _enqueue(last.copyAt(_now()));
    unawaited(flush());
  }

  void _enqueue(GeoPoint p) {
    _queue.add(p);
    if (_queue.length > maxQueued) _queue.removeRange(0, _queue.length - maxQueued);
    state.value = state.value.copyWith(queued: _queue.length, lastSentAt: _now());
  }

  /// Sends what is waiting. Keeps it when there is no internet; stops when the trip is over.
  Future<void> flush() async {
    final tripId = state.value.tripId;
    if (_sending || _queue.isEmpty || tripId.isEmpty) return;
    _sending = true;
    final batch = List<GeoPoint>.of(_queue);
    try {
      await send(tripId, [for (final p in batch) p.toJson()]);
      _queue.removeWhere(batch.contains);
      if (state.value.tripId == tripId) state.value = state.value.copyWith(queued: _queue.length);
    } on ApiException catch (e) {
      if (e.isNetwork) {
        // No internet: the points stay queued for the next attempt.
      } else if (e.statusCode == 409 || e.statusCode == 404 || e.statusCode == 403 || e.statusCode == 401) {
        // Trip ended elsewhere (office / automatic close) or this account may no longer post.
        await stop();
        state.value = state.value.copyWith(tripEnded: true);
      } else {
        // The server refused these points (bad clock, …): drop them, keep sharing.
        _queue.removeWhere(batch.contains);
        if (state.value.tripId == tripId) state.value = state.value.copyWith(queued: _queue.length);
      }
    } catch (_) {
      // Unknown failure: try again with the next point.
    } finally {
      _sending = false;
    }
  }

  /// Stops sharing (ends the foreground service / location indicator).
  Future<void> stop() async {
    _beat?.cancel();
    _beat = null;
    final sub = _sub;
    _sub = null;
    _queue.clear();
    state.value = TrackerState(access: state.value.access);
    // Not awaited: a cancelled subscription can complete its future in another zone (and late);
    // the stream (and with it the Android foreground service) is released either way.
    unawaited(sub?.cancel());
  }

  void dispose() {
    _beat?.cancel();
    _sub?.cancel();
    state.dispose();
  }
}

final locationSourceProvider = Provider<LocationSource>((ref) => const GeolocatorSource());

/// One tracker per signed-in account: it is disposed (and GPS released) on sign-out.
final tripTrackerProvider = Provider<TripTracker>((ref) {
  ref.watch(authProvider.select((s) => s.user?.id));
  final actions = ref.watch(actionsProvider);
  final t = TripTracker(source: ref.watch(locationSourceProvider), send: actions.sendTripLocations);
  ref.onDispose(t.dispose);
  return t;
});
