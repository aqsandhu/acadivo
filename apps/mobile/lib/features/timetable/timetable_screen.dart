import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../attendance/class_life.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/// Normalises the timetable payload into `dayOfWeek → periods`.
/// Accepts `{days:[{dayOfWeek, periods:[]}]}` or a flat list of periods.
Map<int, List<Json>> groupTimetable(dynamic data) {
  final out = <int, List<Json>>{};
  final days = jAt(data, 'days');
  if (days is List) {
    for (final d in days.whereType<Map>()) {
      final day = jInt(d, ['dayOfWeek'], -1);
      if (day >= 0) out[day] = jList(d['periods']);
    }
  } else {
    for (final p in jList(data, const ['periods', 'entries', 'schedules', 'timetable'])) {
      out.putIfAbsent(jInt(p, ['dayOfWeek']), () => []).add(p);
    }
  }
  for (final l in out.values) {
    l.sort((a, b) => jStr(a, ['startTime']).compareTo(jStr(b, ['startTime'])));
  }
  return out;
}

/// "13:05" → "1:05 PM"
String prettyTime(String hhmm) {
  final p = hhmm.split(':');
  if (p.length < 2) return hhmm;
  final h = int.tryParse(p[0]);
  if (h == null) return hhmm;
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:${p[1]} ${h < 12 ? 'AM' : 'PM'}';
}

/// Minutes since midnight of "13:05" (null when it is not a time).
int? _minutes(String hhmm) {
  final p = hhmm.split(':');
  if (p.length < 2) return null;
  final h = int.tryParse(p[0]), m = int.tryParse(p[1]);
  return h == null || m == null ? null : h * 60 + m;
}

/// Weekly timetable. [showTeacher] for students/parents, class for teachers.
class TimetableScreen extends StatefulWidget {
  const TimetableScreen({
    super.key,
    required this.path,
    this.query,
    this.title,
    this.showTeacher = true,
    this.onAdd,
    this.onEdit,
  });

  /// Administration only: "Add period" button. Gets the day being shown and a
  /// callback that reloads the timetable.
  final void Function(BuildContext context, int day, Future<void> Function() reload)? onAdd;

  /// Administration only: tap a period to change or remove it.
  final void Function(BuildContext context, Json period, Future<void> Function() reload)? onEdit;
  final String path;
  final Map<String, dynamic>? query;
  final String? title;
  final bool showTeacher;

  /// The clock behind "Now" and "Next" (tests set a fixed time).
  @visibleForTesting
  static DateTime Function() clock = DateTime.now;
  @override
  State<TimetableScreen> createState() => _TimetableScreenState();
}

class _TimetableScreenState extends State<TimetableScreen> {
  int? _day;
  int _shown = DateTime.now().weekday % 7;
  final _view = GlobalKey<ResourceViewState>();
  final _chipKeys = <int, GlobalKey>{};
  int? _revealed;

