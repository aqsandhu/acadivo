/// Report screens of the principal, the administration and the super admin.
///
/// [ReportPage] knows the answers of the report endpoints (attendance,
/// academic performance, teacher activity, fee summary, platform analytics)
/// and draws each as a real report: one sentence that says how things stand,
/// a few big numbers, then bars by class / subject / plan in meaning colours.
/// An answer it does not know falls back to [JsonReport], which lays out any
/// payload as tidy cards with humanised, translated labels.
library;

import 'package:flutter/material.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'report_charts.dart';
import 'resource.dart';
import 'widgets.dart';

/// `attendancePercentage` → `Attendance percentage`.
String humanize(String key) {
  if (key == 'uniqueId') return 'ID';
  final spaced = key
      .replaceAllMapped(RegExp(r'([a-z0-9])([A-Z])'), (m) => '${m[1]} ${m[2]}')
      .replaceAllMapped(RegExp(r'([a-z])([0-9])'), (m) => '${m[1]} ${m[2]}') // inactiveOver7Days → over 7 days
      .replaceAll(RegExp(r'[_\-]+'), ' ')
      .trim()
      .toLowerCase();
  if (spaced.isEmpty) return key;
  return spaced[0].toUpperCase() + spaced.substring(1);
}

const _hidden = {'id', 'tenantId', 'userId', 'classId', 'sectionId', 'studentId', 'teacherId', 'subjectId', 'avatar', 'createdBy', 'updatedBy', 'groupBy', 'code'};

/// Every field label a report built from [data] can show (used by tests to
/// make sure none of them is left in English in Urdu mode).
Set<String> reportLabels(dynamic data) {
  final out = <String>{};
  void walk(dynamic n) {
    if (n is Map) {
      n.forEach((k, v) {
        final key = k.toString();
        if (!_hidden.contains(key)) out.add(humanize(key));
        walk(v);
      });
    } else if (n is List) {
      n.forEach(walk);
    }
  }

  walk(data);
  return out;
}

String _scalar(BuildContext context, String key, dynamic v) {
  if (v == null) return '—';
  if (v is bool) return context.tr(v ? 'Yes' : 'No');
  final k = key.toLowerCase();
  if (v is num) {
    if (k.contains('percent') || k.contains('rate')) return fmtPercent(v);
    // Status counts come as UPPERCASE keys (`PAID: 47`, `OVERDUE: 13`): never money.
    final count = key == key.toUpperCase();
    if (!count &&
        (k.contains('amount') || k.contains('balance') || k.contains('outstanding') || k.contains('collected') ||
            k.contains('revenue') || k.contains('billed') || k == 'overdue' || k.contains('discountsgiven') || k.contains('fine'))) {
      return fmtMoney(v);
    }
    return v % 1 == 0 ? v.toInt().toString() : v.toStringAsFixed(1);
  }
  if (v is String) {
    if (RegExp(r'^\d{4}-\d{2}-\d{2}T').hasMatch(v)) return fmtDate(DateTime.tryParse(v)?.toLocal(), context.lang);
    if (v == v.toUpperCase() && v.length > 2 && !v.contains(' ') && !RegExp(r'\d').hasMatch(v)) {
      return context.tr(statusLabel(v));
    }
    return v;
  }
  return v.toString();
}

String _rowTitle(Json row) {
  final name = jName(row, jStr(row, ['name', 'title', 'label', 'className', 'class.name', 'subject.name', 'subject', 'date', 'month', 'status', 'role', 'uniqueId']));
  final extra = jStr(row, ['sectionName', 'section.name']);
  return extra.isEmpty || name.contains(extra) ? name : '$name - $extra';
}

