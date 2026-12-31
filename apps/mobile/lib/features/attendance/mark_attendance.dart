import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../school/admin_parts.dart';
import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/school_day.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/class_section.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'attendance_view.dart';
import 'class_life.dart';

/// Lets a teacher choose one of their classes. Returns it through [onPick].
class ClassPickerScreen extends StatelessWidget {
  const ClassPickerScreen({
    super.key,
    required this.title,
    required this.onPick,
    this.subtitle,
    this.path = ApiConstants.teacherClasses,
    this.schoolTree = false,
    this.done,
  });

  /// Which classes are already finished today (`ClassSection.key → true`). When given, classes
  /// still to do come first and finished ones carry a green "Done" tick.
  final Map<String, bool>? done;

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
      appBar: AreaAppBar(title: Text(title)),
      body: ResourceView(
        path: path,
        builder: (context, d, _) {
          final rows = d.list(const ['classes']);
          var classes = schoolTree ? flattenClassTree(rows) : ClassSection.parseList(rows);
          final done = this.done;
          if (done != null) classes = [...classes.where((c) => done[c.key] != true), ...classes.where((c) => done[c.key] == true)];
          if (classes.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              FriendlyEmpty(
                area: Area.pine,
                title: schoolTree ? context.tr('No classes have been created yet') : null,
                message: context.tr(schoolTree
                    ? 'First add your classes under Classes & sections. Then come back here.'
                    : 'No class has been assigned to you yet. Please ask the school office.'),
              ),
            ]);
          }
          return ListView.separated(
            padding: kPagePadding,
            itemCount: classes.length + 1,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              if (i == 0) {
                // Only what the list already holds: how many classes, how many children in them.
                final students = classes.fold<int>(0, (n, c) => n + c.studentCount);
                return ScreenBanner(
                  key: const Key('class-picker-banner'),
                  area: Area.pine,
                  icon: Icons.class_rounded,
                  headline: context.tr('Choose a class'),
                  detail: subtitle,
                  facts: [
                    (value: fmtCount(classes.length), label: context.tr('Classes')),
                    if (students > 0) (value: fmtCount(students), label: context.tr('Students')),
                  ],
                );
              }
              final cs = classes[i - 1];
              return AppCard(
                padding: EdgeInsets.zero,
                onTap: () => onPick(context, cs),
                child: ListRow(
                  leading: ClassBadge(cs),
                  title: context.cls(cs.label),
                  subtitle: [
                    context.tr('{n} students', {'n': cs.studentCount}),
                    if (cs.subjects.isNotEmpty) cs.subjects.map((s) => context.subj(s.name)).join(context.isUrdu ? '، ' : ', '),
                  ].dots(context.isUrdu),
                  trailing: done != null && done[cs.key] == true
                      ? StatusChip(context.tr('Marked'), tone: Tone.good, icon: Icons.check_rounded, key: Key('class-done-${cs.key}'))
                      : cs.isClassTeacher
                          ? StatusChip(context.tr('Class teacher'), tone: Tone.info)
                          : null,
                  chevron: true,
                ),
              );
            },
          );
        },
      ),
    );
  }
}

/// Teacher's "Mark attendance" list: every class, the ones still to mark first, the ones already
/// marked today with a green tick. Uses what the home screen already knows about today's lessons
/// and asks the server quietly about the remaining classes.
class AttendanceClassPicker extends ConsumerStatefulWidget {
  const AttendanceClassPicker({super.key});
  @override
  ConsumerState<AttendanceClassPicker> createState() => _AttendanceClassPickerState();
}

class _AttendanceClassPickerState extends ConsumerState<AttendanceClassPicker> {
  final _done = <String, bool>{};
  List<ClassSection> _classes = const [];

  @override
  void initState() {
    super.initState();
    _probe();
  }

