import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../attendance/mark_attendance.dart';
import '../common/attachments.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

const _filters = ['all', 'pending', 'overdue', 'submitted', 'graded'];

String _dueText(BuildContext context, DateTime? due) {
  if (due == null) return '';
  final days = DateTime(due.year, due.month, due.day).difference(DateUtils.dateOnly(DateTime.now())).inDays;
  if (days == 0) return context.tr('Due today');
  if (days == 1) return context.tr('Due tomorrow');
  if (days > 1) return context.tr('Due in {n} days', {'n': days});
  return context.tr('Was due {date}', {'date': fmtDate(due, context.lang)});
}

/// Homework list for a student (can submit) or a parent (read-only status).
class StudentHomeworkScreen extends StatefulWidget {
  const StudentHomeworkScreen({super.key, required this.path, this.canSubmit = true, this.title});
  final String path;
  final bool canSubmit;
  final String? title;
  @override
  State<StudentHomeworkScreen> createState() => _StudentHomeworkScreenState();
}

class _StudentHomeworkScreenState extends State<StudentHomeworkScreen> {
  String _filter = 'all';
  final _list = GlobalKey<PagedListState>();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title ?? context.tr('Homework'))),
      body: Column(children: [
        SizedBox(
          height: 52,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            children: [
              for (final f in _filters)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: ChoiceChip(
                    label: Text(context.tr(statusLabel(f.toUpperCase()))),
                    selected: _filter == f,
                    onSelected: (_) => setState(() => _filter = f),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: PagedList(
            key: _list,
            path: widget.path,
            query: {'status': _filter},
            hints: const ['homework', 'homeworks'],
            emptyMessage: context.tr('No homework here'),
            emptyIcon: Icons.menu_book_outlined,
            itemBuilder: (context, hw, reload) {
              final state = jStr(hw, ['state'], 'PENDING');
              final late = jBool(hw, ['isLate', 'submission.isLate', 'mySubmission.isLate']);
              final t = Theme.of(context);
              return AppCard(
                onTap: () async {
                  await push(context, HomeworkDetailScreen(homework: hw, canSubmit: widget.canSubmit));
                  reload();
                },
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                      child: Text(jStr(hw, ['subject.name']),
                          style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.primary)),
                    ),
                    if (late) ...[StatusChip('Late', tone: Tone.warn), const SizedBox(width: 6)],
                    StatusChip(state),
                  ]),
                  const SizedBox(height: 4),
                  Text(jStr(hw, ['title']), style: t.textTheme.titleSmall),
                  const SizedBox(height: 2),
                  Row(children: [
                    Icon(Icons.event_outlined, size: 14, color: t.colorScheme.onSurfaceVariant),
                    const SizedBox(width: 4),
                    Expanded(child: Text(_dueText(context, jDate(hw, ['dueDate'])), style: t.textTheme.bodySmall)),
                    if (state == 'GRADED' && jNum(hw, ['submission.marks', 'mySubmission.marks']) != null)
                      Text(
                        '${jNum(hw, ['submission.marks', 'mySubmission.marks'])}/${jStr(hw, ['maxMarks'], '—')}',
                        style: t.textTheme.titleSmall?.copyWith(color: AppTheme.success),
                      ),
                  ]),
                ]),
              );
            },
          ),
        ),
      ]),
    );
  }
}

/// Homework details + (for students) the submit form with file picker.
class HomeworkDetailScreen extends ConsumerStatefulWidget {
  const HomeworkDetailScreen({super.key, required this.homework, this.canSubmit = true});
  final Json homework;
  final bool canSubmit;
  @override
  ConsumerState<HomeworkDetailScreen> createState() => _HomeworkDetailScreenState();
}

class _HomeworkDetailScreenState extends ConsumerState<HomeworkDetailScreen> {
  final _answer = TextEditingController();
  List<Json> _files = [];
  bool _busy = false;
  late Json _sub = asJson(jAny(widget.homework, ['submission', 'mySubmission']));

