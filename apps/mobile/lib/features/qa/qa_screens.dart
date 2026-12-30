import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../ai/ai_models.dart';
import '../ai/ai_widgets.dart';
import '../attendance/class_life.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// A speech bubble: the asker's on the start side, the answer on the end side.
class _Bubble extends StatelessWidget {
  const _Bubble({required this.text, required this.mine, required this.area, this.label, this.footer});
  final String text;

  /// false = start side (question), true = end side (answer).
  final bool mine;
  final Area area;
  final String? label;
  final Widget? footer;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(area);
    const r = Radius.circular(18), tail = Radius.circular(5);
    return Align(
      alignment: mine ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
      child: FractionallySizedBox(
        widthFactor: 0.9,
        alignment: mine ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
        child: Align(
          alignment: mine ? AlignmentDirectional.centerEnd : AlignmentDirectional.centerStart,
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 9),
            decoration: BoxDecoration(
              color: tone.soft,
              borderRadius: BorderRadiusDirectional.only(
                topStart: r,
                topEnd: r,
                bottomStart: mine ? r : tail,
                bottomEnd: mine ? tail : r,
              ),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              if (label != null) Text(label!, style: t.textTheme.labelSmall?.copyWith(color: tone.text)),
              Text(text, textDirection: textDirectionOf(text), textAlign: appStart(context), style: t.textTheme.bodyLarge),
              if (footer != null) ...[const SizedBox(height: 6), footer!],
            ]),
          ),
        ),
      ),
    );
  }
}

/// One question with its answer, shown as a small conversation (used in every Q&A list).
class QuestionCard extends StatelessWidget {
  const QuestionCard({super.key, required this.q, this.onTap, this.showStudent = false, this.studentAi = false});
  final Json q;
  final VoidCallback? onTap;
  final bool showStudent;

  /// The asking student's own list: offer "Check & explain with AI" on answered questions.
  final bool studentAi;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final answer = jStr(q, ['answer']);
    final student = jName(q['student']);
    final teacher = jName(q['teacher']);
    final subject = jStr(q, ['subject.name']);
    final who = showStudent ? student : teacher;
    final text = jStr(q, ['content', 'question', 'title']);
    final open = answer.isEmpty;
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.fromLTRB(12, 12, 12, 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          if (showStudent) Avatar(name: student, url: jStr(q, ['student.avatar']), radius: 16) else SubjectIcon(subject, size: 32),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
              Text(who.isEmpty ? context.subj(subject) : who, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
              Text([if (who.isNotEmpty) context.subj(subject), fmtAgo(jDate(q, ['createdAt']), context.lang)].where((e) => e.isNotEmpty).dots(context.isUrdu),
                  maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 6),
          StatusChip(context.tr(open ? 'Waiting' : 'Answered'),
              tone: open ? Tone.warn : Tone.good, icon: open ? Icons.schedule_rounded : Icons.check_rounded),
        ]),
        const SizedBox(height: 10),
        _Bubble(text: text, mine: false, area: Area.coral, label: showStudent ? null : context.tr('Question')),
        if (!open) ...[
          const SizedBox(height: 6),
          _Bubble(
            text: answer,
            mine: true,
            area: Area.leaf,
            label: showStudent ? context.tr('Your answer') : context.tr("Teacher's answer"),
            footer: isAiAssisted(q) ? const AiAssistedBadge() : null,
          ),
        ] else if (onTap != null) ...[
          const SizedBox(height: 8),
          Align(
            alignment: AlignmentDirectional.centerEnd,
            child: Container(
              padding: const EdgeInsetsDirectional.fromSTEB(14, 7, 8, 7),
              decoration: BoxDecoration(color: s.primary, borderRadius: BorderRadius.circular(999)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Text(context.tr('Write an answer'), style: t.textTheme.labelMedium?.copyWith(color: s.onPrimary)),
                const SizedBox(width: 2),
                Chevron(color: s.onPrimary, size: 18),
              ]),
            ),
          ),
        ],
        if (jBool(q, ['isSharedWithClass'])) ...[
          const SizedBox(height: 8),
          StatusChip(context.tr('Shared with class'), tone: Tone.info, icon: Icons.groups_rounded),
        ],
        if (!open && studentAi && jId(q).isNotEmpty) ...[
          const SizedBox(height: 8),
          StudentAiCheck(questionId: jId(q)),
        ],
      ]),
    );
  }
}

