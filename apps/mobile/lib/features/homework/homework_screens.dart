import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../services/app_actions.dart';
import '../attendance/class_life.dart';
import '../auth/auth_controller.dart';
import '../common/attachments.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// Server filters of the student list, with the words a child uses.
const _filters = {
  'all': 'All',
  'pending': 'To do',
  'overdue': 'Late',
  'submitted': 'Handed in',
  'graded': 'Marked',
};

String _dueText(BuildContext context, DateTime? due) {
  if (due == null) return '';
  final days = DateTime(due.year, due.month, due.day).difference(DateUtils.dateOnly(DateTime.now())).inDays;
  if (days == 0) return context.tr('Due today');
  if (days == 1) return context.tr('Due tomorrow');
  if (days > 1) return context.tr('Due in {n} days', {'n': days});
  return context.tr('Was due {date}', {'date': fmtDate(due, context.lang)});
}

/// How urgent a deadline is: late = red, today / tomorrow = amber.
Tone _dueTone(DateTime? due, {bool done = false}) {
  if (due == null || done) return Tone.neutral;
  final days = DateTime(due.year, due.month, due.day).difference(DateUtils.dateOnly(DateTime.now())).inDays;
  return days < 0 ? Tone.bad : days <= 1 ? Tone.warn : Tone.neutral;
}

/// Which block of the list a homework belongs to: to do, late or done.
enum HomeworkGroup { todo, late, done }

HomeworkGroup homeworkGroupOf(Json hw) {
  switch (jStr(hw, ['state'], 'PENDING').toUpperCase()) {
    case 'SUBMITTED' || 'GRADED' || 'LATE':
      return HomeworkGroup.done;
    case 'OVERDUE' || 'MISSING':
      return HomeworkGroup.late;
    default:
      return HomeworkGroup.todo;
  }
}

/// Splits [rows] into to do (soonest deadline first), late (oldest first) and
/// done (as the server sent them: newest first).
Map<HomeworkGroup, List<Json>> groupHomework(List<Json> rows) {
  final out = {for (final g in HomeworkGroup.values) g: <Json>[]};
  for (final r in rows) {
    out[homeworkGroupOf(r)]!.add(r);
  }
  int byDue(Json a, Json b) => (jDate(a, ['dueDate']) ?? DateTime(2100)).compareTo(jDate(b, ['dueDate']) ?? DateTime(2100));
  out[HomeworkGroup.todo]!.sort(byDue);
  out[HomeworkGroup.late]!.sort(byDue);
  return out;
}

/// One homework in a list: subject colour, title, deadline in words and the
/// state (or the marks) on the end side.
class HomeworkCard extends StatelessWidget {
  const HomeworkCard({super.key, required this.homework, this.onTap, this.teacher = false});
  final Json homework;
  final VoidCallback? onTap;

  /// Teacher's list: shows the class and how many handed in.
  final bool teacher;

  @override
  Widget build(BuildContext context) {
    final hw = homework;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final subject = jStr(hw, ['subject.name']);
    final state = jStr(hw, ['state'], 'PENDING').toUpperCase();
    final group = homeworkGroupOf(hw);
    final late = jBool(hw, ['isLate', 'submission.isLate', 'mySubmission.isLate']);
    final due = jDate(hw, ['dueDate']);
    final marks = jNum(hw, ['submission.marks', 'mySubmission.marks']);
    final overdue = teacher ? jBool(hw, ['isOverdue']) : group == HomeworkGroup.late;
    final tone = teacher ? (overdue ? Tone.neutral : _dueTone(due)) : _dueTone(due, done: group == HomeworkGroup.done);
    final title = jStr(hw, ['title']);
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 12, 12),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SubjectIcon(subject, size: 44),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(teacher ? [context.subj(subject), context.cls(classLabelOf(hw))].where((e) => e.isNotEmpty).dots(context.isUrdu) : context.subj(subject),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t.textTheme.labelMedium?.copyWith(color: context.area(subjectArea(subject)).text)),
            Text(title, textDirection: textDirectionOf(title), textAlign: appStart(context), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
            const SizedBox(height: 4),
            Row(children: [
              Icon(tone == Tone.bad ? Icons.error_outline_rounded : Icons.event_rounded, size: 15, color: tone.color(s)),
              const SizedBox(width: 4),
              Flexible(
                child: Text(_dueText(context, due),
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: t.textTheme.bodySmall?.copyWith(color: tone.color(s), fontWeight: tone == Tone.neutral ? null : FontWeight.w600)),
              ),
            ]),
          ]),
        ),
        const SizedBox(width: 8),
        if (teacher)
          _HandedIn(count: jInt(hw, ['submittedCount', '_count.submissions']))
        else if (state == 'GRADED' && marks != null)
          _MarksPill(marks: marks, max: jNum(hw, ['maxMarks']))
        else
          Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
            StatusChip(
              switch (group) {
                HomeworkGroup.todo => context.tr('To do'),
                HomeworkGroup.late => context.tr('Late'),
                HomeworkGroup.done => context.tr(state == 'GRADED' ? 'Marked' : 'Handed in'),
              },
              tone: switch (group) { HomeworkGroup.todo => Tone.info, HomeworkGroup.late => Tone.bad, HomeworkGroup.done => Tone.good },
              icon: group == HomeworkGroup.done ? Icons.check_rounded : null,
            ),
            if (late && group == HomeworkGroup.done) ...[const SizedBox(height: 4), StatusChip(context.tr('Handed in late'), tone: Tone.warn)],
          ]),
      ]),
    );
  }
}

