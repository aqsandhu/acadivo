import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../attendance/class_life.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

num? _percentOf(Json j) {
  final p = jNum(j, ['percentage']);
  if (p != null) return p;
  final got = jNum(j, ['obtainedMarks']);
  final total = jNum(j, ['totalMarks']);
  return got == null || total == null || total == 0 ? null : got * 100 / total;
}

/// "393 / 600" with the first number strong; always left-to-right.
class _Marks extends StatelessWidget {
  const _Marks(this.j, {this.big = false});
  final Json j;
  final bool big;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final strong = (big ? t.textTheme.titleLarge : t.textTheme.titleSmall)?.copyWith(fontFamily: AppTheme.headingFont, height: 1.2);
    return Text.rich(
      TextSpan(children: [
        TextSpan(text: jStr(j, ['obtainedMarks'], '—'), style: strong),
        TextSpan(
            text: ' / ${jStr(j, ['totalMarks'], '—')}',
            style: t.textTheme.bodySmall?.copyWith(fontFamily: AppTheme.bodyFont, height: 1.2)),
      ]),
      textDirection: TextDirection.ltr,
    );
  }
}

/// Results (term report cards) + individual test marks, for student & parent.
class ResultsScreen extends StatelessWidget {
  const ResultsScreen({super.key, required this.resultsPath, required this.marksPath, this.title});
  final String resultsPath;
  final String marksPath;
  final String? title;

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AreaAppBar(
          title: Text(title ?? context.tr('Results')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Report cards')), Tab(text: context.tr('Test marks'))]),
        ),
        body: TabBarView(children: [
          PagedList(
            path: resultsPath,
            hints: const ['results'],
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.violet,
              title: context.tr('No result has been published yet'),
              message: context.tr('When the school publishes a result, the report card will appear here.'),
            ),
            itemBuilder: (context, r, _) => Padding(
              padding: const EdgeInsets.only(bottom: 2),
              child: _ReportCard(
                result: r,
                onTap: () => push(context, ResultDetailScreen(path: '$resultsPath/${jId(r)}', summary: r)),
              ),
            ),
          ),
          PagedList(
            path: marksPath,
            hints: const ['marks'],
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.violet,
              title: context.tr('No marks yet'),
              message: context.tr('Marks of class tests and exams will appear here as teachers enter them.'),
            ),
            itemBuilder: (context, m, _) => _MarkRow(mark: m),
          ),
        ]),
      ),
    );
  }
}

/// One term's report card: ring with the percentage, grade, position, marks.
class _ReportCard extends StatelessWidget {
  const _ReportCard({required this.result, required this.onTap});
  final Json result;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final r = result;
    final t = Theme.of(context);
    final pct = _percentOf(r) ?? 0;
    final rank = jNum(r, ['rank']);
    final status = jStr(r, ['status']);
    // A small phone or large text leaves the middle column too narrow for "Position 3" beside the
    // ring and the grade: there the chips get the card's whole width, under the row.
    final tight = MediaQuery.sizeOf(context).width / MediaQuery.textScalerOf(context).scale(1) < 340;
    final chips = Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
      if (status.isNotEmpty) StatusChip(status),
      if (rank != null) StatusChip(context.tr('Position {n}', {'n': rank}), tone: Tone.info, icon: Icons.emoji_events_rounded),
    ]);
    final row = Row(children: [
      ProgressRing(percent: pct, size: tight ? 60 : 76, stroke: tight ? 7 : 8, label: fmtPercent(pct)),
      SizedBox(width: tight ? 12 : 16),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${context.tr(statusLabel(jStr(r, ['term'])))} · ${ltr(jStr(r, ['academicYear']))}',
              style: t.textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
          const SizedBox(height: 4),
          _Marks(r),
          if (!tight) ...[const SizedBox(height: 8), chips],
        ]),
      ),
      const SizedBox(width: 8),
      GradeBadge(jStr(r, ['grade']), percent: pct, size: 44),
      // The whole card opens the report; on a tight card the arrow's room goes to the term and year.
      if (!tight) ...[const SizedBox(width: 2), const Chevron()],
    ]);
    return AppCard(
      onTap: onTap,
      padding: EdgeInsetsDirectional.fromSTEB(tight ? 14 : 16, 16, tight ? 14 : 12, 16),
      child: tight && (status.isNotEmpty || rank != null)
          ? Column(crossAxisAlignment: CrossAxisAlignment.start, children: [row, const SizedBox(height: 10), chips])
          : row,
    );
  }
}

