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
import '../../core/theme.dart';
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
import 'shell_tab.dart';

/// The signed-in app: Home (role dashboard) · Messages · Alerts · More.
class HomeShell extends ConsumerStatefulWidget {
  const HomeShell({super.key});
  @override
  ConsumerState<HomeShell> createState() => _HomeShellState();
}

class _HomeShellState extends ConsumerState<HomeShell> with WidgetsBindingObserver {
  final _built = <int>{ShellTab.home};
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
        _select(ShellTab.alerts);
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

  void _select(int i) {
    Haptics.tick();
    ref.read(shellTabProvider.notifier).state = i;
  }

  @override
  Widget build(BuildContext context) {
    final user = ref.watch(currentUserProvider);
    if (user == null) return const SizedBox.shrink();
    final unread = ref.watch(notificationCenterProvider);
    // Chat is for class life: not for the platform owner, a van driver or an alumnus.
    final messaging = !const [UserRole.superAdmin, UserRole.driver, UserRole.alumni].contains(user.role);
    var tab = ref.watch(shellTabProvider);
    if (tab == ShellTab.messages && !messaging) tab = ShellTab.home;
    _built.add(tab);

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

    final s = Theme.of(context).colorScheme;
    final titles = ['Acadivo', context.tr('Messages'), context.tr('Notifications'), context.tr('More')];
    // Each tab keeps the colour of its area: home pine, messages teal, alerts rose, more slate.
    const tabAreas = [Area.pine, Area.teal, Area.rose, Area.slate];
    final tone = context.area(tabAreas[tab]);
    final pages = <Widget>[
      const DashboardTab(),
      messaging ? const ConversationsList() : EmptyState(message: context.tr('Messages are for school accounts'), icon: Icons.forum_outlined, area: Area.teal),
      const NotificationsList(),
      const _MoreTab(),
    ];
    Widget icon(IconData i, {int count = 0, Key? badgeKey}) => Badge(
        key: badgeKey, isLabelVisible: count > 0, label: Text(count > 99 ? '99+' : '$count'), child: Icon(i));
    return Scaffold(
      // Home has no app bar: the sky header is the top of the page.
      appBar: tab == ShellTab.home ? null : AreaAppBar(title: Text(titles[tab])),
      body: IndexedStack(
        index: tab,
        children: [for (var i = 0; i < pages.length; i++) _built.contains(i) ? pages[i] : const SizedBox.shrink()],
      ),
      floatingActionButton: tab == ShellTab.messages && messaging
          ? FloatingActionButton.extended(
              key: const Key('new-message'),
              backgroundColor: context.area(Area.teal).solid,
              foregroundColor: context.area(Area.teal).on,
              onPressed: () => push(context, const ContactPickerScreen()),
              icon: const Icon(Icons.edit_rounded),
              label: Text(context.tr('New message')),
            )
          : null,
      bottomNavigationBar: DecoratedBox(
        decoration: BoxDecoration(border: Border(top: BorderSide(color: s.outlineVariant))),
        child: NavigationBarTheme(
          data: NavigationBarTheme.of(context).copyWith(
            indicatorColor: tone.soft,
            iconTheme: WidgetStateProperty.resolveWith((st) =>
                IconThemeData(size: 24, color: st.contains(WidgetState.selected) ? tone.solid : s.onSurfaceVariant)),
          ),
          child: NavigationBar(
            // Roles without chat get no Messages tab (it would only be a dead end).
            selectedIndex: messaging ? tab : (tab == 0 ? 0 : tab - 1),
            onDestinationSelected: (i) => _select(messaging || i == 0 ? i : i + 1),
            destinations: [
              NavigationDestination(
                  icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home_rounded), label: context.tr('Home')),
              if (messaging)
                NavigationDestination(
                  icon: icon(Icons.chat_bubble_outline_rounded, count: unread.messages),
                  selectedIcon: icon(Icons.chat_bubble_rounded, count: unread.messages),
                  label: context.tr('Messages'),
                ),
              NavigationDestination(
                icon: icon(Icons.notifications_none_rounded, count: unread.notifications, badgeKey: const Key('alerts-badge')),
                selectedIcon: icon(Icons.notifications_rounded, count: unread.notifications),
                label: context.tr('Alerts'),
              ),
              NavigationDestination(
                  icon: const Icon(Icons.menu_rounded), selectedIcon: const Icon(Icons.menu_open_rounded), label: context.tr('More')),
            ],
          ),
        ),
      ),
    );
  }
}

