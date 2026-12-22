import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../l10n/l10n.dart';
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
  @override
  State<TimetableScreen> createState() => _TimetableScreenState();
}

class _TimetableScreenState extends State<TimetableScreen> {
  int? _day;
  int _shown = DateTime.now().weekday % 7;
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _reload() async => _view.currentState?.reload();

  @override
  Widget build(BuildContext context) {
    final editable = widget.onAdd != null;
    return Scaffold(
      appBar: AppBar(title: Text(widget.title ?? context.tr('Timetable'))),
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
              const SizedBox(height: 80),
              EmptyState(
                  message: context.tr(editable
                      ? 'No timetable has been set yet. Tap "Add period" to start.'
                      : 'No timetable has been set yet'),
                  icon: Icons.calendar_month_outlined),
            ]);
          }
          // While editing every school day is offered, so a new day can be filled.
          final days = (editable ? {...byDay.keys, 1, 2, 3, 4, 5, 6} : byDay.keys.toSet()).toList()..sort();
          final today = jInt(d.data, ['today'], DateTime.now().weekday % 7);
          final selected = _day != null && days.contains(_day) ? _day! : (days.contains(today) ? today : days.first);
          _shown = selected;
          final periods = byDay[selected] ?? const [];
          return ListView(padding: editable ? const EdgeInsets.fromLTRB(16, 12, 16, 96) : kPagePadding, children: [
            SizedBox(
              height: 44,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final day in days)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(
                      label: Text(context.tr(dayNames[day % 7]) + (day == today ? ' •' : '')),
                      selected: day == selected,
                      onSelected: (_) => setState(() => _day = day),
                    ),
                  ),
              ]),
            ),
            const SizedBox(height: 12),
            if (periods.isEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 48),
                child: EmptyState(message: context.tr('No periods on this day'), icon: Icons.event_busy_outlined),
              ),
            for (final p in periods)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _PeriodCard(
                  period: p,
                  showTeacher: widget.showTeacher,
                  onTap: widget.onEdit == null || d.fromCache ? null : () => widget.onEdit!(context, p, _reload),
                ),
              ),
          ]);
        },
      ),
    );
  }
}

class _PeriodCard extends StatelessWidget {
  const _PeriodCard({required this.period, required this.showTeacher, this.onTap});
  final VoidCallback? onTap;
  final Json period;
  final bool showTeacher;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final room = jStr(period, ['roomNumber']);
    final who = showTeacher
        ? jName(period['teacher'])
        : [jStr(period, ['class.name']), jStr(period, ['section.name'])].where((e) => e.isNotEmpty).join(' - ');
    return AppCard(
      onTap: onTap,
      child: Row(children: [
        SizedBox(
          width: 78,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(prettyTime(jStr(period, ['startTime'])),
                textDirection: TextDirection.ltr,
                style: t.textTheme.titleSmall?.copyWith(color: t.colorScheme.primary, height: 1.3)),
            Text(prettyTime(jStr(period, ['endTime'])),
                textDirection: TextDirection.ltr, style: t.textTheme.bodySmall?.copyWith(height: 1.3)),
          ]),
        ),
        Container(width: 3, height: 40, decoration: BoxDecoration(color: t.colorScheme.primary, borderRadius: BorderRadius.circular(2))),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(jStr(period, ['subject.name'], context.tr('Period {n}', {'n': jInt(period, ['periodNumber'])})),
                style: t.textTheme.titleSmall),
            if (who.isNotEmpty) Text(who, style: t.textTheme.bodySmall),
          ]),
        ),
        if (room.isNotEmpty) StatusChip(context.tr('Room {n}', {'n': room}), tone: null),
        if (onTap != null) ...[
          const SizedBox(width: 6),
          Icon(Icons.edit_outlined, size: 18, color: t.colorScheme.onSurfaceVariant),
        ],
      ]),
    );
  }
}