/// "Mid-Term — Science" → "Mid-Term" when the subject is already the row's title.
String _examName(BuildContext context, Json m) {
  final name = jStr(m, ['exam.name'], context.tr(statusLabel(jStr(m, ['examType']))));
  final subject = jStr(m, ['subject.name']);
  if (subject.isEmpty || !name.endsWith(subject)) return context.named(name);
  final short = name.substring(0, name.length - subject.length).replaceFirst(RegExp(r'[\s\-–—:·|]+$'), '');
  return context.named(short.isEmpty ? name : short);
}

/// One test: subject, exam and date, a bar, marks and the grade.
class _MarkRow extends StatelessWidget {
  const _MarkRow({required this.mark});
  final Json mark;
  @override
  Widget build(BuildContext context) {
    final m = mark;
    final t = Theme.of(context);
    final pct = _percentOf(m) ?? 0;
    return AppCard(
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(context.subj(jStr(m, ['subject.name'])), style: t.textTheme.titleSmall, maxLines: 1, overflow: TextOverflow.ellipsis),
                  Text(
                    [
                      _examName(context, m),
                      fmtDate(jDate(m, ['exam.startDate', 'createdAt']), context.lang),
                    ].where((e) => e.isNotEmpty).dots(context.isUrdu),
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: t.textTheme.bodySmall,
                  ),
                ]),
              ),
              const SizedBox(width: 10),
              _Marks(m),
            ]),
            const SizedBox(height: 8),
            PercentBar(percent: pct, color: percentColor(context, pct)),
          ]),
        ),
        const SizedBox(width: 12),
        GradeBadge(jStr(m, ['grade']), percent: pct),
      ]),
    );
  }
}

class ResultDetailScreen extends StatelessWidget {
  const ResultDetailScreen({super.key, required this.path, required this.summary});
  final String path;
  final Json summary;
  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(
          title: Text('${context.tr(statusLabel(jStr(summary, ['term'])))} · ${ltr(jStr(summary, ['academicYear']))}')),
      body: ResourceView(
        path: path,
        builder: (context, d, _) {
          final r = d.map;
          final t = Theme.of(context);
          final s = t.colorScheme;
          final violet = context.area(Area.violet);
          final details = jList(r['resultDetails'] ?? r['details']);
          final pct = _percentOf(r) ?? 0;
          final rank = jNum(r, ['rank']);
          final status = jStr(r, ['status']);
          final cls = context.cls([jStr(r, ['class.name']), jStr(r, ['section.name'])].where((e) => e.isNotEmpty).join(' - '));
          Json? best;
          Json? weakest;
          for (final x in details) {
            final p = _percentOf(x);
            if (p == null) continue;
            if (best == null || p > _percentOf(best)!) best = x;
            if (weakest == null || p < _percentOf(weakest)!) weakest = x;
          }
          return ListView(padding: kPagePadding, children: [
            AppCard(
              padding: const EdgeInsets.all(18),
              child: Column(children: [
                Row(children: [
                  ProgressRing(percent: pct, size: 104, stroke: 11, label: fmtPercent(pct)),
                  const SizedBox(width: 18),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(context.tr('Total'), style: t.textTheme.bodySmall),
                      _Marks(r, big: true),
                      const SizedBox(height: 8),
                      Wrap(spacing: 6, runSpacing: 6, children: [
                        if (status.isNotEmpty) StatusChip(status),
                        if (cls.isNotEmpty) StatusChip(cls, tone: Tone.neutral),
                      ]),
                    ]),
                  ),
                ]),
                const SizedBox(height: 16),
                Container(
                  padding: const EdgeInsets.symmetric(vertical: 12),
                  decoration: BoxDecoration(color: violet.soft, borderRadius: BorderRadius.circular(14)),
                  child: IntrinsicHeight(
                    child: Row(children: [
                      Expanded(child: _Fact(label: context.tr('Percentage'), value: fmtPercent(jNum(r, ['percentage'])))),
                      VerticalDivider(width: 1, color: violet.solid.withValues(alpha: 0.2)),
                      Expanded(child: _Fact(label: context.tr('Grade'), value: jStr(r, ['grade'], '—'))),
                      if (rank != null) ...[
                        VerticalDivider(width: 1, color: violet.solid.withValues(alpha: 0.2)),
                        Expanded(child: _Fact(label: context.tr('Position in class'), value: '$rank')),
                      ],
                    ]),
                  ),
                ),
              ]),
            ),
            if (best != null && weakest != null && details.length > 1 && _percentOf(best) != _percentOf(weakest)) ...[
              const SizedBox(height: 12),
              // Side by side; one under the other when the phone is narrow or its text large, so
              // the subject's name is never cut.
              Builder(builder: (context) {
                final first = _Highlight(
                    tone: Tone.good, icon: Icons.star_rounded, label: context.tr('Best subject'), value: context.subj(jStr(best, ['subject.name'])));
                final second = _Highlight(
                    tone: Tone.warn,
                    icon: Icons.trending_up_rounded,
                    label: context.tr('Needs more work'),
                    value: context.subj(jStr(weakest, ['subject.name'])));
                final cramped = MediaQuery.sizeOf(context).width / (MediaQuery.textScalerOf(context).scale(10) / 10) < 340;
                return cramped
                    ? Column(key: const Key('result-highlights-stacked'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [first, const SizedBox(height: 10), second])
                    : Row(children: [Expanded(child: first), const SizedBox(width: 12), Expanded(child: second)]);
              }),
            ],
            SectionTitle(context.tr('Subjects')),
            AppCard(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Column(children: [
                for (var i = 0; i < details.length; i++) ...[
                  if (i > 0) const Divider(height: 1, indent: 14, endIndent: 14),
                  _SubjectRow(detail: details[i]),
                ],
              ]),
            ),
            if (jStr(r, ['teacherRemarks']).isNotEmpty) ...[
              SectionTitle(context.tr('Teacher remarks')),
              _Remark(text: jStr(r, ['teacherRemarks']), color: violet.solid),
            ],
            if (jStr(r, ['principalRemarks']).isNotEmpty) ...[
              SectionTitle(context.tr('Principal remarks')),
              _Remark(text: jStr(r, ['principalRemarks']), color: s.primary),
            ],
          ]);
        },
      ),
    );
  }
}