  Future<void> _probe() async {
    final repo = ref.read(repoProvider);
    for (final p in jList(jAt(repo.peek(ApiConstants.teacherDashboard)?.data, 'today.classes'))) {
      if (jBool(p, ['attendanceMarked'])) _done['${jStr(p, ['classId', 'class.id'])}|${jStr(p, ['sectionId', 'section.id'])}'] = true;
    }
    try {
      final d = await repo.fetch(ApiConstants.teacherClasses);
      _classes = ClassSection.parseList(d.list(const ['classes']));
      final date = fmtApiDate(DateTime.now());
      await Future.wait([
        for (final c in _classes.where((c) => _done[c.key] != true).take(12))
          () async {
            try {
              final sheet = await repo.fetch(ApiConstants.attendanceClassSheet, query: {'classId': c.classId, 'sectionId': c.sectionId, 'date': date});
              if (!sheet.fromCache) _done[c.key] = jBool(sheet.data, ['isMarked']);
            } catch (_) {/* a tick less is fine */}
          }(),
      ]);
    } catch (_) {/* the list below shows its own error */}
    if (mounted) setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    final left = _classes.where((c) => _done[c.key] != true).length;
    return ClassPickerScreen(
      title: context.tr('Mark attendance'),
      subtitle: _classes.length < 2 || _done.length < _classes.length
          ? null
          : left == 0
              ? context.tr('Attendance is done for all your classes today.')
              : context.tr('{n} of {total} classes still to mark today', {'n': left, 'total': _classes.length}),
      done: Map.of(_done),
      onPick: (c, cs) async {
        await push<bool>(c, MarkAttendanceScreen(classSection: cs, classes: _classes, markedToday: Map.of(_done)));
        // Several classes may have been marked in one visit ("Next class"): ask again.
        if (mounted) await _probe();
      },
    );
  }
}

/// The class's number on a coloured tile ("5", "10"); one colour per grade.
class ClassBadge extends StatelessWidget {
  const ClassBadge(this.cs, {super.key, this.size = 40});
  final ClassSection cs;
  final double size;
  @override
  Widget build(BuildContext context) {
    const tints = [Area.pine, Area.sky, Area.violet, Area.teal, Area.indigo, Area.coral, Area.leaf, Area.clay];
    final digits = RegExp(r'\d+').firstMatch(cs.className)?.group(0);
    final n = int.tryParse(digits ?? '');
    final tone = context.area(n == null ? Area.pine : tints[n % tints.length]);
    return Container(
      width: size,
      height: size,
      alignment: Alignment.center,
      decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(size * 0.28)),
      child: n == null
          ? Icon(Icons.groups_rounded, size: size * 0.55, color: tone.solid)
          : Text('$n',
              textDirection: TextDirection.ltr,
              style: TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: size * 0.42, height: 1.1, color: tone.text)),
    );
  }
}

const attendanceChoices = ['PRESENT', 'ABSENT', 'LATE', 'LEAVE'];

IconData attendanceIcon(String status) => switch (status.toUpperCase()) {
      'PRESENT' => Icons.check_circle_rounded,
      'ABSENT' => Icons.cancel_rounded,
      'LATE' || 'HALF_DAY' => Icons.schedule_rounded,
      'LEAVE' || 'EXCUSED' => Icons.event_busy_rounded,
      _ => Icons.help_outline_rounded,
    };

/// The class a teacher most likely wants to mark now: the class of the
/// current (or next) period of today that is not marked yet, else their own
/// class as class teacher, else the first one.
///
/// [todayPeriods]: `today.classes` of the teacher's home data
/// (`{classId, sectionId, startTime, endTime, attendanceMarked}`).
ClassSection? pickAttendanceClass(List<ClassSection> classes, List<Json> todayPeriods, DateTime now) {
  if (classes.isEmpty) return null;
  final hhmm = '${now.hour.toString().padLeft(2, '0')}:${now.minute.toString().padLeft(2, '0')}';
  ClassSection? match(Json p) {
    final key = '${jStr(p, ['classId', 'class.id'])}|${jStr(p, ['sectionId', 'section.id'])}';
    for (final c in classes) {
      if (c.key == key) return c;
    }
    return null;
  }

  final open = [
    for (final p in todayPeriods)
      if (!jBool(p, ['attendanceMarked']) && match(p) != null) p,
  ]..sort((a, b) => jStr(a, ['startTime']).compareTo(jStr(b, ['startTime'])));
  if (open.isNotEmpty) {
    // The lesson going on now, else the next one, else the last one missed.
    final current = open.where((p) => jStr(p, ['endTime'], '99:99').compareTo(hhmm) > 0);
    return match(current.isNotEmpty ? current.first : open.last);
  }
  for (final c in classes) {
    if (c.isClassTeacher) return c;
  }
  return classes.first;
}

/// Teacher's "Mark attendance": opens straight on the right class of today,
/// with the other classes one tap away as chips.
class TeacherAttendanceScreen extends ConsumerStatefulWidget {
  const TeacherAttendanceScreen({super.key});
  @override
  ConsumerState<TeacherAttendanceScreen> createState() => _TeacherAttendanceScreenState();
}

