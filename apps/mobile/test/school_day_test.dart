import 'package:acadivo/core/school_day.dart';
import 'package:acadivo/features/shell/needs.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:intl/date_symbol_data_local.dart';

void main() {
  // Sunday 27 Dec 2026, 01:00 in Pakistan (still Saturday 20:00 in UTC).
  final sundayNight = DateTime.utc(2026, 12, 26, 20);
  final sunday = {
    'schoolDay': {
      'date': '2026-12-27',
      'dayOfWeek': 0,
      'isSchoolDay': false,
      'workingDays': ['MON', 'TUE', 'WED', 'THU', 'FRI'],
      'nextSchoolDay': '2026-12-28',
    },
  };

  group('rest day', () {
    test('today is counted in Pakistan, whatever the clock zone', () {
      expect(pakistanToday(sundayNight), '2026-12-27');
      expect(pakistanToday(DateTime.utc(2026, 12, 27, 18, 59)), '2026-12-27');
      expect(pakistanToday(DateTime.utc(2026, 12, 27, 19)), '2026-12-28');
    });

    test('is told only when the API says so for today', () {
      final r = restDayToday(sunday, now: sundayNight);
      expect(r, isNotNull);
      expect(r!.nextSchoolDay, DateTime.parse('2026-12-28'));
      // An answer cached before midnight must not call Monday a holiday.
      expect(restDayToday(sunday, now: DateTime.utc(2026, 12, 27, 20)), isNull);
      // A school day, and anything unknown, is a normal day: nothing is hidden.
      expect(restDayToday({'schoolDay': {...sunday['schoolDay']!, 'isSchoolDay': true}}, now: sundayNight), isNull);
      expect(restDayToday(<String, dynamic>{}, now: sundayNight), isNull);
      expect(restDayToday(null, now: sundayNight), isNull);
      expect(restDayToday({'schoolDay': {'isSchoolDay': false, 'date': 'soon'}}, now: sundayNight), isNull);
    });

    test('says when school is back, in both languages', () async {
      await initializeDateFormatting('ur');
      await initializeDateFormatting('en');
      final r = restDayToday(sunday, now: sundayNight)!;
      expect(r.nextLabel('en'), 'Monday, 28 December');
      expect(r.nextLabel('ur'), contains('28'));
      expect(const RestDay(null).nextLabel('en'), '');
    });

    test('has Urdu words for every new line', () {
      for (final k in ['No school today', 'School is back on {day}', 'Today is a holiday', 'Is the school open today? You can still mark attendance.', 'Mark anyway']) {
        expect(urduStrings[k], isNotNull, reason: k);
      }
      expect(urduStrings['No school today'], 'آج چھٹی ہے');
    });

    test('nobody is asked for attendance on a rest day; other needs stay', () {
      final teacher = {
        ...sunday,
        'today': {
          'classes': [
            {'classId': 'c1', 'sectionId': 's1', 'attendanceMarked': false},
          ],
        },
        'stats': {'pendingQuestions': 2},
      };
      expect(needsFor(UserRole.teacher, teacher, now: sundayNight).map((n) => n.id), ['questions']);
      // The same answer on a school day (or read on Monday) asks for attendance first.
      expect(needsFor(UserRole.teacher, teacher, now: DateTime.utc(2026, 12, 28, 5)).map((n) => n.id).first, 'attendance-unmarked');
      expect(needsFor(UserRole.principal, {...sunday, 'attendanceToday': {'notMarked': 40}}, now: sundayNight).where((n) => n.id == 'attendance-unmarked'), isEmpty);
      expect(needsFor(UserRole.admin, {...sunday, 'today': {'sectionsNotMarked': 6}}, now: sundayNight).where((n) => n.id == 'attendance-unmarked'), isEmpty);
      expect(needsFor(UserRole.admin, {'today': {'sectionsNotMarked': 6}}, now: sundayNight).map((n) => n.id), contains('attendance-unmarked'));
    });
  });

  group('home greeting', () {
    test('is Assalam-o-Alaikum at every hour: never "Good morning" under a moon', () {
      for (var h = 0; h < 24; h++) {
        expect(homeGreeting(DateTime(2026, 12, 27, h)), 'Assalam-o-Alaikum');
      }
      expect(urduStrings['Assalam-o-Alaikum'], 'السلام علیکم');
    });
  });
}
