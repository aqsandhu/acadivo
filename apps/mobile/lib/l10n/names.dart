/// Names the school typed in English ("Class 5", "Mathematics") and titles the system made
/// ("Monthly tuition — Class 5", "Tuition fee for December 2026") shown in Urdu.
///
/// Display only: never pass the result back to the API, and never use it as a key. A name the
/// tables do not know comes back unchanged, so a school's own wording is never mangled. The
/// website has the same rules and word lists (apps/web/src/lib/i18n/names.ts): this file is a
/// port of it, keep the two identical.
library;

import 'package:flutter/widgets.dart';

import 'l10n.dart';
import 'names_data.dart';

/// Lower case, single spaces, no dots or brackets, "&" as "and": the key used in every word list.
String _norm(String s) => s
    .toLowerCase()
    .replaceAll('&', ' and ')
    .replaceAll(RegExp(r"[.'’`]"), '')
    .replaceAll(RegExp(r'[_/]+'), ' ')
    .replaceAll(RegExp(r'\s*[-–—]\s*'), ' ')
    .replaceAll(RegExp(r'\s+'), ' ')
    .trim();

/// Keeps "2026-2027" in reading order inside right-to-left text.
String _ltr(String s) => '\u2066$s\u2069';

/// Sentences the system writes by itself (not in the website's table: the app shows them raw).
const _sentences = <String, String>{
  'join from the app when the class starts': 'کلاس شروع ہونے پر ایپ سے شامل ہوں۔',
};

// ------------------------------------------------------------------ months

const _monthRows = <(String, String, String)>[
  ('january', 'jan', 'جنوری'),
  ('february', 'feb', 'فروری'),
  ('march', 'mar', 'مارچ'),
  ('april', 'apr', 'اپریل'),
  ('may', 'may', 'مئی'),
  ('june', 'jun', 'جون'),
  ('july', 'jul', 'جولائی'),
  ('august', 'aug', 'اگست'),
  ('september', 'sep', 'ستمبر'),
  ('october', 'oct', 'اکتوبر'),
  ('november', 'nov', 'نومبر'),
  ('december', 'dec', 'دسمبر'),
];
final _month = <String, String>{
  for (final (long, short, ur) in _monthRows) ...{long: ur, short: ur, '${short}t': ur},
};
const _monthRe = '(january|february|march|april|may|june|july|august|september|sept|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)';
// After _norm() the hyphen of "2026-2027" is a space.
const _yearRe = r'((?:19|20)\d{2}(?:\s?[-–/ ]\s?(?:(?:19|20)\d{2}|\d{2}))?)';
final _monthYear = RegExp('^$_monthRe(?:,? $_yearRe)?\$');
final _yearOnly = RegExp('^$_yearRe\$');
final _monthRange = RegExp('^$_monthRe (?:to|and) $_monthRe(?: $_yearRe)?\$');

String _year(String s) {
  final y = s.trim().replaceFirst(RegExp(r'\s*[-–/ ]\s*'), '-');
  return y.contains('-') ? _ltr(y) : y;
}

/// "December", "Dec 2026", "2026-2027" → Urdu; otherwise null.
String? _monthOrYear(String key) {
  var m = _monthYear.firstMatch(key);
  if (m != null) return [_month[m.group(1)!]!, if (m.group(2) != null) _year(m.group(2)!)].join(' ');
  m = _yearOnly.firstMatch(key);
  if (m != null) return _year(m.group(1)!);
  m = _monthRange.firstMatch(key);
  if (m != null) return ['${_month[m.group(1)!]} تا ${_month[m.group(2)!]}', if (m.group(3) != null) _year(m.group(3)!)].join(' ');
  return null;
}

// ----------------------------------------------------------------- classes

