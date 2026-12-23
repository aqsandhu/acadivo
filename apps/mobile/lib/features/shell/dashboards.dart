import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../models/user.dart';
import '../attendance/mark_attendance.dart';
import '../auth/auth_controller.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../fees/fees_screen.dart';
import '../homework/homework_screens.dart';
import '../notices/noticeboard.dart';
import '../qa/qa_screens.dart';
import '../reports/report_screens.dart';
import '../timetable/timetable_screen.dart';
import 'child_provider.dart';
import '../transport/transport_screens.dart';
import 'features.dart';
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
      UserRole.driver => const DriverTripView(),
      UserRole.alumni => _AlumniDashboard(user: user),
      UserRole.unknown => const SizedBox.shrink(),
    };
  }
}

class _AlumniDashboard extends StatelessWidget {
  const _AlumniDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) => ListView(padding: kPagePadding, children: [
        _Greeting(user: user),
        const SizedBox(height: 16),
        _FeatureGrid(features: featuresFor(user)),
      ]);
}

class _Greeting extends StatelessWidget {
  const _Greeting({required this.user, this.subtitle});
  final AppUser user;
  final String? subtitle;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final line = subtitle ?? [context.tr(user.role.label), user.schoolName].where((e) => e.isNotEmpty).join(' · ');
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [s.primary, s.tertiary]),
        borderRadius: BorderRadius.circular(20),
      ),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(context.tr('Assalam-o-Alaikum'), style: t.textTheme.bodyMedium?.copyWith(color: s.onPrimary.withValues(alpha: 0.85))),
            Text(user.fullName,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t.textTheme.titleLarge?.copyWith(color: s.onPrimary)),
            if (line.isNotEmpty)
              Text(line,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: t.textTheme.bodySmall?.copyWith(color: s.onPrimary.withValues(alpha: 0.85))),
          ]),
        ),
        const SizedBox(width: 12),
        Avatar(name: user.fullName, url: user.avatar, radius: 26),
      ]),
    );
  }
}

class _FeatureGrid extends StatelessWidget {
  const _FeatureGrid({required this.features, this.badges = const {}});
  final List<Feature> features;
  final Map<String, int> badges;
  @override
  Widget build(BuildContext context) => TileGrid(
        aspect: context.isUrdu ? 0.86 : 0.98,
        children: [
          for (final f in features)
            ActionTile(
              key: Key('feature-${f.id}'),
              label: context.tr(f.title),
              icon: f.icon,
              color: f.color,
              badge: badges[f.id] ?? 0,
              onTap: () => f.open(context),
            ),
        ],
      );
}

