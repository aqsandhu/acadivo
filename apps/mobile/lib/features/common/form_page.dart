/// A small declarative form: describe the fields, get a validated value map.
/// Keeps the many "create / send" screens consistent and short.
///
/// What every form gets for free: choices of a few options as chips (long
/// lists open a sheet with search), the main button fixed at the bottom,
/// errors that name the field and scroll to it, rare fields under
/// "More options", and optional steps for longer forms.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import 'widgets.dart';

enum FieldType { text, multiline, number, phone, date, choice, toggle, password }

class Choice {
  const Choice(this.value, this.label, {this.extra});
  final String value;
  final String label;

  /// The raw row this choice was built from (for dependent values).
  final Json? extra;
}

class FieldSpec {
  const FieldSpec(
    this.key,
    this.label, {
    this.type = FieldType.text,
    this.required = true,
    this.options = const [],
    this.optionsPath,
    this.optionsQuery,
    this.optionsHints = const [],
    this.optionMapper,
    this.optionsBuilder,
    this.initial,
    this.hint,
    this.help,
    this.minLength = 0,
    this.translateOptions = true,
    this.section,
    this.advanced = false,
    this.step = 0,
    this.visibleWhen,
    this.autoValue,
    this.optionLabel,
    this.problem,
  });

  /// An extra check on what was typed (a text / number field that is not empty): the English
  /// sentence that says what is wrong ("Use a day from 1 to 28"), or null when it is fine.
  final String? Function(String text)? problem;

  /// The field is shown, checked and sent only while this says true for the values chosen so far
  /// (e.g. the payment fields only while "Payment received" is picked).
  final bool Function(Map<String, dynamic> values)? visibleWhen;

  /// A text / number field that fills itself from the other answers (the plan's price as the
  /// amount). It follows them until the person types something of their own.
  final Object? Function(Map<String, dynamic> values, Map<String, Choice> picked)? autoValue;

  /// Label of an option that depends on the other answers ("Basic — Rs 2,999" for Monthly).
  final String Function(Choice option, Map<String, dynamic> values)? optionLabel;

  final String key;

  /// English label (translated when shown).
  final String label;
  final FieldType type;
  final bool required;
  final List<Choice> options;

  /// Load the options from the API instead of [options].
  final String? optionsPath;
  final Map<String, dynamic>? optionsQuery;
  final List<String> optionsHints;
  final Choice? Function(Json row)? optionMapper;

  /// Builds all options from the loaded rows (when one row gives several options).
  final List<Choice> Function(List<Json> rows)? optionsBuilder;
  final dynamic initial;

  /// Example inside an empty text field ("03001234567"); the second line of a toggle.
  final String? hint;

  /// English sentence under the field that says what it is for (translated).
  final String? help;
  final int minLength;
  final bool translateOptions;

  /// English heading shown above this field: starts a new group of fields.
  final String? section;

  /// Rarely needed: the field waits under "More options" at the end of its step.
  final bool advanced;

  /// Which step of a multi-step form shows the field (see [FormPage.steps]).
  final int step;
}

/// A label without its example: "Class name (e.g. Class 6)" → "Class name".
String plainLabel(String label) => label.replaceAll(RegExp(r'\s*\([^)]*\)\s*$'), '');

/// Password rule shared with the API: at least 8 characters with a letter
/// and a number. Returns the (English) problem, or null when it is fine.
String? passwordProblem(String v) {
  if (v.length < 8) return 'Use at least 8 characters';
  if (!RegExp(r'\p{L}', unicode: true).hasMatch(v)) return 'Add at least one letter';
  if (!RegExp(r'[0-9]').hasMatch(v)) return 'Add a number (0-9)';
  return null;
}

/// Choices up to this many are shown as chips; longer lists open a sheet with search.
const kChipChoiceLimit = 8;

class FormPage extends ConsumerStatefulWidget {
  const FormPage({
    super.key,
    required this.title,
    required this.fields,
    required this.onSubmit,
    this.submitLabel = 'Save',
    this.submitIcon = Icons.check_rounded,
    this.intro,
    this.successMessage,
    this.extra,
    this.steps,
    this.stepSummary,
    this.onSaved,
  });

  /// Runs after [onSubmit] succeeded and before the form closes, with the values that were sent:
  /// the place for a success sheet that says exactly what was saved.
  final Future<void> Function(BuildContext context, Map<String, dynamic> values, Map<String, Choice> picked)? onSaved;

