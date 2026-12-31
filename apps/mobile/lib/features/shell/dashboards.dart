import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../models/user.dart';
import '../../core/school_day.dart';
import '../attendance/mark_attendance.dart';
import '../auth/auth_controller.dart';
import '../../services/app_actions.dart';
import '../cash/cash_common.dart';
import '../cash/cash_home.dart';
import '../cash/cash_office.dart';
import '../cash/plan_desk.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../fees/fees_screen.dart';
import '../homework/homework_screens.dart';
import '../notices/noticeboard.dart';
import '../notifications/notification_center.dart';
import '../notifications/notifications_screen.dart';
import '../qa/qa_screens.dart';
import '../reports/report_screens.dart';
import '../timetable/timetable_screen.dart';
import 'child_provider.dart';
import '../transport/transport_screens.dart';
import 'features.dart';
import 'needs.dart';
import 'shell_tab.dart';
import 'sky_header.dart';
import 'today_cards.dart';

/// Sub-permissions of the signed-in super admin (`null` = owner, everything).
final superPermissionsProvider = FutureProvider.autoDispose<Set<String>?>((ref) async {
  final user = ref.watch(currentUserProvider);
  if (user?.role != UserRole.superAdmin) return null;
  try {
    final d = await ref.watch(repoProvider).fetch(ApiConstants.superMe);
    if (jBool(d.data, ['isOwner', 'profile.isOwner', 'superAdminProfile.isOwner'])) return null;
    final p = jAny(d.data, ['permissions', 'profile.permissions', 'superAdminProfile.permissions']);
    return p is List ? p.map((e) => e.toString()).toSet() : null;
  } catch (_) {
    return user!.permissionsKnown && !user.isOwner ? user.permissions.toSet() : null;
  }
});

/// Whether the signed-in teacher runs the canteen counter (chosen by the office). Decides if the
/// Canteen tile is shown to a teacher; false for everybody else and while it is not known.
final canteenManagerProvider = FutureProvider.autoDispose<bool>((ref) async {
  final user = ref.watch(currentUserProvider);
  if (user?.role != UserRole.teacher) return false;
  try {
    final d = await ref.watch(repoProvider).fetch(ApiConstants.canteenAccess);
    return jBool(d.data, ['canManage']);
  } catch (_) {
    return false;
  }
});

/// Home tab: picks the dashboard for the signed-in role.
class DashboardTab extends ConsumerWidget {
  const DashboardTab({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final user = ref.watch(currentUserProvider);
    if (user == null) return const SizedBox.shrink();
    return switch (user.role) {
      UserRole.student => _StudentDashboard(user: user),
      UserRole.parent => _ParentDashboard(user: user),
      UserRole.teacher => _TeacherDashboard(user: user),
      UserRole.principal => _PrincipalDashboard(user: user),
      UserRole.admin => _AdminDashboard(user: user),
      UserRole.superAdmin => _SuperDashboard(user: user),
      // A driver's home is the trip itself; an alumnus lands on events and news.
      UserRole.driver => _DriverHome(user: user),
      UserRole.alumni => _AlumniDashboard(user: user),
      // A cashier's home starts with the drawer: open or closed decides the whole day.
      UserRole.cashier || UserRole.superCashier => _CashierDashboard(user: user),
      UserRole.unknown => const SizedBox.shrink(),
    };
  }
}

/// The scrolling home page: the sky header with the greeting, then [children]
/// (each rises in once, 40 ms apart).
class HomeScroll extends ConsumerWidget {
  const HomeScroll({super.key, required this.user, required this.children, this.subtitle, this.fromCache = false});
  final AppUser user;

  /// Line under the name (default: role · school).
  final String? subtitle;
  final List<Widget> children;

  /// The data on screen is the saved copy: say so under the header.
  final bool fromCache;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // Urdu: role and school on their own lines (a mixed Urdu · English line breaks apart when it wraps).
    final line = subtitle ?? [context.tr(user.role.label), user.schoolName].where((e) => e.isNotEmpty).join(context.isUrdu ? '\n' : ' · ');
    return CustomScrollView(
      physics: const AlwaysScrollableScrollPhysics(),
      slivers: [
        SkyHeader(
          greeting: context.tr(homeGreeting()),
          title: user.fullName,
          subtitle: line,
          trailing: Row(mainAxisSize: MainAxisSize.min, children: [
            // No Alerts cell in this role's bottom bar: the bell lives here, like on the website.
            if (!shellBar(user.role).contains(ShellTab.alerts)) ...[const HomeBell(), const SizedBox(width: 10)],
            Semantics(
              button: true,
              label: context.tr('My profile and settings'),
              child: GestureDetector(
                key: const Key('home-avatar'),
                onTap: () => ref.read(shellTabProvider.notifier).state = ShellTab.more,
                child: Container(
                  padding: const EdgeInsets.all(2.5),
                  decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.92), shape: BoxShape.circle),
                  child: Avatar(name: user.fullName, url: user.avatar, radius: 21),
                ),
              ),
            ),
          ]),
        ),
        if (fromCache) const SliverToBoxAdapter(child: SavedDataStrip()),
        SliverPadding(
          padding: const EdgeInsets.fromLTRB(16, 2, 16, 28),
          sliver: SliverList.list(children: staggered(children)),
        ),
      ],
    );
  }
}