/// Stat tiles in rows of two (four on wide screens). Heights follow the
/// content, so large fonts and Urdu text never overflow.
class _StatsRow extends StatelessWidget {
  const _StatsRow(this.tiles);
  final List<Widget> tiles;
  @override
  Widget build(BuildContext context) => LayoutBuilder(builder: (context, c) {
        final perRow = c.maxWidth >= 560 ? 4 : 2;
        return Column(children: [
          for (var i = 0; i < tiles.length; i += perRow)
            Padding(
              padding: EdgeInsets.only(top: i == 0 ? 0 : 10),
              child: IntrinsicHeight(
                child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  for (var j = i; j < i + perRow; j++) ...[
                    if (j > i) const SizedBox(width: 10),
                    Expanded(child: j < tiles.length ? tiles[j] : const SizedBox.shrink()),
                  ],
                ]),
              ),
            ),
        ]);
      });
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
  return SizedBox(
    // Three lines of text; Urdu lines are taller.
    height: context.isUrdu ? 116 : 92,
    child: ListView.separated(
      scrollDirection: Axis.horizontal,
      itemCount: classes.length,
      separatorBuilder: (_, __) => const SizedBox(width: 10),
      itemBuilder: (context, i) {
        final c = classes[i];
        final marked = jBool(c, ['attendanceMarked']);
        final who = teacher
            ? [jStr(c, ['class.name']), jStr(c, ['section.name'])].where((e) => e.isNotEmpty).join(' - ')
            : jName(c['teacher']);
        return SizedBox(
          width: 170,
          child: AppCard(
            padding: const EdgeInsets.all(12),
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
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('${prettyTime(jStr(c, ['startTime']))} – ${prettyTime(jStr(c, ['endTime']))}',
                  textDirection: TextDirection.ltr, style: t.textTheme.labelSmall?.copyWith(color: t.colorScheme.primary)),
              Text(jStr(c, ['subject.name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
              Row(children: [
                Expanded(child: Text(who, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall)),
                if (teacher)
                  Icon(marked ? Icons.check_circle_rounded : Icons.radio_button_unchecked_rounded,
                      size: 16, color: marked ? AppTheme.success : t.colorScheme.outline),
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
    return ResourceView(
      path: ApiConstants.studentDashboard,
      builder: (context, d, _) {
        final data = d.map;
        final classes = jList(jAt(data, 'today.classes'));
        final upcoming = jList(jAt(data, 'homework.upcoming')).take(3).toList();
        final cls = [jStr(data, ['profile.class.name']), jStr(data, ['profile.section.name'])].where((e) => e.isNotEmpty).join(' - ');
        return ListView(padding: kPagePadding, children: [
          _Greeting(
            user: user,
            subtitle: [cls, if (jStr(data, ['profile.rollNumber']).isNotEmpty) context.tr('Roll no. {n}', {'n': jStr(data, ['profile.rollNumber'])})]
                .where((e) => e.isNotEmpty)
                .join(' · '),
          ),
          const SizedBox(height: 12),
          _StatsRow([
            StatTile(
                label: context.tr('Attendance'),
                value: fmtPercent(jNum(data, ['attendance.percentage'])),
                icon: Icons.event_available_outlined,
                color: AppTheme.success),
            StatTile(
                label: context.tr('Homework to do'),
                value: '${jInt(data, ['homework.pending']) + jInt(data, ['homework.overdue'])}',
                icon: Icons.menu_book_outlined,
                color: const Color(0xFF7A5AF8)),
            if (jAt(data, 'latestResult') is Map)
              StatTile(
                  label: context.tr('Last result'),
                  value: '${fmtPercent(jNum(data, ['latestResult.percentage']))} ${jStr(data, ['latestResult.grade'])}',
                  icon: Icons.emoji_events_outlined,
                  color: const Color(0xFF0BA5EC)),
            if ((jNum(data, ['fees.outstanding']) ?? 0) > 0)
              StatTile(
                  label: context.tr('Fee to pay'),
                  value: fmtMoney(jNum(data, ['fees.outstanding'])),
                  icon: Icons.payments_outlined,
                  color: AppTheme.warning,
                  onTap: () => push(context, const FeesScreen(path: ApiConstants.studentFees))),
          ]),
          TodayCards(key: const ValueKey('today-cards'), features: features, role: 'STUDENT'),
          if (classes.isNotEmpty) ...[
            SectionTitle(context.tr("Today's classes")),
            _todayClasses(context, classes, teacher: false),
          ],
          SectionTitle(context.tr('What would you like to do?')),
          _FeatureGrid(features: features),
          if (upcoming.isNotEmpty) ...[
            SectionTitle(context.tr('Homework due soon')),
            for (final hw in upcoming)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: AppCard(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  onTap: () => push(context, HomeworkDetailScreen(homework: hw)),
                  child: Row(children: [
                    const Icon(Icons.menu_book_outlined, color: Color(0xFF7A5AF8)),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(hw, ['title']), textDirection: textDirectionOf(jStr(hw, ['title'])), maxLines: 1, overflow: TextOverflow.ellipsis, style: Theme.of(context).textTheme.titleSmall),
                        Text('${jStr(hw, ['subject.name'])} · ${fmtDate(jDate(hw, ['dueDate']), context.lang)}',
                            style: Theme.of(context).textTheme.bodySmall),
                      ]),
                    ),
                    const Icon(Icons.chevron_right_rounded),
                  ]),
                ),
              ),
          ],
          ..._notices(context, data['announcements']),
        ]);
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
    return ResourceView(
      path: ApiConstants.parentDashboard,
      builder: (context, d, _) {
        final data = d.map;
        final children = jList(data['children']);
        final child = children.isEmpty
            ? <String, dynamic>{}
            : children.firstWhere((c) => jId(c) == selectedId, orElse: () => children.first);
        final stats = asJson(child['stats']);
        final features = featuresFor(user, child: child);
        final t = Theme.of(context);
        final ready = jList(data['reports']).where((r) => child.isEmpty || jStr(r, ['studentId']) == jId(child)).take(2).toList();
        return ListView(padding: kPagePadding, children: [
          _Greeting(user: user),
          if (children.isEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 16),
              child: AppCard(
                child: Text(context.tr('No child is linked to your account yet. Please contact the school office.')),
              ),
            ),
          if (children.length > 1) ...[
            SectionTitle(context.tr('Your children')),
            SizedBox(
              height: 48,
              child: ListView.separated(
                scrollDirection: Axis.horizontal,
                itemCount: children.length,
                separatorBuilder: (_, __) => const SizedBox(width: 8),
                itemBuilder: (context, i) {
                  final c = children[i];
                  return ChoiceChip(
                    key: Key('child-${jId(c)}'),
                    avatar: Avatar(name: jName(c), url: jStr(c, ['avatar']), radius: 12),
                    label: Text(jStr(c, ['firstName'], jName(c))),
                    selected: jId(c) == jId(child),
                    onSelected: (_) => ref.read(selectedChildProvider.notifier).state = jId(c),
                  );
                },
              ),
            ),
          ],
          if (child.isNotEmpty) ...[
            const SizedBox(height: 12),
            AppCard(
              child: Row(children: [
                Avatar(name: jName(child), url: jStr(child, ['avatar'])),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(jName(child), style: t.textTheme.titleMedium),
                    Text(
                        [
                          [jStr(child, ['class.name']), jStr(child, ['section.name'])].where((e) => e.isNotEmpty).join(' - '),
                          jStr(child, ['uniqueId']),
                        ].where((e) => e.isNotEmpty).join(' · '),
                        style: t.textTheme.bodySmall),
                  ]),
                ),
              ]),
            ),
            const SizedBox(height: 10),
            _StatsRow([
              StatTile(
                  label: context.tr('Attendance'),
                  value: fmtPercent(jNum(stats, ['attendance.percentage'])),
                  icon: Icons.event_available_outlined,
                  color: AppTheme.success),
              StatTile(
                  label: context.tr('Homework not done'),
                  value: '${jInt(stats, ['homework.pending']) + jInt(stats, ['homework.overdue'])}',
                  icon: Icons.menu_book_outlined,
                  color: const Color(0xFF7A5AF8)),
              StatTile(
                  label: context.tr('Fee to pay'),
                  value: fmtMoney(jNum(stats, ['fees.outstanding'])),
                  icon: Icons.payments_outlined,
                  color: (jNum(stats, ['fees.outstanding']) ?? 0) > 0 ? AppTheme.warning : AppTheme.success,
                  onTap: () => push(context, FeesScreen(path: ApiConstants.parentChildFees(jId(child))))),
              if (jAt(stats, 'latestResult') is Map)
                StatTile(
                    label: context.tr('Last result'),
                    value: '${fmtPercent(jNum(stats, ['latestResult.percentage']))} ${jStr(stats, ['latestResult.grade'])}',
                    icon: Icons.emoji_events_outlined,
                    color: const Color(0xFF0BA5EC)),
            ]),
          ],
          if (child.isNotEmpty) TodayCards(key: const ValueKey('today-cards'), features: features, role: 'PARENT', studentId: jId(child)),
          SectionTitle(context.tr('What would you like to do?')),
          _FeatureGrid(features: features),
          if (ready.isNotEmpty) ...[
            SectionTitle(context.tr('Reports ready')),
            for (final r in ready) Padding(padding: const EdgeInsets.only(bottom: 8), child: ReportCard(report: {...r, 'status': 'COMPLETED'})),
          ],
          ..._notices(context, data['announcements']),
        ]);
      },
    );
  }
}

// ───────────────────────────── Teacher ─────────────────────────────

class _TeacherDashboard extends StatelessWidget {
  const _TeacherDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final features = featuresFor(user);
    return ResourceView(
      path: ApiConstants.teacherDashboard,
      builder: (context, d, _) {
        final data = d.map;
        final stats = asJson(data['stats']);
        final classes = jList(jAt(data, 'today.classes'));
        final questions = jList(data['pendingQuestions']).take(3).toList();
        return ListView(padding: kPagePadding, children: [
          _Greeting(user: user),
          const SizedBox(height: 12),
          _StatsRow([
            StatTile(label: context.tr('My classes'), value: '${jInt(stats, ['classes'])}', icon: Icons.class_outlined),
            StatTile(
                label: context.tr('My students'),
                value: '${jInt(stats, ['students'])}',
                icon: Icons.groups_2_outlined,
                color: const Color(0xFF0BA5EC)),
            StatTile(
                label: context.tr('Questions waiting'),
                value: '${jInt(stats, ['pendingQuestions'])}',
                icon: Icons.question_answer_outlined,
                color: AppTheme.info,
                onTap: () => push(context, const TeacherQaScreen())),
            StatTile(
                label: context.tr('Homework to check'),
                value: '${jInt(stats, ['homeworkToGrade'])}',
                icon: Icons.assignment_turned_in_outlined,
                color: const Color(0xFF7A5AF8),
                onTap: () => push(context, const TeacherHomeworkScreen())),
          ]),
          TodayCards(key: const ValueKey('today-cards'), features: features, role: 'TEACHER'),
          if (classes.isNotEmpty) ...[
            SectionTitle(context.tr("Today's classes")),
            _todayClasses(context, classes, teacher: true),
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Text(context.tr('Tap a class to mark attendance'), style: Theme.of(context).textTheme.bodySmall),
            ),
          ],
          SectionTitle(context.tr('What would you like to do?')),
          _FeatureGrid(features: features, badges: {
            'qa': jInt(stats, ['pendingQuestions']),
            'reports': jInt(stats, ['pendingReportRequests']),
            'homework': jInt(stats, ['homeworkToGrade']),
          }),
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
        ]);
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
    return ResourceView(
      path: ApiConstants.principalDashboard,
      builder: (context, d, _) {
        final data = d.map;
        final att = asJson(data['attendanceToday']);
        final t = Theme.of(context);
        final pct = jNum(att, ['percentage', 'rate', 'attendancePercentage']);
        return ListView(padding: kPagePadding, children: [
          _Greeting(user: user, subtitle: jStr(data, ['school.name'], user.schoolName)),
          const SizedBox(height: 12),
          _StatsRow([
            StatTile(label: context.tr('Students'), value: '${jInt(data, ['counts.students'])}', icon: Icons.school_outlined),
            StatTile(
                label: context.tr('Teachers'),
                value: '${jInt(data, ['counts.teachers'])}',
                icon: Icons.co_present_outlined,
                color: const Color(0xFF0BA5EC)),
            StatTile(
                label: context.tr('Fee collected this month'),
                value: fmtMoney(jNum(data, ['fees.collectedThisMonth'])),
                icon: Icons.payments_outlined,
                color: AppTheme.success),
            StatTile(
                label: context.tr('Fee defaulters'),
                value: '${jInt(data, ['fees.defaulters'])}',
                icon: Icons.money_off_csred_outlined,
                color: AppTheme.warning,
                onTap: () => features.firstWhere((f) => f.id == 'defaulters').open(context)),
          ]),
          SectionTitle(context.tr('Attendance today')),
          AppCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (pct != null) ...[
                Text(fmtPercent(pct), style: t.textTheme.headlineSmall?.copyWith(height: 1.2)),
                const SizedBox(height: 8),
                PercentBar(percent: pct),
                const SizedBox(height: 10),
              ],
              Row(children: [
                _mini(context, 'Present', jInt(att, ['present']), AppTheme.success),
                _mini(context, 'Absent', jInt(att, ['absent']), AppTheme.danger),
                _mini(context, 'Late', jInt(att, ['late']), AppTheme.warning),
                _mini(context, 'Not marked', jInt(att, ['notMarked']), t.colorScheme.outline),
              ]),
            ]),
          ),
          SectionTitle(context.tr('What would you like to do?')),
          _FeatureGrid(features: features),
          ..._notices(context, data['recentNotices']),
        ]);
      },
    );
  }
}