  @override
  void dispose() {
    _answer.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_answer.text.trim().isEmpty && _files.isEmpty) {
      showToast(context, context.tr('Write an answer or attach a file'), error: true);
      return;
    }
    setState(() => _busy = true);
    final ok = await guard(context, () async {
      final r = await ref.read(apiProvider).post(ApiConstants.homeworkSubmit(jId(widget.homework)), body: {
        if (_answer.text.trim().isNotEmpty) 'submissionText': _answer.text.trim(),
        if (_files.isNotEmpty) 'attachments': _files,
      });
      _sub = r.map.isEmpty ? {'status': 'SUBMITTED', 'submittedAt': DateTime.now().toIso8601String()} : r.map;
    }, success: context.tr('Homework submitted'));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      _answer.clear();
      _files = [];
    }
  }

  @override
  Widget build(BuildContext context) {
    final hw = widget.homework;
    final t = Theme.of(context);
    final due = jDate(hw, ['dueDate']);
    final status = jStr(_sub, ['status']);
    final submitted = _sub.isNotEmpty && status != 'PENDING' && status.isNotEmpty;
    final graded = status == 'GRADED';
    final closed = jStr(hw, ['status']) == 'CLOSED';
    return Scaffold(
      appBar: AppBar(title: Text(jStr(hw, ['subject.name'], context.tr('Homework')))),
      body: ListView(padding: kPagePadding, children: [
        Text(jStr(hw, ['title']), style: t.textTheme.titleLarge),
        const SizedBox(height: 6),
        Wrap(spacing: 8, runSpacing: 6, children: [
          StatusChip(_dueText(context, due), tone: due != null && due.isBefore(DateTime.now()) ? Tone.bad : Tone.info),
          if (jNum(hw, ['maxMarks']) != null)
            StatusChip(context.tr('Marks: {n}', {'n': jNum(hw, ['maxMarks'])}), tone: Tone.neutral),
          if (jName(hw['teacher']).isNotEmpty) StatusChip(jName(hw['teacher']), tone: Tone.neutral),
        ]),
        const SizedBox(height: 14),
        SelectableText(jStr(hw, ['description']), style: t.textTheme.bodyLarge),
        const SizedBox(height: 10),
        AttachmentChips(attachments: attachmentsOf(hw['attachments'])),
        if (submitted) ...[
          SectionTitle(context.tr('Your submission')),
          AppCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                StatusChip(status),
                if (jBool(_sub, ['isLate']) || status == 'LATE') ...[
                  const SizedBox(width: 6),
                  StatusChip('Late', tone: Tone.warn),
                ],
                const Spacer(),
                Text(fmtDateTime(jDate(_sub, ['submittedAt']), context.lang), style: t.textTheme.bodySmall),
              ]),
              if (jStr(_sub, ['submissionText']).isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(jStr(_sub, ['submissionText'])),
              ],
              AttachmentChips(attachments: attachmentsOf(_sub['attachments'])),
              if (graded) ...[
                const Divider(height: 24),
                InfoRow(context.tr('Marks'), '${jStr(_sub, ['marks'], '—')} / ${jStr(hw, ['maxMarks'], '—')}', bold: true),
                if (jStr(_sub, ['feedback']).isNotEmpty) InfoRow(context.tr('Teacher feedback'), jStr(_sub, ['feedback'])),
              ],
            ]),
          ),
        ],
        if (widget.canSubmit && !graded && !closed) ...[
          SectionTitle(context.tr(submitted ? 'Submit again' : 'Your answer')),
          TextField(
            key: const Key('hw-answer'),
            controller: _answer,
            minLines: 3,
            maxLines: 8,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(hintText: context.tr('Write your answer here')),
          ),
          const SizedBox(height: 10),
          AttachmentPicker(attachments: _files, onChanged: (f) => setState(() => _files = f)),
          const SizedBox(height: 16),
          BusyButton(
            key: const Key('hw-submit'),
            label: context.tr('Submit homework'),
            icon: Icons.upload_rounded,
            busy: _busy,
            onPressed: _submit,
          ),
        ],
        if (!widget.canSubmit && !submitted)
          Padding(
            padding: const EdgeInsets.only(top: 20),
            child: AppCard(
              color: AppTheme.warning.withValues(alpha: 0.12),
              child: Row(children: [
                const Icon(Icons.info_outline_rounded, color: AppTheme.warning),
                const SizedBox(width: 10),
                Expanded(child: Text(context.tr('Your child has not submitted this homework yet.'))),
              ]),
            ),
          ),
      ]),
    );
  }
}

