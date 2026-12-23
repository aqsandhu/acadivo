import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/push.dart';
import '../../core/realtime.dart';
import '../../core/repo.dart';
import '../../core/router.dart';
import '../../core/settings.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../chat/conversations.dart';
import '../common/widgets.dart';
import '../notifications/notification_center.dart';
import '../notifications/notifications_screen.dart';
import '../settings/settings_screen.dart';
import 'child_provider.dart';
import 'dashboards.dart';
import 'features.dart';

/// The signed-in app: Home (role dashboard) · Messages · Alerts · More.
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});
  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> with WidgetsBindingObserver {
  int _tab = 0;
  final _built = <int>{0};
  StreamSubscription<Json>? _tapSub;
  ProviderSubscription<String>? _langSub;
  late final NotificationCenter _center;
  late final RealtimeService _realtime;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
    _center = ref.read(notificationCenterProvider.notifier);
    _realtime = ref.read(realtimeProvider);
    WidgetsBinding.instance.addPostFrameCallback((_) => _startSession());
  }

  /// Everything that should run only while someone is signed in.
  void _startSession() {
    if (!mounted) return;
    final user = ref.read(currentUserProvider);
    final api = ref.read(apiProvider);
    final push = ref.read(pushProvider);
    final superAdmin = user?.role == UserRole.superAdmin;
    _center.myId = user?.id ?? '';
    if (!superAdmin) {
      _realtime.freshToken = () async {
        // Any authorised call refreshes an expired access token first.
        await api.get(ApiConstants.notificationsUnread);
        return api.tokens.accessToken;
      };
      _realtime.connect();
      _center.start();
      loadSoundSettings(ref);
    }
    syncLanguage(ref);
    _langSub = ref.listenManual<String>(settingsProvider.select((s) => s.locale.languageCode), (prev, next) {
      if (prev != null && prev != next) saveLanguage(ref, next);
    });
    push.register(api);
    ref.read(authProvider.notifier).beforeLogout = () async {
      await push.unregister(api);
      _realtime.disconnect();
      _center.stop();
    };
    _tapSub = push.taps.listen(_onNotificationTap);
    ref.read(repoProvider).flushQueue();
  }

  void _onNotificationTap(Json n) {
    if (!mounted) return;
    switch (targetForNotification(n)) {
      case NotificationTarget.offers:
        context.push(Routes.offers);
      case NotificationTarget.chat:
        context.push(Routes.chat(jStr(n, ['senderId', 'data.senderId'])));
      case NotificationTarget.notifications:
        setState(() {
          _tab = 2;
          _built.add(2);
        });
    }
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed) {
      _realtime.connect();
      _center.refresh();
      ref.read(repoProvider).flushQueue();
    }
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _tapSub?.cancel();
    _langSub?.close();
    super.dispose();
  }

  void _select(int i) => setState(() {
        _tab = i;
        _built.add(i);
      });

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(currentUserProvider);
    if (user == null) return const SizedBox.shrink();
    final unread = ref.watch(notificationCenterProvider);
    // Chat is for class life: not for the platform owner, a van driver or an alumnus.
    final messaging = !const [UserRole.superAdmin, UserRole.driver, UserRole.alumni].contains(user.role);

    // Back online: send anything that was saved while offline.
    ref.listen(onlineProvider, (prev, now) async {
      if (prev == false && now) {
        final sent = await ref.read(repoProvider).flushQueue();
        if (sent > 0 && context.mounted) {
          showToast(context, context.tr('{n} saved items were sent', {'n': sent}));
        }
        _center.refresh();
      }
    });

    final titles = ['Acadivo', context.tr('Messages'), context.tr('Notifications'), context.tr('More')];
    final pages = <Widget>[
      const DashboardTab(),
      messaging ? const ConversationsList() : EmptyState(message: context.tr('Messages are for school accounts'), icon: Icons.forum_outlined),
      const NotificationsList(),
      const _MoreTab(),
    ];
    return Scaffold(
      appBar: AppBar(
        title: _tab == 0
            ? Row(children: [
                Icon(Icons.school_rounded, color: Theme.of(context).colorScheme.primary),
                const SizedBox(width: 8),
                const Text('Acadivo', style: TextStyle(fontWeight: FontWeight.w800, fontFamily: 'Roboto', height: 1.2)),
              ])
            : Text(titles[_tab]),
      ),
      body: IndexedStack(
        index: _tab,
        children: [for (var i = 0; i < pages.length; i++) _built.contains(i) ? pages[i] : const SizedBox.shrink()],
      ),
      floatingActionButton: _tab == 1 && messaging
          ? FloatingActionButton.extended(
              key: const Key('new-message'),
              onPressed: () => push(context, const ContactPickerScreen()),
              icon: const Icon(Icons.edit_outlined),
              label: Text(context.tr('New message')),
            )
          : null,
      bottomNavigationBar: NavigationBar(
        // Roles without chat get no Messages tab (it would only be a dead end).
        selectedIndex: messaging ? _tab : (_tab == 0 ? 0 : _tab - 1),
        onDestinationSelected: (i) => _select(messaging || i == 0 ? i : i + 1),
        destinations: [
          NavigationDestination(
              icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home_rounded), label: context.tr('Home')),
          if (messaging)
          NavigationDestination(
            icon: Badge(
                isLabelVisible: unread.messages > 0,
                label: Text('${unread.messages}'),
                child: const Icon(Icons.chat_bubble_outline_rounded)),
            selectedIcon: const Icon(Icons.chat_bubble_rounded),
            label: context.tr('Messages'),
          ),
          NavigationDestination(
            icon: Badge(
                key: const Key('alerts-badge'),
                isLabelVisible: unread.notifications > 0,
                label: Text('${unread.notifications}'),
                child: const Icon(Icons.notifications_none_rounded)),
            selectedIcon: const Icon(Icons.notifications_rounded),
            label: context.tr('Alerts'),
          ),
          NavigationDestination(
              icon: const Icon(Icons.menu_rounded), selectedIcon: const Icon(Icons.menu_open_rounded), label: context.tr('More')),
        ],
      ),
    );
  }
}