const _roman = '(?:xii|xi|x|ix|viii|vii|vi|v|iv|iii|ii|i)';
final _num = '(\\d{1,2}|$_roman|${numberWords.keys.join('|')})';
final _classNum = RegExp('^(class|grade|std|standard|year|level|jamaat|jamat) ?$_num(?:st|nd|rd|th)?\$');
final _numClass = RegExp('^$_num(?:st|nd|rd|th)? (class|grade|standard)\$');
final _wordNum = RegExp('^(kg|kindergarten|prep|nursery|montessori) ?$_num\$');
final _sep = RegExp(r'\s+[–—-]\s+|\s*[–—]\s*');
final _classAndSection = RegExp(r'^(.*\S)(?:\s+[–—-]\s+|\s*[–—]\s*|\s*\(\s*|-|\s+)([^\s()–—-][^()]*?)\s*\)?$');
final _sectionWord = RegExp(r'^(?:section|sec) (.+)$');

String _numeral(String raw) {
  final k = raw.toLowerCase();
  if (RegExp(r'^\d+$').hasMatch(k)) return '${int.parse(k)}';
  return numberWords[k] ?? raw.toUpperCase();
}

/// The class part alone, no section: "Class 5", "Grade Ten", "5th Class", "KG 1", "Nursery".
String? _classCore(String key) {
  var m = _classNum.firstMatch(key);
  if (m != null) {
    final w = m.group(1);
    return '${w == 'grade' ? 'گریڈ' : w == 'year' ? 'سال' : w == 'level' ? 'لیول' : 'کلاس'} ${_numeral(m.group(2)!)}';
  }
  m = _numClass.firstMatch(key);
  if (m != null) return '${m.group(2) == 'grade' ? 'گریڈ' : 'کلاس'} ${_numeral(m.group(1)!)}';
  m = _wordNum.firstMatch(key);
  if (m != null) return '${classWords[m.group(1)!]} ${_numeral(m.group(2)!)}';
  return classWords[key];
}

/// A section name: a letter or house name stays as typed ("A", "Iqbal"), "Section A" →
/// "سیکشن A", common streams and colours are translated ("Pre-Medical" → "پری میڈیکل").
String displaySection(String name, String lang) {
  if (lang != 'ur' || name.trim().isEmpty) return name;
  final key = _norm(name);
  final m = _sectionWord.firstMatch(key);
  if (m != null) {
    final rest = name.trim().replaceFirst(RegExp(r'^\S+\s+'), '');
    return 'سیکشن ${sectionWords[m.group(1)!] ?? rest}';
  }
  return sectionWords[key] ?? name;
}

/// "Class 5" → "کلاس 5", "Class 5 - A" → "کلاس 5 – A", "Nursery" → "نرسری", "KG" → "کے جی".
/// Section letters stay. "5-A" and any name the tables do not know stay as typed.
String displayClass(String name, String lang) {
  if (lang != 'ur' || name.trim().isEmpty) return name;
  final raw = name.trim();
  final whole = _classCore(_norm(raw));
  if (whole != null) return whole;
  final m = _classAndSection.firstMatch(raw);
  if (m != null) {
    final head = _classCore(_norm(m.group(1)!)), sec = m.group(2)!;
    // Only a short section may be glued on with a hyphen or a space ("Class 5-A", "Class 5 A").
    final loose = !_sep.hasMatch(raw) && !raw.contains('(');
    if (head != null && (!loose || sec.length <= 2 || sectionWords.containsKey(_norm(sec)))) return '$head – ${displaySection(sec, lang)}';
  }
  // The longer split too: "First Year – Pre-Medical" (the match above takes the last hyphen).
  final parts = raw.split(_sep);
  if (parts.length == 2) {
    final head = _classCore(_norm(parts[0]));
    if (head != null) return '$head – ${displaySection(parts[1], lang)}';
  }
  return name;
}

/// Class and section from two fields, joined the way the whole product does ("کلاس 5 – A";
/// in English "Class 5 - A" as before).
String displayClassSection(String cls, String section, String lang) => lang == 'ur'
    ? [displayClass(cls, lang), displaySection(section, lang)].where((e) => e.isNotEmpty).join(' – ')
    : [cls, section].where((e) => e.isNotEmpty).join(' - ');