class JsonReport extends StatelessWidget {
  const JsonReport({super.key, required this.data, this.maxRows = 60});
  final dynamic data;
  final int maxRows;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: _build(context, data, depth: 0),
      );

  List<Widget> _build(BuildContext context, dynamic node, {required int depth, String key = ''}) {
    if (node is List) {
      final rows = node.whereType<Map>().map(asJson).take(maxRows).toList();
      if (rows.isEmpty) {
        return [if (key.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(context.tr('No data')))];
      }
      return [for (final r in rows) Padding(padding: const EdgeInsets.only(bottom: 8), child: _rowCard(context, r))];
    }
    if (node is! Map) return [Text(_scalar(context, key, node))];
    final m = asJson(node);
    final scalars = m.entries.where((e) => e.value is! Map && e.value is! List && !_hidden.contains(e.key)).toList();
    final nested = m.entries.where((e) => e.value is Map || e.value is List).toList();
    return [
      if (scalars.isNotEmpty)
        AppCard(
          child: Column(children: [
            for (final e in scalars) InfoRow(context.tr(humanize(e.key)), _scalar(context, e.key, e.value)),
          ]),
        ),
      for (final e in nested)
        if (depth < 3 && !(e.value is List && (e.value as List).isEmpty)) ...[
          SectionTitle(context.tr(humanize(e.key))),
          ..._build(context, e.value, depth: depth + 1, key: e.key),
        ],
    ];
  }

  Widget _rowCard(BuildContext context, Json r) {
    final title = context.named(_rowTitle(r));
    final t = Theme.of(context);
    final fields = <MapEntry<String, dynamic>>[];
    // Label to show for each field: a nested field whose label is already taken
    // (`present` and `byStatus.PRESENT`) gets its group's name in front.
    final labels = <String, String>{};
    void collect(Json m, String prefix) {
      for (final e in m.entries) {
        if (_hidden.contains(e.key) || e.value is List) continue;
        if (e.value is Map) {
          if (prefix.isEmpty && !const {'user', 'student', 'teacher', 'class', 'section', 'subject'}.contains(e.key)) {
            collect(asJson(e.value), e.key);
          }
          continue;
        }
        if (const {'firstName', 'lastName', 'fullName', 'name', 'title', 'label', 'className', 'sectionName'}.contains(e.key)) continue;
        final id = prefix.isEmpty ? e.key : '$prefix.${e.key}';
        fields.add(MapEntry(id, e.value));
        final base = context.tr(humanize(e.key));
        labels[id] = prefix.isNotEmpty && labels.values.contains(base) ? '${context.tr(humanize(prefix))}: $base' : base;
      }
    }

    collect(r, '');
    return AppCard(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (title.isNotEmpty) Text(title, style: t.textTheme.titleSmall),
        for (final e in fields.take(8)) InfoRow(labels[e.key]!, _scalar(context, e.key.split('.').last, e.value)),
      ]),
    );
  }
}

/// A full screen for one report endpoint. Known reports get their own layout
/// (see the library comment); anything else is shown through [JsonReport].
class ReportPage extends StatelessWidget {
  const ReportPage({super.key, required this.title, required this.path, this.query, this.header, this.footer});
  final String title;
  final String path;
  final Map<String, dynamic>? query;
  final Widget? header;

  /// Shown under the report (next steps: "See who has not paid").
  final Widget? footer;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AreaAppBar(title: Text(title)),
        body: ResourceView(
          path: path,
          query: query,
          builder: (context, d, _) => ListView(padding: kPagePadding, children: [
            if (header != null) header!,
            ReportBody(path: path, data: d.data),
            if (footer != null) footer!,
          ]),
        ),
      );
}

enum _Kind { attendance, performance, teachers, fees, platform, other }

_Kind _kindOf(String path) => switch (path) {
      ApiConstants.principalAttendanceReport || ApiConstants.adminAttendanceReport => _Kind.attendance,
      ApiConstants.principalAcademicReport || ApiConstants.adminPerformanceReport => _Kind.performance,
      ApiConstants.principalTeacherActivity || ApiConstants.adminTeacherActivity => _Kind.teachers,
      ApiConstants.feeSummary => _Kind.fees,
      ApiConstants.superAnalytics => _Kind.platform,
      _ => _Kind.other,
    };

/// The report of [path] drawn from its answer [data] (not scrollable).
class ReportBody extends StatelessWidget {
  const ReportBody({super.key, required this.path, required this.data});
  final String path;
  final dynamic data;

  @override
  Widget build(BuildContext context) {
    final d = asJson(data);
    final children = switch (data is Map ? _kindOf(path) : _Kind.other) {
      _Kind.attendance => _attendance(context, d),
      _Kind.performance => _performance(context, d),
      _Kind.teachers => _teachers(context, d),
      _Kind.fees => _fees(context, d),
      _Kind.platform => _platform(context, d),
      _Kind.other => [JsonReport(data: data)],
    };
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: children);
  }
}

// ── Shared bits ───────────────────────────────────────────────────────────

String _classLabel(BuildContext context, Json r) {
  final c = jStr(r, ['className', 'class.name']);
  final s = jStr(r, ['sectionName', 'section.name']);
  return context.clsSec(c, s);
}

/// "27 Nov – 26 Dec" from `range.from` / `range.to`.
String? _rangeCaption(BuildContext context, Json d) {
  final from = jDate(d, ['range.from']);
  final to = jDate(d, ['range.to']);
  if (from == null || to == null) return null;
  return '${fmtDayMonth(from, context.lang)} – ${fmtDayMonth(to, context.lang)}';
}