/// Student: my questions + answers the teacher shared with the whole class.
class StudentQaScreen extends StatefulWidget {
  const StudentQaScreen({super.key});
  @override
  State<StudentQaScreen> createState() => _StudentQaScreenState();
}

class _StudentQaScreenState extends State<StudentQaScreen> {
  final _mine = GlobalKey<PagedListState>();

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Ask teacher')),
          bottom: TabBar(tabs: [Tab(text: context.tr('My questions')), Tab(text: context.tr('Class Q&A'))]),
        ),
        floatingActionButton: FloatingActionButton.extended(
          key: const Key('qa-ask'),
          onPressed: () async {
            final ok = await push<bool>(context, const AskQuestionScreen());
            if (ok == true) _mine.currentState?.reload();
          },
          icon: const Icon(Icons.edit_outlined),
          label: Text(context.tr('Ask a question')),
        ),
        body: TabBarView(children: [
          PagedList(
            key: _mine,
            path: ApiConstants.qaQuestions,
            hints: const ['questions'],
            padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
            emptyMessage: context.tr('Ask your teacher anything, any time'),
            emptyIcon: Icons.question_answer_outlined,
            itemBuilder: (context, q, _) => QuestionCard(q: q, studentAi: true),
          ),
          const ClassFeedList(),
        ]),
      ),
    );
  }
}

/// Questions a teacher chose to share with the class.
class ClassFeedList extends StatelessWidget {
  const ClassFeedList({super.key, this.studentId, this.classId, this.sectionId});
  final String? studentId;
  final String? classId;
  final String? sectionId;
  @override
  Widget build(BuildContext context) => PagedList(
        path: ApiConstants.qaClassFeed,
        query: {'studentId': studentId, 'classId': classId, 'sectionId': sectionId},
        hints: const ['questions'],
        padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
        emptyMessage: context.tr('No shared questions yet'),
        emptyIcon: Icons.groups_outlined,
        itemBuilder: (context, q, _) => QuestionCard(q: q),
      );
}

/// Parent, read-only: the child's own questions to teachers (with the answers) and the class Q&A.
class ChildClassQaScreen extends StatelessWidget {
  const ChildClassQaScreen({super.key, required this.studentId});
  final String studentId;
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Class Q&A')),
            bottom: TabBar(tabs: [Tab(text: context.tr("Child's questions")), Tab(text: context.tr('Class Q&A'))]),
          ),
          body: TabBarView(children: [
            PagedList(
              key: const Key('child-questions'),
              path: ApiConstants.qaQuestions,
              query: {'studentId': studentId},
              hints: const ['questions'],
              padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
              emptyMessage: context.tr('No questions asked yet'),
              emptyIcon: Icons.question_answer_outlined,
              itemBuilder: (context, q, _) => QuestionCard(q: q),
            ),
            ClassFeedList(studentId: studentId),
          ]),
        ),
      );
}

class AskQuestionScreen extends ConsumerStatefulWidget {
  const AskQuestionScreen({super.key});
  @override
  ConsumerState<AskQuestionScreen> createState() => _AskQuestionScreenState();
}

