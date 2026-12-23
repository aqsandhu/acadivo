import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/router.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../shell/child_provider.dart';
import '../shell/dashboards.dart' show superPermissionsProvider;
import '../shell/features.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'notification_center.dart';

({IconData icon, Color color, String label}) notificationStyle(String type) => switch (type.toUpperCase()) {
      NotificationTypes.message => (icon: Icons.chat_bubble_outline_rounded, color: AppTheme.info, label: 'Messages'),
      NotificationTypes.announcement => (icon: Icons.campaign_outlined, color: AppTheme.seed, label: 'Announcements'),
      NotificationTypes.homework => (icon: Icons.menu_book_outlined, color: const Color(0xFF7A5AF8), label: 'Homework'),
      NotificationTypes.attendanceAlert => (icon: Icons.event_busy_outlined, color: AppTheme.danger, label: 'Attendance'),
      NotificationTypes.feeDue => (icon: Icons.payments_outlined, color: AppTheme.warning, label: 'Fees'),
      NotificationTypes.result => (icon: Icons.emoji_events_outlined, color: const Color(0xFF0BA5EC), label: 'Results'),
      NotificationTypes.reportReady => (icon: Icons.description_outlined, color: AppTheme.success, label: 'Reports'),
      NotificationTypes.timetableChange => (icon: Icons.schedule_rounded, color: const Color(0xFFEE46BC), label: 'Timetable'),
      NotificationTypes.advertisement => (icon: Icons.local_offer_outlined, color: const Color(0xFFF79009), label: 'Offers'),
      NotificationTypes.transport => (icon: Icons.directions_bus_outlined, color: const Color(0xFF0BA5EC), label: 'School van'),
      _ => (icon: Icons.notifications_none_rounded, color: AppTheme.seed, label: 'Notifications'),
    };

/// Some notices travel under a broader type (online classes and parent meetings as
/// TIMETABLE_CHANGE, alumni and library as ANNOUNCEMENT, canteen as FEE_DUE): label them by
/// what they are (`data.kind`, and `data.event` for alumni mentorship).
({IconData icon, Color color, String label}) notificationStyleFor(Json n) {
  final kind = jStr(n, ['data.kind', 'kind']).toLowerCase();
  final event = jStr(n, ['data.event']).toLowerCase();
  if (kind == 'alumni') {
    return event.startsWith('mentorship')
        ? (icon: Icons.handshake_outlined, color: const Color(0xFF7A5AF8), label: 'Mentorship')
        : (icon: Icons.school_outlined, color: const Color(0xFF7A5AF8), label: 'Alumni');
  }
  if (kind.startsWith('library')) return (icon: Icons.local_library_outlined, color: const Color(0xFF0BA5EC), label: 'Library');
  if (kind.startsWith('canteen')) return (icon: Icons.restaurant_outlined, color: AppTheme.warning, label: 'Canteen');
  if (kind.startsWith('live_class') || kind.startsWith('live-class')) return (icon: Icons.videocam_outlined, color: const Color(0xFFEE46BC), label: 'Online classes');
  if (kind.startsWith('ptm')) return (icon: Icons.groups_outlined, color: const Color(0xFFEE46BC), label: 'Parent meetings');
  return notificationStyle(jStr(n, ['type']));
}

/// Opens the right place for a tapped notification.
void openNotificationTarget(BuildContext context, Json n) {
  switch (targetForNotification(n)) {
    case NotificationTarget.offers:
      context.push(Routes.offers);
    case NotificationTarget.chat:
      context.push(Routes.chat(jStr(n, ['senderId', 'data.senderId']), jName(n['sender'])));
    case NotificationTarget.notifications:
      break;
  }
}

/// Notification history (everything ever received stays here).
class NotificationsList extends ConsumerStatefulWidget {
  const NotificationsList({super.key});
  @override
  ConsumerState<NotificationsList> createState() => _NotificationsListState();
}

class _NotificationsListState extends ConsumerState<NotificationsList> {
  final _list = GlobalKey<PagedListState>();
  final _readLocally = <String>{};
  StreamSubscription<Json>? _sub;
  bool _allRead = false;

  @override
  void initState() {
    super.initState();
    _sub = ref.read(notificationCenterProvider.notifier).incoming.listen((_) => _list.currentState?.reload());
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }

  Future<void> _open(Json n) async {
    final id = jId(n);
    final unread = !jBool(n, ['isRead', 'read']) && !_readLocally.contains(id) && !_allRead;
    if (unread && id.isNotEmpty) {
      setState(() => _readLocally.add(id));
      ref.read(notificationCenterProvider.notifier).markNotificationsRead();
      try {
        await ref.read(actionsProvider).markNotificationRead(id);
      } on ApiException catch (_) {}
    }
    if (!mounted) return;
    if (targetForNotification(n) == NotificationTarget.notifications) {
      _showDetail(n);
    } else {
      openNotificationTarget(context, n);
    }
  }