class _TeacherAttendanceScreenState extends ConsumerState<TeacherAttendanceScreen> {
  List<ClassSection>? _classes;
  ClassSection? _first;
  Map<String, bool> _marked = const {};
  Object? _error;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final repo = ref.read(repoProvider);
      final d = await repo.fetch(ApiConstants.teacherClasses);
      final classes = ClassSection.parseList(d.list(const ['classes']));
      // The home screen already knows today's lessons: no extra request.
      final today = jList(jAt(repo.peek(ApiConstants.teacherDashboard)?.data, 'today.classes'));
      if (!mounted) return;
      setState(() {
        _classes = classes;
        _first = pickAttendanceClass(classes, today, DateTime.now());
        _marked = {
          for (final p in today)
            '${jStr(p, ['classId', 'class.id'])}|${jStr(p, ['sectionId', 'section.id'])}': jBool(p, ['attendanceMarked']),
        };
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final classes = _classes;
    if (classes != null && _first != null) {
      return MarkAttendanceScreen(classSection: _first!, classes: classes, markedToday: _marked);
    }
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Mark attendance'))),
      body: classes == null
          ? (_error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList())
          : FriendlyEmpty(
              area: Area.leaf,
              message: context.tr('No class has been assigned to you yet. Please ask the school office.'),
            ),
    );
  }
}

/// Daily attendance sheet. With [classes] the teacher can move between their
/// classes with chips (a tick shows the ones already done today).
class MarkAttendanceScreen extends ConsumerStatefulWidget {
  const MarkAttendanceScreen({super.key, required this.classSection, this.classes = const [], this.markedToday = const {}});
  final ClassSection classSection;

  /// All classes of the teacher (optional): shown as chips above the sheet.
  final List<ClassSection> classes;

  /// What is already known about today (`ClassSection.key → marked`).
  final Map<String, bool> markedToday;
  @override
  ConsumerState<MarkAttendanceScreen> createState() => _MarkAttendanceScreenState();
}

class _MarkAttendanceScreenState extends ConsumerState<MarkAttendanceScreen> {
  final _status = <String, String>{};
  late final Map<String, bool> _marked = {...widget.markedToday};
  late ClassSection cs = widget.classSection;

  /// Chip order for this visit: the opened class, then classes still to mark, then the ones done.
  late final List<ClassSection> _chips = [
    ...widget.classes.where((c) => c.key == widget.classSection.key),
    ...widget.classes.where((c) => c.key != widget.classSection.key && widget.markedToday[c.key] != true),
    ...widget.classes.where((c) => c.key != widget.classSection.key && widget.markedToday[c.key] == true),
  ];
  final _chipKeys = <String, GlobalKey>{};
  List<Json> _students = const [];
  bool _loading = true;
  bool _saving = false;
  bool _editable = true;
  bool _alreadyMarked = false;
  bool _dirty = false;

  /// The school's rest day today: a friendly note first, never a block. One press on
  /// "Mark anyway" (some schools open on their rest day) brings the usual sheet for this visit.
  RestDay? _restDay;
  bool _markAnyway = false;

  bool get _holiday => _restDay != null && !_markAnyway && !_alreadyMarked && _editable;

  /// The teacher changed at least one student (an untouched new sheet may be left for another class without asking).
  bool _touched = false;
  Object? _error;
  int _seq = 0;
  final DateTime _date = DateTime.now();

  @override
  void initState() {
    super.initState();
    _load();
    _probeOthers();
  }

  Map<String, dynamic> _query(ClassSection c) => {'classId': c.classId, 'sectionId': c.sectionId, 'date': fmtApiDate(_date)};

