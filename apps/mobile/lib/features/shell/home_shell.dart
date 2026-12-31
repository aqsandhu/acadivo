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

/// The signed-in app: Home (role dashboard) · the role's everyday jobs or Messages and Alerts · More
/// (see [shellBar]).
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
        final role = ref.read(currentUserProvider)?.role ?? UserRole.unknown;
        if (shellBar(role).contains(ShellTab.alerts)) {
          _select(ShellTab.alerts);
        } else {
          push(context, const AreaScope(area: Area.rose, child: NotificationsScreen()));
        }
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
    // Chat is for class life: not for the platform owner, a van driver, an alumnus or a cash desk.
    final messaging = user.role.hasChat;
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

    // The everyday jobs of this role that sit in the bar (the website's phone bar has the same ones).
    final jobIds = shellJobs[user.role] ?? const <String>[];
    var jobs = const <Feature?>[];
    if (jobIds.isNotEmpty) {
      Json? child;
      if (user.role == UserRole.parent) {
        final kids = jList(jAt(ref.watch(repoProvider).peek(ApiConstants.parentDashboard)?.data, 'children'));
        final sel = ref.watch(selectedChildProvider);
        if (kids.isNotEmpty) child = kids.firstWhere((c) => jId(c) == sel, orElse: () => kids.first);
      }
      final all = featuresFor(user,
          child: child, permissions: user.role == UserRole.superAdmin ? ref.watch(superPermissionsProvider).valueOrNull : null);
      jobs = [for (final id in jobIds) all.where((f) => f.id == id).firstOrNull];
    }
    Feature? jobOf(int t) => ShellTab.isJob(t) && t - ShellTab.job(0) < jobs.length ? jobs[t - ShellTab.job(0)] : null;
    // A helper super admin without the permission for a job has no cell for it.
    final bar = [for (final t in shellBar(user.role)) if (!ShellTab.isJob(t) || jobOf(t) != null) t];
    var tab = ref.watch(shellTabProvider);
    // A tab this role's bar does not have (a notification tap, an old state): its page opens on top instead.
    if (!bar.contains(tab)) tab = ShellTab.home;
    _built.add(tab);

    final s = Theme.of(context).colorScheme;
    // Each tab keeps the colour of its area: home pine, messages teal, alerts rose, more slate.
    final area = jobOf(tab)?.area ??
        switch (tab) { ShellTab.messages => Area.teal, ShellTab.alerts => Area.rose, ShellTab.more => Area.slate, _ => Area.pine };
    final tone = context.area(area);
    final title = switch (tab) {
      ShellTab.messages => context.tr('Messages'),
      ShellTab.alerts => context.tr('Notifications'),
      ShellTab.more => context.tr('More'),
      _ => 'Acadivo',
    };
    Widget page(int t) {
      final job = jobOf(t);
      if (job != null) {
        // The feature's own screen (with its own app bar and buttons), in its colour. A parent's
        // page belongs to the chosen child: another child, another page.
        return KeyedSubtree(
            key: ValueKey('tab-${job.id}-${ref.watch(selectedChildProvider) ?? ''}'),
            child: AreaScope(area: job.area, icon: job.icon, child: Builder(builder: job.builder)));
      }
      return switch (t) {
        ShellTab.messages => const ConversationsList(),
        ShellTab.alerts => const NotificationsList(),
        ShellTab.more => const _MoreTab(),
        _ => const DashboardTab(),
      };
    }

    Widget icon(IconData i, {int count = 0, Key? badgeKey, bool silent = false}) => Badge(
        key: badgeKey,
        isLabelVisible: count > 0,
        label: ExcludeSemantics(excluding: silent, child: Text(count > 99 ? '99+' : '$count')),
        child: Icon(i));
    // What waits behind More when Messages / Notifications have no cell of their own.
    final behindMore = (bar.contains(ShellTab.alerts) ? 0 : unread.notifications) + (messaging && !bar.contains(ShellTab.messages) ? unread.messages : 0);
    NavigationDestination cell(int t) {
      final job = jobOf(t);
      if (job != null) {
        return NavigationDestination(
            key: Key('tab-${job.id}'),
            icon: Icon(job.icon),
            label: context.tr(shellJobLabels[job.id] ?? job.title),
            tooltip: context.tr(job.title));
      }
      return switch (t) {
        ShellTab.messages => NavigationDestination(
            icon: icon(Icons.chat_bubble_outline_rounded, count: unread.messages),
            selectedIcon: icon(Icons.chat_bubble_rounded, count: unread.messages),
            label: context.tr('Messages'),
          ),
        ShellTab.alerts => NavigationDestination(
            icon: icon(Icons.notifications_none_rounded, count: unread.notifications, badgeKey: const Key('alerts-badge')),
            selectedIcon: icon(Icons.notifications_rounded, count: unread.notifications),
            label: context.tr('Alerts'),
          ),
        ShellTab.more => NavigationDestination(
            // The dot is a hint for the eye; the rows inside More say the numbers aloud.
            icon: icon(Icons.menu_rounded, count: behindMore, silent: true),
            selectedIcon: icon(Icons.menu_open_rounded, count: behindMore, silent: true),
            label: context.tr('More')),
        _ => NavigationDestination(
            icon: const Icon(Icons.home_outlined), selectedIcon: const Icon(Icons.home_rounded), label: context.tr('Home')),
      };
    }

    return Scaffold(
      // Home has no app bar: the sky header is the top of the page. A job tab brings its own.
      appBar: tab == ShellTab.home || ShellTab.isJob(tab) ? null : AreaAppBar(title: Text(title)),
      body: IndexedStack(
        index: bar.indexOf(tab),
        children: [for (final t in bar) _built.contains(t) ? page(t) : const SizedBox.shrink()],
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
            selectedIndex: bar.indexOf(tab),
            onDestinationSelected: (i) => _select(bar[i]),
            destinations: [for (final t in bar) cell(t)],
          ),
        ),
      ),
    );
  }
}

