/// Online classes (Phase 2, premium ONLINE_CLASSES): live video classes on
/// Jitsi Meet (or the teacher's own Zoom / Google Meet link). Joining opens
/// the Jitsi Meet app if installed, otherwise the browser. Attendance is taken
/// automatically when a student joins; the teacher can correct it.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../services/app_actions.dart';
import '../attendance/class_life.dart';
import '../attendance/mark_attendance.dart';
import '../auth/auth_controller.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// In-card buttons size to their label (the theme's buttons are full width).
final ButtonStyle compactButton = FilledButton.styleFrom(minimumSize: const Size(64, 40), padding: const EdgeInsets.symmetric(horizontal: 14));

/// Only plain https links are ever opened.
bool isSafeMeetingLink(String url) {
  final u = Uri.tryParse(url.trim());
  return u != null && u.scheme == 'https' && u.host.isNotEmpty && u.userInfo.isEmpty;
}

/// Asks the API for the join link (only inside the join window) and opens it.
Future<void> openMeeting(BuildContext context, WidgetRef ref, Future<Json> Function() join) async {
  Json info;
  try {
    info = await join();
  } catch (e) {
    if (context.mounted) showToast(context, errorText(context, e), error: true);
    return;
  }
  final url = jStr(info, ['url']);
  if (!isSafeMeetingLink(url)) {
    if (context.mounted) showToast(context, context.tr('Something went wrong.'), error: true);
    return;
  }
  final opened = await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
  if (!opened && context.mounted) showToast(context, context.tr('Could not open the meeting. Please try again.'), error: true);
}

Tone liveTone(String status) => switch (status) {
      'LIVE' => Tone.bad,
      'SCHEDULED' => Tone.info,
      'CANCELLED' => Tone.warn,
      _ => Tone.neutral,
    };

Tone attendanceTone(String status) => switch (status) {
      'PRESENT' => Tone.good,
      'LATE' => Tone.warn,
      'ABSENT' => Tone.bad,
      'EXCUSED' => Tone.info,
      _ => Tone.neutral,
    };

/// Shown instead of the list when the school has not enabled online classes (402).
class LiveUpsell extends StatelessWidget {
  const LiveUpsell({super.key, this.manager = false});
  final bool manager;
  @override
  Widget build(BuildContext context) => ListView(padding: kPagePadding, children: [
        const SizedBox(height: 40),
        FriendlyEmpty(
          area: Area.teal,
          title: context.tr('Online classes are not on yet'),
          message: context.tr(manager
              ? 'Online classes are a premium feature. Choose a paid plan in Our plan & billing to let teachers hold live video classes.'
              : 'Your school has not turned on online classes yet. Please ask the school administration.'),
        ),
      ]);
}

/// Live classes for every role. Students and teachers see their own; a
/// parent passes the selected child; principal / administration see all.
class LiveClassesScreen extends ConsumerStatefulWidget {
  const LiveClassesScreen({super.key, this.studentId, this.childName = '', this.manage = false});
  final String? studentId;
  final String childName;

  /// Principal / administration (overview + cancel).
  final bool manage;

  @override
  ConsumerState<LiveClassesScreen> createState() => _LiveClassesScreenState();
}

class _LiveClassesScreenState extends ConsumerState<LiveClassesScreen> {
  bool? _allowed;
  final _upcoming = GlobalKey<PagedListState>();
  final _past = GlobalKey<PagedListState>();

  @override
  void initState() {
    super.initState();
    _probe();
  }

  Future<void> _probe() async {
    try {
      await ref.read(apiProvider).get(ApiConstants.liveClasses, query: {'limit': 1});
      if (mounted) setState(() => _allowed = true);
    } on ApiException catch (e) {
      if (mounted) setState(() => _allowed = e.statusCode != 402);
    } catch (_) {
      if (mounted) setState(() => _allowed = true);
    }
  }

  void _reload() {
    _upcoming.currentState?.reload();
    _past.currentState?.reload();
  }

