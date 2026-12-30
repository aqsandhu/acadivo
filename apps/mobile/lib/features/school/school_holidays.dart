/// School settings: the school's dated holidays (Eid, 23 March, winter break).
/// Same API and rules as the website's Holidays card. The API's "is there school
/// today?" rule reads them, so on a holiday every role sees "No school today" with
/// the holiday's name. A holiday never blocks marking attendance.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/school_day.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/widgets.dart';
import 'admin_parts.dart';

/// One holiday: calendar days, both ends included.
class Holiday {
  const Holiday({required this.id, required this.name, required this.start, required this.end});
  final String id;
  final String name;
  final DateTime start;
  final DateTime end;

  int get days => end.difference(start).inDays + 1;
  String get startKey => _key(start);
  String get endKey => _key(end);

  /// "Friday, 5 February" (with the year when it is not this year) or "25 Jan to 29 Jan 2027".
  String when(BuildContext context, {String? today}) {
    final lang = context.lang;
    final loc = lang == 'ur' ? 'ur' : 'en';
    if (days == 1) {
      final sameYear = (today ?? pakistanToday()).startsWith('${start.year}-');
      return DateFormat(lang == 'ur' ? 'EEEE، d MMMM${sameYear ? '' : ' y'}' : 'EEEE, d MMMM${sameYear ? '' : ' y'}', loc).format(start);
    }
    final from = start.year == end.year ? DateFormat('d MMM', loc).format(start) : fmtDate(start, lang);
    return context.tr('{from} to {to}', {'from': from, 'to': fmtDate(end, lang)});
  }
}

final _dayRe = RegExp(r'^\d{4}-\d{2}-\d{2}');
String _key(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

/// Rows of GET /school-admin/holidays, earliest first; anything without a name and two real days is dropped.
List<Holiday> readHolidays(List<Json> rows) {
  final out = <Holiday>[];
  for (final r in rows) {
    final s = jStr(r, ['startDate']);
    final e = jStr(r, ['endDate'], s);
    final name = jStr(r, ['name']).trim();
    if (jId(r).isEmpty || name.isEmpty || !_dayRe.hasMatch(s) || !_dayRe.hasMatch(e)) continue;
    final start = DateTime.parse(s.substring(0, 10));
    final end = DateTime.parse(e.substring(0, 10));
    if (end.isBefore(start)) continue;
    out.add(Holiday(id: jId(r), name: name, start: start, end: end));
  }
  out.sort((a, b) => a.start.compareTo(b.start));
  return out;
}

/// The Holidays card of the school settings screen. Saves on its own (one holiday at a
/// time), apart from the screen's "Save changes". Hidden when the server has no holidays yet
/// (older API).
class HolidaysCard extends ConsumerStatefulWidget {
  const HolidaysCard({super.key});
  @override
  ConsumerState<HolidaysCard> createState() => _HolidaysCardState();
}

class _HolidaysCardState extends ConsumerState<HolidaysCard> {
  List<Holiday>? _rows;
  bool _hidden = false;
  bool _showPast = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.adminHolidays, cache: false);
      if (mounted) setState(() => _rows = readHolidays(d.list(const ['holidays'])));
    } catch (_) {
      if (mounted && _rows == null) setState(() => _hidden = true);
    }
  }

  Future<void> _open([Holiday? h]) async {
    if (await push<bool>(context, HolidayFormScreen(existing: h)) == true) await _load();
  }

  Future<void> _delete(Holiday h) async {
    final yes = await confirm(
      context,
      context.tr('Remove this holiday?'),
      message: context.tr('{name} ({when}) will count as ordinary school days again.', {'name': context.holiday(h.name), 'when': h.when(context)}),
      yes: context.tr('Remove holiday'),
      danger: true,
    );
    if (!yes || !mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).api.delete('${ApiConstants.adminHolidays}/${h.id}'),
        success: context.tr('{name} removed', {'name': context.holiday(h.name)}));
    if (ok) await _load();
  }

  Widget _row(BuildContext context, Holiday h, String today, {bool faded = false}) {
    final t = Theme.of(context);
    final tone = context.area(Area.marigold);
    final now = h.startKey.compareTo(today) <= 0 && today.compareTo(h.endKey) <= 0;
    final loc = context.lang == 'ur' ? 'ur' : 'en';
    return Opacity(
      opacity: faded ? 0.7 : 1,
      child: Padding(
        key: Key('holiday-${h.id}'),
        padding: const EdgeInsets.symmetric(vertical: 8),
        child: Row(children: [
          Container(
            width: 52,
            height: 52,
            decoration: BoxDecoration(
              color: tone.soft,
              borderRadius: BorderRadius.circular(16),
              border: now ? Border.all(color: tone.text, width: 2) : null,
            ),
            // The tile has a fixed size: with large text the day and month shrink to fit, never spill.
            child: ExcludeSemantics(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text('${h.start.day}', style: t.textTheme.titleMedium?.copyWith(color: tone.text, height: 1)),
                  Text(DateFormat('MMM', loc).format(h.start), style: t.textTheme.labelSmall?.copyWith(color: tone.text)),
                ]),
              ),
            ),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(now ? context.dot([context.holiday(h.name), context.tr('Today')]) : context.holiday(h.name), style: t.textTheme.titleSmall),
              Text(h.when(context, today: today), style: t.textTheme.bodySmall),
              if (h.days > 1) Text(context.tr('{n} days', {'n': h.days}), style: t.textTheme.bodySmall),
            ]),
          ),
          IconButton(
            key: Key('holiday-edit-${h.id}'),
            tooltip: context.tr('Change {name}', {'name': context.holiday(h.name)}),
            icon: const Icon(Icons.edit_outlined),
            onPressed: () => _open(h),
          ),
          IconButton(
            key: Key('holiday-delete-${h.id}'),
            tooltip: context.tr('Remove {name}', {'name': context.holiday(h.name)}),
            icon: const Icon(Icons.delete_outline_rounded),
            onPressed: () => _delete(h),
          ),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    if (_hidden) return const SizedBox.shrink();
    final rows = _rows;
    if (rows == null) return const SizedBox(height: 4);
    final t = Theme.of(context);
    final today = pakistanToday();
    final upcoming = rows.where((h) => h.endKey.compareTo(today) >= 0).toList();
    final past = rows.where((h) => h.endKey.compareTo(today) < 0).toList().reversed.toList();
    return SettingsCard(
      key: const Key('holidays-card'),
      title: context.tr('Holidays'),
      about: context.tr('Days off like Eid or the winter break. Everyone sees "No school today" with the holiday\'s name.'),
      icon: Icons.celebration_rounded,
      area: Area.marigold,
      children: [
        if (rows.isEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 10),
            child: Text(context.tr('No holidays added yet. Add Eid, national days and breaks so nobody is asked to mark attendance on a day off.'),
                style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          ),
        for (final h in upcoming) _row(context, h, today),
        if (past.isNotEmpty)
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: TextButton(
              key: const Key('holidays-past'),
              onPressed: () => setState(() => _showPast = !_showPast),
              child: Text(context.tr('Past holidays ({n})', {'n': past.length})),
            ),
          ),
        if (_showPast)
          for (final h in past) _row(context, h, today, faded: true),
        const SizedBox(height: 6),
        OutlinedButton.icon(
          key: const Key('holiday-add'),
          style: OutlinedButton.styleFrom(minimumSize: const Size(0, 48)),
          onPressed: _open,
          icon: const Icon(Icons.add_rounded),
          label: Text(context.tr('Add holiday')),
        ),
        const SizedBox(height: 10),
      ],
    );
  }
}