  /// A short recap shown on top of a later step ("School · Basic · Rs 2,999"), built from the
  /// answers so far. Null = nothing.
  final Widget? Function(BuildContext context, int step, Map<String, dynamic> values, Map<String, Choice> picked)? stepSummary;

  /// Extra controls shown between the fields and the submit button
  /// (e.g. an image picker); the caller keeps their state. On the last step
  /// of a multi-step form.
  final Widget? extra;

  /// Already-translated title.
  final String title;
  final List<FieldSpec> fields;

  /// Receives the values (text → String, number → num, date → DateTime,
  /// toggle → bool, choice → String). Empty optional fields are left out.
  final Future<void> Function(Map<String, dynamic> values, Map<String, Choice> picked) onSubmit;
  final String submitLabel;
  final IconData submitIcon;

  /// Already-translated sentence on top that says what this form does.
  final String? intro;
  final String? successMessage;

  /// English titles of the steps of a longer form ("The student", "The
  /// parent"). Each [FieldSpec.step] picks its step; "Next" checks only the
  /// fields of the step on screen. Null = one page.
  final List<String>? steps;

  @override
  ConsumerState<FormPage> createState() => _FormPageState();
}

class _FormPageState extends ConsumerState<FormPage> {
  final _form = GlobalKey<FormState>();
  final _scroll = ScrollController();
  final _text = <String, TextEditingController>{};
  final _fieldKeys = <String, GlobalKey<FormFieldState<dynamic>>>{};
  final _values = <String, dynamic>{};
  final _asyncOptions = <String, List<Choice>>{};
  final _loadingOptions = <String>{};
  bool _busy = false;
  bool _showAdvanced = false;

  /// After the first refused Next / Save every field checks itself again while it is being
  /// filled, so its red message goes away as soon as the problem is fixed.
  bool _tried = false;

  /// Self-filling fields ([FieldSpec.autoValue]) the person has typed in: left alone from then on.
  final _typed = <String>{};
  int _step = 0;

  int get _lastStep => (widget.steps?.length ?? 1) - 1;

  @override
  void initState() {
    super.initState();
    for (final f in widget.fields) {
      _fieldKeys[f.key] = GlobalKey<FormFieldState<dynamic>>();
      switch (f.type) {
        case FieldType.toggle:
          _values[f.key] = f.initial == true;
        case FieldType.date:
        case FieldType.choice:
          _values[f.key] = f.initial;
        default:
          _text[f.key] = TextEditingController(text: f.initial?.toString() ?? '');
      }
      if (f.optionsPath != null) _loadOptions(f);
    }
  }

  Future<void> _loadOptions(FieldSpec f) async {
    setState(() => _loadingOptions.add(f.key));
    try {
      final d = await ref.read(repoProvider).fetch(f.optionsPath!, query: f.optionsQuery);
      final rows = d.list(f.optionsHints);
      final mapper = f.optionMapper ?? (Json r) => Choice(jId(r), jName(r, jStr(r, ['title', 'code'])), extra: r);
      final seen = <String>{};
      final out = <Choice>[];
      for (final c in f.optionsBuilder?.call(rows) ?? rows.map(mapper)) {
        if (c != null && c.value.isNotEmpty && seen.add(c.value)) out.add(c);
      }
      if (!mounted) return;
      setState(() {
        _asyncOptions[f.key] = out;
        if (out.length == 1 && f.required) _values[f.key] = out.first.value;
        _applyAuto();
      });
    } catch (_) {
      if (mounted) setState(() => _asyncOptions[f.key] = const []);
    } finally {
      if (mounted) setState(() => _loadingOptions.remove(f.key));
    }
  }

  @override
  void dispose() {
    for (final c in _text.values) {
      c.dispose();
    }
    _scroll.dispose();
    super.dispose();
  }

  List<Choice> _optionsOf(FieldSpec f) => f.optionsPath != null ? (_asyncOptions[f.key] ?? const []) : f.options;

  String _optionLabel(FieldSpec f, Choice c) => f.optionLabel != null
      ? f.optionLabel!(c, _collect().values)
      : f.translateOptions && f.optionsPath == null
          ? context.tr(c.label)
          // Server lists (classes, subjects, fee titles): names the tables know are shown in Urdu, the rest as typed.
          : context.named(c.label);

