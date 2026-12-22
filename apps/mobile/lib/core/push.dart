/// Push notifications. Firebase is optional: without google-services.json /
/// GoogleService-Info.plist the app still runs and shows realtime (socket)
/// notifications as local notifications while it is open.
library;

import 'dart:async';
import 'dart:convert';
import 'dart:io' show Platform;

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../constants/api_constants.dart';
import 'api_client.dart';
import 'json.dart';

@pragma('vm:entry-point')
Future<void> firebaseBackgroundHandler(RemoteMessage message) async {
  // The system tray shows `notification` payloads by itself. Nothing to do.
}

class PushService {
  final _local = FlutterLocalNotificationsPlugin();
  final _taps = StreamController<Json>.broadcast();
  final _foreground = StreamController<Json>.broadcast();
  bool firebaseReady = false;
  bool _localReady = false;
  String? _token;
  int _nextId = 1;

  /// Payload of a notification the user tapped.
  Stream<Json> get taps => _taps.stream;

  /// FCM messages received while the app is open: {id,title,body,type,data}.
  Stream<Json> get foregroundMessages => _foreground.stream;

  static const _loud = AndroidNotificationChannel(
    'acadivo_default',
    'Notifications',
    description: 'School notifications with sound',
    importance: Importance.high,
  );
  static const _silent = AndroidNotificationChannel(
    'acadivo_silent',
    'Silent notifications',
    description: 'School notifications without sound',
    importance: Importance.defaultImportance,
    playSound: false,
    enableVibration: false,
  );

  Future<void> init() async {
    if (kIsWeb) return;
    try {
      await _local.initialize(
        const InitializationSettings(
          android: AndroidInitializationSettings('@mipmap/ic_launcher'),
          iOS: DarwinInitializationSettings(
            requestAlertPermission: false,
            requestBadgePermission: false,
            requestSoundPermission: false,
          ),
        ),
        onDidReceiveNotificationResponse: (r) {
          final p = r.payload;
          if (p != null && p.isNotEmpty) {
            try {
              _taps.add(asJson(jsonDecode(p)));
            } catch (_) {}
          }
        },
      );
      final android = _local.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      await android?.createNotificationChannel(_loud);
      await android?.createNotificationChannel(_silent);
      _localReady = true;
    } catch (e) {
      debugPrint('[push] local notifications unavailable: $e');
    }
    try {
      await Firebase.initializeApp();
      firebaseReady = true;
      FirebaseMessaging.onBackgroundMessage(firebaseBackgroundHandler);
      FirebaseMessaging.onMessage.listen((m) => _foreground.add(_fromRemote(m)));
      FirebaseMessaging.onMessageOpenedApp.listen((m) => _taps.add(_fromRemote(m)));
      final initial = await FirebaseMessaging.instance.getInitialMessage();
      if (initial != null) scheduleMicrotask(() => _taps.add(_fromRemote(initial)));
    } catch (e) {
      debugPrint('[push] Firebase not configured, push disabled: $e');
    }
  }

  Json _fromRemote(RemoteMessage m) => {
        ...m.data,
        'id': m.data['notificationId'] ?? m.data['id'] ?? m.messageId,
        'title': m.notification?.title ?? m.data['title'] ?? '',
        'body': m.notification?.body ?? m.data['body'] ?? '',
        'type': m.data['type'] ?? '',
      };

  /// Asks permission (Android 13+/iOS) and registers the FCM token with the API.
  Future<void> register(ApiClient api) async {
    if (kIsWeb) return;
    try {
      final android = _local.resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>();
      await android?.requestNotificationsPermission();
      final ios = _local.resolvePlatformSpecificImplementation<IOSFlutterLocalNotificationsPlugin>();
      await ios?.requestPermissions(alert: true, badge: true, sound: true);
    } catch (_) {}
    if (!firebaseReady) return;
    try {
      final fm = FirebaseMessaging.instance;
      await fm.requestPermission();
      await fm.setForegroundNotificationPresentationOptions(alert: false, badge: true, sound: false);
      final token = await fm.getToken();
      if (token != null) await _send(api, token);
      fm.onTokenRefresh.listen((t) => _send(api, t));
    } catch (e) {
      debugPrint('[push] token registration failed: $e');
    }
  }

  Future<void> _send(ApiClient api, String token) async {
    _token = token;
    try {
      await api.post(ApiConstants.deviceToken, body: {'token': token, 'platform': Platform.isIOS ? 'ios' : 'android'});
    } catch (e) {
      debugPrint('[push] device-token not saved: $e');
    }
  }

  /// Removes this device from the account on sign-out.
  Future<void> unregister(ApiClient api) async {
    final t = _token;
    if (t == null) return;
    _token = null;
    try {
      await api.delete(ApiConstants.deviceToken, body: {'token': t});
    } catch (_) {}
  }

  /// Shows a notification while the app is open. [sound] follows the user's
  /// per-type sound setting.
  Future<void> show({required String title, required String body, required bool sound, Json payload = const {}}) async {
    if (!_localReady) return;
    final ch = sound ? _loud : _silent;
    try {
      await _local.show(
        _nextId++,
        title,
        body,
        NotificationDetails(
          android: AndroidNotificationDetails(
            ch.id,
            ch.name,
            channelDescription: ch.description,
            importance: ch.importance,
            priority: sound ? Priority.high : Priority.defaultPriority,
            playSound: sound,
            enableVibration: sound,
          ),
          iOS: DarwinNotificationDetails(presentAlert: true, presentSound: sound),
        ),
        payload: jsonEncode(payload),
      );
    } catch (e) {
      debugPrint('[push] show failed: $e');
    }
  }
}

final pushProvider = Provider<PushService>((ref) => PushService());
