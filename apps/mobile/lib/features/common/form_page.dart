/// A small declarative form: describe the fields, get a validated value map.
/// Keeps the many "create / send" screens consistent and short.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/json.dart';
import '../../core/repo.dart';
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
    this.minLength = 0,
    this.translateOptions = true,
  });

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
  final String? hint;
  final int minLength;
  final bool translateOptions;
}

/// Password rule shared with the API: at least 8 characters with a letter
/// and a number. Returns the (English) problem, or null when it is fine.
String? passwordProblem(String v) {
  if (v.length < 8) return 'Use at least 8 characters';
  if (!RegExp(r'\p{L}', unicode: true).hasMatch(v)) return 'Add at least one letter';
  if (!RegExp(r'[0-9]').hasMatch(v)) return 'Add a number (0-9)';
  return null;
}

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
  });

  /// Extra controls shown between the fields and the submit button
  /// (e.g. an image picker); the caller keeps their state.
  final Widget? extra;

  /// Already-translated title.
  final String title;
  final List<FieldSpec> fields;

  /// Receives the values (text → String, number → num, date → DateTime,
  /// toggle → bool, choice → String). Empty optional fields are left out.
  final Future<void> Function(Map<String, dynamic> values, Map<String, Choice> picked) onSubmit;
  final String submitLabel;
  final IconData submitIcon;
  final String? intro;
  final String? successMessage;

  @override
  ConsumerState<FormPage> createState() => _FormPageState();
}

class _FormPageState extends ConsumerState<FormPage> {
  final _form = GlobalKey<FormState>();
  final _text = <String, TextEditingController>{};
  final _values = <String, dynamic>{};
  final _asyncOptions = <String, List<Choice>>{};
  final _loadingOptions = <String>{};
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    for (final f in widget.fields) {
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
    super.dispose();
  }

  List<Choice> _optionsOf(FieldSpec f) => f.optionsPath != null ? (_asyncOptions[f.key] ?? const []) : f.options;

  Future<void> _submit() async {
    FocusScope.of(context).unfocus();
    if (!(_form.currentState?.validate() ?? false)) return;
    final out = <String, dynamic>{};
    final picked = <String, Choice>{};
    for (final f in widget.fields) {
      switch (f.type) {
        case FieldType.toggle:
          out[f.key] = _values[f.key] == true;
        case FieldType.date:
          if (_values[f.key] == null) {
            if (f.required) {
              showToast(context, context.tr('Please choose: {field}', {'field': context.tr(f.label)}), error: true);
              return;
            }
          } else {
            out[f.key] = _values[f.key];
          }
        case FieldType.choice:
          final v = _values[f.key];
          if (v != null) {
            out[f.key] = v;
            final match = _optionsOf(f).where((c) => c.value == v);
            if (match.isNotEmpty) picked[f.key] = match.first;
          }
        case FieldType.number:
          final t = _text[f.key]!.text.trim();
          if (t.isNotEmpty) out[f.key] = num.parse(t);
        default:
          final t = _text[f.key]!.text.trim();
          if (t.isNotEmpty) out[f.key] = f.type == FieldType.password ? _text[f.key]!.text : t;
      }
    }
    setState(() => _busy = true);
    final ok = await guard(context, () => widget.onSubmit(out, picked), success: widget.successMessage);
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) Navigator.of(context).pop(true);
  }

  Widget _field(FieldSpec f) {
    final label = context.tr(f.label) + (f.required ? '' : ' (${context.tr('optional')})');
    String? req(String? v) {
      final t = (v ?? '').trim();
      if (t.isEmpty) return f.required ? context.tr('Required') : null;
      if (t.length < f.minLength) return context.tr('Too short');
      if (f.type == FieldType.number && num.tryParse(t) == null) return context.tr('Enter a number');
      if (f.type == FieldType.password) {
        final p = passwordProblem(v ?? '');
        if (p != null) return context.tr(p);
      }
      return null;
    }

    switch (f.type) {
      case FieldType.toggle:
        return SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(context.tr(f.label)),
          subtitle: f.hint == null ? null : Text(context.tr(f.hint!)),
          value: _values[f.key] == true,
          onChanged: (v) => setState(() => _values[f.key] = v),
        );
      case FieldType.date:
        final d = _values[f.key] as DateTime?;
        return InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () async {
            final now = DateTime.now();
            final picked = await showDatePicker(
              context: context,
              initialDate: d ?? now,
              firstDate: DateTime(now.year - 80),
              lastDate: DateTime(now.year + 5),
            );
            if (picked != null) setState(() => _values[f.key] = picked);
          },
          child: InputDecorator(
            decoration: InputDecoration(labelText: label, suffixIcon: const Icon(Icons.calendar_today_rounded)),
            child: Text(d == null ? context.tr('Tap to choose') : fmtDate(d, context.lang)),
          ),
        );
      case FieldType.choice:
        final opts = _optionsOf(f);
        if (_loadingOptions.contains(f.key)) {
          return InputDecorator(
            decoration: InputDecoration(labelText: label),
            child: const LinearProgressIndicator(minHeight: 3),
          );
        }
        final current = opts.any((c) => c.value == _values[f.key]) ? _values[f.key] as String? : null;
        return AppDropdown<String>(
          value: current,
          isExpanded: true,
          decoration: InputDecoration(labelText: label, helperText: opts.isEmpty ? context.tr('No options available') : null),
          items: [
            for (final c in opts)
              DropdownMenuItem(
                value: c.value,
                child: Text(f.translateOptions && f.optionsPath == null ? context.tr(c.label) : c.label,
                    overflow: TextOverflow.ellipsis),
              ),
          ],
          validator: (v) => f.required && (v == null || v.isEmpty) ? context.tr('Required') : null,
          onChanged: (v) => setState(() => _values[f.key] = v),
        );
      default:
        final multi = f.type == FieldType.multiline;
        return TextFormField(
          controller: _text[f.key],
          validator: req,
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
          inputFormatters: f.type == FieldType.number
              ? [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))]
              : null,
          decoration: InputDecoration(labelText: label, hintText: f.hint == null ? null : context.tr(f.hint!)),
        );
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(widget.title)),
      body: SafeArea(
        child: Form(
          key: _form,
          child: ListView(
            padding: kPagePadding,
            children: [
              if (widget.intro != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 14),
                  child: Text(widget.intro!,
                      style: Theme.of(context)
                          .textTheme
                          .bodyMedium
                          ?.copyWith(color: Theme.of(context).colorScheme.onSurfaceVariant)),
                ),
              for (final f in widget.fields) Padding(padding: const EdgeInsets.only(bottom: 14), child: _field(f)),
              if (widget.extra != null) Padding(padding: const EdgeInsets.only(bottom: 14), child: widget.extra),
              const SizedBox(height: 6),
              BusyButton(
                label: context.tr(widget.submitLabel),
                icon: widget.submitIcon,
                busy: _busy,
                onPressed: _submit,
              ),
            ],
          ),
        ),
      ),
    );
  }
}