/// The bell on a home screen, with the number of unread notifications. Opens the notifications page.
class HomeBell extends ConsumerWidget {
  const HomeBell({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final n = ref.watch(notificationCenterProvider).notifications;
    return Semantics(
      button: true,
      label: n > 0 ? '${context.tr('Notifications')}, $n' : context.tr('Notifications'),
      child: GestureDetector(
        key: const Key('home-bell'),
        onTap: () => push(context, const AreaScope(area: Area.rose, child: NotificationsScreen())),
        child: Badge(
          key: const Key('alerts-badge'),
          isLabelVisible: n > 0,
          label: Text(n > 99 ? '99+' : '$n'),
          child: Container(
            width: 47,
            height: 47,
            decoration: BoxDecoration(color: Colors.white.withValues(alpha: 0.92), shape: BoxShape.circle),
            child: const Icon(Icons.notifications_rounded, size: 24, color: Colors.black87),
          ),
        ),
      ),
    );
  }
}

/// A role's dashboard resource inside [HomeScroll]; the header is there from
/// the first frame (skeleton below it while loading).
class _HomeResource extends StatelessWidget {
  const _HomeResource({required this.user, required this.path, required this.builder, this.subtitle});
  final AppUser user;
  final String path;
  final String? subtitle;

  /// Returns the header's subtitle (or null for the default) and the page's blocks.
  final (String?, List<Widget>) Function(BuildContext context, Json data) builder;

  @override
  Widget build(BuildContext context) => ResourceView(
        path: path,
        refreshOnReturn: true,
        showSavedStrip: false,
        loadingBuilder: (_) => HomeScroll(user: user, subtitle: subtitle, children: const [SizedBox(height: 14), SkeletonHome()]),
        errorBuilder: (_, e, retry) => HomeScroll(
          user: user,
          subtitle: subtitle,
          children: [SizedBox(height: 360, child: ErrorState(error: e, onRetry: retry))],
        ),
        builder: (context, d, _) {
          final (sub, blocks) = builder(context, d.map);
          return HomeScroll(user: user, subtitle: sub ?? subtitle, fromCache: d.fromCache, children: blocks);
        },
      );
}

/// "What needs you now" for [role]: only rows whose feature this user has.
Widget _needsCard(BuildContext context, List<Need> needs, List<Feature> features) {
  final byId = {for (final f in features) f.id: f};
  return Padding(
    padding: const EdgeInsets.only(top: 14),
    child: NeedsYouCard(items: [
      for (final n in needs)
        if (byId.containsKey(n.feature))
          NeedItem(
            id: n.id,
            area: n.area,
            icon: n.icon,
            text: context.tr(n.text, n.args),
            action: context.tr(n.action),
            onTap: () => byId[n.feature]!.open(context),
          ),
    ]),
  );
}

/// The tile blocks of a home screen. [only] picks the daily block (`true`) or
/// the rest (`false`).
List<Widget> _tiles(BuildContext context, List<FeatureSection> sections, {required bool primary, Map<String, int> badges = const {}}) => [
      for (final sec in sections.where((x) => x.primary == primary)) ...[
        SectionTitle(context.tr(sec.title)),
        FeatureTileGrid(
          solid: sec.primary,
          children: [
            for (final f in sec.features)
              FeatureTile(
                key: Key('feature-${f.id}'),
                label: context.tr(f.title),
                icon: f.icon,
                area: f.area,
                solid: sec.primary,
                count: badges[f.id] ?? 0,
                onTap: () => f.open(context),
              ),
          ],
        ),
      ],
    ];

void _openFeature(BuildContext context, List<Feature> features, String id) {
  for (final f in features) {
    if (f.id == id) return f.open(context);
  }
}

/// School cashier and platform cashier: the drawer first, what waits, the daily jobs, the
/// takings of today and this month, the latest receipts.
class _CashierDashboard extends ConsumerWidget {
  const _CashierDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final features = featuresFor(user);
    final sections = homeSections(user.role, features);
    final platform = user.role == UserRole.superCashier;
    final subtitle = platform ? context.dot([context.tr(user.role.label), context.tr('Acadivo platform')]) : null;
    final view = GlobalKey<ResourceViewState>();
    void reload() {
      ref.invalidate(cashDrawerProvider);
      view.currentState?.reload();
    }

    return ResourceView(
      key: view,
      path: ApiConstants.cashDashboard,
      refreshOnReturn: true,
      refreshOn: AppActions.moneyMoved,
      showSavedStrip: false,
      loadingBuilder: (_) => HomeScroll(user: user, subtitle: subtitle, children: const [SizedBox(height: 14), SkeletonHome()]),
      errorBuilder: (_, e, retry) => HomeScroll(user: user, subtitle: subtitle, children: [SizedBox(height: 360, child: ErrorState(error: e, onRetry: retry))]),
      builder: (context, d, _) {
        final data = d.map;
        final needs = needsFor(user.role, data);
        final dueStudents = jInt(data, ['dues.students']);
        return HomeScroll(user: user, subtitle: subtitle, fromCache: d.fromCache, children: [
          Padding(
            padding: const EdgeInsets.only(top: 14),
            child: DrawerStateCard(session: asJson(data['session']), onSee: () => _openFeature(context, features, 'cash-drawer'), onChanged: reload),
          ),
          if (needs.isNotEmpty) _needsCard(context, needs, features),
          ..._tiles(context, sections, primary: true),
          if (!platform && dueStudents > 0) ...[
            const SizedBox(height: 14),
            DuesLine(students: dueStudents, amount: jNum(data, ['dues.amount']) ?? 0, onTap: () => _openFeature(context, features, 'cash-dues')),
          ],
          SectionTitle(context.tr(platform ? 'Plan money received' : 'Money received')),
          TakingsTiles(data: data, onReceipts: () => _openFeature(context, features, platform ? 'plan-payments' : 'cash-receipts')),
          LatestReceipts(
            receipts: jList(data['recent']),
            onSeeAll: () => _openFeature(context, features, platform ? 'plan-payments' : 'cash-receipts'),
            onChanged: reload,
            emptyMessage: platform ? context.tr('No plan payment yet today. The first one you receive appears here.') : null,
          ),
          if (platform && jInt(data, ['expiring.schools']) > 0)
            Padding(
              padding: const EdgeInsets.only(top: 14),
              child: ListRowCard(
                key: const Key('plans-ending-card'),
                icon: Icons.hourglass_bottom_rounded,
                title: context.tr('See the schools whose plan ends soon'),
                onTap: () => push(context, const AreaScope(area: Area.marigold, icon: Icons.workspace_premium_rounded, child: SchoolPlansScreen(initialFilter: 'expiring'))),
              ),
            ),
        ]);
      },
    );
  }
}

