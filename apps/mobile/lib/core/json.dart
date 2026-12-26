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
String ltrIsolate(String s) => s.isEmpty || s.startsWith(_lri) ? s : '$_lri$s$_pdi';

const _lri = '\u2066', _rli = '\u2067', _fsi = '\u2068', _pdi = '\u2069';

/// [s] as a sealed island in its own direction (Latin → left-to-right, Urdu → right-to-left,
/// digits only → decided by the text itself). Nothing outside can reorder what is inside, and the
/// island cannot reorder its neighbours. Invisible; already sealed text is returned as it is.
String bidiIsolate(String s) {
  if (s.isEmpty || s.startsWith(_lri) || s.startsWith(_rli) || s.startsWith(_fsi)) return s;
  return switch (startsRtl(s)) { true => '$_rli$s$_pdi', false => '$_lri$s$_pdi', null => '$_fsi$s$_pdi' };
}

/// "Class 10 - B · 3 حاضر": the non-empty [parts] joined with a middle dot. In a right-to-left
/// line ([rtl], or any part written in Urdu) every part is sealed with [bidiIsolate], so a Latin
/// name or ID next to Urdu words keeps its place and its own word order; a line with no Urdu at
/// all is sealed as one English phrase. Plain join in English.
String joinDot(Iterable<String?> parts, {bool rtl = false}) {
  final list = [for (final p in parts) if (p != null && p.trim().isNotEmpty) p];
  final anyUrdu = list.any(_hasRtl);
  if (!rtl && !anyUrdu) return list.join(' · ');
  // Nothing Urdu in it ("Mathematics · Class 5 - A · Ayesha Siddiqui"): one English phrase, kept
  // whole left-to-right, so a name that wraps is not torn apart.
  if (!anyUrdu && list.length > 1 && list.any((p) => startsRtl(p) == false)) return ltrIsolate(list.map(_unsealed).join(' · '));
  return list.map(bidiIsolate).join(' · ');
}

/// True when [s] holds a right-to-left letter anywhere (not only at its start).
bool _hasRtl(String s) => s.runes.any((r) => (r >= 0x0590 && r <= 0x08FF) || (r >= 0xFB1D && r <= 0xFDFF) || (r >= 0xFE70 && r <= 0xFEFF));

/// [s] without a seal around the whole of it.
String _unsealed(String s) =>
    s.length > 2 && (s.startsWith(_lri) || s.startsWith(_rli) || s.startsWith(_fsi)) && s.endsWith(_pdi) && !s.substring(1, s.length - 1).contains(_pdi) ? s.substring(1, s.length - 1) : s;

/// Word joiner (U+2060, invisible) and no-break space: [unbroken] makes a code or an amount
/// ("STD-LHR001-0030", "Rs 54,000") stay on one line instead of splitting at a hyphen or space.
const wordJoiner = '\u2060', nbsp = '\u00A0';
String unbroken(String s) => s.replaceAll(wordJoiner, '').replaceAll('-', '-$wordJoiner').replaceAll(' ', nbsp);

/// A person's or school's ID for display: one left-to-right piece that never wraps.
String idText(String id) => id.isEmpty ? id : ltrIsolate(unbroken(id));

String fmtTime(DateTime? d) => d == null ? '' : ltr(DateFormat('h:mm a').format(d));

String fmtApiDate(DateTime d) => DateFormat('yyyy-MM-dd').format(d);

final _money = NumberFormat('#,##0', 'en');

/// 100000 → 100,000.
String fmtCount(num? v) => _money.format(v ?? 0);

/// Language amounts are written in ('en' or 'ur'). Set by the app whenever the language changes
/// (`app.dart`); a formatter has no context, and money is written in a hundred places.
String moneyLanguage = 'en';

/// English "Rs 54,000", Urdu «54,000 روپے» as on the website. A no-break space keeps the amount
/// and its unit on one line; the Urdu form is a sealed right-to-left island, so it reads
/// number-then-«روپے» wherever it is dropped (also inside left-to-right number blocks).
String fmtMoney(num? v) {
  final n = _money.format(v ?? 0);
  return moneyLanguage == 'ur' ? '$_rli$n$nbspروپے$_pdi' : 'Rs$nbsp$n';
}

String fmtPercent(num? v) => v == null ? '—' : '${v.toStringAsFixed(v % 1 == 0 ? 0 : 1)}%';

/// Friendly relative time: "5 min", "3 h" (Urdu: «5 منٹ پہلے», «2 دن پہلے»), otherwise a date.
String fmtAgo(DateTime? d, [String locale = 'en']) {
  if (d == null) return '';
  final diff = DateTime.now().difference(d);
  final ur = locale == 'ur';
  if (diff.inMinutes < 1) return ur ? 'ابھی' : 'now';
  if (diff.inMinutes < 60) return ur ? '${diff.inMinutes} منٹ پہلے' : '${diff.inMinutes} min';
  if (diff.inHours < 24) return ur ? '${diff.inHours} گھنٹے پہلے' : '${diff.inHours} h';
  if (diff.inDays < 7) return ur ? '${diff.inDays} دن پہلے' : '${diff.inDays} d';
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

extension DotJoin on Iterable<String?> {
  /// `[a, b].dots(context.isUrdu)`: see [joinDot].
  String dots(bool rtl) => joinDot(this, rtl: rtl);
}