// ---------------------------------------------------------------- subjects

final _subjectTail = RegExp(r'^(.+) (a|b|c|i|ii|iii|1|2|3|compulsory|elective|optional|practical|theory|lab|paper (?:a|b|i|ii|1|2))$');
const _tailWords = <String, String>{'compulsory': 'لازمی', 'elective': 'اختیاری', 'optional': 'اختیاری', 'practical': 'پریکٹیکل', 'theory': 'تھیوری', 'lab': 'لیب'};

String? _subject(String raw) {
  final key = _norm(raw.replaceAll(RegExp(r'[()]'), ' '));
  final hit = subjectWords[key];
  if (hit != null) return hit;
  // "English A", "Mathematics II", "Urdu (Compulsory)", "Physics Practical"
  final m = _subjectTail.firstMatch(key);
  final base = m == null ? null : subjectWords[m.group(1)!];
  if (base == null) return null;
  final t = m!.group(2)!, word = _tailWords[t];
  if (word != null) return '$base ($word)';
  return '$base ${t.startsWith('paper ') ? 'پرچہ ${t.substring(6).toUpperCase()}' : t.toUpperCase()}';
}

/// "Mathematics" → "ریاضی", "Pak. Studies" → "مطالعہ پاکستان". A list ("English, Urdu") is
/// translated name by name. Unknown names stay as typed.
String displaySubject(String name, String lang) {
  if (lang != 'ur' || name.trim().isEmpty) return name;
  if (name.contains(',')) return name.split(',').map((p) => displaySubject(p.trim(), lang)).join('، ');
  return _subject(name) ?? name;
}

// ------------------------------------------------------- fees, exams, words

typedef _Finder = String? Function(String key, String raw);

String? _findClass(String key, String raw) {
  final out = displayClass(raw, 'ur');
  return out == raw ? null : out;
}

final List<_Finder> _finders = [
  (k, _) => feeWords[k],
  (k, _) => examWords[k],
  _findClass,
  (_, raw) => _subject(raw),
  (k, _) => sectionWords[k],
  (k, _) => peopleWords[k],
  (k, _) => holidayWords[k],
];

String? _firstHit(String raw) {
  final key = _norm(raw.replaceAll(RegExp(r'[()]'), ' '));
  if (key.isEmpty) return null;
  final m = _monthOrYear(key);
  if (m != null) return m;
  for (final f in _finders) {
    final hit = f(key, raw.trim());
    if (hit != null) return hit;
  }
  return null;
}

String? _date(String s) => _monthOrYear(_norm(s.replaceAll(RegExp(r'[(),]'), ' ')));

final _forOf = RegExp(r'^(.+?)\s+(?:for|of)\s+(?:the\s+)?(?:month\s+of\s+)?(.+)$', caseSensitive: false);
final _nameNumber = RegExp(r'^(.+?)\s+#?(\d{1,2})$');

/// One piece of a title: the whole piece, or a known name with a month or year
/// ("First term 2026-2027"), or "known for|of known" ("Tuition fee for December 2026").
String? _piece(String raw) {
  final whole = _firstHit(raw);
  if (whole != null) return whole;
  final text = raw.trim();
  var m = _forOf.firstMatch(text);
  if (m != null) {
    final a = _piece(m.group(1)!), b = _piece(m.group(2)!);
    // A month reads better first: "دسمبر 2026 کی ٹیوشن فیس".
    if (a != null && b != null) return _date(m.group(2)!) != null ? '$b کی $a' : '$a برائے $b';
  }
  m = _nameNumber.firstMatch(text);
  if (m != null) {
    final a = _firstHit(m.group(1)!);
    if (a != null) return '$a ${m.group(2)}';
  }
  final words = text.split(RegExp(r'\s+'));
  for (var i = words.length - 1; i >= 1; i--) {
    final head = words.sublist(0, i).join(' '), tail = words.sublist(i).join(' ');
    final tailDate = _date(tail);
    if (tailDate != null) {
      final a = _firstHit(head) ?? _piece(head);
      if (a != null) return '$a $tailDate';
    }
    final headDate = _date(head);
    if (headDate != null) {
      final b = _firstHit(tail);
      if (b != null) return '$b $headDate';
    }
  }
  return null;
}

