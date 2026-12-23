/// Renders a report/analytics payload as tidy cards without knowing its exact
/// shape: numbers become rows, nested objects become sections, arrays become
/// small tables. Labels are humanised and translated when known.
library;

import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../l10n/l10n.dart';
import 'resource.dart';
import 'widgets.dart';

/// `attendancePercentage` → `Attendance percentage`.
String humanize(String key) {
  if (key == 'uniqueId') return 'ID';
  final spaced = key
      .replaceAllMapped(RegExp(r'([a-z0-9])([A-Z])'), (m) => '${m[1]} ${m[2]}')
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
    final title = _rowTitle(r);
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

/// A full screen showing one report endpoint through [JsonReport].
class ReportPage extends StatelessWidget {
  const ReportPage({super.key, required this.title, required this.path, this.query, this.header});
  final String title;
  final String path;
  final Map<String, dynamic>? query;
  final Widget? header;
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(title)),
        body: ResourceView(
          path: path,
          query: query,
          builder: (context, d, _) => ListView(padding: kPagePadding, children: [
            if (header != null) header!,
            JsonReport(data: d.data),
          ]),
        ),
      );
}