class _HandedIn extends StatelessWidget {
  const _HandedIn({required this.count});
  final int count;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(Area.sky);
    return Semantics(
      label: context.tr('{n} submitted', {'n': count}),
      excludeSemantics: true,
      child: Container(
        constraints: const BoxConstraints(minWidth: 54),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        decoration: BoxDecoration(color: count > 0 ? tone.soft : t.colorScheme.surfaceContainerHighest.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(12)),
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text('$count',
              textDirection: TextDirection.ltr,
              style: TextStyle(
                  fontFamily: AppTheme.headingFont, fontSize: 18, height: 1.15, fontWeight: FontWeight.w600, color: count > 0 ? tone.text : t.colorScheme.onSurfaceVariant)),
          Text(context.tr('handed in'), style: t.textTheme.labelSmall?.copyWith(fontWeight: FontWeight.w500, color: t.colorScheme.onSurfaceVariant)),
        ]),
      ),
    );
  }
}

class _MarksPill extends StatelessWidget {
  const _MarksPill({required this.marks, required this.max});
  final num marks;
  final num? max;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final pct = max == null || max == 0 ? null : marks / max! * 100;
    final tone = pct == null ? Tone.good : pct >= 75 ? Tone.good : pct >= 50 ? Tone.warn : Tone.bad;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(color: tone.soft(s), borderRadius: BorderRadius.circular(12)),
      child: Text('$marks/${max ?? '—'}',
          textDirection: TextDirection.ltr,
          style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 15, height: 1.2, fontWeight: FontWeight.w600, color: tone.color(s))),
    );
  }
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
  bool _allDone = false;
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _open(Json hw, VoidCallback reload) async {
    await push(context, HomeworkDetailScreen(homework: hw, canSubmit: widget.canSubmit));
    reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(widget.title ?? context.tr('Homework'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.only(top: 6, bottom: 2),
          child: PickChipRow(children: [
            for (final f in _filters.entries)
              PickChip(
                key: Key('hw-filter-${f.key}'),
                label: context.tr(f.value),
                area: Area.sky,
                selected: _filter == f.key,
                onTap: () => setState(() => _filter = f.key),
              ),
          ]),
        ),
        Expanded(
          child: _filter == 'all'
              ? ResourceView(
                  key: _view,
                  path: widget.path,
                  query: const {'status': 'all', 'limit': 100},
                  builder: (context, d, reload) {
                    final rows = d.list(const ['homework', 'homeworks']);
                    if (rows.isEmpty) {
                      return ListView(children: [
                        const SizedBox(height: 40),
                        FriendlyEmpty(
                          area: Area.sky,
                          title: context.tr('No homework yet'),
                          message: context.tr(widget.canSubmit
                              ? 'When a teacher gives homework, it appears here with its deadline.'
                              : "Your child's homework appears here with its deadline."),
                        ),
                      ]);
                    }
                    final g = groupHomework(rows);
                    final todo = g[HomeworkGroup.todo]!, late = g[HomeworkGroup.late]!, done = g[HomeworkGroup.done]!;
                    final shownDone = _allDone ? done : done.take(4).toList();
                    Widget card(Json hw) => Padding(
                          padding: const EdgeInsets.only(bottom: 10),
                          child: HomeworkCard(homework: hw, onTap: () => _open(hw, reload)),
                        );
                    return ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
                      if (todo.isEmpty && late.isEmpty) const _AllDone(),
                      if (todo.isNotEmpty) ...[
                        GroupTitle(context.tr('To do'), count: todo.length, tone: Tone.info, icon: Icons.edit_note_rounded),
                        ...todo.map(card),
                      ],
                      if (late.isNotEmpty) ...[
                        GroupTitle(context.tr('Late'), count: late.length, tone: Tone.bad, icon: Icons.error_outline_rounded),
                        ...late.map(card),
                      ],
                      if (done.isNotEmpty) ...[
                        GroupTitle(context.tr('Completed'), count: done.length, tone: Tone.good, icon: Icons.check_circle_outline_rounded),
                        ...shownDone.map(card),
                        if (done.length > shownDone.length)
                          TextButton(
                            key: const Key('hw-show-done'),
                            onPressed: () => setState(() => _allDone = true),
                            child: Text(context.tr('Show all {n}', {'n': done.length})),
                          ),
                      ],
                    ]);
                  },
                )
              : PagedList(
                  key: ValueKey(_filter),
                  path: widget.path,
                  query: {'status': _filter},
                  hints: const ['homework', 'homeworks'],
                  emptyMessage: context.tr('No homework here'),
                  emptyIcon: Icons.menu_book_outlined,
                  itemBuilder: (context, hw, reload) => HomeworkCard(homework: hw, onTap: () => _open(hw, reload)),
                ),
        ),
      ]),
    );
  }
}