  Future<void> _schedule() async {
    await push(
      context,
      ClassPickerScreen(
        title: context.tr('Schedule a class'),
        subtitle: context.tr('Choose the class'),
        onPick: (c, cs) async {
          final ok = await Navigator.of(c)
              .pushReplacement<bool, void>(MaterialPageRoute(builder: (_) => ScheduleLiveClassScreen(classSection: cs)));
          if (ok == true) _reload();
        },
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final role = ref.watch(currentUserProvider)?.role.apiName ?? '';
    final isTeacher = role == 'TEACHER';
    final title = context.tr('Online classes');
    if (_allowed == null) return Scaffold(appBar: AreaAppBar(title: Text(title)), body: const SkeletonList());
    if (_allowed == false) {
      return Scaffold(appBar: AreaAppBar(title: Text(title)), body: LiveUpsell(manager: role == 'PRINCIPAL' || role == 'ADMIN'));
    }
    Widget list(String when, GlobalKey<PagedListState> key) => PagedList(
          key: key,
          path: ApiConstants.liveClasses,
          query: {'when': when, if (widget.studentId != null) 'studentId': widget.studentId},
          emptyBuilder: (context) => FriendlyEmpty(
            area: Area.teal,
            title: context.tr(when == 'upcoming' ? 'No class coming up' : 'No past classes'),
            message: context.tr(isTeacher && when == 'upcoming' ? 'Schedule your first live class — it takes a minute.' : 'No online classes here yet'),
            actionLabel: isTeacher && when == 'upcoming' ? context.tr('Schedule a class') : null,
            actionIcon: Icons.videocam_rounded,
            onAction: isTeacher && when == 'upcoming' ? _schedule : null,
          ),
          padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
          header: widget.manage && when == 'upcoming' ? const _Overview() : null,
          itemBuilder: (context, lc, reload) => LiveClassCard(
            lc: lc,
            role: role,
            studentId: widget.studentId,
            manage: widget.manage,
            onChanged: _reload,
          ),
        );
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(widget.childName.isEmpty ? title : '$title · ${widget.childName}'),
          bottom: TabBar(tabs: [Tab(text: context.tr('Upcoming')), Tab(text: context.tr('Past'))]),
        ),
        floatingActionButton: isTeacher
            ? FloatingActionButton.extended(onPressed: _schedule, icon: const Icon(Icons.add_rounded), label: Text(context.tr('Schedule a class')))
            : null,
        body: TabBarView(children: [list('upcoming', _upcoming), list('past', _past)]),
      ),
    );
  }
}

class _Overview extends ConsumerStatefulWidget {
  const _Overview();
  @override
  ConsumerState<_Overview> createState() => _OverviewState();
}

class _OverviewState extends ConsumerState<_Overview> {
  Json? _totals;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.liveClassesOverview);
      if (mounted) setState(() => _totals = asJson(d.map['totals']));
    } catch (_) {/* the list below still works without the numbers */}
  }

  @override
  Widget build(BuildContext context) {
    final t = _totals;
    if (t == null) return const SizedBox.shrink();
    final avg = t['averageAttendancePercent'];
    return Padding(
      padding: const EdgeInsets.only(bottom: 14),
      child: StatGrid([
        StatTile(label: context.tr('Live now'), value: '${jInt(t, ['liveNow'])}', icon: Icons.sensors_rounded, area: Area.coral),
        StatTile(label: context.tr('Upcoming'), value: '${jInt(t, ['upcoming'])}', icon: Icons.event_rounded, area: Area.teal),
        StatTile(label: context.tr('Held'), value: '${jInt(t, ['held'])}', icon: Icons.videocam_rounded, area: Area.indigo),
        StatTile(label: context.tr('Average attendance'), value: avg is num ? fmtPercent(avg) : '—', icon: Icons.groups_rounded, area: Area.leaf),
      ]),
    );
  }
}

