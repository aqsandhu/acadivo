import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../core/repo.dart';
import '../attendance/class_life.dart';
import '../common/attachments.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

const reportTypes = [
  Choice('PROGRESS', 'Progress report'),
  Choice('ATTENDANCE', 'Attendance report'),
  Choice('BEHAVIOR', 'Behaviour report'),
  Choice('COMPREHENSIVE', 'Complete report'),
];

String reportTypeLabel(String type) =>
    reportTypes.firstWhere((c) => c.value == type, orElse: () => const Choice('', 'Progress report')).label;

const _statusWords = {'PENDING': 'Waiting', 'COMPLETED': 'Ready', 'REJECTED': 'Declined'};

/// A report row with a download button once the PDF is ready.
class ReportCard extends ConsumerWidget {
  const ReportCard({super.key, required this.report, this.onTap, this.showStudent = false, this.showParent = false, this.actionLabel});
  final Json report;
  final VoidCallback? onTap;
  final bool showStudent;
  final bool showParent;

  /// With [onTap]: a pill that says what the tap does ("Write report").
  final String? actionLabel;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final r = report;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final status = jStr(r, ['status'], 'COMPLETED');
    final ready = status == 'COMPLETED';
    final student = jName(r['student']);
    final cls = context.cls(classLabelOf(r['student']));
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (showStudent && student.isNotEmpty) Avatar(name: student, url: jStr(r, ['student.user.avatar', 'student.avatar']), radius: 20) else const AreaIcon.soft(Area.violet, Icons.description_rounded),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(showStudent && student.isNotEmpty ? student : context.tr(reportTypeLabel(jStr(r, ['reportType']))), style: t.textTheme.titleSmall),
              if (showStudent && student.isNotEmpty)
                Text([cls, context.tr(reportTypeLabel(jStr(r, ['reportType'])))].where((e) => e.isNotEmpty).dots(context.isUrdu), style: t.textTheme.bodySmall),
              if (showParent && jName(r['parent']).isNotEmpty)
                Text(context.tr('Requested by {name}', {'name': jName(r['parent'])}), style: t.textTheme.bodySmall),
              if (!showParent && jName(r['teacher']).isNotEmpty)
                Text(context.tr('Teacher: {name}', {'name': jName(r['teacher'])}), style: t.textTheme.bodySmall),
              Text(
                  ready
                      ? context.tr('Ready on {date}', {'date': fmtDate(jDate(r, ['completedAt']), context.lang)})
                      : context.tr('Requested on {date}', {'date': fmtDate(jDate(r, ['requestedAt', 'createdAt']), context.lang)}),
                  style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 8),
          StatusChip(context.tr(_statusWords[status] ?? statusLabel(status)), tone: toneForStatus(status), icon: ready ? Icons.check_rounded : null),
        ]),
        if (jStr(r, ['parentNote']).isNotEmpty && showParent)
          Container(
            width: double.infinity,
            margin: const EdgeInsets.only(top: 10),
            padding: const EdgeInsets.fromLTRB(12, 8, 12, 8),
            decoration: BoxDecoration(color: s.surfaceContainerHighest.withValues(alpha: 0.6), borderRadius: BorderRadius.circular(14)),
            child: Text(jStr(r, ['parentNote']), textDirection: textDirectionOf(jStr(r, ['parentNote'])), textAlign: appStart(context)),
          ),
        if (status == 'REJECTED' && jStr(r, ['rejectionReason']).isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(jStr(r, ['rejectionReason']), textDirection: textDirectionOf(jStr(r, ['rejectionReason'])), textAlign: appStart(context), style: t.textTheme.bodySmall?.copyWith(color: Tone.bad.color(s))),
          ),
        if (ready) ...[
          const SizedBox(height: 12),
          FilledButton.tonalIcon(
            key: const Key('report-download'),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(46)),
            onPressed: () => downloadAndOpenPdf(context, ref, ApiConstants.reportPdf(jId(r)), 'acadivo-report-${jId(r)}.pdf'),
            icon: const Icon(Icons.picture_as_pdf_rounded),
            label: Text(context.tr('Download report (PDF)')),
          ),
        ],
        if (!ready && onTap != null && actionLabel != null) ...[
          const SizedBox(height: 10),
          Align(
            alignment: AlignmentDirectional.centerEnd,
            child: Container(
              padding: const EdgeInsetsDirectional.fromSTEB(14, 7, 8, 7),
              decoration: BoxDecoration(color: s.primary, borderRadius: BorderRadius.circular(999)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Text(actionLabel!, style: t.textTheme.labelMedium?.copyWith(color: s.onPrimary)),
                const SizedBox(width: 2),
                Chevron(color: s.onPrimary, size: 18),
              ]),
            ),
          ),
        ],
      ]),
    );
  }
}