/// Messages on a page of their own, for roles whose bottom bar has no Messages cell.
class MessagesScreen extends StatelessWidget {
  const MessagesScreen({super.key});
  @override
  Widget build(BuildContext context) => AreaScope(
        area: Area.teal,
        child: Scaffold(
          appBar: AreaAppBar(title: Text(context.tr('Messages'))),
          body: const ConversationsList(),
          floatingActionButton: FloatingActionButton.extended(
            key: const Key('new-message'),
            backgroundColor: context.area(Area.teal).solid,
            foregroundColor: context.area(Area.teal).on,
            onPressed: () => push(context, const ContactPickerScreen()),
            icon: const Icon(Icons.edit_rounded),
            label: Text(context.tr('New message')),
          ),
        ),
      );
}

final _featureQueryProvider = StateProvider.autoDispose<String>((ref) => '');

/// The features whose name (English, or as shown in the app's language) or id holds every word typed.
List<Feature> findFeatures(List<Feature> features, String query, String Function(String english) shown) {
  final words = query.toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
  if (words.isEmpty) return features;
  return [
    for (final f in features)
      if (words.every((w) => '${f.title} ${shown(f.title)} ${f.id}'.toLowerCase().contains(w))) f,
  ];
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
    final bar = shellBar(user.role);
    final unread = ref.watch(notificationCenterProvider);
    // Offers are for the school's families and staff: not the platform owner, a van driver or an alumnus (as on the website).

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
    final query = ref.watch(_featureQueryProvider).trim();
    final found = query.isEmpty ? null : findFeatures(features, query, (en) => context.tr(en));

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

    return ListView(key: const Key('more-list'), padding: kPagePadding, children: [
      AppCard(
        key: const Key('profile-card'),
        padding: const EdgeInsets.all(16),
        // The website's "My profile": the person's own name and email.
        onTap: () => push(context, const EditProfileScreen()),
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
          Semantics(label: context.tr('My profile'), child: Icon(Icons.edit_rounded, size: 20, color: s.onSurfaceVariant)),
        ]),
      ),
      if (!bar.contains(ShellTab.alerts) || (user.role.hasChat && !bar.contains(ShellTab.messages))) ...[
        const SizedBox(height: 12),
        RowGroup(children: [
          if (user.role.hasChat && !bar.contains(ShellTab.messages))
            ListRow(
                key: const Key('more-messages'),
                area: Area.teal,
                icon: Icons.chat_bubble_rounded,
                title: context.tr('Messages'),
                count: unread.messages,
                onTap: () => push(context, const MessagesScreen())),
          if (!bar.contains(ShellTab.alerts))
            ListRow(
                key: const Key('more-notifications'),
                area: Area.rose,
                icon: Icons.notifications_rounded,
                title: context.tr('Notifications'),
                count: unread.notifications,
                onTap: () => push(context, const AreaScope(area: Area.rose, child: NotificationsScreen()))),
        ]),
      ],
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
        // A long list gets a finder (the website's "find a page"): type a word, English or Urdu.
        if (features.length > 6)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: TextField(
              key: const Key('feature-search'),
              onChanged: (v) => ref.read(_featureQueryProvider.notifier).state = v,
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(hintText: context.tr('Find a feature'), prefixIcon: const Icon(Icons.search_rounded)),
            ),
          ),
        if (found != null)
          found.isEmpty
              ? Padding(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  child: Text(context.tr('Nothing matches "{q}"', {'q': query}),
                      textAlign: TextAlign.center, style: t.textTheme.bodyMedium?.copyWith(color: s.onSurfaceVariant)),
                )
              : RowGroup(children: [
                  for (final f in found)
                    ListRow(
                      key: Key('more-feature-${f.id}'),
                      area: f.area,
                      icon: f.icon,
                      title: context.tr(f.title),
                      onTap: () => f.open(context),
                    ),
                ]),
        for (final (i, sec) in found != null ? const <(int, FeatureSection)>[] : sections.indexed) ...[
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
      if (user.role.hasOffers || pending > 0) ...[
        const SizedBox(height: 22),
        RowGroup(children: [
          if (user.role.hasOffers)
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