  /// Brings the chosen day's chip into view (today may be the last chip).
  void _reveal(int day) {
    if (_revealed == day) return;
    final first = _revealed == null;
    _revealed = day;
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final c = _chipKeys[day]?.currentContext;
      if (c != null && c.mounted) Scrollable.ensureVisible(c, alignment: 0.5, duration: first ? Duration.zero : const Duration(milliseconds: 200));
    });
  }

  Future<void> _reload() async => _view.currentState?.reload();

  @override
  Widget build(BuildContext context) {
    final editable = widget.onAdd != null;
    return Scaffold(
      appBar: AreaAppBar(title: Text(widget.title ?? context.tr('Timetable'))),
      floatingActionButton: editable
          ? FloatingActionButton.extended(
              key: const Key('timetable-add'),
              onPressed: () => widget.onAdd!(context, _shown, _reload),
              icon: const Icon(Icons.add_rounded),
              label: Text(context.tr('Add period')),
            )
          : null,
      body: ResourceView(
        key: _view,
        path: widget.path,
        query: widget.query,
        builder: (context, d, _) {
          final byDay = groupTimetable(d.data);
          if (byDay.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 48),
              FriendlyEmpty(
                area: Area.indigo,
                title: context.tr('No timetable has been set yet'),
                message: context.tr(editable
                    ? 'No timetable has been set yet. Tap "Add period" to start.'
                    : 'When the school sets the timetable, each day\'s periods will appear here.'),
              ),
            ]);
          }
          final now = TimetableScreen.clock();
          final today = jInt(d.data, ['today'], now.weekday % 7);
          // While editing every school day is offered, so a new day can be filled.
          // Today is always offered, so a day off says "No classes today".
          final days = (editable ? {...byDay.keys, 1, 2, 3, 4, 5, 6} : {...byDay.keys, today}).toList()
            ..sort((a, b) => ((a + 6) % 7).compareTo((b + 6) % 7)); // Monday first, Sunday last
          final selected = _day != null && days.contains(_day) ? _day! : (days.contains(today) ? today : days.first);
          _shown = selected;
          _reveal(selected);
          final periods = byDay[selected] ?? const <Json>[];
          final isToday = selected == today;
          final nowMin = now.hour * 60 + now.minute;
          // The lesson running now, or else the next one today.
          int current = -1, next = -1;
          if (isToday) {
            for (var i = 0; i < periods.length; i++) {
              final a = _minutes(jStr(periods[i], ['startTime'])), b = _minutes(jStr(periods[i], ['endTime']));
              if (a == null || b == null) continue;
              if (nowMin >= a && nowMin < b) current = i;
              if (next < 0 && a > nowMin) next = i;
            }
          }
          int? nextDay; // the next day that has classes (for "See Monday")
          for (var k = 1; k <= 7 && nextDay == null; k++) {
            final c = (selected + k) % 7;
            if ((byDay[c] ?? const []).isNotEmpty) nextDay = c;
          }
          final t = Theme.of(context);
          return ListView(padding: editable ? underFab(context, const EdgeInsets.fromLTRB(0, 12, 0, 0)) : const EdgeInsets.fromLTRB(0, 12, 0, 24), children: [
            PickChipRow(children: [
              for (final day in days)
                PickChip(
                  key: _chipKeys.putIfAbsent(day, GlobalKey.new),
                  label: context.tr(dayNames[day % 7]),
                  caption: day == today
                      ? context.tr('Today')
                      : context.tr('{n} periods', {'n': (byDay[day] ?? const []).length}),
                  area: Area.indigo,
                  selected: day == selected,
                  onTap: () => setState(() => _day = day),
                ),
            ]),
            if (periods.isEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 24),
                child: FriendlyEmpty(
                  area: Area.indigo,
                  title: context.tr(isToday ? 'No classes today' : 'No periods on this day'),
                  message: context.tr(editable ? 'Tap "Add period" to fill this day.' : 'Enjoy the day off.'),
                  actionLabel: nextDay == null || editable ? null : context.tr('See {day}', {'day': context.tr(dayNames[nextDay])}),
                  actionIcon: Icons.calendar_view_week_rounded,
                  onAction: nextDay == null || editable ? null : () => setState(() => _day = nextDay),
                ),
              )
            else ...[
              Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(16, 16, 16, 12),
                child: Row(children: [
                  Icon(Icons.schedule_rounded, size: 18, color: context.area(Area.indigo).solid),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      '${context.tr('{n} periods', {'n': periods.length})} · ${ltrIsolate('${prettyTime(jStr(periods.first, ['startTime']))} – ${prettyTime(jStr(periods.last, ['endTime']))}')}',
                      style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant),
                    ),
                  ),
                ]),
              ),
              for (var i = 0; i < periods.length; i++) ...[
                if (i > 0) _gap(context, periods[i - 1], periods[i]),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: _PeriodRow(
                    period: periods[i],
                    showTeacher: widget.showTeacher,
                    state: i == current
                        ? _PeriodState.now
                        : i == next && current < 0
                            ? _PeriodState.next
                            : isToday && (_minutes(jStr(periods[i], ['endTime'])) ?? 1 << 20) <= nowMin
                                ? _PeriodState.done
                                : _PeriodState.plain,
                    progress: i == current
                        ? (nowMin - _minutes(jStr(periods[i], ['startTime']))!) /
                            (_minutes(jStr(periods[i], ['endTime']))! - _minutes(jStr(periods[i], ['startTime']))!).clamp(1, 1 << 20)
                        : 0,
                    first: i == 0,
                    last: i == periods.length - 1,
                    onTap: widget.onEdit == null || d.fromCache ? null : () => widget.onEdit!(context, periods[i], _reload),
                  ),
                ),
              ],
            ],
          ]);
        },
      ),
    );
  }

  /// A free stretch of 10 minutes or more between two periods: "Break · 30 min".
  Widget _gap(BuildContext context, Json before, Json after) {
    final a = _minutes(jStr(before, ['endTime'])), b = _minutes(jStr(after, ['startTime']));
    if (a == null || b == null || b - a < 10) return const SizedBox.shrink();
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(16, 0, 16, 0),
      child: Row(children: [
        const SizedBox(width: _railWidth),
        SizedBox(
          width: _lineWidth,
          height: 34,
          child: Center(child: Container(width: 2, color: t.colorScheme.outlineVariant)),
        ),
        const SizedBox(width: 10),
        Icon(Icons.free_breakfast_rounded, size: 16, color: t.colorScheme.onSurfaceVariant),
        const SizedBox(width: 6),
        Text('${context.tr('Break')} · ${context.tr('{n} min', {'n': b - a})}', style: t.textTheme.bodySmall),
      ]),
    );
  }
}