/// 158850 → "159k", 1250000 → "1.3M": for the small label above a column.
String shortAmount(num v) {
  if (v.abs() >= 1000000) return '${(v / 1000000).toStringAsFixed(v % 1000000 == 0 ? 0 : 1)}M';
  if (v.abs() >= 1000) return '${(v / 1000).round()}k';
  return v.round().toString();
}

/// Text at the end of a section heading ("Lowest first").
Widget _hint(BuildContext context, String text) => Text(text, style: Theme.of(context).textTheme.bodySmall);

Widget _percentText(BuildContext context, num percent, Tone tone) => Text(fmtPercent(percent),
    textDirection: TextDirection.ltr,
    style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 15, fontWeight: FontWeight.w600, color: tone.color(Theme.of(context).colorScheme)));

/// A calm card for "nothing to show yet".
Widget _nothingYet(BuildContext context, Area area, String title, String message) =>
    Padding(padding: const EdgeInsets.only(top: 32), child: FriendlyEmpty(title: title, message: message, area: area));

// ── Attendance ────────────────────────────────────────────────────────────

Tone _attendanceTone(num rate) => toneForPercent(rate, good: 90, watch: 75);

List<Widget> _attendance(BuildContext context, Json d) {
  final overall = asJson(d['overall']);
  final by = asJson(overall['byStatus']);
  final marked = jInt(overall, ['total', 'records']);
  if (marked == 0) {
    return [_nothingYet(context, Area.leaf, context.tr('No attendance yet'), context.tr('When teachers mark attendance, the picture of the whole school appears here.'))];
  }
  final rate = jNum(overall, ['rate', 'attendancePercentage']) ?? 0;
  final sections = jList(d['byClass'] ?? d['bySection'])
    ..sort((a, b) => (jNum(a, ['rate', 'attendancePercentage']) ?? 0).compareTo(jNum(b, ['rate', 'attendancePercentage']) ?? 0));
  final days = jList(d['daily'] ?? d['trend']);
  final notMarked = jList(d['notMarkedToday']);
  final absent = jList(d['mostAbsent']);
  final s = Theme.of(context).colorScheme;
  final p = percentInText(rate);
  return [
    ReportHero(
      area: Area.leaf,
      caption: _rangeCaption(context, d),
      percent: rate,
      ringColor: toneFill(_attendanceTone(rate), s),
      headline: switch (_attendanceTone(rate)) {
        Tone.good => context.tr('Attendance is good: {p} of students came to school.', {'p': p}),
        Tone.warn => context.tr('Attendance needs a look: {p} of students came to school.', {'p': p}),
        _ => context.tr('Attendance is low: only {p} of students came to school.', {'p': p}),
      },
      footer: SplitBar([
        Segment(context.tr('Present'), jInt(by, ['PRESENT']), Tone.good),
        Segment(context.tr('Late'), jInt(by, ['LATE']), Tone.warn),
        Segment(context.tr('Leave'), jInt(by, ['LEAVE']), Tone.info),
        Segment(context.tr('Absent'), jInt(by, ['ABSENT']), Tone.bad),
      ]),
    ),
    if (notMarked.isNotEmpty) ...[
      const SizedBox(height: 12),
      _NotMarkedCard(classes: [for (final c in notMarked) _classLabel(context, c)]),
    ],
    if (days.length > 1) ...[
      SectionTitle(context.tr('Day by day')),
      AppCard(
        padding: const EdgeInsets.fromLTRB(14, 16, 14, 12),
        child: ColumnChart(
          [
            for (final day in days)
              ColumnItem(
                (jNum(day, ['rate', 'attendancePercentage']) ?? 0) / 100,
                tone: _attendanceTone(jNum(day, ['rate', 'attendancePercentage']) ?? 0),
                semantics: '${fmtDate(jDate(day, ['date']), context.lang)}: ${fmtPercent(jNum(day, ['rate', 'attendancePercentage']))}',
              ),
          ],
          area: Area.leaf,
          startLabel: fmtDayMonth(jDate(days.first, ['date']), context.lang),
          endLabel: fmtDayMonth(jDate(days.last, ['date']), context.lang),
        ),
      ),
    ],
    if (sections.isNotEmpty) ...[
      SectionTitle(context.tr('By class'), trailing: _hint(context, context.tr('Lowest first'))),
      BarList([
        for (final c in sections)
          () {
            final r = jNum(c, ['rate', 'attendancePercentage']) ?? 0;
            final gone = jInt(c, ['absences', 'byStatus.ABSENT']);
            return BarItem(
              _classLabel(context, c),
              r / 100,
              fmtPercent(r),
              tone: _attendanceTone(r),
              caption: gone == 0 ? context.tr('No absences') : context.tr('{n} absences', {'n': gone}),
            );
          }(),
      ], area: Area.leaf),
    ],
    if (absent.isNotEmpty) ...[
      SectionTitle(context.tr('Students absent most')),
      RowGroup(children: [
        for (final a in absent.take(8))
          PersonRow(
            name: jStr(a, ['name', 'fullName']),
            subtitle: _classLabel(context, a),
            uniqueId: jStr(a, ['uniqueId']),
            avatar: Avatar(name: jStr(a, ['name', 'fullName']), radius: 20),
            trailing: StatusChip(context.tr('{n} days absent', {'n': jInt(a, ['absences'])}), tone: jInt(a, ['absences']) >= 3 ? Tone.bad : Tone.warn),
          ),
      ]),
    ],
  ];
}