class LiveClassCard extends ConsumerWidget {
  const LiveClassCard({super.key, required this.lc, required this.role, this.studentId, this.manage = false, required this.onChanged});
  final Json lc;
  final String role;
  final String? studentId;
  final bool manage;
  final VoidCallback onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    final status = jStr(lc, ['status']);
    final id = jId(lc);
    final me = ref.watch(currentUserProvider)?.id ?? '';
    final owner = role == 'TEACHER' && jStr(lc, ['teacherId']) == me;
    final canManage = manage || owner;
    // Other teachers of the section see the class but only its own teacher can start it.
    final open = (status == 'SCHEDULED' || status == 'LIVE') && (role != 'TEACHER' || owner);
    final cls = context.cls([jStr(lc, ['class.name']), jStr(lc, ['section.name'])].where((e) => e.isNotEmpty).join(' - '));
    final kids = jList(lc['forStudents']);
    final myAtt = jList(lc['myAttendance']).where((a) => jStr(a, ['status']).isNotEmpty).toList();
    final recording = jStr(lc, ['recordingUrl']);
    String joinLabel() => switch (role) {
          'TEACHER' => context.tr('Start class'),
          'PRINCIPAL' || 'ADMIN' => context.tr('Observe'),
          _ => context.tr('Join'),
        };
    Future<void> join({String? childId}) => openMeeting(
        context, ref, () => ref.read(actionsProvider).joinLiveClass(id, studentId: childId ?? (role == 'PARENT' ? studentId : null)));

    final s = t.colorScheme;
    final live = status == 'LIVE';
    final start = jDate(lc, ['startAt']);
    final end = jDate(lc, ['endAt']);
    final mins = start?.difference(DateTime.now()).inMinutes;
    // Big, filled Join when the class is on or about to start; quieter before that.
    final soon = live || (status == 'SCHEDULED' && mins != null && mins <= 15);
    final teal = context.area(Area.teal);
    final subject = jStr(lc, ['subject.name']);
    final about = [context.subj(subject), cls, if (role != 'TEACHER' || !owner) jStr(lc, ['teacher.name'])].where((e) => e.isNotEmpty).dots(context.isUrdu);
    Widget joinButton(String label, VoidCallback onPressed) {
      final child = Row(mainAxisAlignment: MainAxisAlignment.center, mainAxisSize: MainAxisSize.min, children: [
        Icon(live ? Icons.sensors_rounded : Icons.videocam_rounded, size: 22),
        const SizedBox(width: 8),
        Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis)),
      ]);
      const size = Size(double.infinity, 52);
      return soon
          ? FilledButton(style: FilledButton.styleFrom(minimumSize: size), onPressed: onPressed, child: child)
          : FilledButton.tonal(style: FilledButton.styleFrom(minimumSize: size), onPressed: onPressed, child: child);
    }

    return AppCard(
      color: live ? teal.soft : null,
      padding: const EdgeInsets.fromLTRB(14, 14, 14, 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (live) AreaIcon(Area.teal, Icons.sensors_rounded, size: 52) else DateTile(start, area: Area.teal, size: 52),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(lc, ['title']),
                  textDirection: textDirectionOf(jStr(lc, ['title'])), textAlign: appStart(context), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
              if (about.isNotEmpty) Text(about, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 8),
          if (live) const _LiveDot() else if (status != 'SCHEDULED') StatusChip(status, tone: liveTone(status)),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          Icon(Icons.schedule_rounded, size: 18, color: live || soon ? teal.text : s.onSurfaceVariant),
          const SizedBox(width: 6),
          Expanded(
            child: Text.rich(
              TextSpan(children: [
                TextSpan(
                    text: live
                        ? context.tr('Live now')
                        : status == 'SCHEDULED'
                            ? (start == null ? '—' : startsInWordsFor(context.lang, start))
                            : fmtDate(start, context.lang),
                    style: t.textTheme.titleSmall?.copyWith(color: live || soon ? teal.text : null)),
                TextSpan(
                    text: live
                        ? ' · ${context.tr('until {time}', {'time': ltrIsolate(fmtTime(end))})}'
                        : status == 'SCHEDULED' && start != null && end != null
                            ? ' · ${context.tr('{n} min', {'n': end.difference(start).inMinutes})}'
                            : ' · ${ltrIsolate('${fmtTime(start)} – ${fmtTime(end)}')}',
                    style: t.textTheme.bodySmall),
              ]),
            ),
          ),
        ]),
        if (jStr(lc, ['description']).isNotEmpty) ...[
          const SizedBox(height: 6),
          Text(context.named(jStr(lc, ['description'])), textDirection: textDirectionOf(context.named(jStr(lc, ['description']))), textAlign: appStart(context), maxLines: 3, overflow: TextOverflow.ellipsis),
        ],
        if (myAtt.isNotEmpty) ...[
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [
            for (final a in myAtt) StatusChip(jStr(a, ['status']), tone: attendanceTone(jStr(a, ['status']))),
          ]),
        ],
        if (open) ...[
          const SizedBox(height: 12),
          if (role == 'PARENT' && kids.length > 1)
            for (final k in kids)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: joinButton(context.tr('Join as {name}', {'name': jName(k).split(' ').first}), () => join(childId: jId(k))),
              )
          else
            joinButton(joinLabel(), join),
        ],
        Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
          if (recording.isNotEmpty && isSafeMeetingLink(recording))
            TextButton.icon(
              onPressed: () => launchUrl(Uri.parse(recording), mode: LaunchMode.externalApplication),
              icon: const Icon(Icons.ondemand_video_rounded),
              label: Text(context.tr('Watch recording')),
            ),
          if (owner && status != 'CANCELLED')
            TextButton.icon(
              onPressed: () async {
                await push(context, LiveAttendanceScreen(liveClassId: id, title: jStr(lc, ['title'])));
                onChanged();
              },
              icon: const Icon(Icons.fact_check_outlined),
              label: Text(context.tr('Attendance')),
            ),
          if (canManage && status != 'CANCELLED')
            PopupMenuButton<String>(
              tooltip: context.tr('More'),
              onSelected: (v) async {
                final actions = ref.read(actionsProvider);
                if (v == 'recording') {
                  final url = await _askLink(context, context.tr('Recording link (https)'));
                  if (url == null || !context.mounted) return;
                  if (await guard(context, () => actions.updateLiveClass(id, {'recordingUrl': url}), success: context.tr('Saved'))) onChanged();
                } else if (v == 'end') {
                  if (!await confirm(context, context.tr('End class'),
                      message: context.tr('End this class? Students can no longer join.'), danger: true)) {
                    return;
                  }
                  if (context.mounted && await guard(context, () => actions.endLiveClass(id), success: context.tr('Class ended'))) onChanged();
                } else if (v == 'cancel') {
                  if (!await confirm(context, context.tr('Cancel class'),
                      message: context.tr('Cancel this class? Students and parents will be told.'), danger: true)) {
                    return;
                  }
                  if (context.mounted &&
                      await guard(context, () => actions.cancelLiveClass(id, series: jStr(lc, ['seriesId']).isNotEmpty),
                          success: context.tr('Class cancelled'))) {
                    onChanged();
                  }
                }
              },
              itemBuilder: (c) => [
                if (status == 'ENDED') PopupMenuItem(value: 'recording', child: Text(c.tr('Add recording'))),
                if (status == 'LIVE') PopupMenuItem(value: 'end', child: Text(c.tr('End class'))),
                if (status == 'SCHEDULED') PopupMenuItem(value: 'cancel', child: Text(c.tr('Cancel class'))),
              ],
            ),
        ]),
      ]),
    );
  }
}

