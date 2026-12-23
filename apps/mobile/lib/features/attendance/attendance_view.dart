import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../core/json.dart';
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
      appBar: AppBar(title: Text(widget.title ?? context.tr('Attendance'))),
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
          return ListView(padding: kPagePadding, children: [
            Row(children: [
              IconButton(onPressed: () => _shift(-1), icon: const Icon(Icons.chevron_left_rounded), tooltip: context.tr('Previous month')),
              Expanded(
                child: Text(DateFormat('MMMM yyyy', context.lang).format(_month),
                    textAlign: TextAlign.center, style: t.textTheme.titleMedium),
              ),
              IconButton(
                  onPressed: isCurrent ? null : () => _shift(1),
                  icon: const Icon(Icons.chevron_right_rounded),
                  tooltip: context.tr('Next month')),
            ]),
            const SizedBox(height: 8),
            AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Text(fmtPercent(pct), style: t.textTheme.headlineSmall?.copyWith(height: 1.2)),
                  const SizedBox(width: 8),
                  Expanded(child: Text(context.tr('attendance this month'), style: t.textTheme.bodyMedium)),
                ]),
                const SizedBox(height: 10),
                PercentBar(percent: pct),
                const SizedBox(height: 14),
                Row(children: [
                  _Count(label: context.tr('Present'), value: jInt(summary, ['present']), color: AppTheme.success),
                  _Count(label: context.tr('Absent'), value: jInt(summary, ['absent']), color: AppTheme.danger),
                  _Count(label: context.tr('Late'), value: jInt(summary, ['late']), color: AppTheme.warning),
                  _Count(label: context.tr('Leave'), value: jInt(summary, ['leave']), color: AppTheme.info),
                ]),
              ]),
            ),
            const SizedBox(height: 14),
            AppCard(child: _MonthGrid(month: _month, byDay: byDay)),
            if (records.isEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 20),
                child: Text(context.tr('No attendance has been marked for this month'),
                    textAlign: TextAlign.center, style: t.textTheme.bodyMedium),
              ),
          ]);
        },
      ),
    );
  }
}

class _Count extends StatelessWidget {
  const _Count({required this.label, required this.value, required this.color});
  final String label;
  final int value;
  final Color color;
  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(children: [
          Text('$value',
              style: Theme.of(context).textTheme.titleLarge?.copyWith(color: color, height: 1.2)),
          Text(label, style: Theme.of(context).textTheme.labelSmall, textAlign: TextAlign.center),
        ]),
      );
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
        mainAxisSpacing: 6,
        crossAxisSpacing: 6,
        children: [
          for (var i = 0; i < lead; i++) const SizedBox.shrink(),
          for (var day = 1; day <= days; day++)
            Builder(builder: (context) {
              final st = byDay[day];
              final c = st == null ? null : attendanceColor(st);
              return Tooltip(
                message: st == null ? '' : context.tr(statusLabel(st)),
                child: Container(
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: c?.withValues(alpha: 0.18),
                    borderRadius: BorderRadius.circular(10),
                    border: c == null ? Border.all(color: t.colorScheme.outlineVariant.withValues(alpha: 0.4)) : null,
                  ),
                  child: Text('$day',
                      style: TextStyle(
                          fontSize: 13, height: 1.1, fontWeight: FontWeight.w600, color: c ?? t.colorScheme.onSurfaceVariant)),
                ),
              );
            }),
        ],
      ),
    ]);
  }
}