class _NotMarkedCard extends StatelessWidget {
  const _NotMarkedCard({required this.classes});
  final List<String> classes;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return AppCard(
      key: const Key('report-not-marked'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Container(
            width: 36,
            height: 36,
            decoration: BoxDecoration(color: Tone.warn.soft(s), borderRadius: BorderRadius.circular(10)),
            child: Icon(Icons.pending_actions_rounded, size: 20, color: Tone.warn.color(s)),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Text(
              classes.length == 1
                  ? context.tr('1 class has not marked attendance today')
                  : context.tr('{n} classes have not marked attendance today', {'n': classes.length}),
              style: t.textTheme.titleSmall,
            ),
          ),
        ]),
        const SizedBox(height: 10),
        Wrap(spacing: 6, runSpacing: 6, children: [for (final c in classes) StatusChip(c, tone: Tone.warn)]),
      ]),
    );
  }
}

// ── Academic performance ──────────────────────────────────────────────────

Tone _marksTone(num percent) => toneForPercent(percent, good: 60, watch: 40);

int _gradeRank(String g) {
  const order = ['A+', 'A', 'A-', 'B+', 'B', 'B-', 'C+', 'C', 'C-', 'D+', 'D', 'E', 'F'];
  final i = order.indexOf(g.toUpperCase());
  return i < 0 ? order.length : i;
}

List<Widget> _performance(BuildContext context, Json d) {
  final results = asJson(d['results']);
  final marks = asJson(d['marks']);
  final overall = asJson(d['overall']);
  final avg = jNum(results, ['averagePercentage']) ?? jNum(overall, ['averagePercentage']);
  final counted = jInt(results, ['total']) + jInt(overall, ['marksEntered']);
  if (avg == null || counted == 0) {
    return [_nothingYet(context, Area.violet, context.tr('No marks yet'), context.tr('When teachers enter marks, the results of the whole school appear here.'))];
  }
  final pass = jNum(results, ['passRate']) ?? jNum(overall, ['passRate']);
  List<Json> pick(String key) {
    for (final src in [results, d, marks]) {
      final l = jList(src[key]);
      if (l.isNotEmpty) return l;
    }
    return const [];
  }

  final byClass = pick('byClass')..sort((a, b) => (jNum(a, ['averagePercentage']) ?? 0).compareTo(jNum(b, ['averagePercentage']) ?? 0));
  final bySubject = pick('bySubject')..sort((a, b) => (jNum(a, ['averagePercentage']) ?? 0).compareTo(jNum(b, ['averagePercentage']) ?? 0));
  final grades = pick('gradeDistribution')..sort((a, b) => _gradeRank(jStr(a, ['grade'])).compareTo(_gradeRank(jStr(b, ['grade']))));
  final top = pick('topStudents');
  final needs = jList(d['needsAttention']);
  final mostGrades = grades.fold<int>(1, (m, g) => jInt(g, ['count']) > m ? jInt(g, ['count']) : m);
  final s = Theme.of(context).colorScheme;
  final year = jStr(d, ['academicYear']);

  BarItem bar(Json r, String label) {
    final v = jNum(r, ['averagePercentage']) ?? 0;
    final students = jInt(r, ['students']);
    return BarItem(label, v / 100, fmtPercent(v), tone: _marksTone(v), caption: students > 0 ? context.tr('{n} students', {'n': students}) : null);
  }

  Widget student(Json r, int? rank, Tone tone) {
    final name = jStr(r, ['name', 'fullName']);
    final medal = context.area(Area.marigold);
    return PersonRow(
      name: name,
      subtitle: _classLabel(context, r),
      uniqueId: jStr(r, ['uniqueId']),
      avatar: rank != null && rank <= 3
          ? Container(
              width: 40,
              height: 40,
              alignment: Alignment.center,
              decoration: BoxDecoration(color: medal.soft, shape: BoxShape.circle, border: Border.all(color: medal.solid.withValues(alpha: 0.5))),
              child: Text('$rank', style: TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w700, fontSize: 16, color: medal.text)),
            )
          : Avatar(name: name, radius: 20),
      trailing: _percentText(context, jNum(r, ['percentage', 'averagePercentage']) ?? 0, tone),
    );
  }

  return [
    ReportHero(
      area: Area.violet,
      caption: year.isEmpty ? null : '${context.tr('Academic year')} ${ltrIsolate(year)}',
      percent: avg,
      ringColor: toneFill(_marksTone(avg), s),
      headline: context.tr('The school average is {p}.', {'p': percentInText(avg)}),
      detail: pass == null
          ? null
          : pass >= 100
              ? context.tr('Every student passed.')
              : context.tr('{p} of students passed.', {'p': percentInText(pass)}),
    ),
    if (grades.isNotEmpty) ...[
      SectionTitle(context.tr('Grades')),
      AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        child: ColumnChart(
          [
            for (final g in grades)
              ColumnItem(jInt(g, ['count']) / mostGrades,
                  label: ltr(jStr(g, ['grade'])), top: '${jInt(g, ['count'])}', semantics: '${jStr(g, ['grade'])}: ${jInt(g, ['count'])}'),
          ],
          area: Area.violet,
          height: 64,
        ),
      ),
    ],
    if (byClass.isNotEmpty) ...[
      SectionTitle(context.tr('By class'), trailing: _hint(context, context.tr('Lowest first'))),
      BarList([for (final c in byClass) bar(c, _classLabel(context, c))], area: Area.violet),
    ],
    if (bySubject.isNotEmpty) ...[
      SectionTitle(context.tr('By subject'), trailing: _hint(context, context.tr('Lowest first'))),
      BarList([for (final c in bySubject) bar(c, context.subj(jStr(c, ['subjectName', 'subject.name'])))], area: Area.violet),
    ],
    if (needs.isNotEmpty) ...[
      SectionTitle(context.tr('Students who need help')),
      RowGroup(children: [for (final r in needs.take(10)) student(r, null, Tone.bad)]),
    ],
    if (top.isNotEmpty) ...[
      SectionTitle(context.tr('Top students')),
      RowGroup(children: [for (var i = 0; i < top.length && i < 10; i++) student(top[i], i + 1, Tone.good)]),
    ],
  ];
}