final _titleSep = RegExp(r'\s+[–—-]\s+|\s*[–—:·|]\s*');

/// Any name or title made by the system or picked from the school's lists: a class, a subject,
/// an exam ("Mid-Term — Science"), a fee ("Monthly tuition — Class 5", "Tuition fee for
/// December 2026"). What a person wrote freely (a homework title, a notice) is not in the
/// tables and stays as written.
String displayName(String text, String lang) {
  if (lang != 'ur' || text.trim().isEmpty) return text;
  final sentence = _sentences[_norm(text)];
  if (sentence != null) return sentence;
  final whole = _piece(text);
  if (whole != null) return whole;
  // "Monthly tuition — Class 5", "Exam fee: Class 10": piece by piece; a piece the tables do
  // not know stays as typed, kept in its own direction.
  final seps = [for (final m in _titleSep.allMatches(text)) m.group(0)!];
  if (seps.isEmpty) return text;
  final parts = text.split(_titleSep);
  var known = 0;
  final out = <String>[], kept = <String>[];
  for (var i = 0; i < parts.length; i++) {
    final p = parts[i].trim();
    // "Class 10 – B" is one name although it holds a separator: try two pieces together first.
    final pair = i + 1 < parts.length && p.isNotEmpty && parts[i + 1].trim().isNotEmpty ? _piece('$p – ${parts[i + 1].trim()}') : null;
    final hit = pair ?? (p.isNotEmpty ? _piece(p) : null);
    if (hit != null) known++;
    out.add(hit ?? (p.isNotEmpty ? '\u2068$p\u2069' : ''));
    if (i < seps.length) {
      final at = pair != null ? i + 1 : i;
      kept.add(at < seps.length ? seps[at] : '');
    }
    if (pair != null) i++;
  }
  if (known == 0) return text;
  final b = StringBuffer(out.first);
  for (var i = 1; i < out.length; i++) {
    final sep = kept[i - 1].trim();
    b.write(sep == ':' ? ': ' : ' $sep ');
    b.write(out[i]);
  }
  return b.toString().replaceAll(RegExp(r'\s+'), ' ').trim();
}

/// A holiday name typed in English: "Eid-ul-Fitr" → «عید الفطر», "Summer vacation 2027" →
/// «گرمیوں کی چھٹیاں 2027». A name the list does not know stays as the school wrote it.
String displayHoliday(String name, String lang) {
  if (lang != 'ur' || name.trim().isEmpty) return name;
  return holidayWords[_norm(name.replaceAll(RegExp(r'[()]'), ' '))] ?? displayName(name, lang);
}

/// A stored people word typed in English: "Father" → "والد", "Librarian" → "لائبریرین".
String displayPersonWord(String text, String lang) => lang != 'ur' || text.trim().isEmpty ? text : peopleWords[_norm(text)] ?? text;

extension NamesX on BuildContext {
  /// A class name, or class and section, in the reader's language.
  String cls(String name) => displayClass(name, lang);

  /// Class and section from two fields ("کلاس 5 – A").
  String clsSec(String cls, String section) => displayClassSection(cls, section, lang);

  /// A section name alone.
  String sec(String name) => displaySection(name, lang);

  /// A subject name in the reader's language.
  String subj(String name) => displaySubject(name, lang);

  /// A holiday name in the reader's language.
  String holiday(String name) => displayHoliday(name, lang);

  /// A system-made title or any listed name in the reader's language.
  String named(String text) => displayName(text, lang);
}