/// A single tappable row in its own card.
class ListRowCard extends StatelessWidget {
  const ListRowCard({super.key, required this.icon, required this.title, required this.onTap});
  final IconData icon;
  final String title;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => RowGroup(children: [ListRow(area: Area.marigold, icon: icon, title: title, onTap: onTap)]);
}

class _AlumniDashboard extends StatelessWidget {
  const _AlumniDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final features = featuresFor(user);
    return HomeScroll(user: user, children: [
      Padding(
        padding: const EdgeInsets.only(top: 14),
        child: AppCard(
          key: const Key('alumni-welcome'),
          onTap: () => _openFeature(context, features, 'alumni-feed'),
          child: Row(children: [
            const AreaIcon(Area.indigo, Icons.event_rounded, size: 48),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr('Welcome back to your school'), style: Theme.of(context).textTheme.titleMedium),
                Text(context.tr('See what is happening: events, news and jobs from your school family.'),
                    style: Theme.of(context).textTheme.bodySmall),
              ]),
            ),
            const Chevron(),
          ]),
        ),
      ),
      ..._tiles(context, homeSections(user.role, features), primary: true),
      _NextAlumniEvent(onOpen: () => _openFeature(context, features, 'alumni-feed')),
    ]);
  }
}

/// The next event of the alumni network (from the events list): what, when and where. Tapping
/// opens "Events & news". Takes no room while loading or when no event is coming.
class _NextAlumniEvent extends ConsumerStatefulWidget {
  const _NextAlumniEvent({required this.onOpen});
  final VoidCallback onOpen;
  @override
  ConsumerState<_NextAlumniEvent> createState() => _NextAlumniEventState();
}

/// The earliest event that has not started yet (null when there is none).
Json? nextUpcomingEvent(List<Json> posts, DateTime now) {
  final coming = [
    for (final p in posts)
      if (jDate(p, ['eventAt'])?.isAfter(now) ?? false) p,
  ]..sort((a, b) => jDate(a, ['eventAt'])!.compareTo(jDate(b, ['eventAt'])!));
  return coming.isEmpty ? null : coming.first;
}

class _NextAlumniEventState extends ConsumerState<_NextAlumniEvent> {
  Json? _event;

  @override
  void initState() {
    super.initState();
    () async {
      try {
        final d = await ref.read(repoProvider).fetch(ApiConstants.alumniPosts, query: {'kind': 'EVENT', 'limit': 20});
        final next = nextUpcomingEvent(d.list(const ['posts']), DateTime.now());
        if (mounted && next != null) setState(() => _event = next);
      } catch (_) {/* the home screen is complete without it */}
    }();
  }

  @override
  Widget build(BuildContext context) {
    final e = _event;
    if (e == null) return const SizedBox.shrink();
    final t = Theme.of(context);
    final title = jStr(e, ['title']);
    final place = jStr(e, ['location']);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionTitle(context.tr('Next event'), icon: Icons.event_rounded, area: Area.indigo),
      AppCard(
        key: const Key('alumni-next-event'),
        onTap: widget.onOpen,
        child: Row(children: [
          const AreaIcon(Area.indigo, Icons.celebration_rounded, size: 48),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, maxLines: 2, overflow: TextOverflow.ellipsis, textAlign: appStart(context), style: writtenStyle(context, t.textTheme.titleMedium, title)),
              const SizedBox(height: 4),
              IconWords(Icons.schedule_rounded, context.dayTimeWords(jDate(e, ['eventAt'])), color: context.area(Area.indigo).text, bold: true),
              if (place.isNotEmpty) IconWords(Icons.place_rounded, place),
            ]),
          ),
          const Chevron(),
        ]),
      ),
    ]);
  }
}

/// Driver: a slim sky with the greeting, then the trip itself.
class _DriverHome extends StatelessWidget {
  const _DriverHome({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final top = MediaQuery.paddingOf(context).top;
    // Urdu: role and school on their own lines, like every other home header.
    final line = [context.tr(user.role.label), user.schoolName].where((e) => e.isNotEmpty).join(context.isUrdu ? '\n' : ' · ');
    return Column(children: [
      SkyBanner(
        height: top + (context.isUrdu ? 172 : 132),
        ground: 18,
        child: PositionedDirectional(
          start: 20,
          end: MediaQuery.sizeOf(context).width * (1 - kSkyTextWidth),
          bottom: 30,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(context.tr(homeGreeting()), style: SkyText.greeting(context)),
            FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerStart, child: Text(user.fullName, maxLines: 1, style: SkyText.title(context, 22))),
            if (line.isNotEmpty) SkySubtitle(line),
          ]),
        ),
      ),
      Expanded(child: MediaQuery.removePadding(context: context, removeTop: true, child: const DriverTripView())),
    ]);
  }
}