/// "Live" with a softly pulsing dot.
class _LiveDot extends StatefulWidget {
  const _LiveDot();
  @override
  State<_LiveDot> createState() => _LiveDotState();
}

class _LiveDotState extends State<_LiveDot> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 1100));
  bool _loops = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    final loops = Motion.loops(context);
    if (loops != _loops) {
      _loops = loops;
      loops ? _c.repeat(reverse: true) : _c.value = 0;
    }
  }

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final c = Tone.bad.color(s);
    return Container(
      padding: EdgeInsets.symmetric(horizontal: 10, vertical: context.isUrdu ? 0 : 4),
      decoration: BoxDecoration(color: Tone.bad.soft(s), borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        FadeTransition(
          opacity: Tween<double>(begin: 1, end: 0.35).animate(_c),
          child: Container(width: 8, height: 8, decoration: BoxDecoration(color: c, shape: BoxShape.circle)),
        ),
        const SizedBox(width: 6),
        Text(context.tr('Live'), style: Theme.of(context).textTheme.labelSmall?.copyWith(color: c, fontWeight: FontWeight.w700)),
      ]),
    );
  }
}

Future<String?> _askLink(BuildContext context, String label) {
  final ctrl = TextEditingController();
  return showDialog<String>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(label),
      content: TextField(controller: ctrl, keyboardType: TextInputType.url, decoration: const InputDecoration(hintText: 'https://')),
      actions: [
        TextButton(onPressed: () => Navigator.pop(c), child: Text(c.tr('Cancel'))),
        FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(88, 44)), 
          onPressed: () {
            final v = ctrl.text.trim();
            if (!isSafeMeetingLink(v)) {
              showToast(c, c.tr('Use an https link'), error: true);
              return;
            }
            Navigator.pop(c, v);
          },
          child: Text(c.tr('Save')),
        ),
      ],
    ),
  );
}