// ───────────────────────────── Teacher ─────────────────────────────

/// Homework given by the teacher; create new, open submissions to grade.
class TeacherHomeworkScreen extends StatefulWidget {
  const TeacherHomeworkScreen({super.key});
  @override
  State<TeacherHomeworkScreen> createState() => _TeacherHomeworkScreenState();
}

class _TeacherHomeworkScreenState extends State<TeacherHomeworkScreen> {
  final _list = GlobalKey<PagedListState>();

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Homework'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () => push(
          context,
          ClassPickerScreen(
            title: context.tr('Give homework'),
            subtitle: context.tr('Choose the class'),
            onPick: (c, cs) async {
              final ok = await Navigator.of(c)
                  .pushReplacement<bool, void>(MaterialPageRoute(builder: (_) => CreateHomeworkScreen(classSection: cs)));
              if (ok == true) _list.currentState?.reload();
            },
          ),
        ),
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('Give homework')),
      ),
      body: PagedList(
        key: _list,
        path: ApiConstants.homework,
        hints: const ['homework', 'homeworks'],
        emptyMessage: context.tr('You have not given any homework yet'),
        emptyIcon: Icons.menu_book_outlined,
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
        itemBuilder: (context, hw, reload) {
          final t = Theme.of(context);
          final cls = [jStr(hw, ['class.name']), jStr(hw, ['section.name'])].where((e) => e.isNotEmpty).join(' - ');
          return AppCard(
            onTap: () async {
              await push(context, SubmissionsScreen(homeworkId: jId(hw), title: jStr(hw, ['title'])));
              reload();
            },
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(
                  child: Text('${jStr(hw, ['subject.name'])} · $cls',
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.primary)),
                ),
                StatusChip(context.tr('{n} submitted', {'n': jInt(hw, ['_count.submissions', 'submittedCount'])}),
                    tone: Tone.info),
              ]),
              const SizedBox(height: 4),
              Text(jStr(hw, ['title']), style: t.textTheme.titleSmall),
              Text(_dueText(context, jDate(hw, ['dueDate'])), style: t.textTheme.bodySmall),
            ]),
          );
        },
      ),
    );
  }
}

class CreateHomeworkScreen extends ConsumerStatefulWidget {
  const CreateHomeworkScreen({super.key, required this.classSection});
  final ClassSection classSection;
  @override
  ConsumerState<CreateHomeworkScreen> createState() => _CreateHomeworkScreenState();
}