  Future<void> _load() async {
    final seq = ++_seq;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.attendanceClassSheet, query: _query(cs));
      final students = jList(d.data, const ['students', 'records']);
      if (!mounted || seq != _seq) return;
      setState(() {
        _students = students;
        _alreadyMarked = jBool(d.data, ['isMarked']);
        _restDay = restDayToday(d.data);
        _marked[cs.key] = _alreadyMarked;
        _editable = jBool(d.data, ['editable'], true) && !d.fromCache;
        _status.clear();
        for (final s in students) {
          // New sheet: everyone starts Present, the teacher only taps the exceptions.
          _status[_sid(s)] = jStr(s, ['status'], 'PRESENT').toUpperCase();
        }
        _dirty = !_alreadyMarked;
        _touched = false;
        _loading = false;
      });
    } catch (e) {
      if (mounted && seq == _seq) {
        setState(() {
          _error = e;
          _loading = false;
        });
      }
    }
  }

  /// Learns quietly which of the other classes are already marked today (for the ticks).
  Future<void> _probeOthers() async {
    final repo = ref.read(repoProvider);
    final others = widget.classes.where((c) => c.key != cs.key && !_marked.containsKey(c.key)).take(12);
    await Future.wait([
      for (final c in others)
        () async {
          try {
            final d = await repo.fetch(ApiConstants.attendanceClassSheet, query: _query(c));
            if (mounted && !d.fromCache) setState(() => _marked.putIfAbsent(c.key, () => jBool(d.data, ['isMarked'])));
          } catch (_) {/* a tick less is fine */}
        }(),
    ]);
  }

  String _sid(Json s) => jStr(s, ['studentId', 'userId', 'id']);

  bool get _unsaved => _editable && _dirty && !_loading && _error == null && _students.isNotEmpty && !_holiday;

  Future<bool> _confirmLeave() => confirm(context, context.tr('Leave without saving?'),
      message: context.tr('This attendance has not been saved yet.'), yes: context.tr('Discard changes'), danger: true);

  Future<void> _switchTo(ClassSection next) async {
    if (next.key == cs.key || _saving) return;
    if (_unsaved && _touched && !await _confirmLeave()) return;
    if (!mounted) return;
    setState(() => cs = next);
    final chip = _chipKeys[next.key]?.currentContext;
    if (chip != null && chip.mounted) Scrollable.ensureVisible(chip, alignment: 0.5, duration: Motion.normal);
    await _load();
  }

  ClassSection? get _nextUnmarked {
    for (final c in _chips) {
      if (c.key != cs.key && _marked[c.key] != true) return c;
    }
    return null;
  }

  String _summary(Map<String, int> counts) => context.dot(_summaryParts(counts));

  List<String> _summaryParts(Map<String, int> counts) => [
        for (final c in attendanceChoices)
          if (counts[c]! > 0 || c == 'PRESENT') '${counts[c]} ${context.tr(statusLabel(c))}',
      ];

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
      if (ok) {
        _dirty = false;
        _touched = false;
        _alreadyMarked = true;
        _marked[cs.key] = true;
      }
    });
    if (!ok) return;
    final counts = {for (final c in attendanceChoices) c: _status.values.where((v) => v == c).length};
    final next = _nextUnmarked;
    final goNext = await showSuccessSheet(
      context,
      title: context.tr('Attendance saved'),
      message: queued
          ? context.tr('You are offline. Attendance is saved on this phone and will be sent automatically.')
          : context.dot([context.cls(cs.label), ..._summaryParts(counts)]),
      nextLabel: next == null ? null : context.tr('Next class: {name}', {'name': context.cls(next.label)}),
      area: Area.leaf,
    );
    if (!mounted) return;
    if (goNext && next != null) {
      await _switchTo(next);
    } else {
      Navigator.of(context).pop(true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final counts = {for (final c in attendanceChoices) c: _status.values.where((v) => v == c).length};
    final unsaved = _unsaved;
    final many = widget.classes.length > 1;
    final page = Scaffold(
      appBar: AreaAppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(context.tr('Attendance'), style: t.textTheme.titleMedium),
          Text(context.dot([many ? context.tr('Today') : context.cls(cs.label), fmtDate(_date, context.lang)]),
              style: t.textTheme.bodySmall),
        ]),
      ),
      body: Column(children: [
        if (many)
          Padding(
            padding: const EdgeInsets.only(top: 6, bottom: 6),
            child: PickChipRow(children: [
              for (final c in _chips)
                PickChip(
                  key: _chipKeys.putIfAbsent(c.key, () => GlobalKey(debugLabel: 'att-class-${c.key}')),
                  label: context.cls(c.label),
                  caption: _marked[c.key] == true ? context.tr('Done today') : context.tr('{n} students', {'n': c.studentCount}),
                  area: Area.leaf,
                  done: _marked[c.key] == true,
                  selected: c.key == cs.key,
                  onTap: () => _switchTo(c),
                ),
            ]),
          ),
        Expanded(
          child: _loading
              ? const SkeletonList()
              : _error != null
                  ? ErrorState(error: _error!, onRetry: _load)
                  : _students.isEmpty
                      ? FriendlyEmpty(area: Area.leaf, message: context.tr('There are no students in this class yet'))
                      : _holiday
                          ? FriendlyEmpty(
                              key: const Key('attendance-holiday'),
                              area: Area.leaf,
                              picture: SpotPicture.restDay,
                              title: context.tr(_restDay!.registerTitle.$1, _restDay!.holidayName == null ? null : {'name': context.holiday(_restDay!.holidayName!)}),
                              message: [
                                if (_restDay!.nextSchoolDay != null) context.tr('School is back on {day}', {'day': _restDay!.nextLabel(context.lang)}),
                                context.tr('Is the school open today? You can still mark attendance.'),
                              ].join('\n'),
                              actionLabel: context.tr('Mark anyway'),
                              actionIcon: Icons.fact_check_outlined,
                              onAction: () => setState(() => _markAnyway = true),
                            )
                      : ListView.builder(
                          padding: const EdgeInsets.fromLTRB(16, 6, 16, 16),
                          itemCount: _students.length + 1,
                          itemBuilder: (context, i) {
                            if (i == 0) return _header(context, counts, unsaved);
                            final s = _students[i - 1];
                            final id = _sid(s);
                            return Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: _StudentRow(
                                key: ValueKey(id),
                                name: jName(s, jStr(s, ['name'])),
                                roll: jStr(s, ['rollNumber']),
                                status: _status[id] ?? 'PRESENT',
                                enabled: _editable && !_saving,
                                onChanged: (v) => setState(() {
                                  _status[id] = v;
                                  _dirty = true;
                                  _touched = true;
                                }),
                              ),
                            );
                          },
                        ),
        ),
        if (_editable && !_loading && _error == null && _students.isNotEmpty && !_holiday)
          StickyActionBar(
            summary: Text(_summary(counts),
                key: const Key('attendance-summary'), textAlign: TextAlign.center, style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
            child: _dirty || _saving
                ? BusyButton(
                    key: const Key('attendance-save'),
                    label: context.tr('Save attendance'),
                    icon: Icons.check_rounded,
                    busy: _saving,
                    onPressed: _save,
                  )
                : _nextUnmarked != null
                    ? FilledButton.tonalIcon(
                        key: const Key('attendance-next'),
                        onPressed: () => _switchTo(_nextUnmarked!),
                        icon: const _Forward(),
                        label: Text(context.tr('Next class: {name}', {'name': context.cls(_nextUnmarked!.label)})),
                      )
                    : Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                        Icon(Icons.check_circle_rounded, size: 20, color: context.area(Area.leaf).solid),
                        const SizedBox(width: 8),
                        Flexible(
                          child: Text(context.tr(many ? 'All your classes are marked today' : 'Saved. Tap a student to correct it.'),
                              key: const Key('attendance-all-done'), style: t.textTheme.titleSmall),
                        ),
                      ]),
          ),
      ]),
    );
    return PopScope(
      // Leaving with marks that were never sent would silently lose them.
      canPop: !unsaved || _saving,
      onPopInvokedWithResult: (didPop, _) async {
        if (didPop) return;
        final nav = Navigator.of(context);
        final leave = await _confirmLeave();
        if (leave && mounted) {
          setState(() => _dirty = false);
          nav.pop();
        }
      },
      child: page,
    );
  }

  /// Live counts and the "what to do" line above the students.
  Widget _header(BuildContext context, Map<String, int> counts, bool unsaved) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      AppCard(
        padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 12),
        child: Row(children: [
          for (final c in attendanceChoices)
            Expanded(
              child: Semantics(
                label: '${counts[c]} ${context.tr(statusLabel(c))}',
                excludeSemantics: true,
                child: Column(children: [
                  AnimatedSwitcher(
                    duration: Motion.reduced(context) ? Duration.zero : Motion.fast,
                    child: Text('${counts[c]}',
                        key: ValueKey('$c-${counts[c]}'),
                        textDirection: TextDirection.ltr,
                        style: TextStyle(
                            fontFamily: AppTheme.headingFont,
                            fontSize: 24,
                            height: 1.15,
                            fontWeight: FontWeight.w600,
                            color: counts[c] == 0 && c != 'PRESENT' ? s.onSurfaceVariant.withValues(alpha: 0.6) : toneForStatus(c).colorOr(s, c))),
                  ),
                  const SizedBox(height: 2),
                  Row(mainAxisSize: MainAxisSize.min, children: [
                    Container(width: 8, height: 8, decoration: BoxDecoration(color: attendanceColor(c), shape: BoxShape.circle)),
                    const SizedBox(width: 5),
                    Flexible(child: Text(context.tr(statusLabel(c)), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall)),
                  ]),
                ]),
              ),
            ),
        ]),
      ),
      if (unsaved)
        Container(
          key: const Key('attendance-unsaved'),
          margin: const EdgeInsets.only(top: 8),
          padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 12, 8),
          decoration: BoxDecoration(color: Tone.warn.soft(s), borderRadius: BorderRadius.circular(14)),
          child: Row(children: [
            Icon(_alreadyMarked ? Icons.edit_note_rounded : Icons.touch_app_rounded, size: 20, color: Tone.warn.color(s)),
            const SizedBox(width: 8),
            Expanded(
              child: Text(
                context.tr(_alreadyMarked
                    ? 'Changes not saved yet'
                    : 'Not saved yet. Everyone starts as Present: tap only the students who are absent, late or on leave, then save.'),
                style: t.textTheme.bodySmall?.copyWith(color: s.onSurface),
              ),
            ),
          ]),
        ),
      if (_alreadyMarked && !unsaved)
        Padding(
          padding: const EdgeInsets.only(top: 8),
          child: Row(children: [
            Icon(_editable ? Icons.check_circle_rounded : Icons.lock_outline_rounded,
                size: 18, color: _editable ? context.area(Area.leaf).solid : s.onSurfaceVariant),
            const SizedBox(width: 6),
            Expanded(
              child: Text(
                  context.tr(_editable
                      ? 'Already marked today. You can still correct it.'
                      : 'Attendance for this day can no longer be changed.'),
                  style: t.textTheme.bodySmall),
            ),
          ]),
        ),
    ]);
  }
}

