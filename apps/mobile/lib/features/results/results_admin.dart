/// Principal + administration: the grading scheme and compiling / publishing
/// term results for a class. Students and parents see results only after
/// they are published.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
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

  Future<void> _open([Json? scheme]) async {
    if (await push<bool>(context, GradingSchemeFormScreen(scheme: scheme)) == true) await _view.currentState?.reload();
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
        const SizedBox(height: 6),
        Row(children: [
          if (!isDefault) ...[
            Expanded(
              child: OutlinedButton.icon(
                key: Key('scheme-default-${jId(s)}'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
                onPressed: () => _makeDefault(s),
                icon: const Icon(Icons.check_rounded, size: 20),
                label: Text(context.tr('Make default')),
              ),
            ),
            const SizedBox(width: 8),
          ],
          Expanded(
            child: OutlinedButton.icon(
              key: Key('scheme-edit-${jId(s)}'),
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
              onPressed: () => _open(s),
              icon: const Icon(Icons.edit_rounded, size: 18),
              label: Text(context.tr('Edit')),
            ),
          ),
        ]),
      ]),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Grading scheme'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('add-grading-scheme'),
        onPressed: () => _open(),
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('New grading scheme')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.gradingSchemes,
        builder: (context, d, _) {
          final rows = d.list(const ['schemes', 'gradingSchemes']);
          if (rows.isEmpty) {
            return ListView(padding: underFab(context), children: [
              const SizedBox(height: 28),
              FriendlyEmpty(
                area: Area.violet,
                title: context.tr('No grading scheme of your own yet'),
                message: context.tr('The standard A–F scale is used, with pass from 33%. Make your own scheme if your school grades differently.'),
              ),
            ]);
          }
          // The scheme in use first.
          final sorted = [...rows.where((s) => jBool(s, ['isDefault'])), ...rows.where((s) => !jBool(s, ['isDefault']))];
          return ListView(padding: underFab(context), children: [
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

/// The usual Pakistani board scale: what "Use the standard scale" fills in (the website offers the same).
const boardGradeBands = <Json>[
  {'grade': 'A+', 'minPercentage': 80, 'maxPercentage': 100, 'gpa': 4, 'remarks': 'Exceptional'},
  {'grade': 'A', 'minPercentage': 70, 'maxPercentage': 79.99, 'gpa': 3.7, 'remarks': 'Excellent'},
  {'grade': 'B', 'minPercentage': 60, 'maxPercentage': 69.99, 'gpa': 3, 'remarks': 'Very good'},
  {'grade': 'C', 'minPercentage': 50, 'maxPercentage': 59.99, 'gpa': 2.5, 'remarks': 'Good'},
  {'grade': 'D', 'minPercentage': 40, 'maxPercentage': 49.99, 'gpa': 2, 'remarks': 'Fair'},
  {'grade': 'E', 'minPercentage': 33, 'maxPercentage': 39.99, 'gpa': 1, 'remarks': 'Satisfactory'},
  {'grade': 'F', 'minPercentage': 0, 'maxPercentage': 32.99, 'gpa': 0, 'remarks': 'Fail'},
];

/// What is wrong with a list of grade bands, by the server's own rules (so the person hears it
/// in their language before saving): an English sentence with its `{values}`, or null when fine.
({String text, Map<String, Object?> args})? gradeBandsProblem(List<Json> bands) {
  ({String text, Map<String, Object?> args}) say(String text, [Map<String, Object?> args = const {}]) => (text: text, args: args);
  if (bands.length < 2) return say('Add at least two grades');
  if (bands.length > 20) return say('Use 20 grades at most');
  for (final b in bands) {
    final g = jStr(b, ['grade']).trim();
    final lo = jNum(b, ['minPercentage']), hi = jNum(b, ['maxPercentage']), gpa = jNum(b, ['gpa']);
    if (g.isEmpty) return say('Every grade needs a name, like A or B');
    if (lo == null || hi == null) return say('Grade {grade}: fill in "From %" and "To %"', {'grade': g});
    if (lo < 0 || hi > 100 || hi < lo) return say('Grade {grade}: "From %" must not be more than "To %", both between 0 and 100', {'grade': g});
    if (gpa != null && (gpa < 0 || gpa > 10)) return say('Grade {grade}: the GPA must be between 0 and 10', {'grade': g});
  }
  final sorted = [...bands]..sort((a, b) => jNum(a, ['minPercentage'])!.compareTo(jNum(b, ['minPercentage'])!));
  if (jNum(sorted.first, ['minPercentage'])! > 0) return say('The lowest grade must start at 0%');
  final names = <String>{};
  for (var i = 0; i < sorted.length; i++) {
    final g = jStr(sorted[i], ['grade']).trim();
    if (!names.add(g)) return say('The grade {grade} is there twice', {'grade': g});
    if (i > 0 && jNum(sorted[i], ['minPercentage'])! <= jNum(sorted[i - 1], ['maxPercentage'])!) {
      return say('Grades {a} and {b} overlap', {'a': jStr(sorted[i - 1], ['grade']).trim(), 'b': g});
    }
  }
  if (jNum(sorted.last, ['maxPercentage'])! < 100) return say('The top grade must reach 100%');
  return null;
}

class _BandFields {
  _BandFields([Json? b])
      : grade = TextEditingController(text: b == null ? '' : jStr(b, ['grade'])),
        from = TextEditingController(text: _plain(b == null ? null : jNum(b, ['minPercentage']))),
        to = TextEditingController(text: _plain(b == null ? null : jNum(b, ['maxPercentage']))),
        gpa = TextEditingController(text: _plain(b == null ? null : jNum(b, ['gpa']))),
        remark = TextEditingController(text: b == null ? '' : jStr(b, ['remarks']));
  final TextEditingController grade, from, to, gpa, remark;
  final key = UniqueKey();

  static String _plain(num? n) => n == null ? '' : (n == n.roundToDouble() ? '${n.round()}' : '$n');

  Json toJson() => {
        'grade': grade.text.trim(),
        'minPercentage': num.tryParse(from.text.trim()),
        'maxPercentage': num.tryParse(to.text.trim()),
        'gpa': num.tryParse(gpa.text.trim()) ?? 0,
        if (remark.text.trim().isNotEmpty) 'remarks': remark.text.trim(),
      };

  void dispose() {
    for (final c in [grade, from, to, gpa, remark]) {
      c.dispose();
    }
  }
}

/// New grading scheme, or change one: its name, year, pass mark and the grade bands.
/// Same rules as the website's Grading page; a new scheme becomes the one in use.
class GradingSchemeFormScreen extends ConsumerStatefulWidget {
  const GradingSchemeFormScreen({super.key, this.scheme});

  /// Null = a new one.
  final Json? scheme;
  @override
  ConsumerState<GradingSchemeFormScreen> createState() => _GradingSchemeFormScreenState();
}

class _GradingSchemeFormScreenState extends ConsumerState<GradingSchemeFormScreen> {
  late final _name = TextEditingController(text: widget.scheme == null ? 'Board grading' : jStr(widget.scheme, ['name']));
  late final _year = TextEditingController(text: widget.scheme == null ? currentAcademicYear() : jStr(widget.scheme, ['academicYear'], currentAcademicYear()));
  late final _pass = TextEditingController(text: _BandFields._plain(widget.scheme == null ? 33 : jNum(widget.scheme, ['passPercentage']) ?? 33));
  late bool _each = widget.scheme == null ? true : jBool(widget.scheme, ['requirePassInEachSubject'], true);
  late List<_BandFields> _bands = [for (final b in widget.scheme == null ? boardGradeBands : jList(widget.scheme!['grades'])) _BandFields(b)];
  bool _busy = false;
  String? _problem;

  bool get _editing => widget.scheme != null;

  @override
  void dispose() {
    _name.dispose();
    _year.dispose();
    _pass.dispose();
    for (final b in _bands) {
      b.dispose();
    }
    super.dispose();
  }

  void _useStandard() => setState(() {
        for (final b in _bands) {
          b.dispose();
        }
        _bands = [for (final b in boardGradeBands) _BandFields(b)];
        _problem = null;
      });

  /// The first thing that would be refused, in the person's language; null when all is fine.
  String? _check() {
    final pass = num.tryParse(_pass.text.trim());
    if (_name.text.trim().length < 2) return context.tr('Please enter: {field}', {'field': context.tr('Name of the scheme')});
    if (!RegExp(r'^\d{4}(-\d{4})?$').hasMatch(_year.text.trim())) return context.tr('Write the year like 2026-2027');
    if (pass == null || pass < 0 || pass > 100) return context.tr('The pass mark must be between 0 and 100');
    final p = gradeBandsProblem([for (final b in _bands) b.toJson()]);
    return p == null ? null : context.tr(p.text, p.args);
  }

  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    final problem = _check();
    setState(() => _problem = problem);
    if (problem != null) {
      showToast(context, problem, error: true);
      return;
    }
    final body = <String, dynamic>{
      'name': _name.text.trim(),
      'academicYear': _year.text.trim(),
      'grades': [for (final b in _bands) b.toJson()],
      'passPercentage': num.parse(_pass.text.trim()),
      'requirePassInEachSubject': _each,
      if (!_editing) 'isDefault': true,
    };
    setState(() => _busy = true);
    final api = ref.read(apiProvider);
    final ok = await guard(
      context,
      () async => _editing ? await api.put(ApiConstants.gradingScheme(jId(widget.scheme)), body: body) : await api.post(ApiConstants.gradingSchemes, body: body),
      success: context.tr(_editing ? 'Grading scheme saved' : 'Grading scheme saved. It is used for new results.'),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  Future<void> _delete() async {
    final s = widget.scheme!;
    if (!await confirm(context, context.tr('Delete "{name}"?', {'name': context.named(jStr(s, ['name']))}),
        message: context.tr('Results already compiled keep their grades.'), yes: context.tr('Delete'), danger: true)) {
      return;
    }
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(apiProvider).delete(ApiConstants.gradingScheme(jId(s))), success: context.tr('Grading scheme deleted'));
    if (ok && mounted) Navigator.of(context).pop(true);
  }

  Widget _num(TextEditingController c, String label, Key key) => TextField(
        key: key,
        controller: c,
        textDirection: TextDirection.ltr,
        keyboardType: const TextInputType.numberWithOptions(decimal: true),
        inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
        textInputAction: TextInputAction.next,
        decoration: InputDecoration(labelText: context.tr(label), isDense: true),
      );

  Widget _band(int i) {
    final b = _bands[i];
    final t = Theme.of(context);
    return Padding(
      key: b.key,
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        padding: EdgeInsetsDirectional.fromSTEB(12, context.isUrdu ? 20 : 14, 4, 12),
        child: Column(children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              flex: 5,
              child: TextField(
                key: Key('band-grade-$i'),
                controller: b.grade,
                textDirection: TextDirection.ltr,
                textInputAction: TextInputAction.next,
                style: t.textTheme.titleMedium,
                decoration: InputDecoration(labelText: context.tr('Grade'), isDense: true),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(flex: 5, child: _num(b.from, 'From %', Key('band-from-$i'))),
            const SizedBox(width: 8),
            Expanded(flex: 5, child: _num(b.to, 'To %', Key('band-to-$i'))),
            IconButton(
              key: Key('band-remove-$i'),
              tooltip: context.tr('Remove this grade'),
              onPressed: () => setState(() => _bands.removeAt(i).dispose()),
              icon: Icon(Icons.close_rounded, color: t.colorScheme.onSurfaceVariant),
            ),
          ]),
          SizedBox(height: context.isUrdu ? 14 : 10),
          Row(children: [
            Expanded(flex: 5, child: _num(b.gpa, 'GPA', Key('band-gpa-$i'))),
            const SizedBox(width: 8),
            Expanded(
              flex: 10,
              child: TypedDirection(
                controller: b.remark,
                builder: (context, typed) => TextField(
                  key: Key('band-remark-$i'),
                  controller: b.remark,
                  textDirection: typed,
                  textInputAction: TextInputAction.next,
                  decoration: InputDecoration(labelText: '${context.tr('Remark')} (${context.tr('optional')})', isDense: true),
                ),
              ),
            ),
            const SizedBox(width: 48),
          ]),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final gap = SizedBox(height: context.isUrdu ? 18 : 14);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr(_editing ? 'Edit grading scheme' : 'New grading scheme'))),
      bottomNavigationBar: StickyBar(
        // What stops the save is said right above the button, wherever the list is scrolled to.
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (_problem != null)
            Padding(
              key: const Key('scheme-problem'),
              padding: const EdgeInsets.only(bottom: 8),
              child: IconWords(Icons.error_outline_rounded, _problem!, color: t.colorScheme.error),
            ),
          BusyButton(key: const Key('scheme-save'), label: context.tr(_editing ? 'Save changes' : 'Save grading scheme'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
        ]),
      ),
      body: SafeArea(
        child: ListView(padding: kPagePadding, children: [
          Padding(
            padding: const EdgeInsets.only(bottom: 16),
            child: Text(context.tr('A grading scheme says which percentage gets which grade on result cards.'), style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
          ),
          TypedDirection(
            controller: _name,
            builder: (context, typed) => TextField(
              key: const Key('scheme-name'),
              controller: _name,
              textDirection: typed,
              textInputAction: TextInputAction.next,
              decoration: InputDecoration(labelText: context.tr('Name of the scheme')),
            ),
          ),
          gap,
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Expanded(
              child: TextField(
                key: const Key('scheme-pass'),
                controller: _pass,
                textDirection: TextDirection.ltr,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                decoration: InputDecoration(labelText: context.tr('Pass mark (%)')),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: TextField(
                key: const Key('scheme-year'),
                controller: _year,
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(labelText: context.tr('Academic year'), hintText: '2026-2027'),
              ),
            ),
          ]),
          gap,
          AppCard(
            padding: EdgeInsets.zero,
            child: SwitchListTile(
              key: const Key('scheme-each'),
              contentPadding: const EdgeInsetsDirectional.fromSTEB(14, 2, 8, 2),
              title: Text(context.tr('Must pass every subject'), style: t.textTheme.titleSmall),
              subtitle: Text(context.tr('A student who fails one subject fails the term.')),
              value: _each,
              onChanged: (v) => setState(() => _each = v),
            ),
          ),
          SectionTitle(context.tr('Grades, best first')),
          for (var i = 0; i < _bands.length; i++) _band(i),
          Wrap(spacing: 8, runSpacing: 4, children: [
            OutlinedButton.icon(
              key: const Key('band-add'),
              style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44)),
              onPressed: () => setState(() => _bands.add(_BandFields())),
              icon: const Icon(Icons.add_rounded, size: 20),
              label: Text(context.tr('Add a grade')),
            ),
            TextButton.icon(
              key: const Key('band-standard'),
              onPressed: _useStandard,
              icon: const Icon(Icons.auto_fix_high_rounded, size: 20),
              label: Text(context.tr('Use the standard A–F scale')),
            ),
          ]),
          if (_editing)
            CarefulZone(children: [
              ListRow(
                key: const Key('scheme-delete'),
                icon: Icons.delete_rounded,
                danger: true,
                title: context.tr('Delete this grading scheme'),
                subtitle: context.tr('Results already compiled keep their grades.'),
                onTap: _delete,
              ),
            ]),
        ]),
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