class _AllDone extends StatelessWidget {
  const _AllDone();
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: AppCard(
        color: context.area(Area.leaf).soft,
        child: Row(children: [
          const DrawnTick(size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.tr('All done!'), style: t.textTheme.titleMedium),
              Text(context.tr('No homework is waiting right now.'), style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurface)),
            ]),
          ),
        ]),
      ),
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
      final r = await ref
          .read(actionsProvider)
          .submitHomework(jId(widget.homework), text: _answer.text, attachments: _files);
      _sub = r.isEmpty ? {'status': 'SUBMITTED', 'submittedAt': DateTime.now().toIso8601String()} : r;
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    setState(() {
      _answer.clear();
      _files = [];
    });
    FocusScope.of(context).unfocus();
    await showSuccessSheet(context,
        title: context.tr('Homework submitted'), message: context.tr('Your teacher will check it and give marks.'), area: Area.sky);
  }

  @override
  Widget build(BuildContext context) {
    final hw = widget.homework;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final due = jDate(hw, ['dueDate']);
    final status = jStr(_sub, ['status']);
    final submitted = _sub.isNotEmpty && status != 'PENDING' && status.isNotEmpty;
    final graded = status == 'GRADED';
    final closed = jStr(hw, ['status']) == 'CLOSED';
    final subject = jStr(hw, ['subject.name'], context.tr('Homework'));
    final teacher = jName(hw['teacher']);
    final tone = _dueTone(due, done: submitted);
    final canAnswer = widget.canSubmit && !graded && !closed;
    final desc = jStr(hw, ['description']);
    final maxMarks = jNum(hw, ['maxMarks']);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.subj(subject))),
      bottomNavigationBar: canAnswer
          ? Padding(
              // Stays above the keyboard.
              padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
              child: StickyActionBar(
                child: BusyButton(
                  key: const Key('hw-submit'),
                  label: context.tr(submitted ? 'Submit again' : 'Submit homework'),
                  icon: Icons.upload_rounded,
                  busy: _busy,
                  onPressed: _submit,
                ),
              ),
            )
          : null,
      body: ListView(padding: kPagePadding, children: [
        AppCard(
          padding: const EdgeInsets.all(16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              SubjectIcon(subject, size: 44),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(context.subj(subject), style: t.textTheme.labelMedium?.copyWith(color: context.area(subjectArea(subject)).text)),
                  if (teacher.isNotEmpty) Text(teacher, style: t.textTheme.bodySmall),
                ]),
              ),
            ]),
            const SizedBox(height: 12),
            Text(jStr(hw, ['title']), textDirection: textDirectionOf(jStr(hw, ['title'])), textAlign: appStart(context), style: t.textTheme.titleLarge),
            const SizedBox(height: 10),
            Wrap(spacing: 8, runSpacing: 6, children: [
              StatusChip(_dueText(context, due), tone: tone == Tone.neutral ? Tone.info : tone, icon: Icons.event_rounded),
              if (maxMarks != null) StatusChip(context.tr('Marks: {n}', {'n': maxMarks}), tone: Tone.neutral, icon: Icons.star_outline_rounded),
            ]),
            if (desc.isNotEmpty) ...[
              const Divider(height: 26),
              Text(context.tr('What to do'), style: t.textTheme.labelMedium?.copyWith(color: s.onSurfaceVariant)),
              const SizedBox(height: 4),
              SelectableText(desc, textDirection: textDirectionOf(desc), textAlign: appStart(context), style: t.textTheme.bodyLarge),
            ],
            if (attachmentsOf(hw['attachments']).isNotEmpty) ...[
              const SizedBox(height: 10),
              AttachmentChips(attachments: attachmentsOf(hw['attachments'])),
            ],
          ]),
        ),
        if (submitted) ...[
          SectionTitle(context.tr('Your submission')),
          AppCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                StatusChip(context.tr(graded ? 'Marked' : 'Handed in'), tone: Tone.good, icon: Icons.check_rounded),
                if (jBool(_sub, ['isLate']) || status == 'LATE') ...[
                  const SizedBox(width: 6),
                  StatusChip(context.tr('Handed in late'), tone: Tone.warn),
                ],
                const Spacer(),
                Text(fmtDateTime(jDate(_sub, ['submittedAt']), context.lang), style: t.textTheme.bodySmall),
              ]),
              if (jStr(_sub, ['submissionText']).isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(jStr(_sub, ['submissionText']), textDirection: textDirectionOf(jStr(_sub, ['submissionText'])), textAlign: appStart(context)),
              ],
              AttachmentChips(attachments: attachmentsOf(_sub['attachments'])),
              if (graded) ...[
                const Divider(height: 24),
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (jNum(_sub, ['marks']) != null && maxMarks != null && maxMarks > 0)
                    ProgressRing(
                      percent: jNum(_sub, ['marks'])! / maxMarks * 100,
                      size: 64,
                      label: '${jStr(_sub, ['marks'])}/$maxMarks',
                    )
                  else
                    _MarksPill(marks: jNum(_sub, ['marks']) ?? 0, max: maxMarks),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(context.tr('Marks'), style: t.textTheme.titleSmall),
                      if (jStr(_sub, ['feedback']).isNotEmpty) ...[
                        const SizedBox(height: 2),
                        Text(context.tr('Teacher feedback'), style: t.textTheme.bodySmall),
                        Text(jStr(_sub, ['feedback']), textDirection: textDirectionOf(jStr(_sub, ['feedback'])), textAlign: appStart(context)),
                      ],
                    ]),
                  ),
                ]),
              ],
            ]),
          ),
        ],
        if (canAnswer) ...[
          SectionTitle(context.tr(submitted ? 'Submit again' : 'Your answer')),
          TypedDirection(controller: _answer, builder: (context, typed) => TextField(textDirection: typed, 
            key: const Key('hw-answer'),
            controller: _answer,
            minLines: 3,
            maxLines: 8,
            textCapitalization: TextCapitalization.sentences,
            decoration: InputDecoration(hintText: context.tr('Write your answer here')),
          )),
          const SizedBox(height: 10),
          AttachmentPicker(attachments: _files, onChanged: (f) => setState(() => _files = f)),
        ],
        if (!widget.canSubmit && !submitted)
          Padding(
            padding: const EdgeInsets.only(top: 16),
            child: AppCard(
              color: Tone.warn.soft(s),
              child: Row(children: [
                Icon(Icons.info_outline_rounded, color: Tone.warn.color(s)),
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
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _give() async {
    await push<bool>(context, const CreateHomeworkScreen());
    _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Homework'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('hw-give'),
        onPressed: _give,
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('Give homework')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.homework,
        query: const {'limit': 100},
        builder: (context, d, reload) {
          final rows = d.list(const ['homework', 'homeworks']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 40),
              FriendlyEmpty(
                area: Area.sky,
                title: context.tr('You have not given any homework yet'),
                message: context.tr('Give the first one: choose the class, write what to do, send.'),
                actionLabel: context.tr('Give homework'),
                onAction: _give,
              ),
            ]);
          }
          // The server also sends what other teachers gave to this teacher's classes. Those are not
          // hers to check: they get a group of their own, with the teacher's name, and do not open.
          final me = ProviderScope.containerOf(context, listen: false).read(authProvider).user?.id ?? '';
          bool mine(Json r) => me.isEmpty || jStr(r, ['teacherId', 'teacher.id']).isEmpty || jStr(r, ['teacherId', 'teacher.id']) == me;
          final others = rows.where((r) => !mine(r)).toList();
          final open = rows.where((r) => mine(r) && !jBool(r, ['isOverdue'])).toList()
            ..sort((a, b) => (jDate(a, ['dueDate']) ?? DateTime(2100)).compareTo(jDate(b, ['dueDate']) ?? DateTime(2100)));
          final past = rows.where((r) => mine(r) && jBool(r, ['isOverdue'])).toList();
          Widget card(Json hw) => Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: HomeworkCard(
                  homework: hw,
                  teacher: true,
                  onTap: () async {
                    await push(context, SubmissionsScreen(homeworkId: jId(hw), title: jStr(hw, ['title'])));
                    reload();
                  },
                ),
              );
          return ListView(padding: underFab(context, const EdgeInsets.fromLTRB(16, 0, 16, 0)), children: [
            if (open.isNotEmpty) ...[
              GroupTitle(context.tr('Running now'), count: open.length, tone: Tone.info, icon: Icons.edit_note_rounded),
              ...open.map(card),
            ],
            if (past.isNotEmpty) ...[
              GroupTitle(context.tr('Deadline passed'), count: past.length, icon: Icons.event_available_rounded),
              ...past.map(card),
            ],
            if (open.isEmpty && past.isEmpty)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 16),
                child: Text(context.tr('You have not given any homework yet'), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyMedium),
              ),
            if (others.isNotEmpty) ...[
              GroupTitle(context.tr('Given by other teachers'), key: const Key('hw-by-others'), count: others.length, icon: Icons.groups_rounded),
              for (final hw in others)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                    HomeworkCard(homework: hw, teacher: true),
                    if (jName(hw['teacher']).isNotEmpty)
                      Padding(
                        padding: const EdgeInsetsDirectional.only(start: 14, top: 4),
                        child: Text(context.tr('Teacher: {name}', {'name': jName(hw['teacher'])}), style: Theme.of(context).textTheme.bodySmall),
                      ),
                  ]),
                ),
            ],
            if (d.totalPages > 1)
              Padding(
                padding: const EdgeInsets.only(top: 6),
                child: Text(context.tr('Showing the latest {n}', {'n': rows.length}), textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
              ),
          ]);
        },
      ),
    );
  }
}

