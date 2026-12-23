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
import '../common/resource.dart';
import '../common/widgets.dart';

/// One question with its answer (used in every Q&A list).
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
    final answer = jStr(q, ['answer']);
    final who = showStudent ? jName(q['student']) : jName(q['teacher']);
    return AppCard(
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Text(
                [jStr(q, ['subject.name']), who].where((e) => e.isNotEmpty).join(' · '),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.primary)),
          ),
          if (jBool(q, ['isSharedWithClass'])) ...[
            StatusChip(context.tr('Shared with class'), tone: Tone.info),
            const SizedBox(width: 6),
          ],
          StatusChip(jStr(q, ['status'], answer.isEmpty ? 'OPEN' : 'ANSWERED')),
        ]),
        const SizedBox(height: 6),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.help_outline_rounded, size: 18, color: t.colorScheme.onSurfaceVariant),
          const SizedBox(width: 8),
          Expanded(child: Text(jStr(q, ['content', 'question', 'title']), textDirection: textDirectionOf(jStr(q, ['content', 'question', 'title'])), style: t.textTheme.bodyLarge)),
        ]),
        if (answer.isNotEmpty) ...[
          const SizedBox(height: 8),
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              color: AppTheme.success.withValues(alpha: 0.1),
              borderRadius: BorderRadius.circular(12),
            ),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              const Icon(Icons.check_circle_outline_rounded, size: 18, color: AppTheme.success),
              const SizedBox(width: 8),
              Expanded(child: Text(answer, textDirection: textDirectionOf(answer))),
            ]),
          ),
          if (isAiAssisted(q)) ...[
            const SizedBox(height: 6),
            const Align(alignment: AlignmentDirectional.centerStart, child: AiAssistedBadge()),
          ],
          if (studentAi && jId(q).isNotEmpty) ...[
            const SizedBox(height: 8),
            StudentAiCheck(questionId: jId(q)),
          ],
        ],
        const SizedBox(height: 4),
        Text(fmtAgo(jDate(q, ['createdAt']), context.lang), style: t.textTheme.labelSmall),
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
        appBar: AppBar(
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
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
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
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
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
          appBar: AppBar(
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
    showToast(
        context,
        queued
            ? context.tr('You are offline. Your question will be sent automatically.')
            : context.tr('Question sent to your teacher'));
    Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final teachers = _teachers;
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Ask a question'))),
      body: teachers == null
          ? (_error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList(rows: 3))
          : ListView(padding: kPagePadding, children: [
              AppDropdown<String>(
                key: const Key('qa-teacher'),
                value: _teacherId,
                isExpanded: true,
                decoration: InputDecoration(labelText: context.tr('Teacher')),
                items: [
                  for (final t in teachers)
                    DropdownMenuItem(
                      value: jId(t),
                      child: Text(
                        [jName(t), jList(t['subjects']).map((s) => jStr(s, ['name'])).join(', ')]
                            .where((e) => e.isNotEmpty)
                            .join(' — '),
                        overflow: TextOverflow.ellipsis,
                      ),
                    ),
                ],
                onChanged: (v) => setState(() {
                  _teacherId = v;
                  final subs = _subjects;
                  _subjectId = subs.length == 1 ? jId(subs.first) : null;
                }),
              ),
              if (_subjects.length > 1) ...[
                const SizedBox(height: 14),
                AppDropdown<String>(
                  value: _subjectId,
                  isExpanded: true,
                  decoration: InputDecoration(labelText: '${context.tr('Subject')} (${context.tr('optional')})'),
                  items: [for (final s in _subjects) DropdownMenuItem(value: jId(s), child: Text(jStr(s, ['name'])))],
                  onChanged: (v) => setState(() => _subjectId = v),
                ),
              ],
              const SizedBox(height: 14),
              TextField(
                key: const Key('qa-text'),
                controller: _text,
                minLines: 4,
                maxLines: 10,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(labelText: context.tr('Your question')),
              ),
              const SizedBox(height: 20),
              BusyButton(
                  key: const Key('qa-send'),
                  label: context.tr('Send question'),
                  icon: Icons.send_rounded,
                  busy: _busy,
                  onPressed: _send),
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
      builder: (c) => StatefulBuilder(
        builder: (c, setS) => Padding(
          padding: EdgeInsets.fromLTRB(20, 0, 20, MediaQuery.viewInsetsOf(c).bottom + 20),
          child: SingleChildScrollView(
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('${jName(q['student'])} · ${jStr(q, ['subject.name'])}', style: Theme.of(c).textTheme.labelLarge),
              const SizedBox(height: 6),
              Text(jStr(q, ['content', 'question']), textDirection: textDirectionOf(jStr(q, ['content', 'question'])), style: Theme.of(c).textTheme.titleMedium),
              const SizedBox(height: 14),
              TextField(
                key: const Key('qa-answer'),
                controller: ctrl,
                minLines: 3,
                maxLines: 8,
                autofocus: true,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(labelText: c.tr('Your answer')),
              ),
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
        appBar: AppBar(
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
