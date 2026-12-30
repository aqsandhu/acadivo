import 'package:flutter/material.dart';
import 'package:intl/intl.dart' hide TextDirection;

import '../../core/json.dart';
import '../../core/school_day.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// Month view of one student's attendance (student + parent).
/// API: `{month, records:[{date,status}], summary:{present,absent,late,leave,percentage}}`.
class AttendanceViewScreen extends StatefulWidget {
  const AttendanceViewScreen({super.key, required this.path, this.title});
  final String path;
  final String? title;
  @override
  State<AttendanceViewScreen> createState() => _AttendanceViewScreenState();
}

class _AttendanceViewScreenState extends State<AttendanceViewScreen> {
  DateTime _month = DateTime(DateTime.now().year, DateTime.now().month);

  void _shift(int by) => setState(() => _month = DateTime(_month.year, _month.month + by));

  @override
  Widget build(BuildContext context) {
    final now = DateTime.now();
    final isCurrent = _month.year == now.year && _month.month == now.month;
    return Scaffold(
      appBar: AreaAppBar(title: Text(widget.title ?? context.tr('Attendance'))),
      body: ResourceView(
        path: widget.path,
        query: {'month': DateFormat('yyyy-MM').format(_month)},
        builder: (context, d, _) {
          final summary = asJson(jAt(d.data, 'summary'));
          final records = jList(d.data, const ['records', 'attendance']);
          final byDay = <int, String>{};
          for (final r in records) {
            final date = jDate(r, ['date']);
            if (date != null && date.month == _month.month) byDay.putIfAbsent(date.day, () => jStr(r, ['status']));
          }
          final pct = jNum(summary, ['percentage']) ?? 0;
          final t = Theme.of(context);
          final monthName = DateFormat('MMMM yyyy', context.lang).format(_month);
          return ListView(padding: kPagePadding, children: [
            _Headline(
              today: isCurrent ? (byDay[now.day] ?? '') : null,
              restDay: isCurrent ? restDayToday(d.data) : null,
              monthName: monthName,
              percent: pct,
              hasRecords: records.isNotEmpty,
              counts: {
                'PRESENT': jInt(summary, ['present']),
                'ABSENT': jInt(summary, ['absent']),
                'LATE': jInt(summary, ['late']),
                'LEAVE': jInt(summary, ['leave']),
              },
            ),
            const SizedBox(height: 14),
            AppCard(
              padding: const EdgeInsets.fromLTRB(10, 6, 10, 14),
              child: Column(children: [
                Row(children: [
                  IconButton(
                      key: const Key('att-prev-month'),
                      onPressed: () => _shift(-1),
                      icon: const _MonthArrow(back: true),
                      tooltip: context.tr('Previous month')),
                  Expanded(child: Text(monthName, textAlign: TextAlign.center, style: t.textTheme.titleMedium)),
                  IconButton(
                      key: const Key('att-next-month'),
                      onPressed: isCurrent ? null : () => _shift(1),
                      icon: const _MonthArrow(back: false),
                      tooltip: context.tr('Next month')),
                ]),
                const SizedBox(height: 4),
                _MonthGrid(month: _month, byDay: byDay),
                const SizedBox(height: 12),
                const _Legend(),
              ]),
            ),
            if (records.isEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 20),
                child: Text(context.tr('No attendance has been marked for this month'),
                    textAlign: TextAlign.center, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
              ),
          ]);
        },
      ),
    );
  }
}

/// "Previous" points against the reading direction, "next" along it. Flutter mirrors both
/// icons by itself in right-to-left text, so the choice never depends on the direction.
class _MonthArrow extends StatelessWidget {
  const _MonthArrow({required this.back});
  final bool back;
  @override
  Widget build(BuildContext context) => Icon(back ? Icons.chevron_left_rounded : Icons.chevron_right_rounded);
}

/// What a parent wants first: "Today: Present", then the month as a ring.
class _Headline extends StatelessWidget {
  const _Headline({required this.today, required this.monthName, required this.percent, required this.counts, required this.hasRecords, this.restDay});

  /// The school's rest day today (ignored once today has a mark).
  final RestDay? restDay;