/// Deadline shortcuts of the homework form (days from today).
const homeworkDeadlineChoices = [(1, 'Tomorrow'), (3, 'In 3 days'), (7, 'In 1 week')];

/// Give homework: class and subject are preselected, the deadline is one tap,
/// marks and files wait under "More options".
///
/// Without [classSection] the teacher's classes are offered as chips.
class CreateHomeworkScreen extends ConsumerStatefulWidget {
  const CreateHomeworkScreen({super.key, this.classSection});
  final ClassSection? classSection;
  @override
  ConsumerState<CreateHomeworkScreen> createState() => _CreateHomeworkScreenState();
}

class _CreateHomeworkScreenState extends ConsumerState<CreateHomeworkScreen> {
  final _form = GlobalKey<FormState>();
  final _title = TextEditingController();
  final _desc = TextEditingController();
  final _marks = TextEditingController(text: '10');
  List<ClassSection>? _classes;
  ClassSection? _cs;
  final _sent = <String>{};
  Object? _error;
  String? _subjectId;
  DateTime _due = DateUtils.dateOnly(DateTime.now()).add(const Duration(days: 1));
  List<Json> _files = [];
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    final cs = widget.classSection;
    if (cs != null) {
      _classes = [cs];
      _select(cs);
    } else {
      _load();
    }
  }

  @override
  void dispose() {
    _title.dispose();
    _desc.dispose();
    _marks.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.teacherClasses);
      final classes = ClassSection.parseList(d.list(const ['classes']));
      if (!mounted) return;
      setState(() {
        // The teacher's own class comes first and is chosen.
        _classes = [...classes.where((c) => c.isClassTeacher), ...classes.where((c) => !c.isClassTeacher)];
        if (classes.isNotEmpty) _select(_classes!.first);
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// Chooses the class and keeps the subject when the teacher also teaches it there.
  void _select(ClassSection cs) {
    _cs = cs;
    if (!cs.subjects.any((s) => s.id == _subjectId)) _subjectId = cs.subjects.isEmpty ? null : cs.subjects.first.id;
  }

  int get _dueDays => _due.difference(DateUtils.dateOnly(DateTime.now())).inDays;
  bool get _customDue => !homeworkDeadlineChoices.any((c) => c.$1 == _dueDays);

  Future<void> _pickDate() async {
    final now = DateTime.now();
    final d = await showDatePicker(context: context, initialDate: _due, firstDate: DateUtils.dateOnly(now), lastDate: now.add(const Duration(days: 365)));
    if (d != null) setState(() => _due = d);
  }

  Future<void> _save() async {
    final cs = _cs;
    if (cs == null) return;
    if (_subjectId == null) {
      showToast(context, context.tr('Choose the subject'), error: true);
      return;
    }
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    final ok = await guard(
      context,
      () => ref.read(actionsProvider).createHomework(
            classId: cs.classId,
            sectionId: cs.sectionId,
            subjectId: _subjectId ?? '',
            title: _title.text,
            description: _desc.text,
            dueDay: _due,
            maxMarks: int.tryParse(_marks.text.trim()),
            attachments: _files,
          ),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    _sent.add(cs.key);
    final others = (_classes ?? const <ClassSection>[]).where((c) => !_sent.contains(c.key)).toList();
    final subject = cs.subjects.where((s) => s.id == _subjectId).map((s) => s.name).join();
    final again = await showSuccessSheet(
      context,
      title: context.tr('Homework sent to the class'),
      message: [context.cls(cs.label), context.subj(subject), _dueLine()].where((e) => e.isNotEmpty).dots(context.isUrdu),
      nextLabel: others.isEmpty ? null : context.tr('Give it to another class too'),
      nextIcon: Icons.copy_all_rounded,
      area: Area.sky,
    );
    if (!mounted) return;
    if (again && others.isNotEmpty) {
      setState(() => _select(others.first));
    } else {
      Navigator.of(context).pop(true);
    }
  }

  String _dueLine() => '${context.tr('Deadline')}: ${fmtDate(_due, context.lang)}';

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final classes = _classes;
    final cs = _cs;
    return Scaffold(
      appBar: AreaAppBar(title: Text(widget.classSection == null ? context.tr('Give homework') : '${context.tr('Give homework')} · ${context.cls(cs?.label ?? '')}')),
      bottomNavigationBar: cs == null
          ? null
          : Padding(
              padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
              child: StickyActionBar(
                child: BusyButton(key: const Key('hw-send'), label: context.tr('Send homework'), icon: Icons.send_rounded, busy: _busy, onPressed: _save),
              ),
            ),
      body: classes == null
          ? (_error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList(rows: 4))
          : cs == null
              ? FriendlyEmpty(area: Area.sky, message: context.tr('No class has been assigned to you yet. Please ask the school office.'))
              : Form(
                  key: _form,
                  child: ListView(padding: const EdgeInsets.fromLTRB(0, 12, 0, 24), children: [
                    if (classes.length > 1) ...[
                      Padding(padding: const EdgeInsets.symmetric(horizontal: 16), child: FieldLabel(context.tr('Class'))),
                      PickChipRow(children: [
                        for (final c in classes)
                          PickChip(
                            key: Key('hw-class-${c.key}'),
                            label: context.cls(c.label),
                            area: Area.sky,
                            done: _sent.contains(c.key),
                            selected: c.key == cs.key,
                            onTap: () => setState(() => _select(c)),
                          ),
                      ]),
                      const SizedBox(height: 16),
                    ],
                    Padding(
                      padding: const EdgeInsets.symmetric(horizontal: 16),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        if (cs.subjects.length > 1) ...[
                          FieldLabel(context.tr('Subject')),
                          Wrap(spacing: 8, runSpacing: 8, children: [
                            for (final s in cs.subjects)
                              PickChip(
                                key: Key('hw-subject-${s.id}'),
                                label: context.subj(s.name),
                                icon: subjectIcon(s.name),
                                area: subjectArea(s.name),
                                selected: s.id == _subjectId,
                                onTap: () => setState(() => _subjectId = s.id),
                              ),
                          ]),
                          const SizedBox(height: 16),
                        ] else if (cs.subjects.length == 1) ...[
                          Row(children: [
                            SubjectIcon(cs.subjects.first.name, size: 36),
                            const SizedBox(width: 10),
                            Expanded(child: Text('${context.subj(cs.subjects.first.name)} · ${context.cls(cs.label)}', style: t.textTheme.titleSmall)),
                          ]),
                          const SizedBox(height: 16),
                        ] else ...[
                          Text(context.tr('No subject is assigned to you in this class. Please ask the school office.'),
                              style: t.textTheme.bodyMedium?.copyWith(color: Tone.bad.color(t.colorScheme))),
                          const SizedBox(height: 16),
                        ],
                        TypedDirection(controller: _title, builder: (context, typed) => TextFormField(textDirection: typed, 
                          key: const Key('hw-title'),
                          controller: _title,
                          textCapitalization: TextCapitalization.sentences,
                          textInputAction: TextInputAction.next,
                          decoration: InputDecoration(labelText: context.tr('Title'), hintText: context.tr('e.g. Exercise 4.2, questions 1 to 10')),
                          validator: (v) => (v ?? '').trim().length < 2 ? context.tr('Required') : null,
                        )),
                        const SizedBox(height: 14),
                        TypedDirection(controller: _desc, builder: (context, typed) => TextFormField(textDirection: typed, 
                          key: const Key('hw-desc'),
                          controller: _desc,
                          minLines: 3,
                          maxLines: 8,
                          textCapitalization: TextCapitalization.sentences,
                          decoration: InputDecoration(labelText: context.tr('What should students do?')),
                          validator: (v) => (v ?? '').trim().isEmpty ? context.tr('Required') : null,
                        )),
                        const SizedBox(height: 18),
                        FieldLabel(context.tr('Deadline'),
                            trailing: Text(fmtDate(_due, context.lang), key: const Key('hw-due'), style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.primary))),
                        Wrap(spacing: 8, runSpacing: 8, children: [
                          for (final (days, label) in homeworkDeadlineChoices)
                            PickChip(
                              key: Key('hw-due-$days'),
                              label: context.tr(label),
                              area: Area.sky,
                              selected: _dueDays == days,
                              onTap: () => setState(() => _due = DateUtils.dateOnly(DateTime.now()).add(Duration(days: days))),
                            ),
                          PickChip(
                            key: const Key('hw-due-other'),
                            label: context.tr('Other date'),
                            icon: Icons.calendar_today_rounded,
                            area: Area.sky,
                            selected: _customDue,
                            onTap: _pickDate,
                          ),
                        ]),
                        const SizedBox(height: 10),
                        MoreOptions(
                          label: context.tr('More options: marks and files'),
                          children: [
                            TextFormField(
                              key: const Key('hw-marks'),
                              controller: _marks,
                              keyboardType: TextInputType.number,
                              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
                              decoration: InputDecoration(
                                  labelText: context.tr('Total marks'), helperText: context.tr('Leave empty if this homework has no marks')),
                              validator: (v) {
                                final x = (v ?? '').trim();
                                if (x.isEmpty) return null;
                                final n = int.tryParse(x);
                                return n == null || n <= 0 || n > 1000 ? context.tr('Enter a number') : null;
                              },
                            ),
                            const SizedBox(height: 14),
                            FieldLabel(context.tr('Attach files (optional)')),
                            AttachmentPicker(attachments: _files, onChanged: (f) => setState(() => _files = f)),
                          ],
                        ),
                      ]),
                    ),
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

/// The next row after [from] that was handed in and has no marks yet (wraps around), or null.
int? nextToGrade(List<Json> rows, int from, {Set<int> done = const {}}) {
  for (var k = 1; k < rows.length; k++) {
    final i = (from + k) % rows.length;
    final sub = asJson(rows[i]['submission']);
    if (done.contains(i) || jAny(sub, ['submittedAt']) == null) continue;
    if (jStr(sub, ['status']) != 'GRADED') return i;
  }
  return null;
}

class _SubmissionsScreenState extends ConsumerState<SubmissionsScreen> {
  final _view = GlobalKey<ResourceViewState>();

  /// Grades [rows[index]], then (on "Save and next") the next ungraded one.
  Future<void> _grade(List<Json> rows, int index, num? maxMarks) async {
    final done = <int>{};
    int? i = index;
    while (i != null && mounted) {
      final next = nextToGrade(rows, i, done: {...done, i});
      final r = await showModalBottomSheet<String>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (c) => _GradeSheet(row: rows[i!], maxMarks: maxMarks, hasNext: next != null),
      );
      if (r == null) break;
      done.add(i);
      Haptics.saved();
      i = r == 'next' ? next : null;
    }
    if (done.isNotEmpty && mounted) {
      showToast(context, context.tr('Marks saved'));
      _view.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(widget.title)),
      body: ResourceView(
        key: _view,
        path: ApiConstants.homeworkSubmissions(widget.homeworkId),
        builder: (context, d, _) {
          final rows = jList(d.data, const ['submissions']);
          final summary = asJson(jAt(d.data, 'summary'));
          final hw = asJson(jAt(d.data, 'homework'));
          final maxMarks = jNum(hw, ['maxMarks']);
          final t = Theme.of(context);
          final s = t.colorScheme;
          final submitted = jInt(summary, ['submitted']), missing = jInt(summary, ['missing']), late = jInt(summary, ['late']);
          final graded = jInt(summary, ['graded'], rows.where((r) => jStr(r, ['submission.status']) == 'GRADED').length);
          final toCheck = (submitted - graded).clamp(0, 1 << 30);
          final total = jInt(summary, ['students'], rows.length);
          final firstOpen = rows.isEmpty ? null : nextToGrade(rows, rows.length - 1);
          return ListView(padding: kPagePadding, children: [
            AppCard(
              padding: const EdgeInsets.all(16),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  SubjectIcon(jStr(hw, ['subject.name']), size: 40),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text([context.subj(jStr(hw, ['subject.name'])), context.cls(classLabelOf(hw))].where((e) => e.isNotEmpty).dots(context.isUrdu), style: t.textTheme.titleSmall),
                      Text(_dueText(context, jDate(hw, ['dueDate'])), style: t.textTheme.bodySmall),
                    ]),
                  ),
                ]),
                const SizedBox(height: 14),
                if (total > 0)
                  ClipRRect(
                    borderRadius: BorderRadius.circular(8),
                    child: SizedBox(
                      height: 10,
                      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        if (graded > 0) Expanded(flex: graded, child: const ColoredBox(color: AppTheme.success)),
                        if (toCheck > 0) Expanded(flex: toCheck, child: ColoredBox(color: context.area(Area.sky).solid)),
                        if (total - submitted > 0) Expanded(flex: total - submitted, child: ColoredBox(color: s.surfaceContainerHighest)),
                      ]),
                    ),
                  ),
                const SizedBox(height: 12),
                Row(children: [
                  _Num(value: toCheck, label: context.tr('To check'), color: context.area(Area.sky).text),
                  _Num(value: graded, label: context.tr('Marked'), color: Tone.good.color(s)),
                  _Num(value: missing, label: context.tr('Missing'), color: missing > 0 ? Tone.bad.color(s) : s.onSurfaceVariant),
                  _Num(value: late, label: context.tr('Late'), color: late > 0 ? Tone.warn.color(s) : s.onSurfaceVariant),
                ]),
                if (firstOpen != null && !d.fromCache) ...[
                  const SizedBox(height: 14),
                  FilledButton.icon(
                    key: const Key('grade-start'),
                    onPressed: () => _grade(rows, firstOpen, maxMarks),
                    icon: const Icon(Icons.grading_rounded, size: 20),
                    label: Text(context.tr('Start checking')),
                  ),
                ],
              ]),
            ),
            const SizedBox(height: 14),
            if (rows.isEmpty) FriendlyEmpty(area: Area.sky, compact: true, message: context.tr('There are no students in this class yet')),
            if (rows.isNotEmpty)
              RowGroup(indent: 62, children: [
                for (var i = 0; i < rows.length; i++)
                  Builder(builder: (context) {
                    final r = rows[i];
                    final sub = asJson(r['submission']);
                    final has = jAny(sub, ['submittedAt']) != null;
                    final isGraded = jStr(sub, ['status']) == 'GRADED';
                    return PersonRow(
                      name: jStr(r, ['name']),
                      subtitle: [
                        context.tr('Roll no. {n}', {'n': jStr(r, ['rollNumber'])}),
                        if (jBool(sub, ['isLate'])) context.tr('Handed in late'),
                      ].dots(context.isUrdu),
                      avatar: Avatar(name: jStr(r, ['name']), url: jStr(r, ['avatar']), radius: 18),
                      onTap: has && !d.fromCache ? () => _grade(rows, i, maxMarks) : null,
                      trailing: isGraded
                          ? _MarksPill(marks: jNum(sub, ['marks']) ?? 0, max: maxMarks)
                          : has
                              ? StatusChip(context.tr('Check'), tone: Tone.info, icon: Icons.edit_rounded)
                              : StatusChip(context.tr('Missing'), tone: Tone.bad),
                    );
                  }),
              ]),
          ]);
        },
      ),
    );
  }
}

