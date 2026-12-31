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
import '../shell/dashboards.dart' show canteenManagerProvider, superPermissionsProvider;
import '../shell/features.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'notification_center.dart';

/// How a kind of notification looks: the icon and colour of its area of school life
/// (the same as the home tiles), and its name.
typedef NotificationStyle = ({IconData icon, Color color, String label, Area area});

NotificationStyle _style(Area area, IconData icon, String label) =>
    (icon: icon, color: AreaColors.light.of(area).solid, label: label, area: area);

NotificationStyle notificationStyle(String type) => switch (type.toUpperCase()) {
      NotificationTypes.message => _style(Area.teal, Icons.chat_bubble_rounded, 'Messages'),
      NotificationTypes.announcement => _style(Area.rose, Icons.campaign_rounded, 'Announcements'),
      NotificationTypes.homework => _style(Area.sky, Icons.menu_book_rounded, 'Homework'),
      NotificationTypes.attendanceAlert => _style(Area.leaf, Icons.event_available_rounded, 'Attendance'),
      NotificationTypes.feeDue => _style(Area.marigold, Icons.account_balance_wallet_rounded, 'Fees'),
      NotificationTypes.result => _style(Area.violet, Icons.emoji_events_rounded, 'Results'),
      NotificationTypes.reportReady => _style(Area.violet, Icons.description_rounded, 'Reports'),
      NotificationTypes.timetableChange => _style(Area.indigo, Icons.calendar_view_week_rounded, 'Timetable'),
      NotificationTypes.advertisement => _style(Area.rose, Icons.local_offer_rounded, 'Offers'),
      NotificationTypes.transport => _style(Area.marigold, Icons.directions_bus_rounded, 'School van'),
      _ => _style(Area.rose, Icons.notifications_rounded, 'Notifications'),
    };

