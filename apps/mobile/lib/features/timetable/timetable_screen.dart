import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../l10n/l10n.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

const _dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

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
    for (final p in jList(data, const ['periods', 'schedules', 'timetable'])) {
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
  const TimetableScreen({super.key, required this.path, this.query, this.title, this.showTeacher = true});
  final String path;
  final Map<String, dynamic>? query;
  final String? title;
  final bool showTeacher;
  @override
  State<TimetableScreen> createState() => _TimetableScreenState();
}

class _TimetableScreenState extends State<TimetableScreen> {
  int? _day;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title ?? context.tr('Timetable'))),
      body: ResourceView(
        path: widget.path,
        query: widget.query,
        builder: (context, d, _) {
          final byDay = groupTimetable(d.data);
          if (byDay.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              EmptyState(message: context.tr('No timetable has been set yet'), icon: Icons.calendar_month_outlined),
            ]);
          }
          final days = byDay.keys.toList()..sort();
          final today = jInt(d.data, ['today'], DateTime.now().weekday % 7);
          final selected = _day != null && days.contains(_day) ? _day! : (days.contains(today) ? today : days.first);
          final periods = byDay[selected] ?? const [];
          return ListView(padding: kPagePadding, children: [
            SizedBox(
              height: 44,
              child: ListView(scrollDirection: Axis.horizontal, children: [
                for (final day in days)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(
                      label: Text(context.tr(_dayNames[day % 7]) + (day == today ? ' •' : '')),
                      selected: day == selected,
                      onSelected: (_) => setState(() => _day = day),
                    ),
                  ),
              ]),
            ),
            const SizedBox(height: 12),
            for (final p in periods)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: _PeriodCard(period: p, showTeacher: widget.showTeacher),
              ),
          ]);
        },
      ),
    );
  }
}

class _PeriodCard extends StatelessWidget {
  const _PeriodCard({required this.period, required this.showTeacher});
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
      ]),
    );
  }
}