/// Teacher: schedule a live class for a class/section they teach.
class ScheduleLiveClassScreen extends ConsumerStatefulWidget {
  const ScheduleLiveClassScreen({super.key, required this.classSection});
  final ClassSection classSection;
  @override
  ConsumerState<ScheduleLiveClassScreen> createState() => _ScheduleLiveClassScreenState();
}

class _ScheduleLiveClassScreenState extends ConsumerState<ScheduleLiveClassScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _desc = TextEditingController();
  final _link = TextEditingController();
  String? _subjectId;
  late DateTime _day;
  TimeOfDay _start = const TimeOfDay(hour: 10, minute: 0);
  int _minutes = 40;
  bool _external = false;
  bool _repeat = false;
  int _weeks = 4;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final subs = widget.classSection.subjects;
    if (subs.length == 1) _subjectId = subs.first.id;
    final now = DateTime.now().add(const Duration(hours: 1));
    _day = DateUtils.dateOnly(now);
    _start = TimeOfDay(hour: now.hour, minute: (now.minute ~/ 15) * 15);
  }

  @override
  void dispose() {
    _title.dispose();
    _desc.dispose();
    _link.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    final start = DateTime(_day.year, _day.month, _day.day, _start.hour, _start.minute);
    final end = start.add(Duration(minutes: _minutes));
    final cs = widget.classSection;
    setState(() => _busy = true);
    final ok = await guard(
      context,
      () => ref.read(actionsProvider).scheduleLiveClass({
        'classId': cs.classId,
        'sectionId': cs.sectionId,
        'subjectId': _subjectId,
        'title': _title.text.trim(),
        if (_desc.text.trim().isNotEmpty) 'description': _desc.text.trim(),
        'startAt': start.toUtc().toIso8601String(),
        'endAt': end.toUtc().toIso8601String(),
        'provider': _external ? 'EXTERNAL' : 'JITSI',
        if (_external) 'externalUrl': _link.text.trim(),
        if (_repeat) 'repeatWeeks': _weeks,
      }),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    await showSuccessSheet(
      context,
      title: context.tr('Class scheduled'),
      message: '${context.tr('Class scheduled. Students and parents have been told.')}\n${context.dayTimeWords(start)}',
      area: Area.teal,
    );
    if (mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final cs = widget.classSection;
    return Scaffold(
      appBar: AreaAppBar(title: Text('${context.tr('Schedule a class')} · ${context.cls(cs.label)}')),
      body: Form(
        key: _form,
        child: ListView(padding: kPagePadding, children: [
          if (cs.subjects.length > 1 && cs.subjects.length <= 8) ...[
            FieldLabel(context.tr('Subject')),
            FormField<String>(
              initialValue: _subjectId,
              validator: (_) => _subjectId == null ? context.tr('Choose the subject') : null,
              builder: (f) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final sub in cs.subjects)
                    PickChip(
                      label: sub.name,
                      area: Area.teal,
                      selected: sub.id == _subjectId,
                      onTap: () => setState(() {
                        _subjectId = sub.id;
                        f.didChange(sub.id);
                      }),
                    ),
                ]),
                if (f.hasError)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(f.errorText!, style: Theme.of(context).textTheme.bodySmall?.copyWith(color: Theme.of(context).colorScheme.error)),
                  ),
              ]),
            ),
            const SizedBox(height: 16),
          ] else if (cs.subjects.length != 1) ...[
            AppDropdown<String>(
              value: _subjectId,
              isExpanded: true,
              decoration: InputDecoration(labelText: context.tr('Subject')),
              items: [for (final s in cs.subjects) DropdownMenuItem(value: s.id, child: Text(context.subj(s.name)))],
              validator: (v) => v == null ? context.tr('Required') : null,
              onChanged: (v) => setState(() => _subjectId = v),
            ),
            const SizedBox(height: 14),
          ] else ...[
            Row(children: [
              SubjectIcon(cs.subjects.first.name),
              const SizedBox(width: 12),
              Expanded(child: Text(context.subj(cs.subjects.first.name), style: Theme.of(context).textTheme.titleMedium)),
            ]),
            const SizedBox(height: 16),
          ],
          TextFormField(
            controller: _title,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: context.tr('Topic / title')),
            validator: (v) => (v ?? '').trim().length < 2 ? context.tr('Required') : null,
          ),
          const SizedBox(height: 14),
          TypedDirection(
            controller: _desc,
            builder: (context, typed) => TextFormField(
              controller: _desc,
              textDirection: typed,
              minLines: 2,
              maxLines: 5,
              decoration: InputDecoration(labelText: context.tr('What to prepare'), helperText: context.tr('optional')),
            ),
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(14),
                onTap: () async {
                  final now = DateTime.now();
                  final d = await showDatePicker(context: context, initialDate: _day, firstDate: DateUtils.dateOnly(now), lastDate: now.add(const Duration(days: 365)));
                  if (d != null) setState(() => _day = d);
                },
                child: InputDecorator(
                  decoration: InputDecoration(labelText: context.tr('Date'), suffixIcon: const Icon(Icons.calendar_today_rounded)),
                  child: Text(fmtDate(_day, context.lang)),
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(14),
                onTap: () async {
                  final t = await showTimePicker(context: context, initialTime: _start);
                  if (t != null) setState(() => _start = t);
                },
                child: InputDecorator(
                  decoration: InputDecoration(labelText: context.tr('Starts'), suffixIcon: const Icon(Icons.schedule_rounded)),
                  // Same "2:45 PM" as everywhere else in the app (the Urdu system format would read "PM 2:45").
                  child: Text(fmtTime(DateTime(_day.year, _day.month, _day.day, _start.hour, _start.minute)), key: const Key('live-start-time')),
                ),
              ),
            ),
          ]),
          const SizedBox(height: 14),
          FieldLabel(context.tr('Length')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final m in const [30, 40, 45, 60, 90, 120])
              PickChip(
                label: context.tr('{n} min', {'n': m}),
                area: Area.teal,
                selected: _minutes == m,
                onTap: () => setState(() => _minutes = m),
              ),
          ]),
          const SizedBox(height: 8),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _external,
            onChanged: (v) => setState(() => _external = v),
            title: Text(context.tr('Use my own Zoom / Google Meet link')),
            subtitle: Text(context.tr('Otherwise a free Acadivo video room (Jitsi) is used')),
          ),
          if (_external)
            TextFormField(
              controller: _link,
              keyboardType: TextInputType.url,
              decoration: InputDecoration(labelText: context.tr('Meeting link (https)')),
              validator: (v) => isSafeMeetingLink(v ?? '') ? null : context.tr('Use an https link'),
            ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            value: _repeat,
            onChanged: (v) => setState(() => _repeat = v),
            title: Text(context.tr('Repeat every week')),
          ),
          if (_repeat) ...[
            FieldLabel(context.tr('Number of weeks')),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final w in const [2, 4, 8, 12, 16, 26])
                PickChip(label: '$w', area: Area.teal, selected: _weeks == w, onTap: () => setState(() => _weeks = w)),
            ]),
          ],
        ]),
      ),
      bottomNavigationBar: StickyBar(
        child: BusyButton(label: context.tr('Schedule a class'), busy: _busy, onPressed: _save, icon: Icons.videocam_rounded),
      ),
    );
  }
}