class _Forward extends StatelessWidget {
  const _Forward();
  @override
  Widget build(BuildContext context) =>
      const Icon(Icons.arrow_forward_rounded, size: 20);
}

extension on Tone {
  /// Text colour of an attendance count (Leave is blue, not amber).
  Color colorOr(ColorScheme s, String status) => status == 'LEAVE' ? Tone.info.color(s) : color(s);
}

class _StudentRow extends StatelessWidget {
  const _StudentRow({super.key, required this.name, required this.roll, required this.status, required this.enabled, required this.onChanged});
  final String name;
  final String roll;
  final String status;
  final bool enabled;
  final ValueChanged<String> onChanged;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return AppCard(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          Avatar(name: name, radius: 16),
          const SizedBox(width: 10),
          Expanded(child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall)),
          if (roll.isNotEmpty) Text(context.tr('Roll no. {n}', {'n': roll}), style: t.textTheme.bodySmall),
        ]),
        const SizedBox(height: 10),
        Row(children: [
          for (final c in attendanceChoices) ...[
            if (c != attendanceChoices.first) const SizedBox(width: 6),
            Expanded(
              child: Semantics(
                label: '$name ${context.tr(statusLabel(c))}',
                selected: status == c,
                button: true,
                excludeSemantics: true,
                child: _StatusButton(
                  key: Key('att-$c'),
                  status: c,
                  selected: status == c,
                  onTap: enabled
                      ? () {
                          if (status != c) Haptics.tick();
                          onChanged(c);
                        }
                      : null,
                  dim: !enabled && status != c,
                  outline: s.outlineVariant,
                ),
              ),
            ),
          ],
        ]),
      ]),
    );
  }
}

