/// Tolerant JSON helpers. API payloads are read defensively so that a renamed
/// or missing field never crashes a screen on a parent's phone.
library;

import 'package:intl/intl.dart';

typedef Json = Map<String, dynamic>;

Json asJson(dynamic v) {
  if (v is Map<String, dynamic>) return v;
  if (v is Map) return v.map((k, val) => MapEntry(k.toString(), val));
  return <String, dynamic>{};
}

/// Reads a dotted path such as `student.user.firstName`.
dynamic jAt(dynamic source, String path) {
  dynamic cur = source;
  for (final part in path.split('.')) {
    if (cur is Map) {
      cur = cur[part];
    } else if (cur is List) {
      final i = int.tryParse(part);
      if (i == null || i < 0 || i >= cur.length) return null;
      cur = cur[i];
    } else {
      return null;
    }
  }
  return cur;
}

/// First non-empty value among [paths].
dynamic jAny(dynamic source, List<String> paths) {
  for (final p in paths) {
    final v = jAt(source, p);
    if (v != null && !(v is String && v.trim().isEmpty)) return v;
  }
  return null;
}

String jStr(dynamic source, List<String> paths, [String fallback = '']) {
  final v = jAny(source, paths);
  if (v == null || v is Map || v is List) return fallback;
  return v.toString();
}

num? jNum(dynamic source, List<String> paths) {
  final v = jAny(source, paths);
  if (v is num) return v;
  if (v is String) return num.tryParse(v);
  return null;
}

int jInt(dynamic source, List<String> paths, [int fallback = 0]) => jNum(source, paths)?.toInt() ?? fallback;

bool jBool(dynamic source, List<String> paths, [bool fallback = false]) {
  final v = jAny(source, paths);
  if (v is bool) return v;
  if (v is num) return v != 0;
  if (v is String) return v.toLowerCase() == 'true' || v == '1';
  return fallback;
}

DateTime? jDate(dynamic source, List<String> paths) {
  final v = jAny(source, paths);
  if (v is String) return DateTime.tryParse(v)?.toLocal();
  if (v is int) return DateTime.fromMillisecondsSinceEpoch(v);
  return null;
}

const _listKeys = ['items', 'data', 'results', 'records', 'rows', 'list', 'docs'];

/// Extracts a list of objects from `data` whatever the wrapper looks like:
/// a bare array, `{items: []}`, `{<hint>: []}`, or a map with one array value.
List<Json> jList(dynamic data, [List<String> hints = const []]) {
  List<Json> conv(List l) => l.whereType<Map>().map(asJson).toList();
  if (data is List) return conv(data);
  if (data is Map) {
    for (final k in [...hints, ..._listKeys]) {
      final v = jAt(data, k);
      if (v is List) return conv(v);
      if (v is Map) {
        final inner = jList(v, hints);
        if (inner.isNotEmpty) return inner;
      }
    }
    final lists = data.values.whereType<List>().toList();
    if (lists.length == 1) return conv(lists.first);
  }
  return <Json>[];
}

/// "First Last" from a user-ish object, looking through common nestings.
String jName(dynamic o, [String fallback = '']) {
  for (final prefix in ['', 'user.', 'student.user.', 'teacher.user.', 'parent.user.', 'student.', 'teacher.']) {
    final full = jStr(o, ['${prefix}fullName', '${prefix}name']);
    if (prefix.isNotEmpty && full.isNotEmpty) return full;
    final f = jStr(o, ['${prefix}firstName']);
    final l = jStr(o, ['${prefix}lastName']);
    if (f.isNotEmpty || l.isNotEmpty) return '$f $l'.trim();
    if (prefix.isEmpty && full.isNotEmpty) return full;
  }
  return fallback;
}

/// Entity id: `id`, else `userId` (Student/Teacher/Parent rows are keyed by userId).
String jId(dynamic o) => jStr(o, ['id', 'userId', '_id', 'user.id']);

String fmtDate(DateTime? d, [String locale = 'en']) =>
    d == null ? '—' : DateFormat('d MMM yyyy', locale == 'ur' ? 'ur' : 'en').format(d);

/// "27 Dec, 4:00 PM". In Urdu the time is an isolated left-to-right island after an Urdu comma,
/// so the day number, the month and the time keep their order ("27 دسمبر، 4:00 PM") whatever
/// stands next to them in the line.
String fmtDateTime(DateTime? d, [String locale = 'en']) {
  if (d == null) return '—';
  if (locale == 'ur') return '${DateFormat('d MMM', 'ur').format(d)}، ${ltrIsolate(DateFormat('h:mm a').format(d))}';
  return '${DateFormat('d MMM', 'en').format(d)}, ${fmtTime(d)}';
}

/// Left-to-right mark: keeps a Latin/number run ("4:00 PM", "2026-2027", "451 / 600", "+92…")
/// in reading order inside an Urdu (right-to-left) line. Invisible; no effect in English.
const lrm = '\u200E';
String ltr(String s) => s.isEmpty ? s : '$lrm$s';

/// A Latin/number code ("L261224-0001", "STD-LHR001-0001") kept as one left-to-right unit, so the
/// numbers around it in an Urdu line (dates, counts) cannot be pulled into it. LRI … PDI isolate.
String ltrIsolate(String s) => s.isEmpty ? s : '\u2066$s\u2069';

String fmtTime(DateTime? d) => d == null ? '' : ltr(DateFormat('h:mm a').format(d));

String fmtApiDate(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

final _money = NumberFormat('#,##0', 'en');

/// 100000 → 100,000.
String fmtCount(num? v) => _money.format(v ?? 0);
String fmtMoney(num? v) => 'Rs ${_money.format(v ?? 0)}';

String fmtPercent(num? v) => v == null ? '—' : '${v.toStringAsFixed(v % 1 == 0 ? 0 : 1)}%';

/// Friendly relative time: "5 min", "3 h", otherwise a date.
String fmtAgo(DateTime? d, [String locale = 'en']) {
  if (d == null) return '';
  final diff = DateTime.now().difference(d);
  final ur = locale == 'ur';
  if (diff.inMinutes < 1) return ur ? 'ابھی' : 'now';
  if (diff.inMinutes < 60) return ur ? '${diff.inMinutes} منٹ' : '${diff.inMinutes} min';
  if (diff.inHours < 24) return ur ? '${diff.inHours} گھنٹے' : '${diff.inHours} h';
  if (diff.inDays < 7) return ur ? '${diff.inDays} دن' : '${diff.inDays} d';
  return fmtDate(d, locale);
}

/// True when [text] starts with right-to-left letters (Urdu / Arabic),
/// false for Latin, null when it has no letters. Used to show what people
/// typed (messages, notices, names) in its own direction whatever the app
/// language is, so punctuation never jumps to the wrong side.
bool? startsRtl(String text) {
  for (final r in text.runes) {
    if ((r >= 0x0590 && r <= 0x08FF) || (r >= 0xFB1D && r <= 0xFDFF) || (r >= 0xFE70 && r <= 0xFEFF)) return true;
    if ((r >= 0x41 && r <= 0x5A) || (r >= 0x61 && r <= 0x7A) || (r >= 0xC0 && r <= 0x24F)) return false;
  }
  return null;
}