/// Teacher: roster with automatic attendance; tap a status to correct it.
class LiveAttendanceScreen extends ConsumerStatefulWidget {
  const LiveAttendanceScreen({super.key, required this.liveClassId, required this.title});
  final String liveClassId;
  final String title;
  @override
  ConsumerState<LiveAttendanceScreen> createState() => _LiveAttendanceScreenState();
}

class _LiveAttendanceScreenState extends ConsumerState<LiveAttendanceScreen> {
  final _edits = <String, String>{};
  final _view = GlobalKey<ResourceViewState>();
  bool _busy = false;

  Future<void> _save() async {
    setState(() => _busy = true);
    final ok = await guard(context, () => ref.read(actionsProvider).markLiveAttendance(widget.liveClassId, Map.of(_edits)), success: context.tr('Saved'));
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok) _edits.clear();
    });
    if (ok) _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text('${context.tr('Attendance')} · ${widget.title}')),
      bottomNavigationBar: _edits.isEmpty
          ? null
          : StickyBar(child: BusyButton(label: context.tr('Save attendance'), busy: _busy, onPressed: _save, icon: Icons.check_rounded)),
      body: ResourceView(
        key: _view,
        path: ApiConstants.liveClassAttendance(widget.liveClassId),
        builder: (context, d, _) {
          final rows = jList(d.map['students']);
          final s = asJson(d.map['summary']);
          return ListView(padding: kPagePadding, children: [
            HintStrip(context.tr('Taken automatically when students join. You can correct it.'), area: Area.teal, icon: Icons.auto_awesome_rounded),
            const SizedBox(height: 12),
            Semantics(
              label: context.tr('{present} present · {late} late · {absent} absent',
                  {'present': jInt(s, ['present']), 'late': jInt(s, ['late']), 'absent': jInt(s, ['absent'])}),
              excludeSemantics: true,
              child: Wrap(spacing: 8, runSpacing: 8, children: [
                StatusChip('${jInt(s, ['present'])} ${context.tr('Present')}', tone: Tone.good),
                StatusChip('${jInt(s, ['late'])} ${context.tr('Late')}', tone: Tone.warn),
                StatusChip('${jInt(s, ['absent'])} ${context.tr('Absent')}', tone: Tone.bad),
              ]),
            ),
            const SizedBox(height: 12),
            for (final st in rows) _row(context, st),
          ]);
        },
      ),
    );
  }

  Widget _row(BuildContext context, Json st) {
    final id = jStr(st, ['studentId']);
    final cur = _edits[id] ?? jStr(st, ['status']);
    final joined = jDate(st, ['firstJoinedAt']);
    final t = Theme.of(context);
    final sc = t.colorScheme;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: AppCard(
        padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Avatar(name: jStr(st, ['name']), radius: 18),
            const SizedBox(width: 10),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(jStr(st, ['name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                Text(
                  [
                    if (jStr(st, ['rollNumber']).isNotEmpty) ltrIsolate('#${jStr(st, ['rollNumber'])}'),
                    if (joined != null) context.tr('Joined {time}', {'time': fmtTime(joined)}),
                    if (cur.isEmpty) context.tr('Not joined yet'),
                  ].dots(context.isUrdu),
                  style: t.textTheme.bodySmall,
                ),
              ]),
            ),
          ]),
          const SizedBox(height: 10),
          Row(children: [
            for (final v in const ['PRESENT', 'LATE', 'ABSENT', 'EXCUSED']) ...[
              if (v != 'PRESENT') const SizedBox(width: 6),
              Expanded(
                child: Semantics(
                  button: true,
                  selected: cur == v,
                  child: InkWell(
                    borderRadius: BorderRadius.circular(12),
                    onTap: () => setState(() => _edits[id] = v),
                    child: Container(
                      constraints: const BoxConstraints(minHeight: 44),
                      alignment: Alignment.center,
                      padding: const EdgeInsets.symmetric(horizontal: 4),
                      decoration: BoxDecoration(
                        color: cur == v ? attendanceTone(v).soft(sc) : null,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: cur == v ? attendanceTone(v).color(sc) : sc.outlineVariant, width: cur == v ? 1.5 : 1),
                      ),
                      child: FittedBox(
                        fit: BoxFit.scaleDown,
                        child: Text(context.tr(statusLabel(v)),
                            style: t.textTheme.labelMedium?.copyWith(
                                color: cur == v ? attendanceTone(v).color(sc) : sc.onSurfaceVariant,
                                fontWeight: cur == v ? FontWeight.w700 : FontWeight.w500)),
                      ),
                    ),
                  ),
                ),
              ),
            ],
          ]),
        ]),
      ),
    );
  }
}
