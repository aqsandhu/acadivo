import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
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
        }
        if (_exams.length == 1) _examId = jId(_exams.first);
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
        entries.add({'studentId': id, 'obtainedMarks': int.parse(text)});
      }
    }
    if (entries.isEmpty) {
      showToast(context, context.tr('Enter marks for at least one student'), error: true);
      return;
    }
    setState(() => _busy = true);
    final ok = await guard(
      context,
      () => ref.read(apiProvider).post(ApiConstants.marksBulk,
          body: {'examId': _examId, 'subjectId': _subjectId, 'sectionId': cs.sectionId, 'entries': entries}),
      success: context.tr('Marks saved'),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: Text('${context.tr('Enter marks')} · ${cs.label}')),
      body: _loading
          ? const SkeletonList()
          : _error != null
              ? ErrorState(error: _error!, onRetry: _load)
              : _exams.isEmpty
                  ? EmptyState(
                      message: context.tr('No exam has been created for this class yet. Please ask the school office.'),
                      icon: Icons.event_note_outlined)
                  : Column(children: [
                      Padding(
                        padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
                        child: Row(children: [
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              value: _examId,
                              isExpanded: true,
                              decoration: InputDecoration(labelText: context.tr('Exam')),
                              items: [
                                for (final e in _exams)
                                  DropdownMenuItem(value: jId(e), child: Text(jStr(e, ['name', 'title']), overflow: TextOverflow.ellipsis)),
                              ],
                              onChanged: (v) => setState(() => _examId = v),
                            ),
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: DropdownButtonFormField<String>(
                              value: _subjectId,
                              isExpanded: true,
                              decoration: InputDecoration(labelText: context.tr('Subject')),
                              items: [for (final s in cs.subjects) DropdownMenuItem(value: s.id, child: Text(s.name, overflow: TextOverflow.ellipsis))],
                              onChanged: (v) => setState(() => _subjectId = v),
                            ),
                          ),
                        ]),
                      ),
                      Expanded(
                        child: ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                          itemCount: _students.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 8),
                          itemBuilder: (context, i) {
                            final s = _students[i];
                            final id = jId(s);
                            final absent = _absent.contains(id);
                            return AppCard(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                              child: Row(children: [
                                Expanded(
                                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                                    Text(jName(s), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                                    Text(context.tr('Roll no. {n}', {'n': jStr(s, ['rollNumber'])}), style: t.textTheme.bodySmall),
                                  ]),
                                ),
                                FilterChip(
                                  label: Text(context.tr('Absent')),
                                  selected: absent,
                                  onSelected: (v) => setState(() => v ? _absent.add(id) : _absent.remove(id)),
                                ),
                                const SizedBox(width: 8),
                                SizedBox(
                                  width: 72,
                                  child: TextField(
                                    controller: _marks[id],
                                    enabled: !absent,
                                    textAlign: TextAlign.center,
                                    keyboardType: TextInputType.number,
                                    inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                                    decoration: InputDecoration(hintText: context.tr('Marks'), isDense: true),
                                  ),
                                ),
                              ]),
                            );
                          },
                        ),
                      ),
                      SafeArea(
                        top: false,
                        child: Padding(
                          padding: const EdgeInsets.fromLTRB(16, 4, 16, 12),
                          child: BusyButton(label: context.tr('Save marks'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
                        ),
                      ),
                    ]),
    );
  }
}