/// Parent: all reports of one child + "Request a report" button.
class ChildReportsScreen extends StatefulWidget {
  const ChildReportsScreen({super.key, required this.studentId, required this.childName});
  final String studentId;
  final String childName;
  @override
  State<ChildReportsScreen> createState() => _ChildReportsScreenState();
}

class _ChildReportsScreenState extends State<ChildReportsScreen> {
  final _list = GlobalKey<PagedListState>();

  Future<void> _request() async {
    final ok = await push<bool>(context, RequestReportScreen(studentId: widget.studentId, childName: widget.childName));
    if (ok == true) _list.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Reports'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('report-request'),
        onPressed: _request,
        icon: const Icon(Icons.note_add_outlined),
        label: Text(context.tr('Request a report')),
      ),
      body: PagedList(
        key: _list,
        path: ApiConstants.parentChildReports(widget.studentId),
        hints: const ['reports', 'requests'],
        padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
        emptyMessage: context.tr('No reports yet. Tap "Request a report" to ask the teacher.'),
        emptyBuilder: (context) => Padding(
          padding: const EdgeInsets.only(top: 24),
          child: FriendlyEmpty(
            area: Area.violet,
            title: context.tr('No reports yet'),
            message: context.tr('Ask the teacher for a report on {name}: marks, attendance, homework and behaviour in one PDF.', {'name': widget.childName}),
            actionLabel: context.tr('Request a report'),
            actionIcon: Icons.note_add_outlined,
            onAction: _request,
          ),
        ),
        itemBuilder: (context, r, _) => ReportCard(report: r),
      ),
    );
  }
}

/// The teacher a parent most likely means: the class teacher, else the first. Teachers who
/// already have a request waiting ([asked]) cannot be asked again, so the next free one is
/// chosen; null when everybody has been asked.
String? defaultReportTeacher(List<Json> teachers, {Set<String> asked = const {}}) {
  final free = teachers.where((t) => !asked.contains(jId(t))).toList();
  if (free.isEmpty) return null;
  for (final t in free) {
    if (jBool(t, ['isClassTeacher'])) return jId(t);
  }
  return jId(free.first);
}

/// Ids of the teachers who still have a request waiting, from the child's report list.
Set<String> teachersAlreadyAsked(List<Json> reports) => {
      for (final r in reports)
        if (jStr(r, ['status']).toUpperCase() == 'PENDING') jStr(r, ['teacherId', 'teacher.id', 'teacher.userId']),
    }..remove('');

/// Parent: the class teacher and "Progress report" are already chosen, so
/// asking is two taps. The teacher is notified.
class RequestReportScreen extends ConsumerStatefulWidget {
  const RequestReportScreen({super.key, required this.studentId, required this.childName});
  final String studentId;
  final String childName;
  @override
  ConsumerState<RequestReportScreen> createState() => _RequestReportScreenState();
}

class _RequestReportScreenState extends ConsumerState<RequestReportScreen> {
  final _note = TextEditingController();
  List<Json>? _teachers;