List<Widget> _notices(BuildContext context, dynamic list) {
  final items = jList(list).take(3).toList();
  if (items.isEmpty) return const [];
  return [
    SectionTitle(
      context.tr('Latest notices'),
      trailing: TextButton(onPressed: () => push(context, const NoticeboardScreen()), child: Text(context.tr('See all'))),
    ),
    for (final n in items)
      Padding(
        padding: const EdgeInsets.only(bottom: 8),
        child: NoticeCard(notice: n, compact: true, onTap: () => push(context, const NoticeboardScreen())),
      ),
  ];
}

Widget _todayClasses(BuildContext context, List<Json> classes, {required bool teacher}) {
  final t = Theme.of(context);
  final tone = context.area(Area.indigo);
  return SizedBox(
    // Three lines of text; Urdu lines are taller.
    height: (context.isUrdu ? 128 : 98) * (MediaQuery.textScalerOf(context).scale(10) / 10),
    child: ListView.separated(
      scrollDirection: Axis.horizontal,
      clipBehavior: Clip.none,
      itemCount: classes.length,
      separatorBuilder: (_, __) => const SizedBox(width: 10),
      itemBuilder: (context, i) {
        final c = classes[i];
        final marked = jBool(c, ['attendanceMarked']);
        final who = teacher
            ? context.cls([jStr(c, ['class.name']), jStr(c, ['section.name'])].where((e) => e.isNotEmpty).join(' - '))
            : jName(c['teacher']);
        return SizedBox(
          width: 176,
          child: AppCard(
            padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 10, 10),
            onTap: teacher
                ? () => push(
                    context,
                    MarkAttendanceScreen(
                        classSection: ClassSection(
                      classId: jStr(c, ['classId', 'class.id']),
                      sectionId: jStr(c, ['sectionId', 'section.id']),
                      className: jStr(c, ['class.name']),
                      sectionName: jStr(c, ['section.name']),
                    )))
                : null,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(8)),
                child: Text('${prettyTime(jStr(c, ['startTime']))} – ${prettyTime(jStr(c, ['endTime']))}',
                    textDirection: TextDirection.ltr,
                    style: t.textTheme.labelSmall?.copyWith(color: tone.text, height: 1.4)),
              ),
              Text(context.subj(jStr(c, ['subject.name'])), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
              Row(children: [
                Expanded(child: Text(who, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall)),
                if (teacher)
                  Icon(marked ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
                      size: 18, color: marked ? AppTheme.success : t.colorScheme.outline),
              ]),
            ]),
          ),
        );
      },
    ),
  );
}

// ───────────────────────────── Student ─────────────────────────────

class _StudentDashboard extends StatelessWidget {
  const _StudentDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final features = featuresFor(user);
    final sections = homeSections(user.role, features);
    return _HomeResource(
      user: user,
      path: ApiConstants.studentDashboard,
      builder: (context, data) {
        final classes = jList(jAt(data, 'today.classes'));
        final upcoming = jList(jAt(data, 'homework.upcoming')).take(3).toList();
        final cls = context.cls([jStr(data, ['profile.class.name']), jStr(data, ['profile.section.name'])].where((e) => e.isNotEmpty).join(' - '));
        final todo = jInt(data, ['homework.pending']) + jInt(data, ['homework.overdue']);
        final subtitle =
            [cls, if (jStr(data, ['profile.rollNumber']).isNotEmpty) context.tr('Roll no. {n}', {'n': jStr(data, ['profile.rollNumber'])})]
                .where((e) => e.isNotEmpty)
                .dots(context.isUrdu);
        return (
          subtitle.isEmpty ? null : subtitle,
          [
            _needsCard(context, needsFor(user.role, data), features),
            ..._tiles(context, sections, primary: true, badges: {'homework': todo}),
            TodayCards(key: const ValueKey('today-cards'), features: features, role: 'STUDENT'),
            if (classes.isNotEmpty) ...[
              SectionTitle(context.tr("Today's classes")),
              _todayClasses(context, classes, teacher: false),
            ],
            if (upcoming.isNotEmpty) ...[
              SectionTitle(context.tr('Homework due soon')),
              RowGroup(children: [
                for (final hw in upcoming)
                  ListRow(
                    area: Area.sky,
                    icon: Icons.menu_book_rounded,
                    title: jStr(hw, ['title']),
                    subtitle: '${context.subj(jStr(hw, ['subject.name']))} · ${fmtDate(jDate(hw, ['dueDate']), context.lang)}',
                    onTap: () => push(context, HomeworkDetailScreen(homework: hw)),
                  ),
              ]),
            ],
            SectionTitle(context.tr('My numbers')),
            StatGrid([
              StatTile(
                  label: context.tr('Attendance'),
                  // No day marked yet this month: a dash, never a discouraging "0%".
                  value: fmtPercent(jAt(data, 'attendance.total') == 0 ? null : jNum(data, ['attendance.percentage'])),
                  icon: Icons.event_available_rounded,
                  area: Area.leaf,
                  onTap: () => _openFeature(context, features, 'attendance')),
              StatTile(
                  label: context.tr('Homework to do'),
                  value: '$todo',
                  icon: Icons.menu_book_rounded,
                  area: Area.sky,
                  onTap: () => _openFeature(context, features, 'homework')),
              if (jAt(data, 'latestResult') is Map)
                StatTile(
                    label: context.tr('Last result'),
                    value: '${fmtPercent(jNum(data, ['latestResult.percentage']))} ${jStr(data, ['latestResult.grade'])}',
                    icon: Icons.emoji_events_rounded,
                    area: Area.violet,
                    onTap: () => _openFeature(context, features, 'results')),
              if ((jNum(data, ['fees.outstanding']) ?? 0) > 0)
                StatTile(
                    label: context.tr('Fee to pay'),
                    value: fmtMoney(jNum(data, ['fees.outstanding'])),
                    icon: Icons.account_balance_wallet_rounded,
                    area: Area.marigold,
                    onTap: () => push(context, const FeesScreen(path: ApiConstants.studentFees))),
            ]),
            ..._tiles(context, sections, primary: false),
            ..._notices(context, data['announcements']),
          ],
        );
      },
    );
  }
}