// ── Teacher activity ──────────────────────────────────────────────────────

List<Widget> _teachers(BuildContext context, Json d) {
  final rows = jList(d['items'] ?? d['teachers']);
  if (rows.isEmpty) {
    return [_nothingYet(context, Area.slate, context.tr('No teachers yet'), context.tr('Add teachers under People; what they do in the app appears here.'))];
  }
  int? daysOf(Json r) => jNum(r, ['inactiveDays', 'daysSinceLastLogin'])?.toInt();
  final quiet = rows.where((r) => (daysOf(r) ?? 999) > 7).length;
  final questions = rows.fold<int>(0, (a, r) => a + jInt(r, ['questionsOpen']));
  final reports = rows.fold<int>(0, (a, r) => a + jInt(r, ['reportsPending', 'reportRequestsPending']));
  final n = rows.length;
  return [
    ReportHero(
      area: Area.slate,
      caption: _rangeCaption(context, d),
      percent: (n - quiet) / n * 100,
      headline: quiet == 0
          ? context.tr('All {n} teachers used the app this week.', {'n': n})
          : context.tr('{q} of {n} teachers have not opened the app this week.', {'q': quiet, 'n': n}),
      detail: questions + reports == 0
          ? context.tr('No question or report request is waiting.')
          : context.tr('{q} questions and {r} report requests are waiting for an answer.', {'q': questions, 'r': reports}),
    ),
    SectionTitle(context.tr('Teachers')),
    for (final r in rows) Padding(padding: const EdgeInsets.only(bottom: 10), child: _TeacherCard(row: r, days: daysOf(r))),
  ];
}