Widget _mini(BuildContext context, String label, int value, Color color) => Expanded(
      child: Column(children: [
        Text('$value', style: Theme.of(context).textTheme.titleMedium?.copyWith(color: color, height: 1.2)),
        Text(context.tr(label), textAlign: TextAlign.center, style: Theme.of(context).textTheme.labelSmall),
      ]),
    );

// ───────────────────────────── Administration ─────────────────────────────

class _AdminDashboard extends StatelessWidget {
  const _AdminDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context) {
    final features = featuresFor(user);
    return ResourceView(
      path: ApiConstants.adminDashboard,
      builder: (context, d, _) {
        final data = d.map;
        final waiting = jInt(data, ['accounts.awaitingPasswordSetup']);
        final notMarked = jInt(data, ['today.sectionsNotMarked']);
        return ListView(padding: kPagePadding, children: [
          _Greeting(user: user),
          const SizedBox(height: 12),
          _StatsRow([
            StatTile(label: context.tr('Students'), value: '${jInt(data, ['counts.students'])}', icon: Icons.school_outlined),
            StatTile(
                label: context.tr('Teachers'),
                value: '${jInt(data, ['counts.teachers'])}',
                icon: Icons.co_present_outlined,
                color: const Color(0xFF0BA5EC)),
            StatTile(
                label: context.tr('Attendance today'),
                value: fmtPercent(jNum(data, ['today.attendancePercentage'])),
                icon: Icons.fact_check_outlined,
                color: AppTheme.success),
            StatTile(
                label: context.tr('Fee to collect'),
                value: fmtMoney(jNum(data, ['fees.pendingAmount'])),
                icon: Icons.payments_outlined,
                color: AppTheme.warning,
                onTap: () => features.firstWhere((f) => f.id == 'fee-collection').open(context)),
          ]),
          if (notMarked > 0 || waiting > 0) ...[
            const SizedBox(height: 10),
            AppCard(
              color: AppTheme.warning.withValues(alpha: 0.12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (notMarked > 0) Text('• ${context.tr('{n} sections have not marked attendance today', {'n': notMarked})}'),
                if (waiting > 0) Text('• ${context.tr('{n} users have not set a password yet', {'n': waiting})}'),
              ]),
            ),
          ],
          SectionTitle(context.tr('What would you like to do?')),
          _FeatureGrid(features: features),
        ]);
      },
    );
  }
}