const double _railWidth = 62;
const double _lineWidth = 22;

enum _PeriodState { plain, done, now, next }

/// One period on the day's time line: time on the rail, a dot in the subject
/// colour, then the card. The lesson running now is filled and says "Now".
class _PeriodRow extends StatelessWidget {
  const _PeriodRow({
    required this.period,
    required this.showTeacher,
    required this.state,
    required this.first,
    required this.last,
    this.progress = 0,
    this.onTap,
  });
  final VoidCallback? onTap;
  final Json period;
  final bool showTeacher;
  final _PeriodState state;
  final double progress;
  final bool first;
  final bool last;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final room = jStr(period, ['roomNumber']);
    final subject = jStr(period, ['subject.name']);
    final tone = context.area(subjectArea(subject));
    final now = state == _PeriodState.now;
    final done = state == _PeriodState.done;
    final who = showTeacher
        ? jName(period['teacher'])
        : context.cls([jStr(period, ['class.name']), jStr(period, ['section.name'])].where((e) => e.isNotEmpty).join(' - '));
    final line = s.outlineVariant;
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: _railWidth,
          child: Padding(
            padding: const EdgeInsets.only(top: 14),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(prettyTime(jStr(period, ['startTime'])),
                  textDirection: TextDirection.ltr,
                  maxLines: 1,
                  style: TextStyle(
                      fontFamily: AppTheme.headingFont,
                      fontWeight: FontWeight.w600,
                      fontSize: 13,
                      height: 1.3,
                      color: done ? s.onSurfaceVariant : (now ? tone.text : s.onSurface))),
              Text(prettyTime(jStr(period, ['endTime'])),
                  textDirection: TextDirection.ltr,
                  maxLines: 1,
                  style: TextStyle(fontFamily: AppTheme.bodyFont, fontSize: 13, height: 1.3, color: s.onSurfaceVariant)),
            ]),
          ),
        ),
        SizedBox(
          width: _lineWidth,
          child: Stack(alignment: Alignment.topCenter, children: [
            Positioned.fill(
              child: Column(children: [
                Container(width: 2, height: 18, color: first ? Colors.transparent : line),
                Expanded(child: Container(width: 2, color: last ? Colors.transparent : line)),
              ]),
            ),
            Padding(
              padding: EdgeInsets.only(top: now ? 12 : 15),
              child: Container(
                width: now ? 16 : 10,
                height: now ? 16 : 10,
                decoration: BoxDecoration(
                  color: done ? s.surfaceContainerHighest : tone.solid,
                  shape: BoxShape.circle,
                  border: Border.all(color: now ? tone.soft : (done ? line : tone.solid), width: now ? 4 : 1.5),
                ),
              ),
            ),
          ]),
        ),
        const SizedBox(width: 8),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Opacity(
              opacity: done ? 0.7 : 1,
              child: AppCard(
                onTap: onTap,
                color: now ? tone.soft : null,
                padding: EdgeInsets.zero,
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Padding(
                    padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 10, 10),
                    child: Row(children: [
                      SubjectIcon(subject, size: 40),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(subject.isEmpty ? context.tr('Period {n}', {'n': jInt(period, ['periodNumber'])}) : context.subj(subject),
                              maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                          if (who.isNotEmpty) Text(who, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                        ]),
                      ),
                      const SizedBox(width: 6),
                      Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                        if (now)
                          StatusChip(context.tr('Now'), tone: Tone.good, icon: Icons.play_arrow_rounded)
                        else if (state == _PeriodState.next)
                          StatusChip(context.tr('Next'), tone: Tone.info),
                        if (room.isNotEmpty) ...[
                          if (now || state == _PeriodState.next) const SizedBox(height: 4),
                          Row(mainAxisSize: MainAxisSize.min, children: [
                            Icon(Icons.meeting_room_outlined, size: 14, color: s.onSurfaceVariant),
                            const SizedBox(width: 3),
                            Text(context.tr('Room {n}', {'n': room}), style: t.textTheme.labelSmall?.copyWith(color: s.onSurfaceVariant)),
                          ]),
                        ],
                      ]),
                      if (onTap != null) ...[
                        const SizedBox(width: 6),
                        Icon(Icons.edit_outlined, size: 18, color: s.onSurfaceVariant),
                      ],
                    ]),
                  ),
                  if (now)
                    LinearProgressIndicator(value: progress.clamp(0.0, 1.0), minHeight: 4, color: tone.solid, backgroundColor: Colors.transparent),
                ]),
              ),
            ),
          ),
        ),
      ]),
    );
  }
}
