import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/push.dart';
import '../../core/realtime.dart';
import '../../core/settings.dart';
import '../auth/auth_controller.dart';

/// Unread counters shown as badges (notifications bell + messages tab).
class Unread {
  const Unread({this.notifications = 0, this.messages = 0});
  final int notifications;
  final int messages;
  Unread copyWith({int? notifications, int? messages}) =>
      Unread(notifications: notifications ?? this.notifications, messages: messages ?? this.messages);
}

/// Where a tapped notification should take the user.
enum NotificationTarget { offers, chat, notifications }

/// What a notice is about (`data.kind`). A report request travels as a MESSAGE with a sender and
/// without a kind: its template name ("report.requested") says what it is, so it is not taken for
/// a chat message.
String notificationKind(Json n) {
  final kind = jStr(n, ['data.kind', 'kind']);
  if (kind.isNotEmpty) return kind;
  return jStr(n, ['data.templateKey']).startsWith('report.') ? 'report' : '';
}

NotificationTarget targetForNotification(Json n) {
  final type = jStr(n, ['type', 'data.type']).toUpperCase();
  if (type == NotificationTypes.advertisement) return NotificationTarget.offers;
  // Only a chat message opens the chat. Q&A, report-request and AI notices are also of type
  // MESSAGE and carry a sender, but their `data.kind` says what they are (QA_ANSWERED, …).
  final kind = notificationKind(n).toUpperCase();
  final isChat = kind.isEmpty || kind == 'MESSAGE';
  if (type == NotificationTypes.message && isChat && jStr(n, ['senderId', 'data.senderId']).isNotEmpty) {
    return NotificationTarget.chat;
  }
  return NotificationTarget.notifications;
}

/// Which feature screen (ids in `features/shell/features.dart`, best first) a notification
/// is about, so its detail sheet can offer to open it. Empty = nothing to open.
List<String> featuresForNotification(Json n) {
  final type = jStr(n, ['type', 'data.type']).toUpperCase();
  final kind = notificationKind(n).toLowerCase();
  // Cash office: a closed or confirmed drawer, a take-back asked or decided. The office lands on
  // "Cash office", a cashier on the drawer or on the receipts (whichever feature the role has).
  if (kind == 'cash-session') return const ['cash-office', 'cash-drawer'];
  if (kind == 'cash-reversal') return const ['cash-office', 'cash-receipts', 'plan-payments'];
  if (type == NotificationTypes.transport || kind.startsWith('transport')) return const ['transport', 'my-van'];
  if (kind.startsWith('ptm')) return const ['ptm'];
  if (kind.startsWith('live_class') || kind.startsWith('live-class')) return const ['live-classes'];
  if (kind.startsWith('qa')) return const ['qa', 'class-qa'];
  if (type == NotificationTypes.reportReady || kind.startsWith('report')) return const ['reports'];
  if (type == NotificationTypes.feeDue || kind.startsWith('fee')) return const ['fees', 'fee-collection'];
  if (type == NotificationTypes.homework || kind.startsWith('homework')) return const ['homework'];
  if (kind == 'timetable') return const ['timetable'];
  if (type == NotificationTypes.result) return const ['results'];
  if (type == NotificationTypes.attendanceAlert) return const ['attendance'];
  if (kind.startsWith('alumni')) return const ['alumni-mentorship', 'alumni', 'alumni-feed'];
  if (kind.startsWith('library')) return const ['library'];
  if (kind.startsWith('canteen')) return const ['canteen'];
  if (type == NotificationTypes.announcement && (kind == 'announcement' || jStr(n, ['data.announcementId']).isNotEmpty)) {
    return const ['notices'];
  }
  return const [];
}

/// Glue between realtime/FCM and the UI: keeps badge counts fresh, shows a
/// local notification for each new one (respecting per-type sound settings)
/// and tells open lists to reload.
class NotificationCenter extends StateNotifier<Unread> {
  NotificationCenter(this.ref) : super(const Unread());
  final Ref ref;
  final _subs = <StreamSubscription<dynamic>>[];
  final _seen = <String>{};
  final _incoming = StreamController<Json>.broadcast();

