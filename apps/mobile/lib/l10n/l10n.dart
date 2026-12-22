/// Lightweight gettext-style localisation: English text is the key, Urdu
/// comes from [urduStrings]. A unit test fails when any `tr('…')` used in the
/// code has no Urdu translation, so the two languages can never drift apart.
library;

import 'package:flutter/widgets.dart';

import 'ur.dart';
import 'ur_reports.dart';

String translate(String languageCode, String en, [Map<String, Object?>? args]) {
  var s = languageCode == 'ur' ? (urduStrings[en] ?? urduReportLabels[en] ?? en) : en;
  if (args != null) {
    args.forEach((k, v) => s = s.replaceAll('{$k}', '${v ?? ''}'));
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
}