// ───────────────────────────── Parent ─────────────────────────────

class _ParentDashboard extends ConsumerWidget {
  const _ParentDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final selectedId = ref.watch(selectedChildProvider);
    return _HomeResource(
      user: user,
      path: ApiConstants.parentDashboard,
      builder: (context, data) {
        final children = jList(data['children']);
        final child = children.isEmpty
            ? <String, dynamic>{}
            : children.firstWhere((c) => jId(c) == selectedId, orElse: () => children.first);
        final features = featuresFor(user, child: child);
        final sections = homeSections(user.role, features);
        final ready = jList(data['reports']).where((r) => child.isEmpty || jStr(r, ['studentId']) == jId(child)).take(2).toList();
        return (
          null,
          [
            if (children.isEmpty)
              const Padding(
                padding: EdgeInsets.only(top: 14),
                child: AppCard(
                  padding: EdgeInsets.zero,
                  child: _NoChild(),
                ),
              ),
            if (children.length > 1)
              Padding(
                padding: const EdgeInsets.only(top: 14),
                child: SizedBox(
                  height: context.isUrdu ? 52 : 46,
                  child: ListView.separated(
                    scrollDirection: Axis.horizontal,
                    clipBehavior: Clip.none,
                    itemCount: children.length,
                    separatorBuilder: (_, __) => const SizedBox(width: 8),
                    itemBuilder: (context, i) {
                      final c = children[i];
                      return ChoiceChip(
                        key: Key('child-${jId(c)}'),
                        avatar: Avatar(name: jName(c), url: jStr(c, ['avatar']), radius: 12),
                        label: Text(jStr(c, ['firstName'], jName(c))),
                        selected: jId(c) == jId(child),
                        onSelected: (_) {
                          Haptics.tick();
                          ref.read(selectedChildProvider.notifier).state = jId(c);
                        },
                      );
                    },
                  ),
                ),
              ),
            if (child.isNotEmpty) ...[
              const SizedBox(height: 14),
              ChildCard(child: child, features: features, restDay: restDayToday(data) != null, holidayName: restDayToday(data)?.holidayName),
              _needsCard(context, needsFor(user.role, data, child: child, readyReports: ready.length), features),
            ],
            ..._tiles(context, sections, primary: true),
            if (child.isNotEmpty) TodayCards(key: const ValueKey('today-cards'), features: features, role: 'PARENT', studentId: jId(child)),
            ..._tiles(context, sections, primary: false),
            if (ready.isNotEmpty) ...[
              SectionTitle(context.tr('Reports ready')),
              for (final r in ready) Padding(padding: const EdgeInsets.only(bottom: 8), child: ReportCard(report: {...r, 'status': 'COMPLETED'})),
            ],
            ..._notices(context, data['announcements']),
          ],
        );
      },
    );
  }
}

class _NoChild extends StatelessWidget {
  const _NoChild();
  @override
  Widget build(BuildContext context) => FriendlyEmpty(
        compact: true,
        area: Area.slate,
        message: context.tr('No child is linked to your account yet. Please contact the school office.'),
      );
}

/// The parent's picture of one child today: attendance in words, homework,
/// last result and fees. Each line opens its screen.
class ChildCard extends StatelessWidget {
  const ChildCard({super.key, required this.child, required this.features, this.restDay = false, this.holidayName});

  /// The dated holiday today falls in ("Eid-ul-Fitr"): said with "No school today".
  final String? holidayName;

  /// The school's weekly rest day: "No school today" instead of "Not marked yet today" (a mark still wins).
  final bool restDay;
  final Json child;
  final List<Feature> features;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final stats = asJson(child['stats']);
    final today = jStr(stats, ['attendance.today.status']).toUpperCase();
    // No day marked yet this month: a dash, never "0%".
    final pct = jAt(stats, 'attendance.total') == 0 ? null : jNum(stats, ['attendance.percentage']);
    final hw = jInt(stats, ['homework.pending']) + jInt(stats, ['homework.overdue']);
    final due = jNum(stats, ['fees.outstanding']) ?? 0;
    final hasResult = jAt(stats, 'latestResult') is Map;
    final (String attendanceWords, Tone attendanceTone) = switch (today) {
      'PRESENT' => (context.tr('Present today'), Tone.good),
      'ABSENT' => (context.tr('Absent today'), Tone.bad),
      'LATE' => (context.tr('Came late today'), Tone.warn),
      'LEAVE' || 'EXCUSED' => (context.tr('On leave today'), Tone.warn),
      'HALF_DAY' => (context.tr('Half day today'), Tone.warn),
      _ => (!restDay ? context.tr('Not marked yet today') : holidayName == null ? context.tr('No school today') : context.tr('No school today: {name}', {'name': context.holiday(holidayName!)}), Tone.neutral),
    };