/// Some notices travel under a broader type (online classes and parent meetings as
/// TIMETABLE_CHANGE, alumni and library as ANNOUNCEMENT, canteen as FEE_DUE): label them by
/// what they are (`data.kind`, and `data.event` for alumni mentorship).
NotificationStyle notificationStyleFor(Json n) {
  final kind = notificationKind(n).toLowerCase();
  final event = jStr(n, ['data.event']).toLowerCase();
  if (kind == 'alumni') {
    return event.startsWith('mentorship')
        ? _style(Area.coral, Icons.volunteer_activism_rounded, 'Mentorship')
        : _style(Area.indigo, Icons.diversity_3_rounded, 'Alumni');
  }
  if (kind == 'cash-session') return _style(Area.marigold, Icons.point_of_sale_rounded, 'Cash drawer');
  if (kind == 'cash-reversal') return _style(Area.marigold, Icons.undo_rounded, 'Receipt taken back');
  if (kind.startsWith('library')) return _style(Area.clay, Icons.local_library_rounded, 'Library');
  if (kind.startsWith('canteen')) return _style(Area.clay, Icons.restaurant_rounded, 'Canteen');
  if (kind.startsWith('live_class') || kind.startsWith('live-class')) return _style(Area.teal, Icons.videocam_rounded, 'Online classes');
  if (kind.startsWith('ptm')) return _style(Area.indigo, Icons.handshake_rounded, 'Parent meetings');
  if (kind.startsWith('report')) return notificationStyle(NotificationTypes.reportReady);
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
    final center = ref.read(notificationCenterProvider.notifier);
    _sub = center.incoming.listen((_) => _list.currentState?.reload());
    // The live count can miss notifications that came while the phone was offline or asleep:
    // opening the list always takes the real count from the server.
    Future.microtask(center.refresh);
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
      if (mounted) await ref.read(notificationCenterProvider.notifier).refresh();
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
    final all = featuresFor(user,
        child: child, permissions: ref.read(superPermissionsProvider).valueOrNull, canteenManager: ref.read(canteenManagerProvider).valueOrNull ?? true);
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
    final title = jStr(n, ['title']);
    final body = jStr(n, ['body', 'message']);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (c) {
        final t = Theme.of(c);
        return SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 24),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
              Row(children: [
                AreaIcon.soft(st.area, st.icon, size: 44),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(c.tr(st.label), style: t.textTheme.labelLarge?.copyWith(color: c.area(st.area).text)),
                    Text(c.dayTimeWords(jDate(n, ['createdAt'])), style: t.textTheme.bodySmall),
                  ]),
                ),
              ]),
              const SizedBox(height: 14),
              Text(title, textDirection: textDirectionOf(title), textAlign: appStart(context), style: writtenStyle(c, t.textTheme.titleLarge, title)),
              const SizedBox(height: 8),
              SelectableText(body, textDirection: textDirectionOf(body), style: writtenStyle(c, t.textTheme.bodyLarge, body)),
              if (feature != null) ...[
                const SizedBox(height: 20),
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
        );
      },
    );
  }

  Future<void> markAllRead() async {
    final ok = await guard(context, () => ref.read(actionsProvider).markAllNotificationsRead());
    if (!ok || !mounted) return;
    setState(() => _allRead = true);
    ref.read(notificationCenterProvider.notifier).clearNotifications();
  }

  bool _isToday(Json n) {
    final d = jDate(n, ['createdAt']);
    return d != null && sameDay(d, DateTime.now());
  }

  @override
  Widget build(BuildContext context) {
    final unreadCount = ref.watch(notificationCenterProvider.select((u) => u.notifications));
    final t = Theme.of(context);
    final s = t.colorScheme;
    return PagedList(
      key: _list,
      path: ApiConstants.notifications,
      hints: const ['notifications'],
      emptyBuilder: (context) => Padding(
        padding: const EdgeInsets.only(top: 40),
        child: FriendlyEmpty(
          area: Area.rose,
          title: context.tr('All quiet'),
          message: context.tr('No notifications yet. News from the school will appear here.'),
        ),
      ),
      header: unreadCount > 0 && !_allRead
          ? HintStrip(
              unreadCount == 1 ? context.tr('1 new notification') : context.tr('{n} new notifications', {'n': unreadCount}),
              icon: Icons.notifications_active_rounded,
              area: Area.rose,
              trailing: TextButton.icon(
                style: TextButton.styleFrom(
                    minimumSize: const Size(44, 40), padding: const EdgeInsets.symmetric(horizontal: 10), foregroundColor: context.area(Area.rose).text),
                onPressed: markAllRead,
                icon: const Icon(Icons.done_all_rounded, size: 18),
                label: Text(context.tr('Mark all as read')),
              ),
            )
          : null,
      // Two groups say enough: what came today, and everything before.
      groupHeader: (context, previous, n) {
        final today = _isToday(n);
        if (previous != null && _isToday(previous) == today) return null;
        return Padding(
          padding: EdgeInsetsDirectional.fromSTEB(4, previous == null ? 2 : 10, 4, 8),
          child: Text(context.tr(today ? 'Today' : 'Earlier'),
              key: Key(today ? 'notifications-today' : 'notifications-earlier'),
              style: t.textTheme.labelLarge?.copyWith(color: s.onSurfaceVariant)),
        );
      },
      itemBuilder: (context, n, _) {
        final st = notificationStyleFor(n);
        final read = _allRead || jBool(n, ['isRead', 'read']) || _readLocally.contains(jId(n));
        final tone = context.area(st.area);
        final title = jStr(n, ['title']);
        final body = jStr(n, ['body', 'message']);
        final at = jDate(n, ['createdAt']);
        return AppCard(
          onTap: () => _open(n),
          padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 14, 12),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Stack(clipBehavior: Clip.none, children: [
              AreaIcon(st.area, st.icon, size: 44, solid: !read),
              if (!read)
                PositionedDirectional(
                  top: -3,
                  end: -3,
                  child: Container(
                    key: const Key('notification-unread-dot'),
                    width: 12,
                    height: 12,
                    decoration: BoxDecoration(
                        color: AppTheme.marigold, shape: BoxShape.circle, border: Border.all(color: AppTheme.cardColor(s), width: 2)),
                  ),
                ),
            ]),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(
                    child: Text(context.tr(st.label),
                        maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall?.copyWith(color: tone.text, fontWeight: FontWeight.w700)),
                  ),
                  const SizedBox(width: 8),
                  Text(at != null && !sameDay(at, DateTime.now()) && daysFromToday(at) >= -6 ? context.dayWords(at) : fmtAgo(at, context.lang),
                      style: t.textTheme.labelSmall),
                ]),
                const SizedBox(height: 2),
                Text(title,
                    textDirection: textDirectionOf(title),
                    textAlign: appStart(context),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: writtenStyle(context, t.textTheme.titleSmall?.copyWith(fontWeight: read ? FontWeight.w500 : FontWeight.w700), title)),
                if (body.isNotEmpty) ...[
                  const SizedBox(height: 2),
                  Text(body,
                      textDirection: textDirectionOf(body),
                      textAlign: appStart(context),
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: writtenStyle(context, t.textTheme.bodyMedium?.copyWith(color: s.onSurfaceVariant), body)),
                ],
              ]),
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
        appBar: AreaAppBar(title: Text(context.tr('Notifications'))),
        body: const NotificationsList(),
      );
}