class _Num extends StatelessWidget {
  const _Num({required this.value, required this.label, required this.color});
  final int value;
  final String label;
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
              style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 22, height: 1.15, fontWeight: FontWeight.w600, color: color)),
          Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall?.copyWith(fontWeight: FontWeight.w500, color: t.colorScheme.onSurfaceVariant)),
        ]),
      ),
    );
  }
}

/// Quick marks for a homework out of [max]: every number up to 10, else six round steps.
List<int> quickMarks(num? max) {
  if (max == null || max <= 0) return const [];
  final m = max.toInt();
  if (m <= 10) return [for (var i = m; i >= 0; i--) i];
  return {for (final f in const [1.0, 0.9, 0.8, 0.7, 0.6, 0.5]) (m * f).round()}.toList();
}

const _feedbackPhrases = ['Well done!', 'Good effort', 'Neat work', 'Please check your work again', 'Please complete it'];

/// Read one student's work, give marks with one tap, go on to the next student.
/// Pops 'saved' or 'next'.
class _GradeSheet extends ConsumerStatefulWidget {
  const _GradeSheet({required this.row, required this.maxMarks, required this.hasNext});
  final Json row;
  final num? maxMarks;
  final bool hasNext;
  @override
  ConsumerState<_GradeSheet> createState() => _GradeSheetState();
}