// ───────────────────────────── Super admin ─────────────────────────────

class _SuperDashboard extends ConsumerWidget {
  const _SuperDashboard({required this.user});
  final AppUser user;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final perms = ref.watch(superPermissionsProvider);
    final features = featuresFor(user, permissions: perms.valueOrNull);
    final canSeeStats = perms.valueOrNull == null || perms.valueOrNull!.contains('ANALYTICS_VIEW');
    Widget body(Json data) => ListView(padding: kPagePadding, children: [
          _Greeting(user: user, subtitle: context.tr('Acadivo platform')),
          const SizedBox(height: 12),
          if (data.isNotEmpty)
            _StatsRow([
              StatTile(label: context.tr('Schools'), value: '${jInt(data, ['schools.total'])}', icon: Icons.apartment_rounded),
              StatTile(
                  label: context.tr('Active schools'),
                  value: '${jInt(data, ['schools.active'])}',
                  icon: Icons.verified_outlined,
                  color: AppTheme.success),
              StatTile(
                  label: context.tr('Users'),
                  value: '${jInt(data, ['users.total'])}',
                  icon: Icons.groups_2_outlined,
                  color: const Color(0xFF0BA5EC)),
              StatTile(
                  label: context.tr('Messages today'),
                  value: '${jInt(data, ['activityToday.messages'])}',
                  icon: Icons.chat_bubble_outline_rounded,
                  color: const Color(0xFF7A5AF8)),
            ]),
          SectionTitle(context.tr('What would you like to do?')),
          if (features.isEmpty)
            AppCard(child: Text(context.tr('No section has been assigned to you yet.')))
          else
            _FeatureGrid(features: features),
          if (jList(data['recentSchools']).isNotEmpty) ...[
            SectionTitle(context.tr('New schools')),
            for (final s in jList(data['recentSchools']).take(5))
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: AppCard(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(s, ['name']), style: Theme.of(context).textTheme.titleSmall),
                        Text([jStr(s, ['code']), jStr(s, ['city'])].where((e) => e.isNotEmpty).join(' · '),
                            style: Theme.of(context).textTheme.bodySmall),
                      ]),
                    ),
                    StatusChip(jStr(s, ['status'], 'PENDING')),
                  ]),
                ),
              ),
          ],
        ]);
    if (!canSeeStats) return body(const {});
    return ResourceView(path: ApiConstants.superDashboard, builder: (context, d, _) => body(d.map));
  }
}