  /// The answers so far: what [FormPage.onSubmit] would get now. Hidden fields are left out.
  ({Map<String, dynamic> values, Map<String, Choice> picked}) _collect() {
    final out = <String, dynamic>{};
    final picked = <String, Choice>{};
    void read(FieldSpec f) {
      switch (f.type) {
        case FieldType.toggle:
          out[f.key] = _values[f.key] == true;
        case FieldType.date:
          if (_values[f.key] != null) out[f.key] = _values[f.key];
        case FieldType.choice:
          final v = _values[f.key];
          if (v != null) {
            out[f.key] = v;
            final match = _optionsOf(f).where((c) => c.value == v);
            if (match.isNotEmpty) picked[f.key] = match.first;
          }
        case FieldType.number:
          final n = num.tryParse(_text[f.key]!.text.trim());
          if (n != null) out[f.key] = n;
        default:
          final t = _text[f.key]!.text.trim();
          if (t.isNotEmpty) out[f.key] = f.type == FieldType.password ? _text[f.key]!.text : t;
      }
    }

    // Fields that decide about others come first; a hidden field never reaches the result.
    for (final f in widget.fields.where((f) => f.visibleWhen == null)) {
      read(f);
    }
    for (final f in widget.fields.where((f) => f.visibleWhen != null)) {
      if (f.visibleWhen!(out)) read(f);
    }
    return (values: out, picked: picked);
  }

  /// Fills the self-filling fields from the current answers (call inside `setState`).
  void _applyAuto() {
    if (!widget.fields.any((f) => f.autoValue != null)) return;
    final now = _collect();
    for (final f in widget.fields) {
      final c = _text[f.key];
      if (f.autoValue == null || c == null || _typed.contains(f.key)) continue;
      final v = f.autoValue!(now.values, now.picked);
      final text = v == null ? '' : (v is num && v == v.roundToDouble() ? '${v.round()}' : '$v');
      if (c.text != text) c.text = text;
    }
  }

  /// Checks the fields on screen; on a problem opens "More options" when the
  /// problem hides there and scrolls to the first field that needs attention.
  bool _validate() {
    FocusScope.of(context).unfocus();
    if (_form.currentState?.validate() ?? false) return true;
    if (!_tried) setState(() => _tried = true);
    bool bad(FieldSpec f) => _fieldKeys[f.key]?.currentState?.hasError ?? false;
    final first = widget.fields.where(bad).firstOrNull;
    if (first == null) return false;
    if (first.advanced && !_showAdvanced) setState(() => _showAdvanced = true);
    final reduced = Motion.reduced(context);
    WidgetsBinding.instance.addPostFrameCallback((_) {
      final target = _fieldKeys[first.key]?.currentContext;
      if (target != null) Scrollable.ensureVisible(target, alignment: 0.15, duration: reduced ? Duration.zero : Motion.fast);
    });
    return false;
  }