class _GradeSheetState extends ConsumerState<_GradeSheet> {
  late final Json _sub = asJson(widget.row['submission']);
  late final _marks = TextEditingController(text: jStr(_sub, ['marks']));
  late final _feedback = TextEditingController(text: jStr(_sub, ['feedback']));
  String? _busy;

  @override
  void dispose() {
    _marks.dispose();
    _feedback.dispose();
    super.dispose();
  }

  Future<void> _save(String result) async {
    final max = widget.maxMarks;
    final m = int.tryParse(_marks.text.trim());
    if (_marks.text.trim().isNotEmpty && (m == null || m < 0 || (max != null && m > max))) {
      showToast(context, context.tr('Enter valid marks'), error: true);
      return;
    }
    setState(() => _busy = result);
    final ok = await guard(context, () => ref.read(actionsProvider).gradeSubmission(jId(_sub), marks: m, feedback: _feedback.text));
    if (!mounted) return;
    setState(() => _busy = null);
    if (ok) Navigator.pop(context, result);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final max = widget.maxMarks;
    final text = jStr(_sub, ['submissionText']);
    final name = jStr(widget.row, ['name']);
    final current = int.tryParse(_marks.text.trim());
    return Padding(
      padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(context).bottom + 16),
      child: SafeArea(
        top: false,
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Avatar(name: name, url: jStr(widget.row, ['avatar']), radius: 20),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: t.textTheme.titleMedium),
                  Text(
                      [
                        fmtDateTime(jDate(_sub, ['submittedAt']), context.lang),
                        if (jBool(_sub, ['isLate'])) context.tr('Handed in late'),
                      ].dots(context.isUrdu),
                      style: t.textTheme.bodySmall),
                ]),
              ),
            ]),
            const SizedBox(height: 12),
            if (text.isNotEmpty)
              Container(
                constraints: const BoxConstraints(maxHeight: 160),
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(color: s.surfaceContainerHighest.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(14)),
                child: SingleChildScrollView(child: SelectableText(text, textDirection: textDirectionOf(text), textAlign: appStart(context))),
              ),
            AttachmentChips(attachments: attachmentsOf(_sub['attachments'])),
            const SizedBox(height: 14),
            FieldLabel(max == null ? context.tr('Marks') : context.tr('Marks (out of {n})', {'n': max})),
            if (quickMarks(max).isNotEmpty) ...[
              Wrap(spacing: 6, runSpacing: 6, children: [
                for (final m in quickMarks(max))
                  _MarkDot(
                    key: Key('grade-quick-$m'),
                    value: m,
                    selected: current == m,
                    onTap: () => setState(() => _marks.text = '$m'),
                  ),
              ]),
              const SizedBox(height: 10),
            ],
            TextField(
              key: const Key('grade-marks'),
              controller: _marks,
              keyboardType: TextInputType.number,
              textInputAction: TextInputAction.next,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
              onChanged: (_) => setState(() {}),
              decoration: InputDecoration(labelText: max == null ? context.tr('Marks') : context.tr('Marks (out of {n})', {'n': max})),
            ),
            const SizedBox(height: 12),
            TypedDirection(controller: _feedback, builder: (context, typed) => TextField(textDirection: typed, 
              key: const Key('grade-feedback'),
              controller: _feedback,
              minLines: 1,
              maxLines: 4,
              textCapitalization: TextCapitalization.sentences,
              decoration: InputDecoration(labelText: context.tr('Feedback for the student')),
            )),
            const SizedBox(height: 8),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(children: [
                for (final p in _feedbackPhrases)
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 6),
                    child: ActionChip(
                      label: Text(context.tr(p)),
                      onPressed: () => setState(() => _feedback.text = context.tr(p)),
                    ),
                  ),
              ]),
            ),
            const SizedBox(height: 16),
            if (widget.hasNext) ...[
              BusyButton(
                key: const Key('grade-save-next'),
                label: context.tr('Save and next student'),
                icon: Icons.arrow_forward_rounded,
                busy: _busy == 'next',
                onPressed: _busy != null ? null : () => _save('next'),
              ),
              const SizedBox(height: 4),
              TextButton(
                key: const Key('grade-save'),
                onPressed: _busy != null ? null : () => _save('saved'),
                child: Text(context.tr('Save marks')),
              ),
            ] else
              BusyButton(
                key: const Key('grade-save'),
                label: context.tr('Save marks'),
                icon: Icons.check_rounded,
                busy: _busy == 'saved',
                onPressed: _busy != null ? null : () => _save('saved'),
              ),
          ]),
        ),
      ),
    );
  }
}

class _MarkDot extends StatelessWidget {
  const _MarkDot({super.key, required this.value, required this.selected, required this.onTap});
  final int value;
  final bool selected;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Semantics(
      button: true,
      selected: selected,
      label: '$value',
      excludeSemantics: true,
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: () {
          Haptics.tick();
          onTap();
        },
        child: AnimatedContainer(
          duration: Motion.fast,
          width: 44,
          height: 44,
          alignment: Alignment.center,
          decoration: BoxDecoration(
            color: selected ? s.primary : AppTheme.cardColor(s),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: selected ? s.primary : s.outlineVariant),
          ),
          child: Text('$value',
              textDirection: TextDirection.ltr,
              style: TextStyle(
                  fontFamily: AppTheme.headingFont, fontSize: 16, height: 1.1, fontWeight: FontWeight.w600, color: selected ? s.onPrimary : s.onSurface)),
        ),
      ),
    );
  }
}