/// One big status button: colour and word, never a letter to decode.
class _StatusButton extends StatelessWidget {
  const _StatusButton({super.key, required this.status, required this.selected, required this.onTap, required this.dim, required this.outline});
  final String status;
  final bool selected;
  final VoidCallback? onTap;
  final bool dim;
  final Color outline;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final c = attendanceColor(status);
    final fg = selected ? Colors.white : s.onSurfaceVariant;
    return Opacity(
      opacity: dim ? 0.45 : 1,
      child: AnimatedContainer(
        duration: Motion.fast,
        height: 46,
        decoration: BoxDecoration(
          color: selected ? c : Colors.transparent,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: selected ? c : outline),
        ),
        child: Material(
          type: MaterialType.transparency,
          child: InkWell(
            borderRadius: BorderRadius.circular(12),
            onTap: onTap,
            child: Center(
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 4),
                  child: Row(mainAxisSize: MainAxisSize.min, children: [
                    Icon(attendanceIcon(status), size: 16, color: selected ? Colors.white : c.withValues(alpha: 0.9)),
                    const SizedBox(width: 4),
                    Text(context.tr(statusLabel(status)),
                        maxLines: 1,
                        style: t.textTheme.labelMedium?.copyWith(color: fg, fontWeight: selected ? FontWeight.w700 : FontWeight.w600)),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
