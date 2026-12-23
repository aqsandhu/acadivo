/// Principal + administration: the grading scheme and compiling / publishing
/// term results for a class. Students and parents see results only after
/// they are published.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/class_section.dart';
import '../../services/app_actions.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

/// "2026-2027": the Pakistani school year starts in April.
String currentAcademicYear([DateTime? now]) {
  final d = now ?? DateTime.now();
  return d.month >= 4 ? '${d.year}-${d.year + 1}' : '${d.year - 1}-${d.year}';
}

const resultTerms = ['FIRST', 'SECOND', 'THIRD', 'FINAL'];

String _pct(num? v) {
  if (v == null) return '—';
  // 89.99 (top of a band) reads as 90%, not 90.0%.
  final r = (v * 10).round() / 10;
  return '${r % 1 == 0 ? r.toInt() : r.toStringAsFixed(1)}%';
}

/// The school's grading schemes (grade bands); one is the default.
class GradingSchemesScreen extends ConsumerStatefulWidget {
  const GradingSchemesScreen({super.key});
  @override
  ConsumerState<GradingSchemesScreen> createState() => _GradingSchemesScreenState();
}

class _GradingSchemesScreenState extends ConsumerState<GradingSchemesScreen> {
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _makeDefault(Json s) async {
    if (!await confirm(context, context.tr('Use "{name}" for new results?', {'name': jStr(s, ['name'])}))) return;
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).setDefaultGradingScheme(jId(s)),
        success: context.tr('Default grading scheme changed'));
    if (ok) await _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Grading scheme'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.gradingSchemes,
        builder: (context, d, _) {
          final rows = d.list(const ['schemes', 'gradingSchemes']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              EmptyState(
                  message: context.tr('No grading scheme yet. The standard A–F scale is used.'), icon: Icons.rule_rounded),
            ]);
          }
          return ListView.separated(
            padding: kPagePadding,
            itemCount: rows.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final s = rows[i];
              final isDefault = jBool(s, ['isDefault']);
              final bands = jList(s['grades']);
              return AppCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(s, ['name']), style: t.textTheme.titleSmall),
                        Text(jStr(s, ['academicYear']), style: t.textTheme.bodySmall),
                      ]),
                    ),
                    if (isDefault)
                      StatusChip(context.tr('Default'), tone: Tone.good)
                    else
                      TextButton(onPressed: () => _makeDefault(s), child: Text(context.tr('Make default'))),
                  ]),
                  const SizedBox(height: 6),
                  InfoRow(context.tr('Pass mark'), _pct(jNum(s, ['passPercentage']))),
                  if (jBool(s, ['requirePassInEachSubject']))
                    Text(context.tr('Must pass every subject'), style: t.textTheme.bodySmall),
                  if (bands.isNotEmpty) ...[
                    const Divider(height: 18),
                    Wrap(spacing: 8, runSpacing: 8, children: [
                      for (final b in bands)
                        Chip(
                          visualDensity: VisualDensity.compact,
                          label: Text(
                            '${jStr(b, ['grade'])}  ${_pct(jNum(b, ['minPercentage']))}–${_pct(jNum(b, ['maxPercentage']))}',
                            textDirection: TextDirection.ltr,
                          ),
                        ),
                    ]),
                  ],
                ]),
              );
            },
          );
        },
      ),
    );
  }
}

/// Compile results from the entered marks, then publish them for one class.
class ResultsPublishScreen extends ConsumerStatefulWidget {
  const ResultsPublishScreen({super.key, required this.classSection});
  final ClassSection classSection;
  @override
  ConsumerState<ResultsPublishScreen> createState() => _ResultsPublishScreenState();
}

class _ResultsPublishScreenState extends ConsumerState<ResultsPublishScreen> {
  String _term = 'FIRST';
  final _year = TextEditingController(text: currentAcademicYear());
  String? _busy;
  Json? _last;
  int _listVersion = 0;

  @override
  void dispose() {
    _year.dispose();
    super.dispose();
  }

  String get _yearValue => _year.text.trim();

  bool _yearOk() {
    if (RegExp(r'^\d{4}(-\d{4})?$').hasMatch(_yearValue)) return true;
    showToast(context, context.tr('Enter the year like 2026-2027'), error: true);
    return false;
  }