class _TeacherCard extends StatelessWidget {
  const _TeacherCard({required this.row, required this.days});
  final Json row;
  final int? days;
  @override
  Widget build(BuildContext context) {
    final r = row;
    final name = jStr(r, ['name', 'fullName']);
    final classOf = jStr(r, ['classTeacherOf']);
    final never = jStr(r, ['lastLoginAt']).isEmpty;
    final open = jInt(r, ['questionsOpen']);
    final pending = jInt(r, ['reportsPending', 'reportRequestsPending']);
    final (label, tone) = never
        ? (context.tr('Never signed in'), Tone.bad)
        : days == 0
            ? (context.tr('Active today'), Tone.good)
            : (context.tr('{n} days ago', {'n': days ?? 0}), (days ?? 0) > 7 ? Tone.warn : Tone.neutral);
    final facts = <(IconData, String, int, Area)>[
      (Icons.event_available_rounded, context.tr('Attendance marked'), jInt(r, ['attendanceSessionsMarked', 'attendanceMarked']), Area.leaf),
      (Icons.menu_book_rounded, context.tr('Homework given'), jInt(r, ['homeworkPosted']), Area.sky),
      (Icons.fact_check_rounded, context.tr('Homework checked'), jInt(r, ['submissionsGraded']), Area.violet),
      (Icons.forum_rounded, context.tr('Questions answered'), jInt(r, ['questionsAnswered']), Area.coral),
      (Icons.chat_bubble_rounded, context.tr('Messages sent'), jInt(r, ['messagesSent']), Area.teal),
    ];
    return AppCard(
      padding: const EdgeInsets.fromLTRB(0, 4, 0, 14),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        PersonRow(
          name: name,
          subtitle: classOf.isEmpty ? null : context.tr('Class teacher of {name}', {'name': context.cls(classOf)}),
          uniqueId: classOf.isEmpty ? jStr(r, ['uniqueId']) : null,
          avatar: Avatar(name: name, url: jStr(r, ['avatar']), radius: 20),
          trailing: StatusChip(label, tone: tone),
        ),
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 2, 14, 0),
          child: Wrap(spacing: 6, runSpacing: 6, children: [
            for (final (icon, label, n, area) in facts)
              if (n > 0) FactPill(icon, '$label: ${fmtCount(n)}', area: area),
            if (facts.every((f) => f.$3 == 0)) FactPill(Icons.hotel_rounded, context.tr('Nothing done in the app in this time'), tone: Tone.neutral),
            if (open > 0) FactPill(Icons.hourglass_top_rounded, '${context.tr('Questions waiting')}: $open', tone: Tone.warn),
            if (pending > 0) FactPill(Icons.hourglass_top_rounded, '${context.tr('Report requests waiting')}: $pending', tone: Tone.warn),
          ]),
        ),
      ]),
    );
  }
}

// ── Fee summary ───────────────────────────────────────────────────────────

Tone _feeTone(num rate) => toneForPercent(rate, good: 90, watch: 60);

