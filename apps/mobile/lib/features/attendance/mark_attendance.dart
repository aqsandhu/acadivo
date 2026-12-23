import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/class_section.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'attendance_view.dart';

/// Lets a teacher choose one of their classes. Returns it through [onPick].
class ClassPickerScreen extends StatelessWidget {
  const ClassPickerScreen({
    super.key,
    required this.title,
    required this.onPick,
    this.subtitle,
    this.path = ApiConstants.teacherClasses,
    this.schoolTree = false,
  });

  /// Where the classes come from (teacher's classes by default).
  final String path;

  /// true: [path] returns the school class tree `[{id,name,sections:[]}]`.
  final bool schoolTree;
  final String title;
  final String? subtitle;
  final void Function(BuildContext context, ClassSection cs) onPick;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(title)),
      body: ResourceView(
        path: path,
        builder: (context, d, _) {
          final rows = d.list(const ['classes']);
          final classes = schoolTree ? flattenClassTree(rows) : ClassSection.parseList(rows);
          if (classes.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              EmptyState(
                message: context.tr(schoolTree
                    ? 'No classes have been created yet'
                    : 'No class has been assigned to you yet. Please ask the school office.'),
                icon: Icons.class_outlined,
              ),
            ]);
          }
          return ListView.separated(
            padding: kPagePadding,
            itemCount: classes.length + (subtitle == null ? 0 : 1),
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              if (subtitle != null && i == 0) return Text(subtitle!);
              final cs = classes[i - (subtitle == null ? 0 : 1)];
              final t = Theme.of(context);
              return AppCard(
                onTap: () => onPick(context, cs),
                child: Row(children: [
                  CircleAvatar(
                    backgroundColor: t.colorScheme.primaryContainer,
                    child: Icon(Icons.groups_2_outlined, color: t.colorScheme.onPrimaryContainer),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(cs.label, style: t.textTheme.titleSmall),
                      Text(
                        [
                          context.tr('{n} students', {'n': cs.studentCount}),
                          if (cs.subjects.isNotEmpty) cs.subjects.map((s) => s.name).join(', '),
                        ].join(' · '),
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: t.textTheme.bodySmall,
                      ),
                    ]),
                  ),
                  if (cs.isClassTeacher) StatusChip(context.tr('Class teacher'), tone: null),
                  const Icon(Icons.chevron_right_rounded),
                ]),
              );
            },
          );
        },
      ),
    );
  }
}

const attendanceChoices = ['PRESENT', 'ABSENT', 'LATE', 'LEAVE'];

/// Daily attendance sheet for one class/section.
class MarkAttendanceScreen extends ConsumerStatefulWidget {
  const MarkAttendanceScreen({super.key, required this.classSection});
  final ClassSection classSection;
  @override
  ConsumerState<MarkAttendanceScreen> createState() => _MarkAttendanceScreenState();
}

class _MarkAttendanceScreenState extends ConsumerState<MarkAttendanceScreen> {
  final _status = <String, String>{};
  List<Json> _students = const [];
  bool _loading = true;
  bool _saving = false;
  bool _editable = true;
  bool _alreadyMarked = false;
  bool _dirty = false;
  Object? _error;
  final DateTime _date = DateTime.now();