    // A narrow phone with large text: the four facts go one under the other, so "Rs 4,500" or
    // "Attendance" is never broken or cut.
    final cramped = MediaQuery.sizeOf(context).width / (MediaQuery.textScalerOf(context).scale(10) / 10) < 300;
    Widget cell(String feature, String label, String value, {Tone? tone, Key? key}) {
      final st = featureStyle(feature);
      return Expanded(
        flex: cramped ? 0 : 1,
        child: InkWell(
          key: key,
          onTap: () => _openFeature(context, features, feature),
          borderRadius: BorderRadius.circular(12),
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 8),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              AreaIcon.soft(st.area, st.icon, size: 36),
              const SizedBox(width: 10),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                  Text(value,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: t.textTheme.titleSmall?.copyWith(color: tone == null || tone == Tone.neutral ? null : tone.color(s))),
                ]),
              ),
            ]),
          ),
        ),
      );
    }

    final classLine = context.cls([jStr(child, ['class.name']), jStr(child, ['section.name'])].where((e) => e.isNotEmpty).join(' - '));
    return AppCard(
      key: const Key('child-card'),
      padding: const EdgeInsets.fromLTRB(10, 12, 10, 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Padding(
          padding: const EdgeInsets.symmetric(horizontal: 6),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Avatar(name: jName(child), url: jStr(child, ['avatar']), radius: 24),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                // The name gets the whole width (two lines for a long one); today's attendance sits under it.
                Text(jName(child),
                    key: const Key('child-name'),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: writtenStyle(context, t.textTheme.titleMedium, jName(child))),
                if (classLine.isNotEmpty)
                  Text(classLine, maxLines: 1, overflow: TextOverflow.ellipsis, style: writtenStyle(context, t.textTheme.bodySmall, classLine)),
                const SizedBox(height: 6),
                StatusChip(attendanceWords, tone: attendanceTone, icon: switch (attendanceTone) {
                  Tone.good => Icons.check_circle_rounded,
                  Tone.bad => Icons.cancel_rounded,
                  Tone.warn => Icons.schedule_rounded,
                  _ => Icons.help_outline_rounded,
                }),
              ]),
            ),
          ]),
        ),
        const SizedBox(height: 8),
        Divider(height: 1, indent: 6, endIndent: 6, color: s.outlineVariant),
        const SizedBox(height: 4),
        for (final pair in [
          [
            cell('attendance', context.tr('Attendance'), fmtPercent(pct)),
            cell('homework', context.tr('Homework'),
                hw == 0 ? context.tr('All done') : context.tr('{n} not done', {'n': hw}),
                tone: hw == 0 ? Tone.good : Tone.warn),
          ],
          [
            cell('results', context.tr('Last result'),
                hasResult ? ltrIsolate('${fmtPercent(jNum(stats, ['latestResult.percentage']))} · ${jStr(stats, ['latestResult.grade'])}') : context.tr('Not yet')),
            cell('fees', context.tr(due > 0 ? 'Fee to pay' : 'Fees'), due > 0 ? fmtMoney(due) : context.tr('Nothing to pay'),
                tone: due > 0 ? Tone.warn : Tone.good, key: const Key('child-fees')),
          ],
        ])
          if (cramped)
            Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: pair)
          else
            IntrinsicHeight(child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: pair)),
      ]),
    );
  }
}

// ───────────────────────────── Teacher ─────────────────────────────

class _TeacherDashboard extends ConsumerWidget {
  const _TeacherDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final features = featuresFor(user, canteenManager: ref.watch(canteenManagerProvider).valueOrNull ?? false);
    final sections = homeSections(user.role, features);
    return _HomeResource(
      user: user,
      path: ApiConstants.teacherDashboard,
      builder: (context, data) {
        final stats = asJson(data['stats']);
        final classes = jList(jAt(data, 'today.classes'));
        final questions = jList(data['pendingQuestions']).take(3).toList();
        final badges = {
          'qa': jInt(stats, ['pendingQuestions']),
          'reports': jInt(stats, ['pendingReportRequests']),
          'homework': jInt(stats, ['homeworkToGrade']),
        };
        return (
          null,
          [
            // A new teacher without a class has nothing to do yet: say why, not "All caught up".
            if (jInt(data, ['stats.classes']) == 0)
              Padding(
                key: const Key('teacher-no-class'),
                padding: const EdgeInsets.only(top: 14),
                child: HintStrip(context.tr('No class has been assigned to you yet. Please ask the school office.'), tone: Tone.info),
              )
            else
              _needsCard(context, needsFor(user.role, data), features),
            ..._tiles(context, sections, primary: true, badges: badges),
            TodayCards(key: const ValueKey('today-cards'), features: features, role: 'TEACHER'),
            if (classes.isNotEmpty) ...[
              SectionTitle(context.tr("Today's classes")),
              _todayClasses(context, classes, teacher: true),
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(context.tr('Tap a class to mark attendance'), style: Theme.of(context).textTheme.bodySmall),
              ),
            ],
            SectionTitle(context.tr('My numbers')),
            StatGrid([
              StatTile(
                  label: context.tr('My classes'),
                  value: '${jInt(stats, ['classes'])}',
                  icon: Icons.class_rounded,
                  area: Area.pine,
                  onTap: () => _openFeature(context, features, 'attendance')),
              StatTile(
                  label: context.tr('My students'),
                  value: '${jInt(stats, ['students'])}',
                  icon: Icons.groups_rounded,
                  area: Area.slate,
                  onTap: () => _openFeature(context, features, 'students')),
              StatTile(
                  label: context.tr('Questions waiting'),
                  value: '${jInt(stats, ['pendingQuestions'])}',
                  icon: Icons.forum_rounded,
                  area: Area.coral,
                  onTap: () => push(context, const TeacherQaScreen())),
              StatTile(
                  label: context.tr('Homework to check'),
                  value: '${jInt(stats, ['homeworkToGrade'])}',
                  icon: Icons.menu_book_rounded,
                  area: Area.sky,
                  onTap: () => push(context, const TeacherHomeworkScreen())),
            ]),
            ..._tiles(context, sections, primary: false, badges: badges),
            if (questions.isNotEmpty) ...[
              SectionTitle(
                context.tr('Questions waiting'),
                trailing: TextButton(onPressed: () => push(context, const TeacherQaScreen()), child: Text(context.tr('See all'))),
              ),
              for (final q in questions)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: QuestionCard(q: {...q, 'status': 'OPEN'}, showStudent: true, onTap: () => push(context, const TeacherQaScreen())),
                ),
            ],
            ..._notices(context, data['announcements']),
          ],
        );
      },
    );
  }
}

