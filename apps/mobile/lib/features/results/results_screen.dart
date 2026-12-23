import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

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
        appBar: AppBar(
          title: Text(title ?? context.tr('Results')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Report cards')), Tab(text: context.tr('Test marks'))]),
        ),
        body: TabBarView(children: [
          PagedList(
            path: resultsPath,
            hints: const ['results'],
            emptyMessage: context.tr('No result has been published yet'),
            emptyIcon: Icons.emoji_events_outlined,
            itemBuilder: (context, r, _) {
              final t = Theme.of(context);
              final pct = jNum(r, ['percentage']) ?? 0;
              return AppCard(
                onTap: () => push(context, ResultDetailScreen(path: '$resultsPath/${jId(r)}', summary: r)),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                      child: Text('${context.tr(statusLabel(jStr(r, ['term'])))} · ${ltr(jStr(r, ['academicYear']))}',
                          style: t.textTheme.titleSmall),
                    ),
                    StatusChip(jStr(r, ['status'])),
                  ]),
                  const SizedBox(height: 8),
                  Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text(fmtPercent(pct), style: t.textTheme.headlineSmall?.copyWith(height: 1.2)),
                    const SizedBox(width: 10),
                    Text('${context.tr('Grade')} ${jStr(r, ['grade'], '—')}', style: t.textTheme.titleMedium),
                    const Spacer(),
                    if (jNum(r, ['rank']) != null)
                      Text(context.tr('Position {n}', {'n': jNum(r, ['rank'])}), style: t.textTheme.labelLarge),
                  ]),
                  const SizedBox(height: 8),
                  PercentBar(percent: pct),
                  const SizedBox(height: 6),
                  Text(ltr('${jStr(r, ['obtainedMarks'])} / ${jStr(r, ['totalMarks'])}'), style: t.textTheme.bodySmall),
                ]),
              );
            },
          ),
          PagedList(
            path: marksPath,
            hints: const ['marks'],
            emptyMessage: context.tr('No marks yet'),
            emptyIcon: Icons.grading_outlined,
            itemBuilder: (context, m, _) {
              final t = Theme.of(context);
              final pct = jNum(m, ['percentage']) ?? 0;
              return AppCard(
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(jStr(m, ['subject.name']), style: t.textTheme.titleSmall),
                      Text(
                          '${jStr(m, ['exam.name'], context.tr(statusLabel(jStr(m, ['examType']))))} · ${fmtDate(jDate(m, ['createdAt']), context.lang)}',
                          style: t.textTheme.bodySmall),
                      const SizedBox(height: 6),
                      PercentBar(percent: pct),
                    ]),
                  ),
                  const SizedBox(width: 14),
                  Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    Text('${jStr(m, ['obtainedMarks'])}/${jStr(m, ['totalMarks'])}', style: t.textTheme.titleMedium),
                    Text(jStr(m, ['grade']), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.primary)),
                  ]),
                ]),
              );
            },
          ),
        ]),
      ),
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
      appBar: AppBar(
          title: Text('${context.tr(statusLabel(jStr(summary, ['term'])))} · ${ltr(jStr(summary, ['academicYear']))}')),
      body: ResourceView(
        path: path,
        builder: (context, d, _) {
          final r = d.map;
          final t = Theme.of(context);
          final details = jList(r['resultDetails'] ?? r['details']);
          return ListView(padding: kPagePadding, children: [
            AppCard(
              child: Column(children: [
                InfoRow(context.tr('Total'), ltr('${jStr(r, ['obtainedMarks'])} / ${jStr(r, ['totalMarks'])}'), bold: true),
                InfoRow(context.tr('Percentage'), fmtPercent(jNum(r, ['percentage']))),
                InfoRow(context.tr('Grade'), jStr(r, ['grade'])),
                if (jNum(r, ['rank']) != null) InfoRow(context.tr('Position in class'), jStr(r, ['rank'])),
                InfoRow(context.tr('Class'), [jStr(r, ['class.name']), jStr(r, ['section.name'])].where((e) => e.isNotEmpty).join(' - ')),
              ]),
            ),
            SectionTitle(context.tr('Subjects')),
            for (final s in details)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: AppCard(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  child: Row(children: [
                    Expanded(child: Text(jStr(s, ['subject.name']), style: t.textTheme.titleSmall)),
                    Text('${jStr(s, ['obtainedMarks'])}/${jStr(s, ['totalMarks'])}', style: t.textTheme.bodyMedium),
                    const SizedBox(width: 12),
                    SizedBox(
                        width: 34,
                        child: Text(jStr(s, ['grade']),
                            textAlign: TextAlign.end, style: t.textTheme.titleSmall?.copyWith(color: AppTheme.seed))),
                  ]),
                ),
              ),
            if (jStr(r, ['teacherRemarks']).isNotEmpty) ...[
              SectionTitle(context.tr('Teacher remarks')),
              AppCard(child: Text(jStr(r, ['teacherRemarks']))),
            ],
            if (jStr(r, ['principalRemarks']).isNotEmpty) ...[
              SectionTitle(context.tr('Principal remarks')),
              AppCard(child: Text(jStr(r, ['principalRemarks']))),
            ],
          ]);
        },
      ),
    );
  }
}