class _CreateHomeworkScreenState extends ConsumerState<CreateHomeworkScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _desc = TextEditingController();
  final _marks = TextEditingController();
  String? _subjectId;
  DateTime _due = DateUtils.dateOnly(DateTime.now()).add(const Duration(days: 1));
  List<Json> _files = [];
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final subs = widget.classSection.subjects;
    if (subs.length == 1) _subjectId = subs.first.id;
  }

  @override
  void dispose() {
    _title.dispose();
    _desc.dispose();
    _marks.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    final cs = widget.classSection;
    final ok = await guard(
      context,
      () => ref.read(apiProvider).post(ApiConstants.homework, body: {
        'classId': cs.classId,
        'sectionId': cs.sectionId,
        'subjectId': _subjectId,
        'title': _title.text.trim(),
        'description': _desc.text.trim(),
        // Deadline = end of the chosen day, sent as UTC ISO date-time.
        'dueDate': DateTime(_due.year, _due.month, _due.day, 23, 59).toUtc().toIso8601String(),
        if (_marks.text.trim().isNotEmpty) 'maxMarks': int.parse(_marks.text.trim()),
        if (_files.isNotEmpty) 'attachments': _files,
      }),
      success: context.tr('Homework sent to the class'),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final cs = widget.classSection;
    return Scaffold(
      appBar: AppBar(title: Text('${context.tr('Give homework')} · ${cs.label}')),
      body: Form(
        key: _form,
        child: ListView(padding: kPagePadding, children: [
          DropdownButtonFormField<String>(
            value: _subjectId,
            isExpanded: true,
            decoration: InputDecoration(labelText: context.tr('Subject')),
            items: [for (final s in cs.subjects) DropdownMenuItem(value: s.id, child: Text(s.name))],
            validator: (v) => v == null ? context.tr('Required') : null,
            onChanged: (v) => setState(() => _subjectId = v),
          ),
          const SizedBox(height: 14),
          TextFormField(
            controller: _title,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: context.tr('Title')),
            validator: (v) => (v ?? '').trim().length < 2 ? context.tr('Required') : null,
          ),
          const SizedBox(height: 14),
          TextFormField(
            controller: _desc,
            minLines: 3,
            maxLines: 8,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(labelText: context.tr('What should students do?')),
            validator: (v) => (v ?? '').trim().isEmpty ? context.tr('Required') : null,
          ),
          const SizedBox(height: 14),
          Row(children: [
            Expanded(
              child: InkWell(
                borderRadius: BorderRadius.circular(14),
                onTap: () async {
                  final now = DateTime.now();
                  final d = await showDatePicker(
                      context: context, initialDate: _due, firstDate: DateUtils.dateOnly(now), lastDate: now.add(const Duration(days: 365)));
                  if (d != null) setState(() => _due = d);
                },
                child: InputDecorator(
                  decoration: InputDecoration(
                      labelText: context.tr('Deadline'), suffixIcon: const Icon(Icons.calendar_today_rounded)),
                  child: Text(fmtDate(_due, context.lang)),
                ),
              ),
            ),
            const SizedBox(width: 12),
            SizedBox(
              width: 120,
              child: TextFormField(
                controller: _marks,
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: context.tr('Total marks')),
                validator: (v) {
                  final t = (v ?? '').trim();
                  if (t.isEmpty) return null;
                  final n = int.tryParse(t);
                  return n == null || n <= 0 || n > 1000 ? context.tr('Enter a number') : null;
                },
              ),
            ),
          ]),
          SectionTitle(context.tr('Attach files (optional)')),
          AttachmentPicker(attachments: _files, onChanged: (f) => setState(() => _files = f)),
          const SizedBox(height: 20),
          BusyButton(label: context.tr('Send homework'), icon: Icons.send_rounded, busy: _busy, onPressed: _save),
        ]),
      ),
    );
  }
}

/// Everyone in the class with their submission; tap to read and grade.
class SubmissionsScreen extends ConsumerStatefulWidget {
  const SubmissionsScreen({super.key, required this.homeworkId, required this.title});
  final String homeworkId;
  final String title;
  @override
  ConsumerState<SubmissionsScreen> createState() => _SubmissionsScreenState();
}