  /// The screen this notification is about, if this user has it (for a parent: of the child it names).
  Feature? _featureFor(Json n) {
    final ids = featuresForNotification(n);
    final user = ref.read(currentUserProvider);
    if (ids.isEmpty || user == null) return null;
    Json? child;
    if (user.role == UserRole.parent) {
      final kids = jList(jAt(ref.read(repoProvider).peek(ApiConstants.parentDashboard)?.data, 'children'));
      final named = jStr(n, ['data.studentId']);
      final want = named.isNotEmpty ? named : (ref.read(selectedChildProvider) ?? '');
      if (kids.isNotEmpty) child = kids.firstWhere((c) => jId(c) == want, orElse: () => kids.first);
    }
    final all = featuresFor(user, child: child, permissions: ref.read(superPermissionsProvider).valueOrNull);
    for (final id in ids) {
      for (final f in all) {
        if (f.id == id) return f;
      }
    }
    return null;
  }

  void _showDetail(Json n) {
    final st = notificationStyleFor(n);
    final feature = _featureFor(n);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (c) => SafeArea(
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Row(children: [
              Icon(st.icon, color: st.color),
              const SizedBox(width: 8),
              Text(c.tr(st.label), style: Theme.of(c).textTheme.labelLarge?.copyWith(color: st.color)),
              const Spacer(),
              Text(fmtDateTime(jDate(n, ['createdAt']), c.lang), style: Theme.of(c).textTheme.bodySmall),
            ]),
            const SizedBox(height: 12),
            Text(jStr(n, ['title']), textDirection: textDirectionOf(jStr(n, ['title'])), style: Theme.of(c).textTheme.titleLarge),
            const SizedBox(height: 8),
            SelectableText(jStr(n, ['body', 'message']),
                textDirection: textDirectionOf(jStr(n, ['body', 'message'])), style: Theme.of(c).textTheme.bodyLarge),
            if (feature != null) ...[
              const SizedBox(height: 16),
              FilledButton.icon(
                key: const Key('notification-open-feature'),
                onPressed: () {
                  Navigator.pop(c);
                  feature.open(context);
                },
                icon: Icon(feature.icon),
                label: Text(c.tr(feature.title)),
              ),
            ],
          ]),
        ),
      ),
    );
  }

  Future<void> markAllRead() async {
    final ok = await guard(context, () => ref.read(actionsProvider).markAllNotificationsRead());
    if (!ok || !mounted) return;
    setState(() => _allRead = true);
    ref.read(notificationCenterProvider.notifier).clearNotifications();
  }

  @override
  Widget build(BuildContext context) {
    final unreadCount = ref.watch(notificationCenterProvider.select((u) => u.notifications));
    return PagedList(
      key: _list,
      path: ApiConstants.notifications,
      hints: const ['notifications'],
      emptyMessage: context.tr('No notifications yet'),
      emptyIcon: Icons.notifications_none_rounded,
      header: unreadCount > 0 && !_allRead
          ? Align(
              alignment: AlignmentDirectional.centerEnd,
              child: TextButton.icon(
                onPressed: markAllRead,
                icon: const Icon(Icons.done_all_rounded, size: 18),
                label: Text(context.tr('Mark all as read')),
              ),
            )
          : null,
      itemBuilder: (context, n, _) {
        final st = notificationStyleFor(n);
        final read = _allRead || jBool(n, ['isRead', 'read']) || _readLocally.contains(jId(n));
        final s = Theme.of(context).colorScheme;
        return AppCard(
          onTap: () => _open(n),
          color: read ? null : s.primaryContainer.withValues(alpha: 0.35),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Container(
              padding: const EdgeInsets.all(9),
              decoration: BoxDecoration(color: st.color.withValues(alpha: 0.14), shape: BoxShape.circle),
              child: Icon(st.icon, color: st.color, size: 20),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(jStr(n, ['title']), textDirection: textDirectionOf(jStr(n, ['title'])),
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: Theme.of(context)
                            .textTheme
                            .titleSmall
                            ?.copyWith(fontWeight: read ? FontWeight.w500 : FontWeight.w700)),
                  ),
                  const SizedBox(width: 8),
                  Text(fmtAgo(jDate(n, ['createdAt']), context.lang), style: Theme.of(context).textTheme.labelSmall),
                ]),
                const SizedBox(height: 2),
                Text(jStr(n, ['body', 'message']),
                    textDirection: textDirectionOf(jStr(n, ['body', 'message'])),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant)),
              ]),
            ),
            if (!read)
              Padding(
                padding: const EdgeInsetsDirectional.only(start: 8, top: 6),
                child: CircleAvatar(radius: 4, backgroundColor: s.primary),
              ),
          ]),
        );
      },
    );
  }
}

/// Full-page version (opened from a push notification tap).
class NotificationsScreen extends StatelessWidget {
  const NotificationsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(context.tr('Notifications'))),
        body: const NotificationsList(),
      );
}
