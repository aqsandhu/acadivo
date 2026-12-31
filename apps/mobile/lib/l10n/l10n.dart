/// Lightweight gettext-style localisation: English text is the key, Urdu
/// comes from [urduStrings]. A unit test fails when any `tr('…')` used in the
/// code has no Urdu translation, so the two languages can never drift apart.
library;

import 'package:flutter/widgets.dart';

import '../core/json.dart';
import 'ur.dart';
import 'ur_reports.dart';

export 'names.dart';

/// English counts of exactly one: "1 student", never "1 students". (Urdu words keep one form.)
const englishOne = <String, String>{
  '{n} students': '1 student',
  '{n} periods': '1 period',
  '{n} free times': '1 free time',
  '{n} comments': '1 comment',
  '{n} days absent': '1 day absent',
  '{n} submitted': '1 submitted',
  '{n} still without marks': '1 still without marks',
  'received in {n} payments': 'received in 1 payment',
  'received in the latest {n} payments': 'received in the latest payment',
  'Notification sent to {n} people': 'Notification sent to 1 person',
  '{s} schools · {u} people': '1 school · {u} people',
};

bool _isOne(Object? v) => v == 1 || v == '1';

String translate(String languageCode, String en, [Map<String, Object?>? args]) {
  if (languageCode != 'ur' && args != null && englishOne.containsKey(en) && _isOne(args['n'] ?? args['s'])) en = englishOne[en]!;
  var s = languageCode == 'ur' ? (urduStrings[en] ?? urduReportLabels[en] ?? en) : en;
  if (args != null) {
    // A Latin value (a name, class, ID or "Rs 500") dropped into an Urdu sentence is sealed as a
    // left-to-right island, so the Urdu words and numbers around it keep their order.
    final seal = languageCode == 'ur';
    args.forEach((k, v) {
      final text = '${v ?? ''}';
      s = s.replaceAll('{$k}', seal && v is String && startsRtl(text) == false ? ltrIsolate(text) : text);
    });
  }
  return s;
}

/// Marks a string that is translated later with `context.tr(variable)`.
String trKey(String en) => en;

extension L10nX on BuildContext {
  String get lang => Localizations.maybeLocaleOf(this)?.languageCode ?? 'en';
  bool get isUrdu => lang == 'ur';

  /// Translates [en]; `{name}` placeholders are filled from [args].
  String tr(String en, [Map<String, Object?>? args]) => translate(lang, en, args);

  /// Parts joined with " · "; in Urdu every part is sealed in its own direction (see [joinDot]).
  String dot(Iterable<String?> parts) => joinDot(parts, rtl: isUrdu);

  /// A line of facts that ends in an ID ("Class 5 - B · Roll no. 35" + "STD-LHR001-0035"). English:
  /// one dotted line. Urdu: the ID on a line of its own, so the Urdu words never wrap around a
  /// Latin code and no dot is left hanging at the end of a line.
  String dotThenId(Iterable<String?> parts, String id) {
    final facts = dot(parts);
    if (id.isEmpty) return facts;
    if (facts.isEmpty) return idText(id);
    return isUrdu ? '$facts\n${idText(id)}' : joinDot([facts, idText(id)]);
  }
}