  /// Teachers with a request still waiting: shown as "Already asked", not selectable.
  Set<String> _asked = const {};
  Object? _error;
  String? _teacherId;
  String _type = 'PROGRESS';
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    setState(() => _error = null);
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.parentChildTeachers(widget.studentId));
      final list = d.list(const ['teachers']);
      var asked = <String>{};
      try {
        final reports = await ref.read(repoProvider).fetch(ApiConstants.parentChildReports(widget.studentId), query: {'status': 'PENDING', 'limit': 50}, cache: false);
        asked = teachersAlreadyAsked(reports.list(const ['reports', 'requests']));
      } catch (_) {/* not known: the server still refuses a second request */}
      // Class teacher first: they know the whole child.
      final sorted = [...list.where((t) => jBool(t, ['isClassTeacher'])), ...list.where((t) => !jBool(t, ['isClassTeacher']))];
      if (!mounted) return;
      setState(() {
        _teachers = sorted;
        _asked = asked;
        if (_teacherId == null || asked.contains(_teacherId)) _teacherId = defaultReportTeacher(sorted, asked: asked);
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _send() async {
    final teacherId = _teacherId;
    if (teacherId == null) {
      final all = _teachers != null && _teachers!.isNotEmpty && _teachers!.every((t) => _asked.contains(jId(t)));
      showToast(context, context.tr(all ? 'You have already asked every teacher. You will be notified when a report is ready.' : 'Choose a teacher'), error: true);
      return;
    }
    setState(() => _busy = true);
    final ok = await guard(context, () => ref.read(actionsProvider).requestReport(widget.studentId, teacherId: teacherId, reportType: _type, note: _note.text));
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    await showSuccessSheet(
      context,
      title: context.tr('Request sent to the teacher'),
      message: context.tr('You will be notified when the report for {name} is ready.', {'name': widget.childName}),
      area: Area.violet,
    );
    if (mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final teachers = _teachers;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Request a report'))),
      bottomNavigationBar: teachers == null || teachers.isEmpty
          ? null
          : Padding(
              padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
              child: StickyActionBar(
                child: BusyButton(key: const Key('report-request-send'), label: context.tr('Send request'), icon: Icons.send_rounded, busy: _busy, onPressed: _send),
              ),
            ),
      body: teachers == null
          ? (_error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList(rows: 4))
          : teachers.isEmpty
              ? FriendlyEmpty(area: Area.violet, message: context.tr('No teacher has been assigned to this class yet. Please contact the school office.'))
              : ListView(padding: kPagePadding, children: [
                  Text(
                      context.tr('The teacher will prepare a report for {name} and you will be notified when it is ready.', {'name': widget.childName}),
                      style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                  const SizedBox(height: 16),
                  FieldLabel(context.tr('Type of report')),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final c in reportTypes)
                      PickChip(
                        key: Key('report-type-${c.value}'),
                        label: context.tr(c.label),
                        area: Area.violet,
                        selected: _type == c.value,
                        onTap: () => setState(() => _type = c.value),
                      ),
                  ]),
                  const SizedBox(height: 18),
                  FieldLabel(context.tr('Teacher')),
                  RowGroup(indent: 66, children: [
                    for (final tch in teachers)
                      Builder(builder: (context) {
                        final asked = _asked.contains(jId(tch));
                        final selected = !asked && jId(tch) == _teacherId;
                        final subjects = jList(tch['subjects']).map((s) => jStr(s, ['name'])).where((e) => e.isNotEmpty).join(', ');
                        return Semantics(
                          selected: selected,
                          child: ListRow(
                            key: Key('report-teacher-${jId(tch)}'),
                            leading: Avatar(name: jName(tch), url: jStr(tch, ['avatar']), radius: 20),
                            title: jName(tch),
                            subtitle: [if (jBool(tch, ['isClassTeacher'])) context.tr('Class teacher'), context.subj(subjects)].where((e) => e.isNotEmpty).dots(context.isUrdu),
                            onTap: asked
                                ? () => showToast(context, context.tr('Your earlier request to this teacher is still waiting.'))
                                : () {
                                    Haptics.tick();
                                    setState(() => _teacherId = jId(tch));
                                  },
                            trailing: asked
                                ? StatusChip(context.tr('Already asked'), tone: Tone.warn, icon: Icons.hourglass_top_rounded, key: Key('report-asked-${jId(tch)}'))
                                : Icon(selected ? Icons.radio_button_checked_rounded : Icons.radio_button_off_rounded,
                                    color: selected ? t.colorScheme.primary : t.colorScheme.outline),
                          ),
                        );
                      }),
                  ]),
                  const SizedBox(height: 8),
                  MoreOptions(
                    label: context.tr('Add a message for the teacher'),
                    children: [
                      TypedDirection(controller: _note, builder: (context, typed) => TextField(textDirection: typed, 
                        key: const Key('report-note'),
                        controller: _note,
                        minLines: 2,
                        maxLines: 5,
                        textCapitalization: TextCapitalization.sentences,
                        decoration: InputDecoration(labelText: context.tr('Message for the teacher')),
                      )),
                    ],
                  ),
                ]),
    );
  }
}