  Future<void> _run(String what) async {
    if (!_yearOk()) return;
    final cs = widget.classSection;
    final actions = ref.read(actionsProvider);
    if (what != 'compile' &&
        !await confirm(
            context,
            context.tr(what == 'publish'
                ? 'Publish these results? Students and parents will be notified.'
                : 'Hide these results from students and parents?'))) {
      return;
    }
    if (!mounted) return;
    setState(() => _busy = what);
    final ok = await guard(
      context,
      () async {
        if (what == 'compile') {
          final r = await actions.compileResults(
              classId: cs.classId, sectionId: cs.sectionId, academicYear: _yearValue, term: _term);
          if (mounted) setState(() => _last = r);
        } else {
          await actions.publishResults(
              classId: cs.classId, sectionId: cs.sectionId, academicYear: _yearValue, term: _term, publish: what == 'publish');
        }
      },
      success: context.tr(switch (what) {
        'compile' => 'Results compiled',
        'publish' => 'Results published',
        _ => 'Results hidden',
      }),
    );
    if (!mounted) return;
    setState(() {
      _busy = null;
      if (ok) _listVersion++;
    });
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final cs = widget.classSection;
    final last = _last;
    return Scaffold(
      appBar: AppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(context.tr('Results'), style: t.textTheme.titleMedium),
          Text(cs.label, style: t.textTheme.bodySmall),
        ]),
      ),
      body: PagedList(
        key: ValueKey('results-$_term-$_yearValue-$_listVersion'),
        path: ApiConstants.results,
        query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'term': _term, 'academicYear': _yearValue},
        hints: const ['results'],
        emptyMessage: context.tr('No results yet. Compile them after marks are entered.'),
        emptyIcon: Icons.emoji_events_outlined,
        header: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [
            Expanded(
              child: AppDropdown<String>(
                key: const Key('results-term'),
                value: _term,
                isExpanded: true,
                decoration: InputDecoration(labelText: context.tr('Term')),
                items: [for (final x in resultTerms) DropdownMenuItem(value: x, child: Text(context.tr(statusLabel(x))))],
                onChanged: (v) => setState(() => _term = v ?? _term),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextField(
                key: const Key('results-year'),
                controller: _year,
                keyboardType: TextInputType.datetime,
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(labelText: context.tr('Academic year')),
                onSubmitted: (_) => setState(() {}),
              ),
            ),
          ]),
          const SizedBox(height: 12),
          BusyButton(
            key: const Key('results-compile'),
            label: context.tr('Compile results'),
            icon: Icons.calculate_outlined,
            busy: _busy == 'compile',
            onPressed: _busy == null ? () => _run('compile') : null,
          ),
          const SizedBox(height: 8),
          Row(children: [
            Expanded(
              child: OutlinedButton.icon(
                key: const Key('results-publish'),
                onPressed: _busy == null ? () => _run('publish') : null,
                icon: const Icon(Icons.campaign_outlined),
                label: Text(context.tr('Publish')),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: OutlinedButton.icon(
                onPressed: _busy == null ? () => _run('unpublish') : null,
                icon: const Icon(Icons.visibility_off_outlined),
                label: Text(context.tr('Hide')),
              ),
            ),
          ]),
          if (last != null) ...[
            const SizedBox(height: 12),
            AppCard(
              color: AppTheme.success.withValues(alpha: 0.1),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr('{n} results compiled', {'n': jInt(last, ['compiled'])}), style: t.textTheme.titleSmall),
                InfoRow(context.tr('Passed'), '${jInt(last, ['passed'])}'),
                InfoRow(context.tr('Failed'), '${jInt(last, ['failed'])}'),
                InfoRow(context.tr('Class average'), _pct(jNum(last, ['classAverage']))),
              ]),
            ),
          ],
          const SizedBox(height: 8),
          SectionTitle(context.tr('Results')),
        ]),
        itemBuilder: (context, r, _) {
          final published = jBool(r, ['isPublished']);
          return Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: AppCard(
              child: Row(children: [
                CircleAvatar(child: Text(jStr(r, ['rank'], '–'))),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(jName(r['student'], jStr(r, ['studentName'])), style: t.textTheme.titleSmall),
                    Text('${_pct(jNum(r, ['percentage']))} · ${jStr(r, ['grade'])}', style: t.textTheme.bodySmall),
                  ]),
                ),
                Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  StatusChip(jStr(r, ['status'], 'PENDING')),
                  const SizedBox(height: 4),
                  Text(context.tr(published ? 'Published' : 'Not published'), style: t.textTheme.bodySmall),
                ]),
              ]),
            ),
          );
        },
      ),
    );
  }
}