  /// Today's status ('' = not marked yet); null when another month is shown.
  final String? today;
  final String monthName;
  final num percent;
  final Map<String, int> counts;
  final bool hasRecords;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final st = (today ?? '').toUpperCase();
    final marked = st.isNotEmpty;
    final holiday = today != null && !marked ? restDay : null;
    final tone = today == null
        ? Tone.neutral
        : !marked
            ? Tone.neutral
            : st == 'LEAVE' || st == 'EXCUSED'
                ? Tone.info
                : toneForStatus(st);
    final word = today == null
        ? monthName
        : marked
            ? context.tr(statusLabel(st))
            : holiday != null
                ? context.tr(holiday.title.$1, holiday.holidayName == null ? null : {'name': context.holiday(holiday.holidayName!)})
                : context.tr('Not marked yet');
    return AppCard(
      padding: const EdgeInsets.all(16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          if (today != null) ...[
            Container(
              width: 52,
              height: 52,
              decoration: BoxDecoration(
                color: marked ? attendanceColor(st) : holiday != null ? context.area(Area.marigold).soft : s.surfaceContainerHighest,
                borderRadius: BorderRadius.circular(16),
              ),
              child: Icon(marked ? _icon(st) : holiday != null ? Icons.wb_sunny_rounded : Icons.hourglass_empty_rounded,
                  color: marked ? Colors.white : holiday != null ? context.area(Area.marigold).text : s.onSurfaceVariant, size: 28),
            ),
            const SizedBox(width: 12),
          ],
          Expanded(
            child: Semantics(
              label: today == null ? word : '${context.tr('Today')}: $word',
              excludeSemantics: true,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                Text(context.tr(today == null ? 'Attendance' : 'Today'), style: t.textTheme.bodySmall),
                Text(word,
                    key: const Key('att-today'),
                    style: t.textTheme.headlineSmall?.copyWith(color: tone == Tone.neutral ? s.onSurface : tone.color(s), height: context.isUrdu ? 1.7 : 1.2)),
                if (holiday?.nextSchoolDay != null)
                  Text(context.tr('School is back on {day}', {'day': holiday!.nextLabel(context.lang)}),
                      key: const Key('att-rest-day'), style: t.textTheme.bodySmall?.copyWith(color: s.onSurfaceVariant)),
              ]),
            ),
          ),
          if (hasRecords) ...[
            const SizedBox(width: 12),
            Column(mainAxisSize: MainAxisSize.min, children: [
              ProgressRing(percent: percent, size: 68, label: fmtPercent(percent)),
              const SizedBox(height: 4),
              Text(context.tr('this month'), style: t.textTheme.labelSmall?.copyWith(color: s.onSurfaceVariant, fontWeight: FontWeight.w500)),
            ]),
          ],
        ]),
        if (hasRecords) ...[
          const SizedBox(height: 14),
          Container(
            padding: const EdgeInsets.symmetric(vertical: 10),
            decoration: BoxDecoration(color: s.surfaceContainerHighest.withValues(alpha: 0.5), borderRadius: BorderRadius.circular(14)),
            child: Row(children: [
              for (final c in const ['PRESENT', 'ABSENT', 'LATE', 'LEAVE']) _Count(label: context.tr(statusLabel(c)), value: counts[c] ?? 0, color: attendanceColor(c)),
            ]),
          ),
        ],
      ]),
    );
  }

  static IconData _icon(String st) => switch (st) {
        'PRESENT' => Icons.check_rounded,
        'ABSENT' => Icons.close_rounded,
        'LATE' || 'HALF_DAY' => Icons.schedule_rounded,
        _ => Icons.event_busy_rounded,
      };
}