/// Student: finished progress reports.
class MyReportsScreen extends StatelessWidget {
  const MyReportsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Progress reports'))),
        body: PagedList(
          path: ApiConstants.reportRequests,
          hints: const ['requests', 'reports'],
          emptyMessage: context.tr('No progress report yet'),
          emptyBuilder: (context) => Padding(
            padding: const EdgeInsets.only(top: 24),
            child: FriendlyEmpty(
              area: Area.violet,
              title: context.tr('No progress report yet'),
              message: context.tr('When your teacher writes a report about you, you can read it here.'),
            ),
          ),
          itemBuilder: (context, r, _) => ReportCard(report: r),
        ),
      );
}

// ───────────────────────────── Teacher ─────────────────────────────

/// Teacher: report requests from parents (waiting / done).
class TeacherReportsScreen extends StatefulWidget {
  const TeacherReportsScreen({super.key});
  @override
  State<TeacherReportsScreen> createState() => _TeacherReportsScreenState();
}

class _TeacherReportsScreenState extends State<TeacherReportsScreen> {
  final _pending = GlobalKey<PagedListState>();
  final _done = GlobalKey<PagedListState>();

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Report requests')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Waiting')), Tab(text: context.tr('Sent'))]),
        ),
        body: TabBarView(children: [
          PagedList(
            key: _pending,
            path: ApiConstants.reportRequests,
            query: const {'status': 'PENDING'},
            hints: const ['requests'],
            emptyMessage: context.tr('No report requests are waiting'),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 24),
              child: FriendlyEmpty(
                area: Area.violet,
                title: context.tr('No report requests are waiting'),
                message: context.tr('When a parent asks for a report, it appears here. You can also start one from "My students".'),
              ),
            ),
            itemBuilder: (context, r, _) => ReportCard(
              report: r,
              showStudent: true,
              showParent: true,
              actionLabel: context.tr('Write report'),
              onTap: () async {
                final ok = await push<bool>(context, FillReportScreen(request: r));
                if (ok == true) {
                  _pending.currentState?.reload();
                  _done.currentState?.reload();
                }
              },
            ),
          ),
          PagedList(
            key: _done,
            path: ApiConstants.reportRequests,
            query: const {'status': 'COMPLETED'},
            hints: const ['requests'],
            emptyMessage: context.tr('Nothing here yet'),
            itemBuilder: (context, r, _) => ReportCard(report: r, showStudent: true, showParent: true),
          ),
        ]),
      ),
    );
  }
}

/// Teacher fills the report. Grades, attendance and homework numbers are
/// filled in by the system; the teacher adds behaviour and comments, then a
/// PDF is generated and the parent is notified.
///
/// With [request] it answers a parent's request; with [studentId] it is a
/// report the teacher starts on their own.
class FillReportScreen extends ConsumerStatefulWidget {
  const FillReportScreen({super.key, this.request, this.studentId, this.studentName});
  final Json? request;
  final String? studentId;
  final String? studentName;
  @override
  ConsumerState<FillReportScreen> createState() => _FillReportScreenState();
}

class _FillReportScreenState extends ConsumerState<FillReportScreen> {
  final _form = GlobalKey<FormState>();
  final _remarks = TextEditingController();
  final _strengths = TextEditingController();
  final _improve = TextEditingController();
  int _rating = 4;
  bool _busy = false;

  static const _labels = AppActions.behaviourLabels;

  String get _requestId => jId(widget.request);
  String get _studentId => widget.studentId ?? jStr(widget.request, ['studentId', 'student.userId']);