class _SubmissionsScreenState extends ConsumerState<SubmissionsScreen> {
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _grade(Json row, num? maxMarks) async {
    final sub = asJson(row['submission']);
    final marks = TextEditingController(text: jStr(sub, ['marks']));
    final feedback = TextEditingController(text: jStr(sub, ['feedback']));
    final saved = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      builder: (c) => Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(c).bottom + 20),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(jStr(row, ['name']), style: Theme.of(c).textTheme.titleLarge),
            Row(children: [
              Text(fmtDateTime(jDate(sub, ['submittedAt']), c.lang), style: Theme.of(c).textTheme.bodySmall),
              const SizedBox(width: 8),
              if (jBool(sub, ['isLate'])) StatusChip('Late', tone: Tone.warn),
            ]),
            const SizedBox(height: 10),
            if (jStr(sub, ['submissionText']).isNotEmpty)
              ConstrainedBox(
                constraints: const BoxConstraints(maxHeight: 180),
                child: SingleChildScrollView(child: SelectableText(jStr(sub, ['submissionText']))),
              ),
            AttachmentChips(attachments: attachmentsOf(sub['attachments'])),
            const SizedBox(height: 14),
            TextField(
              key: const Key('grade-marks'),
              controller: marks,
              keyboardType: TextInputType.number,
              decoration: InputDecoration(
                  labelText: maxMarks == null ? c.tr('Marks') : c.tr('Marks (out of {n})', {'n': maxMarks})),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: feedback,
              minLines: 2,
              maxLines: 4,
              decoration: InputDecoration(labelText: c.tr('Feedback for the student')),
            ),
            const SizedBox(height: 16),
            FilledButton.icon(
              key: const Key('grade-save'),
              icon: const Icon(Icons.check_rounded),
              label: Text(c.tr('Save marks')),
              onPressed: () async {
                final m = int.tryParse(marks.text.trim());
                if (marks.text.trim().isNotEmpty && (m == null || m < 0 || (maxMarks != null && m > maxMarks))) {
                  showToast(c, c.tr('Enter valid marks'), error: true);
                  return;
                }
                final ok = await guard(
                  c,
                  () => ref.read(apiProvider).put(ApiConstants.submissionGrade(jId(sub)), body: {
                    'marks': m,
                    'feedback': feedback.text.trim().isEmpty ? null : feedback.text.trim(),
                  }),
                );
                if (ok && c.mounted) Navigator.pop(c, true);
              },
            ),
          ]),
        ),
      ),
    );
    if (saved == true && mounted) {
      showToast(context, context.tr('Marks saved'));
      _view.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: ResourceView(
        key: _view,
        path: ApiConstants.homeworkSubmissions(widget.homeworkId),
        builder: (context, d, _) {
          final rows = jList(d.data, const ['submissions']);
          final summary = asJson(jAt(d.data, 'summary'));
          final maxMarks = jNum(d.data, ['homework.maxMarks']);
          final t = Theme.of(context);
          return ListView(padding: kPagePadding, children: [
            Row(children: [
              Expanded(child: StatTile(label: context.tr('Submitted'), value: '${jInt(summary, ['submitted'])}', icon: Icons.assignment_turned_in_outlined, color: AppTheme.success)),
              const SizedBox(width: 8),
              Expanded(child: StatTile(label: context.tr('Late'), value: '${jInt(summary, ['late'])}', icon: Icons.schedule_rounded, color: AppTheme.warning)),
              const SizedBox(width: 8),
              Expanded(child: StatTile(label: context.tr('Missing'), value: '${jInt(summary, ['missing'])}', icon: Icons.assignment_late_outlined, color: AppTheme.danger)),
            ]),
            const SizedBox(height: 12),
            for (final r in rows)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: Builder(builder: (context) {
                  final sub = asJson(r['submission']);
                  final has = jAny(sub, ['submittedAt']) != null;
                  return AppCard(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    onTap: has && !d.fromCache ? () => _grade(r, maxMarks) : null,
                    child: Row(children: [
                      Avatar(name: jStr(r, ['name']), url: jStr(r, ['avatar']), radius: 18),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(jStr(r, ['name']), style: t.textTheme.titleSmall),
                          Text(context.tr('Roll no. {n}', {'n': jStr(r, ['rollNumber'])}), style: t.textTheme.bodySmall),
                        ]),
                      ),
                      if (jStr(sub, ['status']) == 'GRADED')
                        Padding(
                          padding: const EdgeInsetsDirectional.only(end: 8),
                          child: Text('${jStr(sub, ['marks'], '—')}/${maxMarks ?? '—'}', style: t.textTheme.titleSmall),
                        ),
                      if (jBool(sub, ['isLate'])) ...[StatusChip('Late', tone: Tone.warn), const SizedBox(width: 6)],
                      StatusChip(jStr(r, ['state'], has ? 'SUBMITTED' : 'MISSING')),
                    ]),
                  );
                }),
              ),
          ]);
        },
      ),
    );
  }
}
