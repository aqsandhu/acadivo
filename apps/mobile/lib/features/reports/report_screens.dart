import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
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

/// A report row with a download button once the PDF is ready.
class ReportCard extends ConsumerWidget {
  const ReportCard({super.key, required this.report, this.onTap, this.showStudent = false, this.showParent = false});
  final Json report;
  final VoidCallback? onTap;
  final bool showStudent;
  final bool showParent;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final r = report;
    final t = Theme.of(context);
    final status = jStr(r, ['status'], 'COMPLETED');
    final ready = status == 'COMPLETED';
    final student = jName(r['student']);
    return AppCard(
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(context.tr(reportTypeLabel(jStr(r, ['reportType']))), style: t.textTheme.titleSmall)),
          StatusChip(status),
        ]),
        const SizedBox(height: 4),
        if (showStudent && student.isNotEmpty)
          Text(
              '$student · ${[jStr(r, ['student.class.name']), jStr(r, ['student.section.name'])].where((e) => e.isNotEmpty).join(' - ')}',
              style: t.textTheme.bodyMedium),
        if (showParent && jName(r['parent']).isNotEmpty)
          Text(context.tr('Requested by {name}', {'name': jName(r['parent'])}), style: t.textTheme.bodySmall),
        if (!showParent && jName(r['teacher']).isNotEmpty)
          Text(context.tr('Teacher: {name}', {'name': jName(r['teacher'])}), style: t.textTheme.bodySmall),
        Text(
            ready
                ? context.tr('Ready on {date}', {'date': fmtDate(jDate(r, ['completedAt']), context.lang)})
                : context.tr('Requested on {date}', {'date': fmtDate(jDate(r, ['requestedAt', 'createdAt']), context.lang)}),
            style: t.textTheme.bodySmall),
        if (jStr(r, ['parentNote']).isNotEmpty && showParent)
          Padding(padding: const EdgeInsets.only(top: 6), child: Text('“${jStr(r, ['parentNote'])}”')),
        if (status == 'REJECTED' && jStr(r, ['rejectionReason']).isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text(jStr(r, ['rejectionReason']), style: t.textTheme.bodySmall?.copyWith(color: AppTheme.danger)),
          ),
        if (ready) ...[
          const SizedBox(height: 10),
          FilledButton.tonalIcon(
            key: const Key('report-download'),
            style: FilledButton.styleFrom(minimumSize: const Size.fromHeight(44)),
            onPressed: () => downloadAndOpenPdf(context, ref, ApiConstants.reportPdf(jId(r)), 'acadivo-report-${jId(r)}.pdf'),
            icon: const Icon(Icons.picture_as_pdf_outlined),
            label: Text(context.tr('Download report (PDF)')),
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

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Reports'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('report-request'),
        onPressed: () async {
          final ok = await push<bool>(context, RequestReportScreen(studentId: widget.studentId, childName: widget.childName));
          if (ok == true) _list.currentState?.reload();
        },
        icon: const Icon(Icons.note_add_outlined),
        label: Text(context.tr('Request a report')),
      ),
      body: PagedList(
        key: _list,
        path: ApiConstants.parentChildReports(widget.studentId),
        hints: const ['reports', 'requests'],
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
        emptyMessage: context.tr('No reports yet. Tap "Request a report" to ask the teacher.'),
        emptyIcon: Icons.description_outlined,
        itemBuilder: (context, r, _) => ReportCard(report: r),
      ),
    );
  }
}

/// Parent: one-tap request → the teacher is notified.
class RequestReportScreen extends ConsumerWidget {
  const RequestReportScreen({super.key, required this.studentId, required this.childName});
  final String studentId;
  final String childName;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FormPage(
      title: context.tr('Request a report'),
      intro: context.tr('The teacher will prepare a report for {name} and you will be notified when it is ready.',
          {'name': childName}),
      submitLabel: 'Send request',
      submitIcon: Icons.send_rounded,
      successMessage: context.tr('Request sent to the teacher'),
      fields: [
        FieldSpec(
          'teacherId',
          'Teacher',
          type: FieldType.choice,
          optionsPath: ApiConstants.parentChildTeachers(studentId),
          optionsHints: const ['teachers'],
          optionMapper: (t) => Choice(
            jId(t),
            [jName(t), jList(t['subjects']).map((s) => jStr(s, ['name'])).join(', ')].where((e) => e.isNotEmpty).join(' — '),
          ),
        ),
        const FieldSpec('reportType', 'Type of report', type: FieldType.choice, options: reportTypes, initial: 'PROGRESS'),
        const FieldSpec('note', 'Message for the teacher', type: FieldType.multiline, required: false),
      ],
      onSubmit: (v, _) => ref.read(apiProvider).post(ApiConstants.parentChildReportRequest(studentId), body: v),
    );
  }
}