List<Widget> _fees(BuildContext context, Json d) {
  final billed = jNum(d, ['billed']) ?? 0;
  if (billed <= 0) {
    return [_nothingYet(context, Area.marigold, context.tr('No fee bills yet'), context.tr('When fee bills are made, the money collected and still to come appears here.'))];
  }
  final collected = jNum(d, ['collected']) ?? 0;
  final outstanding = jNum(d, ['outstanding']) ?? 0;
  final rate = jNum(d, ['collectionRate']) ?? (collected / billed * 100);
  final by = asJson(d['byStatus']);
  final byClass = jList(d['byClass']);
  final methods = asJson(d['byMethod']).entries.where((e) => e.value is num && (e.value as num) > 0).toList()
    ..sort((a, b) => (b.value as num).compareTo(a.value as num));
  final methodsTotal = methods.fold<num>(0, (a, e) => a + (e.value as num));
  final months = jList(d['collectionsByMonth']);
  final topMonth = months.fold<num>(1, (m, r) => (jNum(r, ['amount']) ?? 0) > m ? jNum(r, ['amount'])! : m);
  final types = jList(d['byFeeType']);
  final s = Theme.of(context).colorScheme;
  final late = jNum(d, ['overdue']) ?? 0;
  return [
    ReportHero(
      area: Area.marigold,
      percent: rate,
      ringColor: toneFill(_feeTone(rate), s),
      headline: context.tr('{c} of {b} has been collected.', {'c': moneyInText(collected), 'b': moneyInText(billed)}),
      detail: outstanding <= 0
          ? context.tr('Every bill is paid.')
          : context.tr('{o} is still to come from {n} students.', {'o': moneyInText(outstanding), 'n': jInt(d, ['defaulters'])}),
      footer: SplitBar([
        Segment(context.tr('Paid'), jInt(by, ['PAID']), Tone.good),
        Segment(context.tr('Partial'), jInt(by, ['PARTIAL']), Tone.warn),
        Segment(context.tr('Unpaid'), jInt(by, ['UNPAID']), Tone.neutral),
        Segment(context.tr('Overdue'), jInt(by, ['OVERDUE']), Tone.bad),
        Segment(context.tr('Waived'), jInt(by, ['WAIVED']), Tone.info),
      ]),
    ),
    const SizedBox(height: 12),
    StatGrid([
      StatTile(label: context.tr('Still to come'), value: fmtMoney(outstanding), icon: Icons.hourglass_bottom_rounded, area: Area.marigold),
      StatTile(
          label: context.tr('Past the due date'),
          value: fmtMoney(late),
          icon: Icons.warning_amber_rounded,
          color: late > 0 ? toneFill(Tone.bad, s) : toneFill(Tone.good, s)),
      StatTile(label: context.tr('Discounts given'), value: fmtMoney(jNum(d, ['discountsGiven'])), icon: Icons.percent_rounded, area: Area.marigold),
      StatTile(label: context.tr('Students billed'), value: fmtCount(jInt(d, ['students'])), icon: Icons.groups_rounded, area: Area.slate),
    ]),
    if (byClass.isNotEmpty) ...[
      SectionTitle(context.tr('By class')),
      BarList([
        for (final c in byClass)
          () {
            final b = jNum(c, ['billed']) ?? 0;
            final got = jNum(c, ['collected']) ?? 0;
            final left = jNum(c, ['outstanding']) ?? (b - got);
            final p = b <= 0 ? 100.0 : got / b * 100;
            return BarItem(
              _classLabel(context, c),
              p / 100,
              fmtPercent(p.roundToDouble()),
              tone: _feeTone(p),
              caption: left <= 0 ? context.tr('All paid') : context.tr('{o} still to come', {'o': moneyInText(left)}),
            );
          }(),
      ], area: Area.marigold),
    ],
    if (months.length > 1) ...[
      SectionTitle(context.tr('Collected month by month')),
      AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        child: ColumnChart(
          [
            for (final m in months)
              ColumnItem((jNum(m, ['amount']) ?? 0) / topMonth,
                  label: fmtMonthShort(jStr(m, ['month']), context.lang),
                  top: shortAmount(jNum(m, ['amount']) ?? 0),
                  semantics: '${fmtMonthShort(jStr(m, ['month']), context.lang)}: ${fmtMoney(jNum(m, ['amount']))}'),
          ],
          area: Area.marigold,
          height: 64,
        ),
      ),
    ],
    if (methods.isNotEmpty) ...[
      SectionTitle(context.tr('How families paid')),
      BarList([
        for (final e in methods) BarItem(context.tr(statusLabel(e.key)), (e.value as num) / methodsTotal, fmtMoney(e.value as num)),
      ], area: Area.marigold),
    ],
    if (types.length > 1) ...[
      SectionTitle(context.tr('By kind of fee')),
      BarList([
        for (final r in types)
          BarItem(context.tr(statusLabel(jStr(r, ['feeType']))), (jNum(r, ['billed']) ?? 0) <= 0 ? 0 : (jNum(r, ['collected']) ?? 0) / jNum(r, ['billed'])!,
              fmtMoney(jNum(r, ['collected']))),
      ], area: Area.marigold),
    ],
  ];
}

// ── Platform analytics (super admin) ──────────────────────────────────────

