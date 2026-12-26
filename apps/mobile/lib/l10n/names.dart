/// Names the school typed in English ("Class 5", "Mathematics") and titles the system made
/// ("Monthly tuition — Class 5", "Tuition fee for December 2026") shown in Urdu.
///
/// Display only: never pass the result back to the API, and never use it as a key. A name the
/// table does not know comes back unchanged, so a school's own wording is never mangled. The
/// website has the same table (apps/web/src/lib/i18n/names.ts): keep the wordings identical.
library;

import 'package:flutter/widgets.dart';

import 'l10n.dart';

const _classWords = <String, String>{
  'class': 'کلاس',
  'grade': 'گریڈ',
  'nursery': 'نرسری',
  'kg': 'کے جی',
  'prep': 'پریپ',
  'play group': 'پلے گروپ',
  'playgroup': 'پلے گروپ',
  'montessori': 'مونٹیسوری',
  'matric': 'میٹرک',
};

const _subjects = <String, String>{
  'english': 'انگریزی',
  'urdu': 'اردو',
  'mathematics': 'ریاضی',
  'maths': 'ریاضی',
  'math': 'ریاضی',
  'science': 'سائنس',
  'general science': 'جنرل سائنس',
  'islamiat': 'اسلامیات',
  'islamiyat': 'اسلامیات',
  'islamic studies': 'اسلامیات',
  'pakistan studies': 'مطالعہ پاکستان',
  'pak studies': 'مطالعہ پاکستان',
  'computer': 'کمپیوٹر',
  'computer science': 'کمپیوٹر سائنس',
  'physics': 'فزکس',
  'chemistry': 'کیمسٹری',
  'biology': 'بیالوجی',
  'social studies': 'معاشرتی علوم',
  'history': 'تاریخ',
  'geography': 'جغرافیہ',
  'arabic': 'عربی',
  'art': 'آرٹ',
  'drawing': 'ڈرائنگ',
  'nazra': 'ناظرہ',
  'quran': 'قرآن',
  'general knowledge': 'معلوماتِ عامہ',
  'physical education': 'جسمانی تعلیم',
  'home economics': 'ہوم اکنامکس',
};

const _exams = <String, String>{
  'mid-term': 'مڈ ٹرم',
  'mid term': 'مڈ ٹرم',
  'midterm': 'مڈ ٹرم',
  'mid-term exam': 'مڈ ٹرم امتحان',
  'mid term exam': 'مڈ ٹرم امتحان',
  'final': 'سالانہ امتحان',
  'final exam': 'سالانہ امتحان',
  'final term': 'سالانہ امتحان',
  'annual exam': 'سالانہ امتحان',
  'first term': 'پہلی ٹرم',
  'second term': 'دوسری ٹرم',
  'third term': 'تیسری ٹرم',
  'monthly test': 'ماہانہ ٹیسٹ',
  'class test': 'کلاس ٹیسٹ',
  'weekly test': 'ہفتہ وار ٹیسٹ',
  'quiz': 'کوئز',
  'assignment': 'اسائنمنٹ',
};

/// Whole sentences and titles the system writes by itself.
const _system = <String, String>{
  'monthly tuition': 'ماہانہ ٹیوشن فیس',
  'monthly tuition fee': 'ماہانہ ٹیوشن فیس',
  'tuition fee': 'ٹیوشن فیس',
  'admission fee': 'داخلہ فیس',
  'exam fee': 'امتحانی فیس',
  'transport fee': 'وین کی فیس',
  'join from the app when the class starts.': 'کلاس شروع ہونے پر ایپ سے شامل ہوں۔',
};

const _months = <String, String>{
  'january': 'جنوری',
  'february': 'فروری',
  'march': 'مارچ',
  'april': 'اپریل',
  'may': 'مئی',
  'june': 'جون',
  'july': 'جولائی',
  'august': 'اگست',
  'september': 'ستمبر',
  'october': 'اکتوبر',
  'november': 'نومبر',
  'december': 'دسمبر',
};

final _classN = RegExp(r'^(class|grade)\s+(\d{1,2})$', caseSensitive: false);
final _feeFor = RegExp(r'^(.+?)\s+for\s+([A-Za-z]+)\s+(\d{4})$', caseSensitive: false);
final _dash = RegExp(r'\s+([—–-])\s+');

String _key(String s) => s.trim().toLowerCase().replaceAll(RegExp(r'\s+'), ' ');

/// "Class 5" → "کلاس 5", "Class 5 - A" → "کلاس 5 - A", "Nursery" → "نرسری".
String displayClass(String name, String lang) {
  if (lang != 'ur' || name.isEmpty) return name;
  final dash = _dash.firstMatch(name);
  if (dash != null) {
    // The section ("A", "Blue") stays as the school wrote it.
    final head = displayClass(name.substring(0, dash.start), lang);
    return '$head ${dash.group(1)} ${name.substring(dash.end)}';
  }
  final n = _classN.firstMatch(name.trim());
  if (n != null) return '${_classWords[n.group(1)!.toLowerCase()]} ${n.group(2)}';
  return _classWords[_key(name)] ?? name;
}

/// "Mathematics" → "ریاضی". A list ("English, Urdu") is translated name by name.
String displaySubject(String name, String lang) {
  if (lang != 'ur' || name.isEmpty) return name;
  if (name.contains(',')) return name.split(',').map((p) => displaySubject(p.trim(), lang)).join('، ');
  return _subjects[_key(name)] ?? name;
}

/// Any name or title made by the system or picked from the school's lists: a class, a subject,
/// an exam ("Mid-Term — Science"), a fee ("Monthly tuition — Class 5", "Tuition fee for
/// December 2026"). What a person wrote freely (a homework title, a notice) is not in the
/// table and stays as written.
String displayName(String text, String lang) {
  if (lang != 'ur' || text.isEmpty) return text;
  final whole = _one(text);
  if (whole != null) return whole;
  final dash = _dash.firstMatch(text);
  if (dash != null) {
    final a = text.substring(0, dash.start), b = text.substring(dash.end);
    final ta = _one(a), tb = _one(b);
    // Only when one side is known: "Essay - part 2" stays as it is.
    if (ta != null || tb != null) return '${ta ?? a} ${dash.group(1)} ${tb ?? displayName(b, lang)}';
  }
  return text;
}

String? _one(String text) {
  final k = _key(text);
  final hit = _system[k] ?? _exams[k] ?? _subjects[k] ?? _classWords[k];
  if (hit != null) return hit;
  final n = _classN.firstMatch(text.trim());
  if (n != null) return '${_classWords[n.group(1)!.toLowerCase()]} ${n.group(2)}';
  final f = _feeFor.firstMatch(text.trim());
  if (f != null) {
    final what = _system[_key(f.group(1)!)], month = _months[f.group(2)!.toLowerCase()];
    if (what != null && month != null) return '$month ${f.group(3)} کی $what';
  }
  return null;
}

extension NamesX on BuildContext {
  /// A class name, or class and section, in the reader's language.
  String cls(String name) => displayClass(name, lang);

  /// A subject name in the reader's language.
  String subj(String name) => displaySubject(name, lang);

  /// A system-made title or any listed name in the reader's language.
  String named(String text) => displayName(text, lang);
}