// ───────────────────────────── Principal ─────────────────────────────

class _PrincipalDashboard extends StatelessWidget {
  const _PrincipalDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final features = featuresFor(user);
    final sections = homeSections(user.role, features);
    return _HomeResource(
      user: user,
      path: ApiConstants.principalDashboard,
      builder: (context, data) {
        final att = asJson(data['attendanceToday']);
        final t = Theme.of(context);
        final s = t.colorScheme;
        final pct = jNum(att, ['percentage', 'rate', 'attendancePercentage']);
        final school = jStr(data, ['school.name'], user.schoolName);
        return (
          [context.tr(user.role.label), school].where((e) => e.isNotEmpty).join(context.isUrdu ? '\n' : ' · '),
          [
            _needsCard(context, needsFor(user.role, data), features),
            const CashOfficeWaiting(),
            ..._tiles(context, sections, primary: true),
            if (data['counts'] is! Map || jInt(data, ['counts.students']) > 0) ...[
            SectionTitle(context.tr('Attendance today')),
            AppCard(
              key: const Key('attendance-today'),
              onTap: () => _openFeature(context, features, 'attendance'),
              child: Row(children: [
                if (pct != null) ...[
                  ProgressRing(percent: pct, size: 72, label: fmtPercent(pct)),
                  const SizedBox(width: 14),
                ],
                Expanded(
                  child: Row(children: [
                    _mini(context, 'Present', jInt(att, ['present']), Tone.good.color(s)),
                    _mini(context, 'Absent', jInt(att, ['absent']), Tone.bad.color(s)),
                    _mini(context, 'Late', jInt(att, ['late']), Tone.warn.color(s)),
                    _mini(context, 'Not marked', jInt(att, ['notMarked']), s.onSurfaceVariant),
                  ]),
                ),
              ]),
            ),
            ],
            SectionTitle(context.tr('School in numbers')),
            StatGrid([
              StatTile(
                  label: context.tr('Students'),
                  value: '${jInt(data, ['counts.students'])}',
                  icon: Icons.school_rounded,
                  area: Area.pine,
                  onTap: () => _openFeature(context, features, 'people')),
              StatTile(
                  label: context.tr('Teachers'),
                  value: '${jInt(data, ['counts.teachers'])}',
                  icon: Icons.co_present_rounded,
                  area: Area.slate,
                  onTap: () => _openFeature(context, features, 'people')),
              StatTile(
                  label: context.tr('Fee collected this month'),
                  value: fmtMoney(jNum(data, ['fees.collectedThisMonth'])),
                  icon: Icons.account_balance_wallet_rounded,
                  area: Area.marigold,
                  onTap: () => _openFeature(context, features, 'fees')),
              StatTile(
                  label: context.tr('Fee defaulters'),
                  value: '${jInt(data, ['fees.defaulters'])}',
                  icon: Icons.money_off_csred_rounded,
                  area: Area.marigold,
                  onTap: () => _openFeature(context, features, 'defaulters')),
            ]),
            ..._tiles(context, sections, primary: false),
            ..._notices(context, data['recentNotices']),
          ],
        );
      },
    );
  }
}

Widget _mini(BuildContext context, String label, int value, Color color) => Expanded(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Text('$value',
            style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 18, fontWeight: FontWeight.w600, color: color, height: 1.2)),
        Text(context.tr(label), textAlign: TextAlign.center, maxLines: 2, style: Theme.of(context).textTheme.labelSmall?.copyWith(fontWeight: FontWeight.w500)),
      ]),
    );

// ───────────────────────────── Administration ─────────────────────────────