  void _next() {
    if (!_validate()) return;
    setState(() => _step++);
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  void _back() {
    setState(() => _step--);
    if (_scroll.hasClients) _scroll.jumpTo(0);
  }

  Future<void> _submit() async {
    if (!_validate()) return;
    final (values: out, :picked) = _collect();
    setState(() => _busy = true);
    final ok = await guard(context, () => widget.onSubmit(out, picked), success: widget.successMessage);
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    await widget.onSaved?.call(context, out, picked);
    if (mounted) Navigator.of(context).pop(true);
  }

  String _labelOf(FieldSpec f) => context.tr(f.label) + (f.required ? '' : ' (${context.tr('optional')})');

  /// "Please enter: Class name" — the error names the field, so it still makes
  /// sense when the field has scrolled away.
  String _missing(FieldSpec f, {bool choose = false}) => context.tr(choose ? 'Please choose: {field}' : 'Please enter: {field}', {'field': context.tr(plainLabel(f.label))});

  Widget _caption(FieldSpec f, {String? error}) {
    final t = Theme.of(context);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      Text(_labelOf(f), style: t.textTheme.labelLarge),
      if (f.help != null) Text(context.tr(f.help!), style: t.textTheme.bodySmall),
      const SizedBox(height: 8),
      if (error != null)
        Padding(
          padding: const EdgeInsets.only(bottom: 6),
          child: Text(error, style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.error)),
        ),
    ]);
  }

  Widget _choice(FieldSpec f) {
    final opts = _optionsOf(f);
    final t = Theme.of(context);
    if (_loadingOptions.contains(f.key)) {
      return InputDecorator(
        decoration: InputDecoration(labelText: _labelOf(f)),
        child: const LinearProgressIndicator(minHeight: 3),
      );
    }
    final current = opts.any((c) => c.value == _values[f.key]) ? _values[f.key] as String? : null;
    return FormField<String>(
      key: _fieldKeys[f.key],
      initialValue: current,
      validator: (_) {
        final v = _values[f.key];
        return f.required && (v == null || '$v'.isEmpty || !opts.any((c) => c.value == v)) ? _missing(f, choose: true) : null;
      },
      builder: (state) {
        void set(String? v) {
          setState(() {
            _values[f.key] = v;
            _applyAuto();
          });
          state.didChange(v);
        }

        if (opts.isEmpty) {
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _caption(f, error: state.errorText),
            Text(context.tr('No options available'), style: t.textTheme.bodySmall),
          ]);
        }
        if (opts.length <= kChipChoiceLimit) {
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _caption(f, error: state.errorText),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final c in opts)
                ChoiceChip(
                  key: Key('field-${f.key}-${c.value}'),
                  label: Text(_optionLabel(f, c)),
                  selected: current == c.value,
                  onSelected: (on) => set(on || f.required ? c.value : null),
                ),
            ]),
          ]);
        }
        // A long list (students, teachers): a field that opens a sheet with search.
        final picked = current == null ? null : opts.firstWhere((c) => c.value == current);
        return InkWell(
          key: Key('field-${f.key}'),
          borderRadius: BorderRadius.circular(AppTheme.fieldRadius),
          onTap: () async {
            final v = await showChoiceSheet(context, title: context.tr(plainLabel(f.label)), options: [for (final c in opts) Choice(c.value, _optionLabel(f, c))], selected: current);
            if (v != null) set(v);
          },
          child: InputDecorator(
            isEmpty: picked == null,
            decoration: InputDecoration(
              labelText: _labelOf(f),
              helperText: f.help == null ? null : context.tr(f.help!),
              helperMaxLines: 2,
              errorText: state.errorText,
              errorMaxLines: 2,
              suffixIcon: const Icon(Icons.search_rounded),
            ),
            child: picked == null ? null : Text(_optionLabel(f, picked), maxLines: 1, overflow: TextOverflow.ellipsis),
          ),
        );
      },
    );
  }

  Widget _field(FieldSpec f) {
    final label = _labelOf(f);
    String? check(String? v) {
      final t = (v ?? '').trim();
      if (t.isEmpty) return f.required ? _missing(f) : null;
      if (t.length < f.minLength) {
        return context.tr('{field} needs at least {n} letters', {'field': context.tr(plainLabel(f.label)), 'n': f.minLength});
      }
      if (f.type == FieldType.number && num.tryParse(t) == null) return context.tr('Enter a number');
      if (f.type == FieldType.password) {
        final p = passwordProblem(v ?? '');
        if (p != null) return context.tr(p);
      }
      final own = f.problem?.call(t);
      if (own != null) return context.tr(own);
      return null;
    }

    switch (f.type) {
      case FieldType.toggle:
        return AppCard(
          padding: EdgeInsets.zero,
          child: SwitchListTile(
            key: Key('field-${f.key}'),
            contentPadding: const EdgeInsetsDirectional.fromSTEB(14, 2, 8, 2),
            title: Text(context.tr(f.label), style: Theme.of(context).textTheme.titleSmall),
            subtitle: f.hint == null && f.help == null ? null : Text(context.tr(f.help ?? f.hint!)),
            value: _values[f.key] == true,
            onChanged: (v) => setState(() {
              _values[f.key] = v;
              _applyAuto();
            }),
          ),
        );
      case FieldType.date:
        final d = _values[f.key] as DateTime?;
        return FormField<DateTime>(
          key: _fieldKeys[f.key],
          validator: (_) => f.required && _values[f.key] == null ? _missing(f, choose: true) : null,
          builder: (state) => InkWell(
            borderRadius: BorderRadius.circular(AppTheme.fieldRadius),
            onTap: () async {
              final now = DateTime.now();
              final picked = await showDatePicker(
                context: context,
                initialDate: d ?? now,
                firstDate: DateTime(now.year - 80),
                lastDate: DateTime(now.year + 5),
              );
              if (picked != null) {
                setState(() => _values[f.key] = picked);
                state.didChange(picked);
              }
            },
            child: InputDecorator(
              isEmpty: d == null,
              decoration: InputDecoration(
                labelText: label,
                helperText: f.help == null ? null : context.tr(f.help!),
                errorText: state.errorText,
                errorMaxLines: 2,
                suffixIcon: const Icon(Icons.calendar_today_rounded),
              ),
              child: d == null ? null : Text(fmtDate(d, context.lang)),
            ),
          ),
        );
      case FieldType.choice:
        return _choice(f);
      default:
        final multi = f.type == FieldType.multiline;
        final ltrOnly = f.type == FieldType.number || f.type == FieldType.phone || f.type == FieldType.password;
        // What a person writes (a name, a notice) takes the direction of its own letters.
        return TypedDirection(
            controller: _text[f.key]!,
            builder: (context, typed) => TextFormField(
                  key: _fieldKeys[f.key],
                  controller: _text[f.key],
                  validator: check,
                  onChanged: f.autoValue == null ? null : (_) => _typed.add(f.key),
                  obscureText: f.type == FieldType.password,
                  maxLines: multi ? 5 : 1,
                  minLines: multi ? 3 : 1,
                  textInputAction: multi ? TextInputAction.newline : TextInputAction.next,
                  keyboardType: switch (f.type) {
                    FieldType.number => const TextInputType.numberWithOptions(decimal: true),
                    FieldType.phone => TextInputType.phone,
                    FieldType.multiline => TextInputType.multiline,
                    _ => TextInputType.text,
                  },
                  textDirection: f.type == FieldType.number || f.type == FieldType.phone ? TextDirection.ltr : (ltrOnly ? null : typed),
                  inputFormatters: f.type == FieldType.number ? [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))] : null,
                  decoration: InputDecoration(
                    labelText: label,
                    hintText: f.hint == null ? null : context.tr(f.hint!),
                    helperText: f.help == null ? null : context.tr(f.help!),
                    helperMaxLines: 2,
                    errorMaxLines: 2,
                  ),
                ));
    }
  }

  List<Widget> _fields(Iterable<FieldSpec> fields) => [
        for (final f in fields) ...[
          if (f.section != null) SectionTitle(context.tr(f.section!)),
          // Urdu: a floating Nastaliq label stands well above its field's border; a little more
          // air keeps it clear of the heading or the field above.
          if (f.section != null && context.isUrdu) const SizedBox(height: 6),
          Padding(padding: EdgeInsets.only(bottom: context.isUrdu ? 18 : 14), child: _field(f)),
        ],
      ];

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final steps = widget.steps;
    final now = _collect();
    final here = widget.fields.where((f) => (steps == null || f.step == _step) && (f.visibleWhen?.call(now.values) ?? true)).toList();
    final summary = widget.stepSummary?.call(context, _step, now.values, now.picked);
    final main = here.where((f) => !f.advanced);
    final advanced = here.where((f) => f.advanced).toList();
    final last = _step >= _lastStep;
    return PopScope(
      // The phone's back button goes one step back before it leaves the form.
      canPop: _step == 0,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop && _step > 0) _back();
      },
      child: Scaffold(
        appBar: AreaAppBar(title: Text(widget.title)),
        bottomNavigationBar: SafeArea(
          child: Padding(
            padding: EdgeInsets.fromLTRB(16, 8, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
            child: Row(children: [
              if (_step > 0) ...[
                OutlinedButton(
                  key: const Key('form-back'),
                  // The theme's buttons are full width: inside this row the button needs a width of its own.
                  style: OutlinedButton.styleFrom(minimumSize: const Size(96, 52)),
                  onPressed: _busy ? null : _back,
                  child: Text(context.tr('Back')),
                ),
                const SizedBox(width: 12),
              ],
              Expanded(
                child: last
                    ? BusyButton(key: const Key('form-submit'), label: context.tr(widget.submitLabel), icon: widget.submitIcon, busy: _busy, onPressed: _submit)
                    : BusyButton(key: const Key('form-next'), label: context.tr('Next'), icon: Icons.arrow_forward_rounded, onPressed: _next),
              ),
            ]),
          ),
        ),
        body: SafeArea(
          child: Form(
            key: _form,
            autovalidateMode: _tried ? AutovalidateMode.onUserInteraction : AutovalidateMode.disabled,
            child: FormScroll(
              controller: _scroll,
              padding: kPagePadding,
              children: [
                if (steps != null) _StepHeader(titles: steps, current: _step),
                if (widget.intro != null && _step == 0)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 16),
                    child: Text(widget.intro!, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                  ),
                if (summary != null) Padding(padding: const EdgeInsets.only(bottom: 16), child: summary),
                ..._fields(main),
                if (widget.extra != null && last) Padding(padding: const EdgeInsets.only(bottom: 14), child: widget.extra),
                if (advanced.isNotEmpty && !_showAdvanced)
                  Align(
                    alignment: AlignmentDirectional.centerStart,
                    child: TextButton.icon(
                      key: const Key('form-more'),
                      onPressed: () => setState(() => _showAdvanced = true),
                      icon: const Icon(Icons.expand_more_rounded, size: 20),
                      label: Text(context.tr('More options')),
                    ),
                  ),
                // Kept in the tree while hidden, so a problem in one of them is still found.
                if (advanced.isNotEmpty)
                  Offstage(
                    offstage: !_showAdvanced,
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: _fields(advanced)),
                  ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

/// "Step 1 of 2 · The student" with a bar per step.
class _StepHeader extends StatelessWidget {
  const _StepHeader({required this.titles, required this.current});
  final List<String> titles;
  final int current;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return Padding(
      key: const Key('form-steps'),
      padding: const EdgeInsets.only(bottom: 18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          for (var i = 0; i < titles.length; i++) ...[
            if (i > 0) const SizedBox(width: 6),
            Expanded(
              child: AnimatedContainer(
                duration: Motion.fast,
                height: 6,
                decoration: BoxDecoration(color: i <= current ? s.primary : s.surfaceContainerHighest, borderRadius: BorderRadius.circular(3)),
              ),
            ),
          ],
        ]),
        const SizedBox(height: 12),
        Text(context.tr('Step {n} of {total}', {'n': current + 1, 'total': titles.length}), style: t.textTheme.labelMedium?.copyWith(color: s.primary)),
        Semantics(header: true, child: Text(context.tr(titles[current]), style: t.textTheme.titleLarge)),
      ]),
    );
  }
}

/// Bottom sheet to pick one of many [options] (already translated labels),
/// with a search box. Returns the picked value, or null when closed.
Future<String?> showChoiceSheet(BuildContext context, {required String title, required List<Choice> options, String? selected}) => showModalBottomSheet<String>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (c) => _ChoiceSheet(title: title, options: options, selected: selected),
    );