/// Profile, every feature of the role, settings, offers and sign-out.
class _MoreTab extends ConsumerWidget {
  const _MoreTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider)!;
    final settings = ref.watch(settingsProvider);
    final ctrl = ref.read(settingsProvider.notifier);
    final t = Theme.of(context);
    final pending = ref.watch(repoProvider).pendingWrites.length;

    // Parent: features act on the selected child (first child by default).
    Json? child;
    if (user.role == UserRole.parent) {
      final kids = jList(jAt(ref.watch(repoProvider).peek(ApiConstants.parentDashboard)?.data, 'children'));
      final sel = ref.watch(selectedChildProvider);
      if (kids.isNotEmpty) child = kids.firstWhere((c) => jId(c) == sel, orElse: () => kids.first);
    }
    final features = featuresFor(user, child: child, permissions: ref.watch(superPermissionsProvider).valueOrNull);

    Widget tile(IconData icon, String title, {String? subtitle, Widget? trailing, VoidCallback? onTap, Color? color, Key? key}) =>
        ListTile(
          key: key,
          leading: Icon(icon, color: color),
          title: Text(title, style: color == null ? null : TextStyle(color: color)),
          subtitle: subtitle == null ? null : Text(subtitle),
          trailing: trailing ?? (onTap == null ? null : const Icon(Icons.chevron_right_rounded)),
          onTap: onTap,
        );

    return ListView(padding: kPagePadding, children: [
      AppCard(
        child: Row(children: [
          Avatar(name: user.fullName, url: user.avatar, radius: 28),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(user.fullName, style: t.textTheme.titleMedium),
              Text(user.uniqueId, textDirection: TextDirection.ltr, style: t.textTheme.bodyMedium?.copyWith(height: 1.3)),
              Text([context.tr(user.role.label), user.schoolName].where((e) => e.isNotEmpty).join(' · '),
                  style: t.textTheme.bodySmall),
            ]),
          ),
        ]),
      ),
      if (features.isNotEmpty) ...[
        SectionTitle(context.tr('All features')),
        AppCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            for (final f in features) tile(f.icon, context.tr(f.title), color: null, onTap: () => f.open(context)),
          ]),
        ),
      ],
      SectionTitle(context.tr('Settings')),
      AppCard(
        padding: EdgeInsets.zero,
        child: Column(children: [
          tile(
            Icons.language_rounded,
            context.tr('Language'),
            trailing: SegmentedButton<String>(
              showSelectedIcon: false,
              style: const ButtonStyle(visualDensity: VisualDensity.compact),
              segments: const [
                ButtonSegment(value: 'en', label: Text('English')),
                ButtonSegment(value: 'ur', label: Text('اردو', style: TextStyle(fontFamily: 'NotoNastaliqUrdu', height: 1.6))),
              ],
              selected: {settings.locale.languageCode},
              onSelectionChanged: (v) => ctrl.setLocale(Locale(v.first)),
            ),
          ),
          tile(
            Icons.dark_mode_outlined,
            context.tr('Dark mode'),
            trailing: DropdownButton<ThemeMode>(
              key: const Key('theme-mode'),
              value: settings.themeMode,
              underline: const SizedBox.shrink(),
              items: [
                DropdownMenuItem(value: ThemeMode.system, child: Text(context.tr('Same as phone'))),
                DropdownMenuItem(value: ThemeMode.light, child: Text(context.tr('Off'))),
                DropdownMenuItem(value: ThemeMode.dark, child: Text(context.tr('On'))),
              ],
              onChanged: (m) => ctrl.setTheme(m ?? ThemeMode.system),
            ),
          ),
          tile(Icons.volume_up_outlined, context.tr('Notification sound'),
              subtitle: context.tr(settings.soundEnabled ? 'On' : 'Off'),
              onTap: () => push(context, const NotificationSettingsScreen())),
          tile(Icons.lock_outline_rounded, context.tr('Change password'), onTap: () => push(context, const ChangePasswordScreen())),
          tile(Icons.verified_user_outlined, context.tr('Two-step sign in'),
              subtitle: context.tr(user.twoFactorEnabled ? 'On' : 'Off'),
              onTap: () => push(context, const TwoFactorSettingsScreen())),
        ]),
      ),
      const SizedBox(height: 14),
      AppCard(
        padding: EdgeInsets.zero,
        child: Column(children: [
          if (user.role != UserRole.superAdmin)
            tile(Icons.local_offer_outlined, context.tr('Offers'),
                key: const Key('more-offers'), onTap: () => context.push(Routes.offers)),
          if (pending > 0)
            tile(Icons.cloud_upload_outlined, context.tr('{n} items waiting to be sent', {'n': pending}),
                subtitle: context.tr('They will be sent when the internet is back')),
          tile(Icons.logout_rounded, context.tr('Sign out'), color: t.colorScheme.error, key: const Key('sign-out'), onTap: () async {
            if (await confirm(context, context.tr('Sign out?'), yes: context.tr('Sign out'))) {
              await ref.read(authProvider.notifier).logout();
            }
          }),
        ]),
      ),
      const SizedBox(height: 16),
      Center(child: Text('Acadivo 1.0.0', style: t.textTheme.labelSmall)),
    ]);
  }
}
