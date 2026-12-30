/// Administration: add, change or remove one timetable period. The server
/// refuses a period that clashes (class slot taken, teacher or room busy);
/// the clash is shown in the form so it can be fixed right away.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';
import 'timetable_screen.dart';

/// One clash reported by the API (`error.details` of a 409 TIMETABLE_CLASH).
class TimetableClash {
  const TimetableClash(this.type, this.message);

  /// SECTION_SLOT | TEACHER_BUSY | ROOM_BUSY
  final String type;
  final String message;

  /// Short translated headline for the clash type.
  String get headline => switch (type) {
        'SECTION_SLOT' => trKey('This class already has a period at this time'),
        'TEACHER_BUSY' => trKey('This teacher is teaching another class at this time'),
        'ROOM_BUSY' => trKey('This room is in use at this time'),
        _ => trKey('This period clashes with another one'),
      };
}

/// Reads the clashes out of a failed save. Empty when the error is not a clash.
/// Details look like `{"entries.0": ["TEACHER_BUSY: Teacher already has …"]}`.
List<TimetableClash> timetableClashes(Object error) {
  if (error is! ApiException || (error.code != 'TIMETABLE_CLASH' && error.statusCode != 409)) return const [];
  final out = <TimetableClash>[];
  void add(dynamic v) {
    if (v is List) {
      v.forEach(add);
    } else if (v is Map) {
      final type = jStr(v, ['type']);
      if (type.isNotEmpty || jStr(v, ['message']).isNotEmpty) {
        out.add(TimetableClash(type, jStr(v, ['message'])));
      } else {
        v.values.forEach(add);
      }
    } else if (v is String && v.isNotEmpty) {
      final m = RegExp(r'^([A-Z_]+):\s*(.*)$').firstMatch(v);
      out.add(m == null ? TimetableClash('', v) : TimetableClash(m[1]!, m[2]!));
    }
  }

  add(error.details);
  if (out.isEmpty) out.add(TimetableClash('', error.message));
  return out;
}

String _hhmm(TimeOfDay t) => '${t.hour.toString().padLeft(2, '0')}:${t.minute.toString().padLeft(2, '0')}';

TimeOfDay? _parse(String s) {
  final p = s.split(':');
  if (p.length < 2) return null;
  final h = int.tryParse(p[0]), m = int.tryParse(p[1]);
  return h == null || m == null ? null : TimeOfDay(hour: h, minute: m);
}

class PeriodFormScreen extends ConsumerStatefulWidget {
  const PeriodFormScreen({super.key, required this.classSection, this.entry, this.initialDay = 1});
  final ClassSection classSection;

  /// Existing period (edit) or null (new).
  final Json? entry;
  final int initialDay;
  @override
  ConsumerState<PeriodFormScreen> createState() => _PeriodFormScreenState();
}

class _PeriodFormScreenState extends ConsumerState<PeriodFormScreen> {
  final _period = TextEditingController();
  final _room = TextEditingController();
  final _scroll = ScrollController();
  late int _day;
  TimeOfDay? _start;
  TimeOfDay? _end;
  String? _subjectId;
  String? _teacherId;
  List<Json> _subjects = const [];
  List<Json> _teachers = const [];

  /// subjectId → teacherId for this class (from the school's subject assignments).
  final _assigned = <String, String>{};
  bool _loading = true;
  bool _busy = false;
  Object? _error;
  List<TimetableClash> _clashes = const [];

  bool get _editing => widget.entry != null;

  @override
  void initState() {
    super.initState();
    final e = widget.entry;
    _day = e == null ? (widget.initialDay == 0 ? 1 : widget.initialDay) : jInt(e, ['dayOfWeek'], 1);
    if (e != null) {
      _period.text = jStr(e, ['periodNumber']);
      _room.text = jStr(e, ['roomNumber']);
      _start = _parse(jStr(e, ['startTime']));
      _end = _parse(jStr(e, ['endTime']));
      _subjectId = jStr(e, ['subjectId', 'subject.id']);
      _teacherId = jStr(e, ['teacherId', 'teacher.id', 'teacher.userId']);
    }
    _load();
  }