List<Widget> _platform(BuildContext context, Json d) {
  final schools = asJson(d['schools']);
  final users = asJson(d['users']);
  final status = asJson(schools['byStatus']);
  final total = jInt(schools, ['total']);
  final people = jInt(users, ['total']);
  List<MapEntry<String, num>> counts(dynamic m) =>
      [for (final e in asJson(m).entries) if (e.value is num && (e.value as num) > 0) MapEntry(e.key, e.value as num)]..sort((a, b) => b.value.compareTo(a.value));
  List<BarItem> bars(List<MapEntry<String, num>> rows, {bool translate = true}) {
    final most = rows.fold<num>(1, (m, e) => e.value > m ? e.value : m);
    return [for (final e in rows) BarItem(translate ? context.tr(statusLabel(e.key)) : e.key, e.value / most, fmtCount(e.value))];
  }

  const roleNames = {
    'STUDENT': 'Students',
    'PARENT': 'Parents',
    'TEACHER': 'Teachers',
    'PRINCIPAL': 'Principals',
    'ADMIN': 'Administration',
    'DRIVER': 'Drivers',
    'ALUMNI': 'Alumni',
    'CASHIER': 'Cashiers',
    'SUPER_CASHIER': 'Super cashiers',
    'SUPER_ADMIN': 'Super admins',
  };
  final mixed = status.values.where((v) => v is num && v > 0).length > 1;
  final plans = counts(schools['byPlan']);
  final kinds = counts(schools['byType']);
  final roles = counts(users['byRole']);
  final places = jList(d['locations'])..sort((a, b) => jInt(b, ['users']).compareTo(jInt(a, ['users'])));
  final sent = jList(jAt(d, 'growth.notifications'));
  final mostSent = sent.fold<int>(1, (m, r) => jInt(r, ['count']) > m ? jInt(r, ['count']) : m);
  return [
    ReportHero(
      area: Area.indigo,
      icon: Icons.insights_rounded,
      caption: _rangeCaption(context, d),
      headline: context.tr('{s} schools and {u} people are on Acadivo.', {'s': fmtCount(total), 'u': fmtCount(people)}),
      detail: context.tr('New in this time: {s} schools, {u} people.', {'s': fmtCount(jInt(schools, ['newInRange'])), 'u': fmtCount(jInt(users, ['newInRange']))}),
      // All schools in one state: nothing to compare.
      footer: !mixed
          ? null
          : SplitBar([
        Segment(context.tr('Active'), jInt(status, ['ACTIVE']), Tone.good),
        Segment(context.tr('Pending'), jInt(status, ['PENDING']), Tone.warn),
        Segment(context.tr('Suspended'), jInt(status, ['SUSPENDED']), Tone.bad),
        Segment(context.tr('Inactive'), jInt(status, ['INACTIVE']), Tone.neutral),
      ]),
    ),
    SectionTitle(context.tr('People using the app')),
    StatGrid([
      StatTile(label: context.tr('Active today'), value: fmtCount(jInt(users, ['active.dau'])), icon: Icons.today_rounded, area: Area.leaf),
      StatTile(label: context.tr('Active this week'), value: fmtCount(jInt(users, ['active.wau'])), icon: Icons.date_range_rounded, area: Area.indigo),
      StatTile(label: context.tr('Active this month'), value: fmtCount(jInt(users, ['active.mau'])), icon: Icons.calendar_month_rounded, area: Area.indigo),
      StatTile(label: context.tr('Never signed in'), value: fmtCount(jInt(users, ['neverLoggedIn'])), icon: Icons.person_off_rounded, area: Area.slate),
    ]),
    if (plans.isNotEmpty) ...[
      SectionTitle(context.tr('Schools by plan')),
      BarList(bars(plans), area: Area.marigold),
    ],
    if (roles.isNotEmpty) ...[
      SectionTitle(context.tr('People by role')),
      BarList(bars([for (final e in roles) MapEntry(context.tr(roleNames[e.key] ?? statusLabel(e.key)), e.value)], translate: false), area: Area.slate),
    ],
    if (kinds.length > 1) ...[
      SectionTitle(context.tr('Kinds of school')),
      BarList(bars(kinds), area: Area.pine),
    ],
    if (places.isNotEmpty) ...[
      SectionTitle(context.tr('Cities')),
      RowGroup(children: [
        for (final p in places.take(12))
          ListRow(
            title: jStr(p, ['city']),
            subtitle: jStr(p, ['province']),
            area: Area.pine,
            icon: Icons.location_city_rounded,
            trailing: Text(
              context.tr('{s} schools · {u} people', {'s': fmtCount(jInt(p, ['schools'])), 'u': fmtCount(jInt(p, ['users']))}),
              style: Theme.of(context).textTheme.labelMedium,
            ),
          ),
      ]),
    ],
    SectionTitle(context.tr('Activity in this time')),
    StatGrid([
      StatTile(label: context.tr('Sign-ins'), value: fmtCount(jInt(d, ['activity.logins.inRange'])), icon: Icons.login_rounded, area: Area.pine),
      StatTile(label: context.tr('Notifications sent'), value: fmtCount(jInt(d, ['activity.notifications.inRange'])), icon: Icons.notifications_rounded, area: Area.rose),
      StatTile(label: context.tr('Messages sent'), value: fmtCount(jInt(d, ['activity.messages.inRange'])), icon: Icons.chat_bubble_rounded, area: Area.teal),
    ]),
    if (sent.length > 2) ...[
      SectionTitle(context.tr('Notifications day by day')),
      AppCard(
        padding: const EdgeInsets.fromLTRB(14, 14, 14, 12),
        child: ColumnChart(
          [
            for (final r in sent)
              ColumnItem(jInt(r, ['count']) / mostSent,
                  top: sent.length <= 10 ? '${jInt(r, ['count'])}' : null,
                  label: sent.length <= 10 ? fmtDayMonth(jDate(r, ['date']), context.lang) : null,
                  semantics: '${fmtDate(jDate(r, ['date']), context.lang)}: ${jInt(r, ['count'])}'),
          ],
          area: Area.rose,
          height: 64,
          maxColumnWidth: 56,
          startLabel: sent.length > 10 ? fmtDayMonth(jDate(sent.first, ['date']), context.lang) : null,
          endLabel: sent.length > 10 ? fmtDayMonth(jDate(sent.last, ['date']), context.lang) : null,
        ),
      ),
    ],
  ];
}