  /// The chat currently on screen (no banner for its messages).
  String? activeChatUserId;

  /// Fires for every new notification (lists listen to refresh themselves).
  Stream<Json> get incoming => _incoming.stream;

  /// Kept from [start]: the link also drops while the app itself is being closed.
  RealtimeService? _rt;

  void start() {
    if (_subs.isNotEmpty) return;
    final rt = ref.read(realtimeProvider);
    _rt = rt;
    final push = ref.read(pushProvider);
    _subs
      ..add(rt.on(SocketEvents.notificationNew).listen(_onNotification))
      ..add(push.foregroundMessages.listen(_onNotification))
      ..add(rt.on(SocketEvents.messageNew).listen(_onMessage))
      // Read on another device (web): keep the badge in step.
      ..add(rt.on(SocketEvents.notificationRead).listen((e) {
        final n = jNum(e, ['unreadCount']);
        if (n != null && mounted) state = state.copyWith(notifications: n.toInt());
      }));
    // Back online after a gap: notifications sent meanwhile never came over the socket.
    rt.connected.addListener(_onLink);
    refresh();
  }

  void _onLink() {
    if (_rt?.connected.value ?? false) refresh();
  }

  void stop() {
    _rt?.connected.removeListener(_onLink);
    for (final s in _subs) {
      s.cancel();
    }
    _subs.clear();
    _seen.clear();
    if (mounted) state = const Unread();
  }

  Future<void> refresh() async {
    final api = ref.read(apiProvider);
    try {
      final n = await api.get(ApiConstants.notificationsUnread);
      final c = _count(n);
      if (mounted) state = state.copyWith(notifications: c);
    } catch (_) {}
    // Chat is only for school accounts (not the platform owner, a van driver, an alumnus or a cash desk).
    final role = ref.read(currentUserProvider)?.role;
    if (role != null && !role.hasChat) return;
    try {
      final m = await api.get(ApiConstants.messagesUnread);
      final c = _count(m);
      if (mounted) state = state.copyWith(messages: c);
    } catch (_) {}
  }

  int _count(ApiResult r) =>
      r.data is num ? (r.data as num).toInt() : jInt(r.data, ['count', 'messages', 'unreadCount', 'unread', 'total']);

  void _onNotification(Json raw) {
    final n = asJson(raw['notification'] ?? raw);
    final id = jStr(n, ['id', 'notificationId']);
    if (id.isNotEmpty && !_seen.add(id)) return; // socket + FCM delivered the same one
    if (_seen.length > 200) _seen.remove(_seen.first);
    if (!mounted) return;
    state = state.copyWith(notifications: state.notifications + 1);
    _incoming.add(n);
    final type = jStr(n, ['type', 'data.type']);
    ref.read(pushProvider).show(
          title: jStr(n, ['title'], 'Acadivo'),
          body: jStr(n, ['body', 'message']),
          sound: ref.read(settingsProvider).soundFor(type),
          payload: {'id': id, 'type': type, 'senderId': jStr(n, ['senderId', 'data.senderId'])},
        );
  }

  void _onMessage(Json raw) {
    final m = asJson(raw['message'] ?? raw);
    final sender = jStr(m, ['senderId', 'sender.id']);
    if (sender.isEmpty || sender == myId || sender == activeChatUserId || !mounted) return;
    state = state.copyWith(messages: state.messages + 1);
  }

  /// Signed-in user's id (own messages never count as unread).
  String myId = '';

  void markNotificationsRead([int count = 1]) {
    if (!mounted) return;
    state = state.copyWith(notifications: (state.notifications - count).clamp(0, 1 << 30));
  }

  void clearNotifications() {
    if (mounted) state = state.copyWith(notifications: 0);
  }

  @override
  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
    _incoming.close();
    super.dispose();
  }
}

final notificationCenterProvider =
    StateNotifierProvider<NotificationCenter, Unread>((ref) => NotificationCenter(ref));
