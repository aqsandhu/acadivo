/// "Is there school today?" and the home greeting: one rule each, for every role.
///
/// The API works the rest day out from the school's own working days and its dated
/// holidays (Eid, 23 March, winter break; Pakistan calendar day) and sends it as `schoolDay` with the dashboards, the attendance
/// month and the class sheet. A rest day only changes what a screen says; it
/// never blocks marking attendance. Pure (no widgets), so it is unit-tested.
library;

import 'package:intl/intl.dart';

import 'json.dart';

/// The school's rest day today, with the day school is back.
class RestDay {
  const RestDay(this.nextSchoolDay, {this.holidayName});

  /// The holiday today falls in ("Eid-ul-Fitr"); null on a plain weekly rest day.
  final String? holidayName;

  /// English key and values for the headline: "No school today", or with the holiday's name.
  /// Translate with `context.tr(title.$1, title.$2)`.
  (String, Map<String, Object?>?) get title => holidayName == null ? ('No school today', null) : ('No school today: {name}', {'name': holidayName});

  /// The same for the teacher's register: "Today is a holiday", or with the holiday's name.
  (String, Map<String, Object?>?) get registerTitle => holidayName == null ? ('Today is a holiday', null) : ('Today is a holiday: {name}', {'name': holidayName});

  /// First school day after today; null when the API did not say.
  final DateTime? nextSchoolDay;

  /// "Monday, 28 December" in the reader's language.
  String nextLabel(String lang) =>
      nextSchoolDay == null ? '' : DateFormat(lang == 'ur' ? 'EEEE، d MMMM' : 'EEEE, d MMMM', lang == 'ur' ? 'ur' : 'en').format(nextSchoolDay!);
}

final _dayRe = RegExp(r'^\d{4}-\d{2}-\d{2}$');

/// Today's calendar day in Pakistan (UTC+5, no daylight saving), yyyy-MM-dd, whatever the phone's zone.
String pakistanToday([DateTime? now]) => DateFormat('yyyy-MM-dd').format((now ?? DateTime.now()).toUtc().add(const Duration(hours: 5)));

/// The rest day to tell the person about, from a payload that carries `schoolDay`.
/// Null on a school day, while unknown (older API, loading), and when the payload
/// is about another day (an answer cached before midnight must not call Monday a holiday).
RestDay? restDayToday(dynamic data, {DateTime? now}) {
  final s = jAt(data, 'schoolDay');
  if (s is! Map || s['isSchoolDay'] != false) return null;
  final date = '${s['date'] ?? ''}';
  if (!_dayRe.hasMatch(date) || date != pakistanToday(now)) return null;
  final next = '${s['nextSchoolDay'] ?? ''}';
  final holiday = s['holidayName'] is String ? (s['holidayName'] as String).trim() : '';
  return RestDay(_dayRe.hasMatch(next) ? DateTime.parse(next) : null, holidayName: holiday.isEmpty ? null : holiday);
}

/// The greeting on every home screen (English key; translate with `context.tr`).
/// The app greets with "Assalam-o-Alaikum" at every hour, so it never says
/// "Good morning" under a moon at 1 a.m.
String homeGreeting([DateTime? now]) => 'Assalam-o-Alaikum';
