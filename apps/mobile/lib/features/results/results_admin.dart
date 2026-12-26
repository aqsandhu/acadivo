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
import '../common/report_charts.dart' show FactPill;
import '../common/widgets.dart';
import '../school/admin_parts.dart';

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
    if (!await confirm(context, context.tr('Use "{name}" for new results?', {'name': context.named(jStr(s, ['name']))}))) return;
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).setDefaultGradingScheme(jId(s)),
        success: context.tr('Default grading scheme changed'));
    if (ok) await _view.currentState?.reload();
  }

  /// Grade letters get a colour by how good they are: top violet, bottom coral.
  Area _bandArea(int i, int n) => i == n - 1 && n > 1 ? Area.coral : (i == 0 ? Area.violet : Area.indigo);

  Widget _scheme(Json s) {
    final t = Theme.of(context);
    final isDefault = jBool(s, ['isDefault']);
    final bands = jList(s['grades']);
    return AppCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          AreaIcon.soft(Area.violet, Icons.emoji_events_rounded, size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.named(jStr(s, ['name'])), style: t.textTheme.titleMedium),
              if (jStr(s, ['academicYear']).isNotEmpty) Text(ltr(jStr(s, ['academicYear'])), style: t.textTheme.bodySmall),
            ]),
          ),
          if (isDefault) StatusChip(context.tr('In use'), tone: Tone.good, icon: Icons.check_circle_rounded),
        ]),
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 6, children: [
          FactPill(Icons.flag_rounded, context.tr('Pass from {percent}', {'percent': _pct(jNum(s, ['passPercentage']))}), area: Area.violet),
          if (jBool(s, ['requirePassInEachSubject'])) FactPill(Icons.rule_rounded, context.tr('Must pass every subject'), area: Area.slate),
        ]),
        if (bands.isNotEmpty) ...[
          const SizedBox(height: 12),
          for (var i = 0; i < bands.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Row(children: [
                TextBadge(jStr(bands[i], ['grade']), area: _bandArea(i, bands.length), size: 34),
                const SizedBox(width: 12),
                Expanded(
                  child: ClipRRect(
                    borderRadius: BorderRadius.circular(6),
                    child: LinearProgressIndicator(
                      value: ((jNum(bands[i], ['maxPercentage']) ?? 0) / 100).clamp(0.0, 1.0).toDouble(),
                      minHeight: 8,
                      color: context.area(_bandArea(i, bands.length)).solid.withValues(alpha: 0.75),
                      backgroundColor: t.colorScheme.surfaceContainerHighest,
                    ),
                  ),
                ),
                const SizedBox(width: 12),
                SizedBox(
                  width: 96,
                  child: Text('${_pct(jNum(bands[i], ['minPercentage']))} – ${_pct(jNum(bands[i], ['maxPercentage']))}',
                      textDirection: TextDirection.ltr,
                      textAlign: TextAlign.end,
                      style: t.textTheme.bodySmall?.copyWith(fontFeatures: const [FontFeature.tabularFigures()])),
                ),
              ]),
            ),
        ],
        if (!isDefault) ...[
          const SizedBox(height: 6),
          OutlinedButton.icon(
            key: Key('scheme-default-${jId(s)}'),
            onPressed: () => _makeDefault(s),
            icon: const Icon(Icons.check_rounded, size: 20),
            label: Text(context.tr('Make default')),
          ),
        ],
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Grading scheme'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.gradingSchemes,
        builder: (context, d, _) {
          final rows = d.list(const ['schemes', 'gradingSchemes']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 40),
              FriendlyEmpty(area: Area.violet, message: context.tr('No grading scheme yet. The standard A–F scale is used.')),
            ]);
          }
          // The scheme in use first.
          final sorted = [...rows.where((s) => jBool(s, ['isDefault'])), ...rows.where((s) => !jBool(s, ['isDefault']))];
          return ListView(padding: kPagePadding, children: [
            ScreenBanner(
              key: const Key('grading-banner'),
              area: Area.violet,
              icon: Icons.grade_rounded,
              headline: sorted.length == 1 ? context.tr('1 grading scheme') : context.tr('{n} grading schemes', {'n': fmtCount(sorted.length)}),
              detail: context.tr('How percentages become grades on result cards.'),
            ),
            const SizedBox(height: 12),
            for (final s in sorted) Padding(padding: const EdgeInsets.only(bottom: 12), child: _scheme(s)),
          ]);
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

  Widget _step(int n, String title, String about, Widget action) {
    final t = Theme.of(context);
    return Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
      TextBadge('$n', area: Area.violet, size: 28, solid: true),
      const SizedBox(width: 12),
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(title, style: t.textTheme.titleSmall),
          Text(about, style: t.textTheme.bodySmall),
          const SizedBox(height: 8),
          action,
        ]),
      ),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final cs = widget.classSection;
    final last = _last;
    return Scaffold(
      appBar: AreaAppBar(
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(context.tr('Results'), style: t.textTheme.titleMedium),
          Text(context.cls(cs.label), style: t.textTheme.bodySmall),
        ]),
        actions: [
          // Rare and hard on families: kept apart from Compile and Publish.
          PopupMenuButton<String>(
            key: const Key('results-more'),
            tooltip: context.tr('More'),
            icon: const Icon(Icons.more_vert_rounded),
            onSelected: (_) => _busy == null ? _run('unpublish') : null,
            itemBuilder: (_) => [
              PopupMenuItem(
                key: const Key('results-unpublish'),
                value: 'unpublish',
                child: Row(children: [
                  Icon(Icons.visibility_off_rounded, size: 20, color: Tone.bad.color(t.colorScheme)),
                  const SizedBox(width: 10),
                  Flexible(child: Text(context.tr('Hide results from families'), style: TextStyle(color: Tone.bad.color(t.colorScheme)))),
                ]),
              ),
            ],
          ),
        ],
      ),
      body: PagedList(
        key: ValueKey('results-$_term-$_yearValue-$_listVersion'),
        path: ApiConstants.results,
        query: {'classId': cs.classId, 'sectionId': cs.sectionId, 'term': _term, 'academicYear': _yearValue},
        hints: const ['results'],
        emptyBuilder: (context) => FriendlyEmpty(
          compact: true,
          area: Area.violet,
          message: context.tr('No results yet. Compile them after marks are entered.'),
        ),
        header: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Text(context.tr('Term'), style: t.textTheme.labelLarge),
          const SizedBox(height: 8),
          Wrap(key: const Key('results-term'), spacing: 8, runSpacing: 8, children: [
            for (final x in resultTerms)
              ChoiceChip(
                key: Key('results-term-$x'),
                showCheckmark: false,
                label: Text(context.tr(statusLabel(x))),
                selected: _term == x,
                onSelected: (_) => setState(() => _term = x),
              ),
          ]),
          const SizedBox(height: 18),
          TextField(
            key: const Key('results-year'),
            controller: _year,
            keyboardType: TextInputType.datetime,
            textDirection: TextDirection.ltr,
            decoration: InputDecoration(labelText: context.tr('Academic year'), prefixIcon: const Icon(Icons.calendar_today_rounded, size: 20)),
            onSubmitted: (_) => setState(() {}),
          ),
          const SizedBox(height: 14),
          AppCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              _step(
                1,
                context.tr('Compile results'),
                context.tr('Adds up the marks the teachers entered. Nobody is told yet.'),
                BusyButton(
                  key: const Key('results-compile'),
                  label: context.tr('Compile results'),
                  icon: Icons.calculate_rounded,
                  busy: _busy == 'compile',
                  onPressed: _busy == null ? () => _run('compile') : null,
                ),
              ),
              if (last != null) ...[
                const SizedBox(height: 12),
                Container(
                  key: const Key('results-compiled'),
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(color: Tone.good.soft(t.colorScheme), borderRadius: BorderRadius.circular(14)),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(context.tr('{n} results compiled', {'n': jInt(last, ['compiled'])}), style: t.textTheme.titleSmall),
                    const SizedBox(height: 8),
                    Wrap(spacing: 8, runSpacing: 6, children: [
                      FactPill(Icons.check_circle_rounded, '${context.tr('Passed')}: ${jInt(last, ['passed'])}', tone: Tone.good),
                      FactPill(Icons.cancel_rounded, '${context.tr('Failed')}: ${jInt(last, ['failed'])}', tone: Tone.bad),
                      FactPill(Icons.insights_rounded, '${context.tr('Class average')}: ${_pct(jNum(last, ['classAverage']))}', area: Area.violet),
                    ]),
                  ]),
                ),
              ],
              const Divider(height: 28),
              _step(
                2,
                context.tr('Publish'),
                context.tr('Students and parents see the results and get a notification.'),
                OutlinedButton.icon(
                  key: const Key('results-publish'),
                  onPressed: _busy == null ? () => _run('publish') : null,
                  icon: const Icon(Icons.campaign_rounded, size: 20),
                  label: Text(context.tr('Publish')),
                ),
              ),
            ]),
          ),
          SectionTitle(context.tr('Results')),
        ]),
        itemBuilder: (context, r, _) {
          final published = jBool(r, ['isPublished']);
          final status = jStr(r, ['status'], 'PENDING');
          final name = jName(r['student'], jStr(r, ['studentName']));
          return AppCard(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 14, 10),
            child: Row(children: [
              TextBadge(jStr(r, ['rank'], '–'), area: jInt(r, ['rank'], 99) <= 3 ? Area.marigold : Area.slate, size: 40),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: t.textTheme.titleSmall),
                  const SizedBox(height: 2),
                  IconWords(published ? Icons.visibility_rounded : Icons.visibility_off_outlined, context.tr(published ? 'Published' : 'Not published')),
                ]),
              ),
              const SizedBox(width: 8),
              Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                Row(mainAxisSize: MainAxisSize.min, children: [
                  BigNumber(_pct(jNum(r, ['percentage'])), size: 16),
                  if (jStr(r, ['grade']).isNotEmpty) ...[const SizedBox(width: 6), TextBadge(jStr(r, ['grade']), area: Area.violet, size: 26)],
                ]),
                const SizedBox(height: 4),
                StatusChip(status),
              ]),
            ]),
          );
        },
      ),
    );
  }
}