  @override
  void dispose() {
    _remarks.dispose();
    _strengths.dispose();
    _improve.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (!(_form.currentState?.validate() ?? false)) return;
    setState(() => _busy = true);
    final actions = ref.read(actionsProvider);
    final ok = await guard(
      context,
      () => widget.request != null
          ? actions.completeReport(_requestId,
              rating: _rating, remarks: _remarks.text, strengths: _strengths.text, improvements: _improve.text)
          : actions.createProgressReport(_studentId,
              rating: _rating, remarks: _remarks.text, strengths: _strengths.text, improvements: _improve.text),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    await showSuccessSheet(context,
        title: context.tr('Report sent to the parent'), message: context.tr('The PDF is ready and the parent has been notified.'), area: Area.violet);
    if (mounted) Navigator.of(context).pop(true);
  }

  Future<void> _reject() async {
    final reason = TextEditingController();
    final go = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('Decline this request?')),
        content: TypedDirection(controller: reason, builder: (context, typed) => TextField(textDirection: typed, 
          controller: reason,
          minLines: 2,
          maxLines: 4,
          decoration: InputDecoration(labelText: c.tr('Reason (the parent will see it)')),
        )),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(c.tr('Cancel'))),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(88, 44), backgroundColor: AppTheme.danger),
            onPressed: () => Navigator.pop(c, reason.text.trim().length >= 3),
            child: Text(c.tr('Decline')),
          ),
        ],
      ),
    );
    if (go != true || !mounted) return;
    final ok = await guard(context,
        () => ref.read(actionsProvider).rejectReport(_requestId, reason.text));
    if (ok && mounted) Navigator.of(context).pop(true);
  }

  static const _faces = [
    Icons.sentiment_very_dissatisfied_rounded,
    Icons.sentiment_dissatisfied_rounded,
    Icons.sentiment_neutral_rounded,
    Icons.sentiment_satisfied_rounded,
    Icons.sentiment_very_satisfied_rounded,
  ];
  static final _phrases = [trKey('Works hard in class.'), trKey('Is polite and helpful.'), trKey('Should practise more at home.'), trKey('Should take more part in class.')];

  void _addPhrase(String p) {
    final cur = _remarks.text.trimRight();
    _remarks.text = cur.isEmpty ? p : '$cur $p';
    _remarks.selection = TextSelection.collapsed(offset: _remarks.text.length);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final cs = t.colorScheme;
    final name = widget.studentName ?? jName(jAt(widget.request, 'student'));
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Report for {name}', {'name': name}))),
      body: ResourceView(
        path: widget.request != null ? ApiConstants.reportPrefill(_requestId) : ApiConstants.reportStudentSummary(_studentId),
        builder: (context, d, _) {
          final s = asJson(jAny(d.data, ['summary']) ?? d.data);
          final subjects = jList(jAt(s, 'academics.subjects'));
          final overall = asJson(jAt(s, 'academics.overall'));
          final tone = context.area(Area.violet);
          Widget ring(String label, num? pct) => Expanded(
                child: Column(children: [
                  pct == null
                      ? ProgressRing(percent: 0, size: 62, label: '—', color: cs.surfaceContainerHighest)
                      : ProgressRing(percent: pct, size: 62, label: fmtPercent(pct)),
                  const SizedBox(height: 6),
                  Text(label, textAlign: TextAlign.center, style: t.textTheme.labelSmall?.copyWith(fontWeight: FontWeight.w500, color: cs.onSurfaceVariant)),
                ]),
              );
          return Column(children: [
            Expanded(
              child: Form(
                key: _form,
                child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
                  StepTitle(1, context.tr('Numbers'), caption: context.tr('Filled in automatically'), area: Area.violet),
                  AppCard(
                    padding: const EdgeInsets.fromLTRB(8, 14, 8, 12),
                    child: Column(children: [
                      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        ring(context.tr('Attendance'), jNum(s, ['attendance.percentage'])),
                        ring(context.tr('Marks'), overall.isEmpty ? null : jNum(overall, ['percentage'])),
                        ring(context.tr('Homework'), jNum(s, ['homework.completionRate'])),
                      ]),
                      if (subjects.isNotEmpty) ...[
                        const Divider(height: 24, indent: 8, endIndent: 8),
                        for (final sub in subjects)
                          Padding(
                            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                            child: Row(children: [
                              Expanded(flex: 5, child: Text(context.subj(jStr(sub, ['subject', 'name'])), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodyMedium)),
                              Expanded(
                                flex: 4,
                                child: PercentBar(
                                    percent: jNum(sub, ['percentage']) ?? 0, color: percentColor(context, jNum(sub, ['percentage']) ?? 0)),
                              ),
                              const SizedBox(width: 10),
                              SizedBox(
                                  width: 58,
                                  child: Text('${jStr(sub, ['obtained'])}/${jStr(sub, ['total'])}',
                                      textDirection: TextDirection.ltr, textAlign: TextAlign.end, style: t.textTheme.labelMedium)),
                              const SizedBox(width: 8),
                              GradeBadge(jStr(sub, ['grade']), percent: jNum(sub, ['percentage']), size: 30),
                            ]),
                          ),
                      ],
                    ]),
                  ),
                  StepTitle(2, context.tr('Behaviour'), caption: context.tr('Tap the face that fits best'), area: Area.violet),
                  AppCard(
                    padding: const EdgeInsets.fromLTRB(8, 14, 8, 12),
                    child: Column(children: [
                      Row(mainAxisAlignment: MainAxisAlignment.spaceEvenly, children: [
                        for (var i = 1; i <= 5; i++)
                          Semantics(
                            button: true,
                            selected: _rating == i,
                            label: context.tr(_labels[i - 1]),
                            excludeSemantics: true,
                            child: InkResponse(
                              key: Key('rating-$i'),
                              radius: 32,
                              onTap: () {
                                Haptics.tick();
                                setState(() => _rating = i);
                              },
                              child: AnimatedContainer(
                                duration: Motion.fast,
                                width: 54,
                                height: 54,
                                decoration: BoxDecoration(
                                  color: _rating == i ? tone.solid : cs.surfaceContainerHighest.withValues(alpha: 0.6),
                                  shape: BoxShape.circle,
                                ),
                                child: Icon(_faces[i - 1], size: 32, color: _rating == i ? tone.on : cs.onSurfaceVariant),
                              ),
                            ),
                          ),
                      ]),
                      const SizedBox(height: 10),
                      Text(context.tr(_labels[_rating - 1]), key: const Key('rating-label'), style: t.textTheme.titleSmall?.copyWith(color: tone.text)),
                    ]),
                  ),
                  StepTitle(3, context.tr('Your comments'), caption: context.tr('A few honest lines for the parent'), area: Area.violet),
                  TypedDirection(controller: _remarks, builder: (context, typed) => TextFormField(textDirection: typed, 
                    key: const Key('report-remarks'),
                    controller: _remarks,
                    minLines: 3,
                    maxLines: 8,
                    textCapitalization: TextCapitalization.sentences,
                    decoration: InputDecoration(labelText: context.tr('Teacher comments')),
                    validator: (v) => (v ?? '').trim().length < 3 ? context.tr('Please write your remarks') : null,
                  )),
                  const SizedBox(height: 8),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    for (final p in _phrases)
                      ActionChip(
                        avatar: const Icon(Icons.add_rounded, size: 16),
                        label: Text(context.tr(p)),
                        onPressed: () => _addPhrase(context.tr(p)),
                      ),
                  ]),
                  const SizedBox(height: 6),
                  MoreOptions(
                    label: context.tr('More: strengths and what to improve'),
                    children: [
                      TypedDirection(controller: _strengths, builder: (context, typed) => TextFormField(textDirection: typed, 
                        controller: _strengths,
                        minLines: 1,
                        maxLines: 4,
                        decoration: InputDecoration(labelText: '${context.tr('Strengths')} (${context.tr('optional')})'),
                      )),
                      const SizedBox(height: 14),
                      TypedDirection(controller: _improve, builder: (context, typed) => TextFormField(textDirection: typed, 
                        controller: _improve,
                        minLines: 1,
                        maxLines: 4,
                        decoration: InputDecoration(labelText: '${context.tr('Needs to improve')} (${context.tr('optional')})'),
                      )),
                    ],
                  ),
                  if (widget.request != null) ...[
                    const Divider(height: 36),
                    Center(
                      child: TextButton.icon(
                        key: const Key('report-decline'),
                        style: TextButton.styleFrom(foregroundColor: Tone.bad.color(cs)),
                        onPressed: _busy ? null : _reject,
                        icon: const Icon(Icons.block_rounded, size: 18),
                        label: Text(context.tr('Decline this request')),
                      ),
                    ),
                  ],
                ]),
              ),
            ),
            StickyActionBar(
              summary: d.fromCache
                  ? Text(context.tr('No internet. Connect and try again.'), textAlign: TextAlign.center, style: t.textTheme.bodySmall)
                  : null,
              child: BusyButton(
                key: const Key('report-send'),
                label: context.tr('Create PDF and send to parent'),
                icon: Icons.picture_as_pdf_rounded,
                busy: _busy,
                onPressed: d.fromCache ? null : _send,
              ),
            ),
          ]);
        },
      ),
    );
  }
}