  @override
  void dispose() {
    _period.dispose();
    _room.dispose();
    _scroll.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final repo = ref.read(repoProvider);
      final cs = widget.classSection;
      final r = await Future.wait([
        repo.fetch(ApiConstants.adminSubjects),
        repo.fetch(ApiConstants.adminTeachers, query: {'page': 1, 'limit': 100}),
        repo.fetch(ApiConstants.adminAssignments, query: {'classId': cs.classId, 'sectionId': cs.sectionId}),
      ]);
      if (!mounted) return;
      setState(() {
        _subjects = r[0].list(const ['subjects']);
        _teachers = r[1].list(const ['teachers']);
        for (final a in r[2].list(const ['assignments'])) {
          _assigned[jStr(a, ['subjectId', 'subject.id'])] = jStr(a, ['teacherId', 'teacher.userId']);
        }
        // Subjects taught in this class come first.
        _subjects.sort((a, b) {
          final x = _assigned.containsKey(jId(a)) ? 0 : 1, y = _assigned.containsKey(jId(b)) ? 0 : 1;
          return x != y ? x - y : jStr(a, ['name']).compareTo(jStr(b, ['name']));
        });
        if (_subjectId != null && !_subjects.any((s) => jId(s) == _subjectId)) _subjectId = null;
        if (_teacherId != null && !_teachers.any((t) => jId(t) == _teacherId)) _teacherId = null;
        _loading = false;
      });
    } catch (e) {
      if (mounted) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  Future<void> _pickTime(bool start) async {
    final current = (start ? _start : _end) ?? _start ?? const TimeOfDay(hour: 8, minute: 0);
    final t = await showTimePicker(context: context, initialTime: current);
    if (t == null) return;
    setState(() {
      if (start) {
        _start = t;
        // A period is usually 40 minutes: suggest the end time.
        if (_end == null) {
          final m = t.hour * 60 + t.minute + 40;
          _end = TimeOfDay(hour: (m ~/ 60) % 24, minute: m % 60);
        }
      } else {
        _end = t;
      }
      _clashes = const [];
    });
  }

  Future<void> _save() async {
    final n = int.tryParse(_period.text.trim());
    String? problem;
    if (_subjectId == null) {
      problem = 'Choose the subject';
    } else if (_teacherId == null) {
      problem = 'Choose a teacher';
    } else if (n == null || n < 0 || n > 20) {
      problem = 'Enter the period number (1, 2, 3 …)';
    } else if (_start == null || _end == null) {
      problem = 'Choose the start and end time';
    } else if (_hhmm(_start!).compareTo(_hhmm(_end!)) >= 0) {
      problem = 'The end time must be after the start time';
    }
    if (problem != null) {
      showToast(context, context.tr(problem), error: true);
      return;
    }
    setState(() {
      _busy = true;
      _clashes = const [];
    });
    final cs = widget.classSection;
    try {
      await ref.read(actionsProvider).saveTimetableEntry({
        'classId': cs.classId,
        'sectionId': cs.sectionId,
        'subjectId': _subjectId,
        'teacherId': _teacherId,
        'dayOfWeek': _day,
        'periodNumber': n,
        'startTime': _hhmm(_start!),
        'endTime': _hhmm(_end!),
        'roomNumber': _room.text.trim().isEmpty ? null : _room.text.trim(),
      }, id: _editing ? jId(widget.entry) : null);
      if (!mounted) return;
      showToast(context, context.tr('Timetable saved'));
      Navigator.of(context).pop(true);
    } catch (e) {
      if (!mounted) return;
      final clashes = timetableClashes(e);
      setState(() {
        _busy = false;
        _clashes = clashes;
      });
      // The explanation sits on top of the form: bring it into view.
      if (clashes.isNotEmpty && _scroll.hasClients) _scroll.jumpTo(0);
      if (clashes.isEmpty) showToast(context, errorText(context, e), error: true);
    }
  }

  Future<void> _delete() async {
    if (!await confirm(context, context.tr('Remove this period from the timetable?'), yes: context.tr('Remove'), danger: true)) {
      return;
    }
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).deleteTimetableEntry(jId(widget.entry)),
        success: context.tr('Period removed'));
    if (ok && mounted) Navigator.of(context).pop(true);
  }

  Widget _timeField(String label, TimeOfDay? value, bool start) => Expanded(
        child: InkWell(
          key: Key(start ? 'period-start' : 'period-end'),
          borderRadius: BorderRadius.circular(AppTheme.fieldRadius),
          onTap: () => _pickTime(start),
          child: InputDecorator(
            isEmpty: value == null,
            decoration: InputDecoration(labelText: context.tr(label), suffixIcon: const Icon(Icons.schedule_rounded)),
            child: value == null ? null : Text(prettyTime(_hhmm(value)), textDirection: TextDirection.ltr),
          ),
        ),
      );

  Widget _label(String text, {String? about}) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 18, bottom: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(text, style: t.textTheme.labelLarge),
        if (about != null) Text(about, style: t.textTheme.bodySmall),
      ]),
    );
  }

  /// Up to 8 choices as chips, more as a row that opens a list with search.
  Widget _pick({
    required Key key,
    required String title,
    required IconData icon,
    required Area area,
    required List<Choice> options,
    required String? value,
    required ValueChanged<String> onPicked,
  }) {
    if (options.isEmpty) return Text(context.tr('No options available'), style: Theme.of(context).textTheme.bodySmall);
    if (options.length <= kChipChoiceLimit) {
      return Wrap(key: key, spacing: 8, runSpacing: 8, children: [
        for (final o in options)
          ChoiceChip(
            key: Key('${(key as ValueKey<String>).value}-${o.value}'),
            showCheckmark: false,
            label: Text(context.named(o.label)),
            selected: value == o.value,
            onSelected: (_) => onPicked(o.value),
          ),
      ]);
    }
    final picked = options.where((o) => o.value == value).firstOrNull;
    return AppCard(
      key: key,
      padding: EdgeInsets.zero,
      onTap: () async {
        final v = await showChoiceSheet(context, title: title, options: options, selected: value);
        if (v != null) onPicked(v);
      },
      child: ListRow(area: area, icon: icon, title: picked == null ? title : context.named(picked.label), trailing: const Icon(Icons.search_rounded)),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final ready = !_loading && _error == null;
    final periodNo = int.tryParse(_period.text.trim());
    final assignedTeacher = _subjectId == null ? null : _assigned[_subjectId];
    return Scaffold(
      appBar: AreaAppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(context.tr(_editing ? 'Change period' : 'Add period'), style: t.textTheme.titleMedium),
          Text(context.cls(widget.classSection.label), style: t.textTheme.bodySmall),
        ]),
      ),
      bottomNavigationBar: ready
          ? StickyBar(
              child: BusyButton(key: const Key('period-save'), label: context.tr('Save'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
            )
          : null,
      body: _loading
          ? const SkeletonList(rows: 5)
          : _error != null
              ? ErrorState(error: _error!, onRetry: _load)
              : ListView(controller: _scroll, padding: kPagePadding, children: [
                  if (_clashes.isNotEmpty)
                    Container(
                      key: const Key('timetable-clash'),
                      margin: const EdgeInsets.only(bottom: 4),
                      padding: const EdgeInsets.all(14),
                      decoration: BoxDecoration(
                        color: Tone.bad.soft(t.colorScheme),
                        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
                        border: Border.all(color: Tone.bad.color(t.colorScheme).withValues(alpha: 0.4)),
                      ),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Icon(Icons.error_rounded, color: Tone.bad.color(t.colorScheme)),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(context.tr('Not saved: timetable clash'),
                                style: t.textTheme.titleSmall?.copyWith(color: Tone.bad.color(t.colorScheme))),
                            for (final c in _clashes) ...[
                              const SizedBox(height: 6),
                              Text(context.tr(c.headline), style: t.textTheme.bodyMedium),
                              if (c.message.isNotEmpty)
                                Text(c.message, textDirection: textDirectionOf(c.message), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.bodySmall, c.message)),
                            ],
                            const SizedBox(height: 6),
                            Text(context.tr('Change the day, the time, the teacher or the room and save again.'), style: t.textTheme.bodySmall),
                          ]),
                        ),
                      ]),
                    ),
                  _label(context.tr('Day')),
                  Wrap(key: const Key('period-day'), spacing: 8, runSpacing: 8, children: [
                    for (final d in const [1, 2, 3, 4, 5, 6, 0])
                      ChoiceChip(
                        key: Key('period-day-$d'),
                        showCheckmark: false,
                        label: Text(context.tr(dayNames[d])),
                        selected: _day == d,
                        onSelected: (_) => setState(() {
                          _day = d;
                          _clashes = const [];
                        }),
                      ),
                  ]),
                  _label(context.tr('Period number')),
                  Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    for (var n = 1; n <= 8; n++)
                      ChoiceChip(
                        key: Key('period-n-$n'),
                        showCheckmark: false,
                        label: Text('$n', textDirection: TextDirection.ltr),
                        selected: periodNo == n,
                        onSelected: (_) => setState(() {
                          _period.text = '$n';
                          _clashes = const [];
                        }),
                      ),
                    SizedBox(
                      width: 104,
                      child: TextField(
                        key: const Key('period-number'),
                        controller: _period,
                        keyboardType: TextInputType.number,
                        textDirection: TextDirection.ltr,
                        decoration: InputDecoration(hintText: context.tr('Other'), isDense: true),
                        onChanged: (_) => setState(() {}),
                      ),
                    ),
                  ]),
                  _label(context.tr('Time')),
                  Row(children: [
                    _timeField('Starts', _start, true),
                    const SizedBox(width: 12),
                    _timeField('Ends', _end, false),
                  ]),
                  _label(context.tr('Subject')),
                  _pick(
                    key: const Key('period-subject'),
                    title: context.tr('Choose the subject'),
                    icon: Icons.auto_stories_rounded,
                    area: Area.sky,
                    options: [for (final s in _subjects) Choice(jId(s), jStr(s, ['name']))],
                    value: _subjectId,
                    onPicked: (v) => setState(() {
                      _subjectId = v;
                      // Pre-select the teacher who teaches this subject in this class.
                      final t = _assigned[v];
                      if (t != null && _teachers.any((x) => jId(x) == t)) _teacherId = t;
                      _clashes = const [];
                    }),
                  ),
                  _label(context.tr('Teacher'),
                      about: assignedTeacher != null && assignedTeacher == _teacherId ? context.tr('Chosen for you: teaches this subject in this class.') : null),
                  _pick(
                    key: const Key('period-teacher'),
                    title: context.tr('Choose a teacher'),
                    icon: Icons.co_present_rounded,
                    area: Area.indigo,
                    options: [for (final x in _teachers) Choice(jId(x), jName(x, jStr(x, ['uniqueId'])))],
                    value: _teacherId,
                    onPicked: (v) => setState(() {
                      _teacherId = v;
                      _clashes = const [];
                    }),
                  ),
                  const SizedBox(height: 18),
                  TextField(
                    controller: _room,
                    decoration: InputDecoration(
                        labelText: '${context.tr('Room')} (${context.tr('optional')})', prefixIcon: const Icon(Icons.meeting_room_outlined)),
                  ),
                  if (_editing)
                    CarefulZone(children: [
                      ListRow(
                        key: const Key('period-delete'),
                        danger: true,
                        icon: Icons.delete_outline_rounded,
                        title: context.tr('Remove this period'),
                        onTap: _busy ? null : _delete,
                      ),
                    ]),
                ]),
    );
  }
}
