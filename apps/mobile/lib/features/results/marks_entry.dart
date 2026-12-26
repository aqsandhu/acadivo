import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/class_section.dart';
import '../attendance/class_life.dart';
import '../common/widgets.dart';

/// Teacher enters subject-wise marks for an exam. Grades are calculated by
/// the server with the grading formula the administration has set.
class MarksEntryScreen extends ConsumerStatefulWidget {
  const MarksEntryScreen({super.key, required this.classSection});
  final ClassSection classSection;
  @override
  ConsumerState<MarksEntryScreen> createState() => _MarksEntryScreenState();
}

class _MarksEntryScreenState extends ConsumerState<MarksEntryScreen> {
  List<Json> _exams = const [];
  List<Json> _students = const [];
  final _marks = <String, TextEditingController>{};
  final _focus = <String, FocusNode>{};
  final _absent = <String>{};
  String? _examId;
  String? _subjectId;
  bool _loading = true;
  bool _busy = false;
  Object? _error;

  ClassSection get cs => widget.classSection;

  @override
  void initState() {
    super.initState();
    if (cs.subjects.length == 1) _subjectId = cs.subjects.first.id;
    _load();
  }

  @override
  void dispose() {
    for (final c in _marks.values) {
      c.dispose();
    }
    for (final f in _focus.values) {
      f.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final repo = ref.read(repoProvider);
      final exams = await repo.fetch(ApiConstants.exams, query: {'classId': cs.classId, 'limit': 50});
      final students = await repo.fetch(ApiConstants.teacherClassStudents(cs.classId), query: {'sectionId': cs.sectionId, 'limit': 100});
      if (!mounted) return;
      setState(() {
        _exams = exams.list(const ['exams']);
        _students = students.list(const ['students']);
        for (final s in _students) {
          _marks.putIfAbsent(jId(s), TextEditingController.new);
          _focus.putIfAbsent(jId(s), FocusNode.new);
        }
        _pickExam();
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

  /// Exams that fit the chosen subject (an exam without a subject fits all).
  List<Json> get _examsShown {
    if (_subjectId == null) return _exams;
    final fit = _exams.where((e) => jStr(e, ['subjectId', 'subject.id']).isEmpty || jStr(e, ['subjectId', 'subject.id']) == _subjectId).toList();
    return fit.isEmpty ? _exams : fit;
  }

  /// Never ask what the app knows: the only exam (of this subject) is chosen.
  void _pickExam() {
    final shown = _examsShown;
    if (_examId != null && !shown.any((e) => jId(e) == _examId)) _examId = null;
    if (_examId == null && shown.length == 1) _examId = jId(shown.first);
  }

  Json? get _exam {
    for (final e in _exams) {
      if (jId(e) == _examId) return e;
    }
    return null;
  }

  /// Full marks of the chosen exam (null when the exam does not say).
  int? get _max {
    final m = jNum(_exam, ['maxMarks', 'totalMarks']);
    return m == null || m <= 0 ? null : m.toInt();
  }

  bool _tooHigh(String id) {
    final v = int.tryParse(_marks[id]!.text.trim());
    return v != null && _max != null && v > _max! && !_absent.contains(id);
  }

  int get _filled => _students.where((s) => _absent.contains(jId(s)) || _marks[jId(s)]!.text.trim().isNotEmpty).length;

  /// "Next" on the keyboard: jump to the next student who is not absent.
  void _next(int from) {
    for (var i = from + 1; i < _students.length; i++) {
      final id = jId(_students[i]);
      if (!_absent.contains(id)) {
        _focus[id]!.requestFocus();
        return;
      }
    }
    FocusScope.of(context).unfocus();
  }

  Future<void> _save() async {
    if (_examId == null || _subjectId == null) {
      showToast(context, context.tr('Choose the exam and the subject'), error: true);
      return;
    }
    final entries = <Json>[];
    for (final s in _students) {
      final id = jId(s);
      final text = _marks[id]!.text.trim();
      if (_absent.contains(id)) {
        entries.add({'studentId': id, 'isAbsent': true});
      } else if (text.isNotEmpty) {
        if (_tooHigh(id)) {
          showToast(context, context.tr('{name}: marks cannot be more than {max}', {'name': jName(s), 'max': _max}), error: true);
          _focus[id]!.requestFocus();
          return;
        }
        entries.add({'studentId': id, 'obtainedMarks': int.parse(text)});
      }
    }
    if (entries.isEmpty) {
      showToast(context, context.tr('Enter marks for at least one student'), error: true);
      if (_students.isNotEmpty) _focus[jId(_students.first)]!.requestFocus();
      return;
    }
    FocusScope.of(context).unfocus();
    setState(() => _busy = true);
    final ok = await guard(
      context,
      () => ref
          .read(actionsProvider)
          .saveMarks(examId: _examId!, subjectId: _subjectId!, sectionId: cs.sectionId, entries: entries),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    final left = _students.length - entries.length;
    await showSuccessSheet(
      context,
      title: context.tr('Marks saved'),
      message: [
        context.tr('{n} students', {'n': entries.length}),
        jStr(_exam, ['name', 'title']),
        if (left > 0) context.tr('{n} still without marks', {'n': left}),
      ].where((e) => e.isNotEmpty).join(' · '),
      area: Area.violet,
    );
    if (mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final violet = context.area(Area.violet);
    final shown = _examsShown;
    final max = _max;
    return Scaffold(
      appBar: AppBar(title: Text('${context.tr('Enter marks')} · ${cs.label}')),
      body: _loading
          ? const SkeletonList()
          : _error != null
              ? ErrorState(error: _error!, onRetry: _load)
              : _exams.isEmpty
                  ? FriendlyEmpty(
                      area: Area.violet,
                      title: context.tr('No exam yet'),
                      message: context.tr('No exam has been created for this class yet. Please ask the school office.'))
                  : Column(children: [
                      Expanded(
                        child: ListView.builder(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                          keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
                          itemCount: _students.length + 1,
                          itemBuilder: (context, index) {
                            if (index == 0) return _pickers(context, shown, max);
                            final i = index - 1;
                            final st = _students[i];
                            final id = jId(st);
                            final absent = _absent.contains(id);
                            final high = _tooHigh(id);
                            final roll = jStr(st, ['rollNumber']);
                            return Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: AppCard(
                                padding: const EdgeInsetsDirectional.fromSTEB(12, 8, 8, 8),
                                child: Row(children: [
                                  Container(
                                    width: 40,
                                    height: 40,
                                    alignment: Alignment.center,
                                    decoration: BoxDecoration(color: violet.soft, borderRadius: BorderRadius.circular(12)),
                                    child: FittedBox(
                                      fit: BoxFit.scaleDown,
                                      child: Padding(
                                        padding: const EdgeInsets.symmetric(horizontal: 4),
                                        child: Text(roll.isEmpty ? '${i + 1}' : roll,
                                            textDirection: TextDirection.ltr,
                                            style: TextStyle(
                                                fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 14, height: 1.1, color: violet.text)),
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 10),
                                  Expanded(
                                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                      Text(jName(st), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                                      if (high)
                                        Text(context.tr('More than {max}', {'max': max}),
                                            style: t.textTheme.bodySmall?.copyWith(color: Tone.bad.color(s)))
                                      else
                                        Text(jStr(st, ['uniqueId'], context.tr('Roll no. {n}', {'n': roll})),
                                            textDirection: jStr(st, ['uniqueId']).isEmpty ? null : TextDirection.ltr,
                                            maxLines: 1,
                                            softWrap: false,
                                            overflow: TextOverflow.fade,
                                            style: t.textTheme.bodySmall),
                                    ]),
                                  ),
                                  const SizedBox(width: 6),
                                  _AbsentToggle(
                                    selected: absent,
                                    onTap: () => setState(() {
                                      if (absent) {
                                        _absent.remove(id);
                                      } else {
                                        _absent.add(id);
                                        _marks[id]!.clear();
                                      }
                                    }),
                                  ),
                                  const SizedBox(width: 6),
                                  SizedBox(
                                    width: 96,
                                    child: TextField(
                                      key: Key('marks-$i'),
                                      controller: _marks[id],
                                      focusNode: _focus[id],
                                      enabled: !absent,
                                      textAlign: TextAlign.center,
                                      textDirection: TextDirection.ltr,
                                      keyboardType: TextInputType.number,
                                      textInputAction: i == _students.length - 1 ? TextInputAction.done : TextInputAction.next,
                                      onSubmitted: (_) => _next(i),
                                      onChanged: (_) => setState(() {}),
                                      inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                                      style: TextStyle(
                                          fontFamily: AppTheme.headingFont,
                                          fontWeight: FontWeight.w600,
                                          fontSize: 20,
                                          height: 1.2,
                                          color: high ? Tone.bad.color(s) : s.onSurface),
                                      decoration: InputDecoration(
                                        hintText: absent ? '—' : (max == null ? context.tr('Marks') : '/ $max'),
                                        hintTextDirection: TextDirection.ltr,
                                        hintStyle: t.textTheme.bodyMedium?.copyWith(color: s.onSurfaceVariant.withValues(alpha: 0.7), height: 1.4),
                                        contentPadding: const EdgeInsets.symmetric(horizontal: 8, vertical: 12),
                                        errorText: high ? '' : null,
                                        errorStyle: const TextStyle(height: 0, fontSize: 0),
                                      ),
                                    ),
                                  ),
                                ]),
                              ),
                            );
                          },
                        ),
                      ),
                      StickyActionBar(
                        summary: Row(children: [
                          Expanded(
                            child: ClipRRect(
                              borderRadius: BorderRadius.circular(6),
                              child: LinearProgressIndicator(
                                value: _students.isEmpty ? 0 : _filled / _students.length,
                                minHeight: 6,
                                color: violet.solid,
                                backgroundColor: violet.soft,
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Text(context.tr('{done} of {total} entered', {'done': _filled, 'total': _students.length}), style: t.textTheme.bodySmall),
                        ]),
                        child: BusyButton(label: context.tr('Save marks'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
                      ),
                    ]),
    );
  }

  /// Subject and exam as big chips (a drop-down only when there are many exams).
  Widget _pickers(BuildContext context, List<Json> shown, int? max) {
    final t = Theme.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (cs.subjects.length > 1) ...[
        FieldLabel(context.tr('Subject')),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final sub in cs.subjects)
            PickChip(
              label: sub.name,
              area: Area.violet,
              selected: sub.id == _subjectId,
              onTap: () => setState(() {
                _subjectId = sub.id;
                _pickExam();
              }),
            ),
        ]),
        const SizedBox(height: 14),
      ],
      FieldLabel(context.tr('Exam')),
      if (shown.length <= 6)
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final e in shown)
            PickChip(
              label: jStr(e, ['name', 'title']),
              area: Area.violet,
              selected: jId(e) == _examId,
              onTap: () => setState(() => _examId = jId(e)),
            ),
        ])
      else
        AppDropdown<String>(
          value: _examId,
          isExpanded: true,
          decoration: InputDecoration(hintText: context.tr('Choose the exam')),
          items: [
            for (final e in shown) DropdownMenuItem(value: jId(e), child: Text(jStr(e, ['name', 'title']), overflow: TextOverflow.ellipsis)),
          ],
          onChanged: (v) => setState(() => _examId = v),
        ),
      const SizedBox(height: 16),
      Row(children: [
        Expanded(child: Text(context.tr('Students'), style: t.textTheme.titleMedium)),
        if (max != null) StatusChip(context.tr('Out of {n}', {'n': max}), tone: Tone.info),
      ]),
      const SizedBox(height: 4),
      Text(context.tr('Type the marks and press Next on the keyboard to go to the next student.'), style: t.textTheme.bodySmall),
      const SizedBox(height: 10),
    ]);
  }
}

/// "Absent" as a small pill: red when on.
class _AbsentToggle extends StatelessWidget {
  const _AbsentToggle({required this.selected, required this.onTap});
  final bool selected;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final c = selected ? Tone.bad.color(s) : s.onSurfaceVariant;
    return Semantics(
      button: true,
      selected: selected,
      child: InkWell(
        borderRadius: BorderRadius.circular(22),
        onTap: onTap,
        child: Container(
          constraints: const BoxConstraints(minHeight: 44),
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          decoration: BoxDecoration(
            color: selected ? Tone.bad.soft(s) : null,
            borderRadius: BorderRadius.circular(22),
            border: Border.all(color: selected ? Tone.bad.color(s).withValues(alpha: 0.5) : s.outlineVariant),
          ),
          child: Text(context.tr('Absent'), style: t.textTheme.labelMedium?.copyWith(color: c, fontWeight: selected ? FontWeight.w700 : FontWeight.w500)),
        ),
      ),
    );
  }
}