/// Profile first, then settings (language, theme, sound, security), then every
/// feature of the role as grouped rows, and sign-out last, apart.
class _MoreTab extends ConsumerWidget {
  const _MoreTab();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider)!;
    final settings = ref.watch(settingsProvider);
    final ctrl = ref.read(settingsProvider.notifier);
    final t = Theme.of(context);
    final s = t.colorScheme;
    final pending = ref.watch(repoProvider).pendingWrites.length;

    // Parent: features act on the selected child (first child by default).
    Json? child;
    if (user.role == UserRole.parent) {
      final kids = jList(jAt(ref.watch(repoProvider).peek(ApiConstants.parentDashboard)?.data, 'children'));
      final sel = ref.watch(selectedChildProvider);
      if (kids.isNotEmpty) child = kids.firstWhere((c) => jId(c) == sel, orElse: () => kids.first);
    }
    final features = featuresFor(user,
        child: child, permissions: ref.watch(superPermissionsProvider).valueOrNull, canteenManager: ref.watch(canteenManagerProvider).valueOrNull ?? false);
    final sections = homeSections(user.role, features);

    Widget choice<T>({required Key key, required T value, required List<(T, String, bool)> options, required ValueChanged<T> onChanged}) =>
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 0, 14, 12),
          child: SizedBox(
            width: double.infinity,
            child: SegmentedButton<T>(
              key: key,
              showSelectedIcon: false,
              segments: [
                for (final (v, label, urdu) in options)
                  ButtonSegment(
                      value: v,
                      // One line always: a long label ("Same as phone") shrinks a little instead of wrapping.
                      label: FittedBox(
                          fit: BoxFit.scaleDown,
                          child: Text(label,
                              maxLines: 1, softWrap: false, style: urdu ? const TextStyle(fontFamily: AppTheme.urduFont, height: 1.6) : null))),
              ],
              style: const ButtonStyle(padding: WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 6))),
              selected: {value},
              onSelectionChanged: (v) {
                Haptics.tick();
                onChanged(v.first);
              },
            ),
          ),
        );

    return ListView(padding: kPagePadding, children: [
      AppCard(
        key: const Key('profile-card'),
        padding: const EdgeInsets.all(16),
        child: Row(children: [
          Container(
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: AppTheme.marigold, width: 2)),
            child: Avatar(name: user.fullName, url: user.avatar, radius: 28),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(user.fullName,
                  maxLines: 2, overflow: TextOverflow.ellipsis, style: writtenStyle(context, t.textTheme.titleLarge?.copyWith(fontSize: 18), user.fullName)),
              Text(unbroken(user.uniqueId),
                  textDirection: TextDirection.ltr,
                  maxLines: 1,
                  softWrap: false,
                  style: t.textTheme.bodyMedium?.copyWith(height: 1.3, fontWeight: FontWeight.w600, color: s.primary)),
              const SizedBox(height: 2),
              // Role and school each on a line of their own: a long school name ends in "…", it never wraps under the role.
              for (final line in [context.tr(user.role.label), user.schoolName].where((e) => e.isNotEmpty))
                Text(line, maxLines: 1, overflow: TextOverflow.ellipsis, style: writtenStyle(context, t.textTheme.bodySmall, line)),
            ]),
          ),
        ]),
      ),
      SectionTitle(context.tr('Settings')),
      AppCard(
        padding: const EdgeInsets.symmetric(vertical: 4),
        child: Column(children: [
          ListRow(area: Area.sky, icon: Icons.language_rounded, title: context.tr('Language')),
          choice<String>(
            key: const Key('language-choice'),
            value: settings.locale.languageCode,
            options: const [('en', 'English', false), ('ur', 'اردو', true)],
            onChanged: (v) => ctrl.setLocale(Locale(v)),
          ),
          const Divider(height: 1, indent: 66, endIndent: 14),
          ListRow(area: Area.indigo, icon: Icons.dark_mode_rounded, title: context.tr('Dark mode')),
          choice<ThemeMode>(
            key: const Key('theme-mode'),
            value: settings.themeMode,
            options: [
              (ThemeMode.system, context.tr('Same as phone'), false),
              (ThemeMode.light, context.tr('Off'), false),
              (ThemeMode.dark, context.tr('On'), false),
            ],
            onChanged: ctrl.setTheme,
          ),
          const Divider(height: 1, indent: 66, endIndent: 14),
          ListRow(
              area: Area.rose,
              icon: Icons.volume_up_rounded,
              title: context.tr('Notification sound'),
              subtitle: context.tr(settings.soundEnabled ? 'On' : 'Off'),
              onTap: () => push(context, const NotificationSettingsScreen())),
          const Divider(height: 1, indent: 66, endIndent: 14),
          ListRow(
              area: Area.slate,
              icon: Icons.lock_rounded,
              title: context.tr('Change password'),
              onTap: () => push(context, const ChangePasswordScreen())),
          const Divider(height: 1, indent: 66, endIndent: 14),
          ListRow(
              area: Area.leaf,
              icon: Icons.verified_user_rounded,
              title: context.tr('Two-step sign in'),
              subtitle: context.tr(user.twoFactorEnabled ? 'On' : 'Off'),
              onTap: () => push(context, const TwoFactorSettingsScreen())),
        ]),
      ),
      if (features.isNotEmpty) ...[
        SectionTitle(context.tr('All features')),
        for (final (i, sec) in sections.indexed) ...[
          if (sections.length > 1 && sec.title != 'What would you like to do?')
            Padding(
              padding: EdgeInsetsDirectional.fromSTEB(4, i == 0 ? 0 : 14, 4, 8),
              child: Text(context.tr(sec.title), style: t.textTheme.labelMedium?.copyWith(color: s.onSurfaceVariant)),
            )
          else if (i > 0)
            const SizedBox(height: 10),
          RowGroup(children: [
            for (final f in sec.features)
              ListRow(
                key: Key('more-feature-${f.id}'),
                area: f.area,
                icon: f.icon,
                title: context.tr(f.title),
                onTap: () => f.open(context),
              ),
          ]),
        ],
      ],
      if (user.role != UserRole.superAdmin || pending > 0) ...[
        const SizedBox(height: 22),
        RowGroup(children: [
          if (user.role != UserRole.superAdmin)
            ListRow(
                key: const Key('more-offers'),
                area: Area.rose,
                icon: Icons.local_offer_rounded,
                title: context.tr('Offers'),
                onTap: () => context.push(Routes.offers)),
          if (pending > 0)
            ListRow(
                area: Area.slate,
                icon: Icons.cloud_upload_rounded,
                title: context.tr('{n} items waiting to be sent', {'n': pending}),
                subtitle: context.tr('They will be sent when the internet is back')),
        ]),
      ],
      const SizedBox(height: 22),
      RowGroup(children: [
        ListRow(
            key: const Key('sign-out'),
            danger: true,
            icon: Icons.logout_rounded,
            title: context.tr('Sign out'),
            chevron: false,
            onTap: () async {
              if (await confirm(context, context.tr('Sign out?'), yes: context.tr('Sign out'))) {
                await ref.read(authProvider.notifier).logout();
              }
            }),
      ]),
      const SizedBox(height: 18),
      Center(child: Text('Acadivo 1.0.0', style: t.textTheme.labelSmall?.copyWith(color: s.onSurfaceVariant, fontWeight: FontWeight.w500))),
    ]);
  }
}