class _Count extends StatelessWidget {
  const _Count({required this.label, required this.value, required this.color});
  final String label;
  final int value;
  final Color color;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Expanded(
      child: Semantics(
        label: '$value $label',
        excludeSemantics: true,
        child: Column(children: [
          Text('$value',
              textDirection: TextDirection.ltr,
              style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 20, height: 1.2, fontWeight: FontWeight.w600, color: t.colorScheme.onSurface)),
          Row(mainAxisSize: MainAxisSize.min, children: [
            Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
            const SizedBox(width: 5),
            Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall?.copyWith(fontWeight: FontWeight.w500))),
          ]),
        ]),
      ),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend();
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Wrap(alignment: WrapAlignment.center, spacing: 14, runSpacing: 4, children: [
      for (final c in const ['PRESENT', 'ABSENT', 'LATE', 'LEAVE'])
        Row(mainAxisSize: MainAxisSize.min, children: [
          Container(width: 10, height: 10, decoration: BoxDecoration(color: attendanceColor(c).withValues(alpha: 0.85), shape: BoxShape.circle)),
          const SizedBox(width: 5),
          Text(context.tr(statusLabel(c)), style: t.textTheme.labelSmall?.copyWith(color: t.colorScheme.onSurfaceVariant, fontWeight: FontWeight.w500)),
        ]),
    ]);
  }
}

Color attendanceColor(String status) => switch (status.toUpperCase()) {
      'PRESENT' => AppTheme.success,
      'ABSENT' => AppTheme.danger,
      'LATE' || 'HALF_DAY' => AppTheme.warning,
      'LEAVE' || 'EXCUSED' => AppTheme.info,
      _ => Colors.transparent,
    };

/// Sunday first, like intl's NARROWWEEKDAYS.
const _urduDays = ['اتوار', 'پیر', 'منگل', 'بدھ', 'جمعرات', 'جمعہ', 'ہفتہ'];

class _MonthGrid extends StatelessWidget {
  const _MonthGrid({required this.month, required this.byDay});
  final DateTime month;
  final Map<int, String> byDay;

  @override
  Widget build(BuildContext context) {
    final days = DateUtils.getDaysInMonth(month.year, month.month);
    final lead = DateTime(month.year, month.month, 1).weekday % 7; // Sunday first
    final t = Theme.of(context);
    // intl's Urdu "narrow" weekdays are Latin letters (S M T …): use the Urdu day names instead.
    final names = context.isUrdu ? _urduDays : DateFormat.E(context.lang).dateSymbols.NARROWWEEKDAYS;
    return Column(children: [
      Row(children: [
        for (final n in names)
          Expanded(
            child: Center(
              child: FittedBox(fit: BoxFit.scaleDown, child: Text(n, maxLines: 1, style: t.textTheme.labelSmall?.copyWith(height: 1.3))),
            ),
          ),
      ]),
      const SizedBox(height: 6),
      GridView.count(
        crossAxisCount: 7,
        shrinkWrap: true,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 4,
        crossAxisSpacing: 4,
        children: [
          for (var i = 0; i < lead; i++) const SizedBox.shrink(),
          for (var day = 1; day <= days; day++)
            Builder(builder: (context) {
              final st = byDay[day];
              final c = st == null ? null : attendanceColor(st);
              final now = DateTime.now();
              final isToday = now.year == month.year && now.month == month.month && now.day == day;
              final future = DateTime(month.year, month.month, day).isAfter(now);
              final tone = st == null ? null : (st.toUpperCase() == 'LEAVE' || st.toUpperCase() == 'EXCUSED' ? Tone.info : toneForStatus(st));
              return Tooltip(
                message: st == null ? '' : context.tr(statusLabel(st)),
                child: Semantics(
                  label: st == null ? '$day' : '$day ${context.tr(statusLabel(st))}',
                  excludeSemantics: true,
                  child: Container(
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: c?.withValues(alpha: t.brightness == Brightness.dark ? 0.26 : 0.16),
                      shape: BoxShape.circle,
                      border: isToday ? Border.all(color: t.colorScheme.primary, width: 2) : null,
                    ),
                    child: Text('$day',
                        textDirection: TextDirection.ltr,
                        style: TextStyle(
                            fontFamily: AppTheme.bodyFont,
                            fontSize: 14,
                            height: 1.1,
                            fontWeight: c != null || isToday ? FontWeight.w700 : FontWeight.w500,
                            color: tone?.color(t.colorScheme) ??
                                (future ? t.colorScheme.onSurfaceVariant.withValues(alpha: 0.45) : t.colorScheme.onSurfaceVariant))),
                  ),
                ),
              );
            }),
        ],
      ),
    ]);
  }
}