class _ChoiceSheet extends StatefulWidget {
  const _ChoiceSheet({required this.title, required this.options, this.selected});
  final String title;
  final List<Choice> options;
  final String? selected;
  @override
  State<_ChoiceSheet> createState() => _ChoiceSheetState();
}

class _ChoiceSheetState extends State<_ChoiceSheet> {
  String _q = '';
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final words = _q.toLowerCase().split(RegExp(r'\s+')).where((w) => w.isNotEmpty).toList();
    final shown = [
      for (final c in widget.options)
        if (words.every(c.label.toLowerCase().contains)) c,
    ];
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(context).bottom),
        child: SizedBox(
          height: MediaQuery.sizeOf(context).height * 0.7,
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 10),
              child: Text(widget.title, style: t.textTheme.titleLarge),
            ),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16),
              child: TextField(
                key: const Key('choice-search'),
                decoration: InputDecoration(hintText: context.tr('Search'), prefixIcon: const Icon(Icons.search_rounded)),
                onChanged: (v) => setState(() => _q = v.trim()),
              ),
            ),
            const SizedBox(height: 6),
            Expanded(
              child: shown.isEmpty
                  ? Center(child: Text(context.tr('No one found'), style: t.textTheme.bodyMedium))
                  : ListView.builder(
                      itemCount: shown.length,
                      itemBuilder: (_, i) {
                        final c = shown[i];
                        final on = c.value == widget.selected;
                        return ListTile(
                          key: Key('choice-${c.value}'),
                          contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                          title: Text(c.label, style: on ? t.textTheme.titleSmall?.copyWith(color: t.colorScheme.primary) : t.textTheme.bodyLarge),
                          trailing: on ? Icon(Icons.check_rounded, color: t.colorScheme.primary) : null,
                          onTap: () => Navigator.pop(context, c.value),
                        );
                      },
                    ),
            ),
          ]),
        ),
      ),
    );
  }
}