/// Student: finished progress reports.
class MyReportsScreen extends StatelessWidget {
  const MyReportsScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(context.tr('Progress reports'))),
        body: PagedList(
          path: ApiConstants.reportRequests,
          hints: const ['requests', 'reports'],
          emptyMessage: context.tr('No progress report yet'),
          emptyIcon: Icons.description_outlined,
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
        appBar: AppBar(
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
            emptyIcon: Icons.task_alt_rounded,
            itemBuilder: (context, r, _) => ReportCard(
              report: r,
              showStudent: true,
              showParent: true,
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

  static const _labels = ['Needs improvement', 'Satisfactory', 'Good', 'Very good', 'Excellent'];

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
    final body = {
      'behaviourRating': _rating,
      'behaviourLabel': _labels[_rating - 1],
      'remarks': _remarks.text.trim(),
      if (_strengths.text.trim().isNotEmpty) 'strengths': _strengths.text.trim(),
      if (_improve.text.trim().isNotEmpty) 'improvements': _improve.text.trim(),
    };
    final api = ref.read(apiProvider);
    final ok = await guard(
      context,
      () => widget.request != null
          ? api.post(ApiConstants.reportComplete(_requestId), body: body)
          : api.post(ApiConstants.reportProgress, body: {'studentId': _studentId, 'reportType': 'PROGRESS', ...body}),
      success: context.tr('Report sent to the parent'),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  Future<void> _reject() async {
    final reason = TextEditingController();
    final go = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('Decline this request?')),
        content: TextField(
          controller: reason,
          minLines: 2,
          maxLines: 4,
          decoration: InputDecoration(labelText: c.tr('Reason (the parent will see it)')),
        ),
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
        () => ref.read(apiProvider).post(ApiConstants.reportReject(_requestId), body: {'reason': reason.text.trim()}));
    if (ok && mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final name = widget.studentName ?? jName(jAt(widget.request, 'student'));
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('Report for {name}', {'name': name})),
        actions: [
          if (widget.request != null)
            IconButton(onPressed: _busy ? null : _reject, icon: const Icon(Icons.block_rounded), tooltip: context.tr('Decline')),
        ],
      ),
      body: ResourceView(
        path: widget.request != null ? ApiConstants.reportPrefill(_requestId) : ApiConstants.reportStudentSummary(_studentId),
        builder: (context, d, _) {
          final s = asJson(jAny(d.data, ['summary']) ?? d.data);
          final subjects = jList(jAt(s, 'academics.subjects'));
          final overall = asJson(jAt(s, 'academics.overall'));
          return Form(
            key: _form,
            child: ListView(padding: kPagePadding, children: [
              Text(context.tr('Filled in automatically'), style: t.textTheme.labelLarge),
              const SizedBox(height: 8),
              Row(children: [
                Expanded(
                    child: StatTile(
                        label: context.tr('Attendance'),
                        value: fmtPercent(jNum(s, ['attendance.percentage'])),
                        icon: Icons.event_available_outlined)),
                const SizedBox(width: 8),
                Expanded(
                    child: StatTile(
                        label: context.tr('Marks'),
                        value: overall.isEmpty ? '—' : fmtPercent(jNum(overall, ['percentage'])),
                        icon: Icons.grading_outlined,
                        color: AppTheme.info)),
                const SizedBox(width: 8),
                Expanded(
                    child: StatTile(
                        label: context.tr('Homework'),
                        value: fmtPercent(jNum(s, ['homework.completionRate'])),
                        icon: Icons.menu_book_outlined,
                        color: AppTheme.warning)),
              ]),
              if (subjects.isNotEmpty) ...[
                const SizedBox(height: 10),
                AppCard(
                  child: Column(children: [
                    for (final sub in subjects)
                      InfoRow(jStr(sub, ['subject', 'name']),
                          '${jStr(sub, ['obtained'])}/${jStr(sub, ['total'])}  ${jStr(sub, ['grade'])}'),
                  ]),
                ),
              ],
              SectionTitle(context.tr('Behaviour')),
              Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                for (var i = 1; i <= 5; i++)
                  IconButton(
                    key: Key('rating-$i'),
                    iconSize: 34,
                    onPressed: () => setState(() => _rating = i),
                    icon: Icon(i <= _rating ? Icons.star_rounded : Icons.star_outline_rounded, color: AppTheme.warning),
                  ),
              ]),
              Center(child: Text(context.tr(_labels[_rating - 1]), style: t.textTheme.titleSmall)),
              const SizedBox(height: 14),
              TextFormField(
                key: const Key('report-remarks'),
                controller: _remarks,
                minLines: 3,
                maxLines: 8,
                textCapitalization: TextCapitalization.sentences,
                decoration: InputDecoration(labelText: context.tr('Teacher comments')),
                validator: (v) => (v ?? '').trim().length < 3 ? context.tr('Please write your remarks') : null,
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _strengths,
                minLines: 1,
                maxLines: 4,
                decoration: InputDecoration(labelText: '${context.tr('Strengths')} (${context.tr('optional')})'),
              ),
              const SizedBox(height: 14),
              TextFormField(
                controller: _improve,
                minLines: 1,
                maxLines: 4,
                decoration: InputDecoration(labelText: '${context.tr('Needs to improve')} (${context.tr('optional')})'),
              ),
              const SizedBox(height: 20),
              BusyButton(
                key: const Key('report-send'),
                label: context.tr('Create PDF and send to parent'),
                icon: Icons.picture_as_pdf_outlined,
                busy: _busy,
                onPressed: d.fromCache ? null : _send,
              ),
            ]),
          );
        },
      ),
    );
  }
}