/// Add or change one holiday: name, first day, last day (the same day when left empty).
class HolidayFormScreen extends ConsumerWidget {
  const HolidayFormScreen({super.key, this.existing});
  final Holiday? existing;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final h = existing;
    return FormPage(
      title: context.tr(h == null ? 'Add holiday' : 'Change holiday'),
      intro: context.tr('On these days everyone sees "No school today" with this name. Attendance can still be marked.'),
      successMessage: context.tr('Holiday saved'),
      fields: [
        FieldSpec('name', 'Holiday name (e.g. Eid-ul-Fitr)', initial: h?.name, minLength: 2),
        FieldSpec('startDate', 'First day', type: FieldType.date, initial: h?.start),
        FieldSpec('endDate', 'Last day', type: FieldType.date, required: false, initial: h == null || h.days == 1 ? null : h.end, help: 'Leave empty for a one-day holiday.'),
      ],
      onSubmit: (v, _) async {
        final name = '${v['name'] ?? ''}'.trim();
        if (name.length > 80) throw ApiException("The holiday's name can be at most 80 characters");
        final start = v['startDate'] as DateTime;
        final end = (v['endDate'] as DateTime?) ?? start;
        if (end.isBefore(start)) throw ApiException('The last day cannot be before the first day');
        final body = {'name': name, 'startDate': _key(start), 'endDate': _key(end)};
        final api = ref.read(actionsProvider).api;
        if (h == null) {
          await api.post(ApiConstants.adminHolidays, body: body);
        } else {
          await api.put('${ApiConstants.adminHolidays}/${h.id}', body: body);
        }
      },
    );
  }
}