class _Fact extends StatelessWidget {
  const _Fact({required this.label, required this.value});
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(mainAxisSize: MainAxisSize.min, children: [
      FittedBox(
        fit: BoxFit.scaleDown,
        child: Text(value,
            maxLines: 1,
            textDirection: TextDirection.ltr,
            style: TextStyle(
                fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 20, height: 1.2, color: context.area(Area.violet).text)),
      ),
      const SizedBox(height: 2),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 4),
        // A single word ("Percentage") shrinks rather than break in the middle.
        child: label.trim().contains(' ')
            ? Text(label, textAlign: TextAlign.center, maxLines: 2, style: t.textTheme.bodySmall)
            : FittedBox(fit: BoxFit.scaleDown, child: Text(label, maxLines: 1, style: t.textTheme.bodySmall)),
      ),
    ]);
  }
}

class _Highlight extends StatelessWidget {
  const _Highlight({required this.tone, required this.icon, required this.label, required this.value});
  final Tone tone;
  final IconData icon;
  final String label;
  final String value;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return AppCard(
      padding: const EdgeInsets.all(12),
      child: Row(children: [
        Container(
          width: 36,
          height: 36,
          decoration: BoxDecoration(color: tone.soft(s), borderRadius: BorderRadius.circular(11)),
          child: Icon(icon, size: 20, color: tone.color(s)),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            Text(value, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
          ]),
        ),
      ]),
    );
  }
}

/// A subject of a report card: name, bar, marks, grade badge.
class _SubjectRow extends StatelessWidget {
  const _SubjectRow({required this.detail});
  final Json detail;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final pct = _percentOf(detail) ?? 0;
    final remarks = jStr(detail, ['remarks']);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Expanded(
                  child: Text(context.subj(jStr(detail, ['subject.name'])), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall)),
              const SizedBox(width: 8),
              _Marks(detail),
            ]),
            const SizedBox(height: 6),
            PercentBar(percent: pct, color: percentColor(context, pct)),
            if (remarks.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(remarks, textDirection: textDirectionOf(remarks), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.bodySmall, remarks))),
          ]),
        ),
        const SizedBox(width: 12),
        GradeBadge(jStr(detail, ['grade']), percent: pct, size: 38),
      ]),
    );
  }
}

/// A remark as a quote with a coloured bar on the start side.
class _Remark extends StatelessWidget {
  const _Remark({required this.text, required this.color});
  final String text;
  final Color color;
  @override
  Widget build(BuildContext context) => AppCard(
        padding: EdgeInsets.zero,
        child: IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Container(width: 4, color: color),
            Expanded(child: Padding(padding: const EdgeInsets.all(14), child: Text(text,
                        textDirection: switch (startsRtl(text)) { true => TextDirection.rtl, false => TextDirection.ltr, null => null },
                        style: Theme.of(context).textTheme.bodyLarge))),
          ]),
        ),
      );
}