  ClassSection get cs => widget.classSection;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.attendanceClassSheet,
          query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'date': fmtApiDate(_date)});
      final students = jList(d.data, const ['students', 'records']);
      if (!mounted) return;
      setState(() {
        _students = students;
        _alreadyMarked = jBool(d.data, ['isMarked']);
        _editable = jBool(d.data, ['editable'], true) && !d.fromCache;
        _status.clear();
        for (final s in students) {
          // New sheet: everyone starts Present, the teacher only taps the exceptions.
          _status[_sid(s)] = jStr(s, ['status'], 'PRESENT').toUpperCase();
        }
        _dirty = !_alreadyMarked;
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

  String _sid(Json s) => jStr(s, ['studentId', 'userId', 'id']);

  Future<void> _save() async {
    setState(() => _saving = true);
    var queued = false;
    final ok = await guard(context, () async {
      final sent = await ref.read(actionsProvider).markAttendance(
            classId: cs.classId,
            sectionId: cs.sectionId,
            date: _date,
            statusByStudent: Map.of(_status),
          );
      queued = !sent;
    });
    if (!mounted) return;
    setState(() {
      _saving = false;
      if (ok) _dirty = false;
    });
    if (!ok) return;
    showToast(
        context,
        queued
            ? context.tr('You are offline. Attendance is saved on this phone and will be sent automatically.')
            : context.tr('Attendance saved'));
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final counts = {for (final c in attendanceChoices) c: _status.values.where((v) => v == c).length};
    final unsaved = _editable && _dirty && !_loading && _error == null && _students.isNotEmpty;
    final page = Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(context.tr('Attendance'), style: t.textTheme.titleMedium),
          Text('${cs.label} · ${fmtDate(_date, context.lang)}', style: t.textTheme.bodySmall),
        ]),
      ),
      body: _loading
          ? const SkeletonList()
          : _error != null
              ? ErrorState(error: _error!, onRetry: _load)
              : _students.isEmpty
                  ? EmptyState(message: context.tr('There are no students in this class yet'), icon: Icons.groups_outlined)
                  : Column(children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
                        child: Row(children: [
                          for (final c in attendanceChoices)
                            Expanded(
                              child: Column(children: [
                                Text('${counts[c]}',
                                    style: t.textTheme.titleMedium?.copyWith(color: attendanceColor(c), height: 1.2)),
                                Text(context.tr(statusLabel(c)), style: t.textTheme.labelSmall),
                              ]),
                            ),
                        ]),
                      ),
                      if (unsaved)
                        Container(
                          key: const Key('attendance-unsaved'),
                          width: double.infinity,
                          margin: const EdgeInsets.fromLTRB(16, 4, 16, 0),
                          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                          decoration: BoxDecoration(
                            color: AppTheme.warning.withValues(alpha: 0.14),
                            borderRadius: BorderRadius.circular(12),
                            border: Border.all(color: AppTheme.warning.withValues(alpha: 0.5)),
                          ),
                          child: Row(children: [
                            const Icon(Icons.edit_note_rounded, size: 20, color: AppTheme.warning),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                context.tr(_alreadyMarked
                                    ? 'Changes not saved yet'
                                    : 'Not saved yet. Everyone starts as Present: tap only the students who are absent, late or on leave, then save.'),
                                style: t.textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w600),
                              ),
                            ),
                          ]),
                        ),
                      if (_alreadyMarked)
                        Padding(
                          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 4),
                          child: Text(
                              context.tr(_editable
                                  ? 'Already marked today. You can still correct it.'
                                  : 'Attendance for this day can no longer be changed.'),
                              style: t.textTheme.bodySmall),
                        ),
                      Expanded(
                        child: ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
                          itemCount: _students.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 8),
                          itemBuilder: (context, i) {
                            final s = _students[i];
                            final id = _sid(s);
                            return _StudentRow(
                              key: ValueKey(id),
                              name: jName(s, jStr(s, ['name'])),
                              roll: jStr(s, ['rollNumber']),
                              status: _status[id] ?? 'PRESENT',
                              enabled: _editable && !_saving,
                              onChanged: (v) => setState(() {
                                _status[id] = v;
                                _dirty = true;
                              }),
                            );
                          },
                        ),
                      ),
                      if (_editable)
                        SafeArea(
                          top: false,
                          child: Padding(
                            padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                            child: BusyButton(
                              key: const Key('attendance-save'),
                              label: context.tr('Save attendance'),
                              icon: Icons.check_rounded,
                              busy: _saving,
                              onPressed: _dirty ? _save : null,
                            ),
                          ),
                        ),
                    ]),
    );
    return PopScope(
      // Leaving with marks that were never sent would silently lose them.
      canPop: !unsaved || _saving,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final nav = Navigator.of(context);
        final leave = await confirm(context, context.tr('Leave without saving?'),
            message: context.tr('This attendance has not been saved yet.'), yes: context.tr('Discard changes'), danger: true);
        if (leave && mounted) {
          setState(() => _dirty = false);
          nav.pop();
        }
      },
      child: page,
    );
  }
}

class _StudentRow extends StatelessWidget {
  const _StudentRow({super.key, required this.name, required this.roll, required this.status, required this.enabled, required this.onChanged});
  final String name;
  final String roll;
  final String status;
  final bool enabled;
  final ValueChanged<String> onChanged;

  static const _short = {'PRESENT': 'P', 'ABSENT': 'A', 'LATE': 'L', 'LEAVE': 'Lv'};

  /// First letter of the Urdu word: حاضر، غیر حاضر، تاخیر، چھٹی.
  static const _shortUr = {'PRESENT': 'ح', 'ABSENT': 'غ', 'LATE': 'ت', 'LEAVE': 'چ'};

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
            if (roll.isNotEmpty) Text(context.tr('Roll no. {n}', {'n': roll}), style: t.textTheme.bodySmall),
          ]),
        ),
        for (final c in attendanceChoices)
          Padding(
            padding: const EdgeInsetsDirectional.only(start: 4),
            child: Semantics(
              label: '$name ${context.tr(statusLabel(c))}',
              selected: status == c,
              button: true,
              child: InkWell(
                key: Key('att-$c'),
                customBorder: const CircleBorder(),
                onTap: enabled ? () => onChanged(c) : null,
                child: Container(
                  width: 44,
                  height: 44,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: status == c ? attendanceColor(c) : Colors.transparent,
                    border: Border.all(color: status == c ? attendanceColor(c) : t.colorScheme.outlineVariant),
                  ),
                  child: Text((context.isUrdu ? _shortUr : _short)[c]!,
                      style: TextStyle(
                          fontWeight: FontWeight.w700,
                          fontSize: context.isUrdu ? 15 : 13,
                          height: 1.1,
                          color: status == c ? Colors.white : t.colorScheme.onSurfaceVariant)),
                ),
              ),
            ),
          ),
      ]),
    );
  }
}