class _AdminDashboard extends StatelessWidget {
  const _AdminDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final features = featuresFor(user);
    final sections = homeSections(user.role, features);
    return _HomeResource(
      user: user,
      path: ApiConstants.adminDashboard,
      builder: (context, data) => (
        null,
        [
          _needsCard(context, needsFor(user.role, data), features),
          const CashOfficeWaiting(),
          ..._tiles(context, sections, primary: true),
          SectionTitle(context.tr('School in numbers')),
          StatGrid([
            StatTile(
                label: context.tr('Students'),
                value: '${jInt(data, ['counts.students'])}',
                icon: Icons.school_rounded,
                area: Area.pine,
                onTap: () => _openFeature(context, features, 'people')),
            StatTile(
                label: context.tr('Teachers'),
                value: '${jInt(data, ['counts.teachers'])}',
                icon: Icons.co_present_rounded,
                area: Area.slate,
                onTap: () => _openFeature(context, features, 'people')),
            StatTile(
                label: context.tr('Attendance today'),
                value: fmtPercent(jNum(data, ['today.attendancePercentage'])),
                icon: Icons.event_available_rounded,
                area: Area.leaf,
                onTap: () => _openFeature(context, features, 'attendance')),
            StatTile(
                label: context.tr('Fee to collect'),
                value: fmtMoney(jNum(data, ['fees.pendingAmount'])),
                icon: Icons.account_balance_wallet_rounded,
                area: Area.marigold,
                onTap: () => _openFeature(context, features, 'fee-collection')),
          ]),
          ..._tiles(context, sections, primary: false),
        ],
      ),
    );
  }
}

// ───────────────────────────── Super admin ─────────────────────────────

/// One sentence on how Acadivo is doing, with the share of schools that are running as a ring.
class _PlatformPulse extends StatelessWidget {
  const _PlatformPulse(this.data);
  final Json data;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final total = jInt(data, ['schools.total']), active = jInt(data, ['schools.active']);
    final month = jInt(data, ['users.mau']), users = jInt(data, ['users.total']);
    final stopped = jInt(data, ['schools.suspended']) + jInt(data, ['schools.inactive']);
    final headline = total == 0
        ? context.tr('No school has joined yet')
        : active == total
            ? context.tr('All {n} schools are running', {'n': total})
            : context.tr('{a} of {n} schools are running', {'a': active, 'n': total});
    return AppCard(
      child: Row(children: [
        ProgressRing(percent: total == 0 ? 0 : active * 100 / total),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
            Text(headline, style: t.textTheme.titleMedium),
            const SizedBox(height: 2),
            Text(
              context.dot([
                context.tr('{a} of {n} people used it this month', {'a': fmtCount(month), 'n': fmtCount(users)}),
                if (stopped > 0) context.tr('{n} stopped', {'n': stopped}),
              ]),
              style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant),
            ),
          ]),
        ),
      ]),
    );
  }
}

class _SuperDashboard extends ConsumerWidget {
  const _SuperDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final perms = ref.watch(superPermissionsProvider);
    final features = featuresFor(user, permissions: perms.valueOrNull);
    final sections = homeSections(user.role, features);
    final canSeeStats = perms.valueOrNull == null || perms.valueOrNull!.contains('ANALYTICS_VIEW');
    final subtitle = context.tr('Acadivo platform');
    List<Widget> body(Json data) => [
          if (data.isNotEmpty) _needsCard(context, needsFor(user.role, data), features),
          if (features.any((f) => f.id == 'cash-office'))
            CashOfficeWaiting(canManageAccounts: perms.valueOrNull == null || perms.valueOrNull!.contains('SUPER_ADMINS_MANAGE')),
          if (features.isEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 14),
              child: AppCard(child: Text(context.tr('No section has been assigned to you yet.'))),
            )
          else
            ..._tiles(context, sections, primary: true),
          if (data.isNotEmpty) ...[
            SectionTitle(context.tr('Platform in numbers')),
            _PlatformPulse(data),
            const SizedBox(height: 10),
            StatGrid([
              StatTile(label: context.tr('Schools'), value: '${jInt(data, ['schools.total'])}', icon: Icons.school_rounded, area: Area.pine),
              StatTile(
                  label: context.tr('Active schools'),
                  value: '${jInt(data, ['schools.active'])}',
                  icon: Icons.verified_rounded,
                  area: Area.leaf),
              StatTile(label: context.tr('Users'), value: '${jInt(data, ['users.total'])}', icon: Icons.groups_rounded, area: Area.slate),
              StatTile(
                  label: context.tr('Messages today'),
                  value: '${jInt(data, ['activityToday.messages'])}',
                  icon: Icons.chat_bubble_rounded,
                  area: Area.teal),
              StatTile(
                  label: context.tr('Signed in today'),
                  value: '${jInt(data, ['users.dau'])}',
                  icon: Icons.login_rounded,
                  area: Area.sky),
              StatTile(
                  label: context.tr('Notifications today'),
                  value: '${jInt(data, ['activityToday.notifications'])}',
                  icon: Icons.notifications_rounded,
                  area: Area.coral),
            ]),
          ],
          if (features.isNotEmpty) ..._tiles(context, sections, primary: false),
          if (jList(data['recentSchools']).isNotEmpty) ...[
            SectionTitle(context.tr('New schools')),
            RowGroup(children: [
              for (final s in jList(data['recentSchools']).take(5))
                ListRow(
                  area: Area.pine,
                  icon: Icons.school_rounded,
                  title: jStr(s, ['name']),
                  subtitle: [ltrIsolate(jStr(s, ['code'])), jStr(s, ['city'])].where((e) => e.isNotEmpty).dots(context.isUrdu),
                  trailing: StatusChip(jStr(s, ['status'], 'PENDING')),
                ),
            ]),
          ],
        ];
    if (!canSeeStats) return HomeScroll(user: user, subtitle: subtitle, children: body(const {}));
    return _HomeResource(
      user: user,
      path: ApiConstants.superDashboard,
      subtitle: subtitle,
      builder: (context, data) => (subtitle, body(data)),
    );
  }
}