class _AskQuestionScreenState extends ConsumerState<AskQuestionScreen> {
  final _text = TextEditingController();
  List<Json>? _teachers;
  Object? _error;
  String? _teacherId;
  String? _subjectId;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.qaTeachers);
      if (!mounted) return;
      setState(() {
        _teachers = d.list(const ['teachers']);
        _error = null;
        if (_teachers!.length == 1) {
          _teacherId = jId(_teachers!.first);
          final subs = _subjects;
          _subjectId = subs.length == 1 ? jId(subs.first) : null;
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  List<Json> get _subjects {
    final t = _teachers?.where((t) => jId(t) == _teacherId);
    return t == null || t.isEmpty ? const [] : jList(t.first['subjects']);
  }

  Future<void> _send() async {
    if (_teacherId == null) {
      showToast(context, context.tr('Choose a teacher'), error: true);
      return;
    }
    if (_text.text.trim().length < 3) {
      showToast(context, context.tr('Please write your question'), error: true);
      return;
    }
    setState(() => _busy = true);
    var queued = false;
    final ok = await guard(context, () async {
      final sent = await ref
          .read(actionsProvider)
          .askQuestion(teacherId: _teacherId!, subjectId: _subjectId, content: _text.text);
      queued = !sent;
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    await showSuccessSheet(
      context,
      title: context.tr(queued ? 'Question saved' : 'Question sent to your teacher'),
      message: context.tr(queued
          ? 'You are offline. Your question will be sent automatically.'
          : 'You will get a notification when the teacher answers.'),
      area: Area.coral,
    );
    if (mounted) Navigator.of(context).pop(true);
  }

  void _pickTeacher(String id) => setState(() {
        _teacherId = id;
        final subs = _subjects;
        _subjectId = subs.length == 1 ? jId(subs.first) : null;
      });

  @override
  Widget build(BuildContext context) {
    final teachers = _teachers;
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Ask a question'))),
      bottomNavigationBar: teachers == null || teachers.isEmpty
          ? null
          : Padding(
              padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
              child: StickyActionBar(
                child: BusyButton(key: const Key('qa-send'), label: context.tr('Send question'), icon: Icons.send_rounded, busy: _busy, onPressed: _send),
              ),
            ),
      body: teachers == null
          ? (_error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList(rows: 3))
          : teachers.isEmpty
              ? FriendlyEmpty(area: Area.coral, message: context.tr('No teacher has been assigned to your class yet. Please ask the school office.'))
              : ListView(padding: kPagePadding, children: [
                  StepTitle(1, context.tr('Who do you want to ask?'), area: Area.coral),
                  RowGroup(key: const Key('qa-teacher'), indent: 66, children: [
                    for (final tch in teachers)
                      Builder(builder: (context) {
                        final subjects = jList(tch['subjects']).map((s) => jStr(s, ['name'])).where((e) => e.isNotEmpty).toList();
                        final selected = jId(tch) == _teacherId;
                        return Semantics(
                          selected: selected,
                          child: ListRow(
                            key: Key('qa-teacher-${jId(tch)}'),
                            leading: subjects.isEmpty ? Avatar(name: jName(tch), url: jStr(tch, ['avatar']), radius: 20) : SubjectIcon(subjects.first),
                            title: subjects.isEmpty ? jName(tch) : context.subj(subjects.join(', ')),
                            subtitle: subjects.isEmpty ? null : jName(tch),
                            onTap: () {
                              Haptics.tick();
                              _pickTeacher(jId(tch));
                            },
                            trailing: Icon(selected ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded,
                                color: selected ? t.colorScheme.primary : t.colorScheme.outline),
                          ),
                        );
                      }),
                  ]),
                  if (_subjects.length > 1) ...[
                    const SizedBox(height: 14),
                    FieldLabel('${context.tr('Subject')} (${context.tr('optional')})'),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      for (final sub in _subjects)
                        PickChip(
                          label: jStr(sub, ['name']),
                          area: subjectArea(jStr(sub, ['name'])),
                          selected: _subjectId == jId(sub),
                          onTap: () => setState(() => _subjectId = _subjectId == jId(sub) ? null : jId(sub)),
                        ),
                    ]),
                  ],
                  StepTitle(2, context.tr('Your question'), area: Area.coral),
                  TypedDirection(controller: _text, builder: (context, typed) => TextField(textDirection: typed, 
                    key: const Key('qa-text'),
                    controller: _text,
                    minLines: 4,
                    maxLines: 10,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: InputDecoration(hintText: context.tr('Write what you did not understand. Short is fine.')),
                  )),
                ]),
    );
  }
}

// ───────────────────────────── Teacher ─────────────────────────────

/// Teacher inbox: answer questions and choose whether the class may see them.
class TeacherQaScreen extends ConsumerStatefulWidget {
  const TeacherQaScreen({super.key});
  @override
  ConsumerState<TeacherQaScreen> createState() => _TeacherQaScreenState();
}

class _TeacherQaScreenState extends ConsumerState<TeacherQaScreen> {
  final _open = GlobalKey<PagedListState>();
  final _answered = GlobalKey<PagedListState>();

  void _reload() {
    _open.currentState?.reload();
    _answered.currentState?.reload();
  }

  Future<void> _answer(Json q) async {
    final ctrl = TextEditingController(text: jStr(q, ['answer']));
    var share = jBool(q, ['isSharedWithClass']);
    // True while the text came from the AI helper: sent as aiAssisted (a small badge for everyone).
    var aiUsed = isAiAssisted(q);
    final done = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (c) => StatefulBuilder(
        builder: (c, setS) => Padding(
          padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(c).bottom + 20),
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Row(children: [
                Avatar(name: jName(q['student']), url: jStr(q, ['student.avatar']), radius: 18),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(jName(q['student']), style: Theme.of(c).textTheme.titleSmall),
                    Text([c.subj(jStr(q, ['subject.name'])), fmtAgo(jDate(q, ['createdAt']), c.lang)].dots(c.isUrdu),
                        style: Theme.of(c).textTheme.bodySmall),
                  ]),
                ),
              ]),
              const SizedBox(height: 10),
              _Bubble(text: jStr(q, ['content', 'question']), mine: false, area: Area.coral),
              const SizedBox(height: 14),
              TypedDirection(controller: ctrl, builder: (context, typed) => TextField(textDirection: typed, 
                key: const Key('qa-answer'),
                controller: ctrl,
                minLines: 3,
                maxLines: 8,
                autofocus: true,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(labelText: c.tr('Your answer')),
              )),
              const SizedBox(height: 10),
              TeacherAiPanel(questionId: jId(q), controller: ctrl, onAiUsed: (v) => aiUsed = v),
              SwitchListTile(
                key: const Key('qa-share'),
                contentPadding: EdgeInsets.zero,
                title: Text(c.tr('Share with the whole class')),
                subtitle: Text(c.tr('Other students of this class will also see this question and answer')),
                value: share,
                onChanged: (v) => setS(() => share = v),
              ),
              const SizedBox(height: 8),
              FilledButton.icon(
                key: const Key('qa-answer-send'),
                icon: const Icon(Icons.send_rounded),
                label: Text(c.tr('Send answer')),
                onPressed: () async {
                  if (ctrl.text.trim().isEmpty) {
                    showToast(c, c.tr('Answer cannot be empty'), error: true);
                    return;
                  }
                  final ok = await guard(
                    c,
                    () => ref.read(actionsProvider).answerQuestion(jId(q), ctrl.text, shareWithClass: share, aiAssisted: aiUsed),
                  );
                  if (ok && c.mounted) Navigator.pop(c, true);
                },
              ),
            ]),
          ),
        ),
      ),
    );
    if (done == true && mounted) {
      Haptics.saved();
      showToast(context, context.tr('Answer sent'));
      _reload();
    }
  }

  Future<void> _toggleShare(Json q) async {
    final shared = jBool(q, ['isSharedWithClass']);
    final ok = await guard(
      context,
      () => ref.read(actionsProvider).shareQuestion(jId(q), !shared),
      success: context.tr(shared ? 'No longer shared with the class' : 'Shared with the class'),
    );
    if (ok) _reload();
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Student questions')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Waiting')), Tab(text: context.tr('Answered'))]),
        ),
        body: TabBarView(children: [
          PagedList(
            key: _open,
            path: ApiConstants.qaQuestions,
            query: const {'status': 'OPEN'},
            hints: const ['questions'],
            emptyMessage: context.tr('No questions are waiting. Well done!'),
            emptyIcon: Icons.task_alt_rounded,
            itemBuilder: (context, q, _) => QuestionCard(q: q, showStudent: true, onTap: () => _answer(q)),
          ),
          PagedList(
            key: _answered,
            path: ApiConstants.qaQuestions,
            query: const {'status': 'ANSWERED'},
            hints: const ['questions'],
            emptyMessage: context.tr('Nothing here yet'),
            itemBuilder: (context, q, _) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              QuestionCard(q: q, showStudent: true, onTap: () => _answer(q)),
              Align(
                alignment: AlignmentDirectional.centerEnd,
                child: TextButton.icon(
                  onPressed: () => _toggleShare(q),
                  icon: Icon(jBool(q, ['isSharedWithClass']) ? Icons.visibility_off_outlined : Icons.groups_outlined, size: 18),
                  label: Text(context.tr(jBool(q, ['isSharedWithClass']) ? 'Stop sharing' : 'Share with class')),
                ),
              ),
            ]),
          ),
        ]),
      ),
    );
  }
}
