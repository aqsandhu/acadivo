import 'package:acadivo/features/common/needs_you.dart';
import 'package:acadivo/l10n/names.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('display names', () {
    test('classes', () {
      expect(displayClass('Class 5', 'ur'), 'کلاس 5');
      expect(displayClass('Class 5 - A', 'ur'), 'کلاس 5 – A');
      expect(displayClass('Class 5-A', 'ur'), 'کلاس 5 – A');
      expect(displayClass('Grade Ten', 'ur'), 'گریڈ 10');
      expect(displayClass('First Year – Pre-Medical', 'ur'), 'فرسٹ ایئر – پری میڈیکل');
      expect(displayClassSection('Class 5', 'A', 'ur'), 'کلاس 5 – A');
      expect(displayClassSection('Class 5', 'A', 'en'), 'Class 5 - A');
      expect(displaySection('Section B', 'ur'), 'سیکشن B');
      expect(displayClass('Class 10 – B', 'ur'), 'کلاس 10 – B');
      expect(displayClass('Nursery', 'ur'), 'نرسری');
      expect(displayClass('KG', 'ur'), 'کے جی');
      expect(displayClass('Prep - Blue', 'ur'), 'پریپ – نیلا');
    });
    test('subjects', () {
      expect(displaySubject('Mathematics', 'ur'), 'ریاضی');
      expect(displaySubject('islamiyat', 'ur'), 'اسلامیات');
      expect(displaySubject('Pakistan Studies', 'ur'), 'مطالعہ پاکستان');
      expect(displaySubject('English, Urdu', 'ur'), 'انگریزی، اردو');
      expect(displaySubject('Pak. Studies', 'ur'), 'مطالعہ پاکستان');
      expect(displaySubject('Urdu (Compulsory)', 'ur'), 'اردو (لازمی)');
    });
    test('system titles', () {
      expect(displayName('Monthly tuition — Class 5', 'ur'), 'ماہانہ ٹیوشن فیس — کلاس 5');
      expect(displayName('Tuition fee for December 2026', 'ur'), 'دسمبر 2026 کی ٹیوشن فیس');
      expect(displayName('Mid-Term — Science', 'ur'), 'مڈ ٹرم — سائنس');
      expect(displayName('Mid-Term', 'ur'), 'مڈ ٹرم');
      expect(displayName('First term 2026-2027', 'ur'), 'پہلی ٹرم \u20662026-2027\u2069');
      expect(displayName('Exam fee: Class 10 - B', 'ur'), 'امتحانی فیس: کلاس 10 – B');
      expect(displayName('Transport fee', 'ur'), 'ٹرانسپورٹ فیس');
      expect(displayName('Join from the app when the class starts.', 'ur'), 'کلاس شروع ہونے پر ایپ سے شامل ہوں۔');
    });
    test('holidays: the seeded ones and the Pakistani calendar', () {
      const cases = {
        'Term break': 'ٹرم کی چھٹیاں',
        'Kashmir Day': 'یومِ کشمیر',
        'Pakistan Day': 'یومِ پاکستان',
        'Labour Day': 'یومِ مزدور',
        'Eid ul Fitr': 'عید الفطر',
        'Eid-ul-Fitr': 'عید الفطر',
        'Eid ul Adha': 'عید الاضحیٰ',
        'Eid-ul-Azha': 'عید الاضحیٰ',
        'Ashura': 'عاشورہ',
        'Eid Milad un Nabi': 'عید میلاد النبی',
        'Iqbal Day': 'یومِ اقبال',
        'Independence Day': 'یومِ آزادی',
        'Quaid-e-Azam Day': 'یومِ قائدِ اعظم',
        'Summer vacation': 'گرمیوں کی چھٹیاں',
        'Summer Vacations': 'گرمیوں کی چھٹیاں',
        'Winter vacation': 'سردیوں کی چھٹیاں',
        'winter break': 'سردیوں کی چھٹیاں',
      };
      cases.forEach((en, ur) => expect(displayHoliday(en, 'ur'), ur, reason: en));
      expect(displayHoliday('Summer vacation 2027', 'ur'), 'گرمیوں کی چھٹیاں 2027');
      expect(displayHoliday("Founder's Day", 'ur'), "Founder's Day");
      expect(displayHoliday('عید الفطر', 'ur'), 'عید الفطر');
      expect(displayHoliday('Eid ul Fitr', 'en'), 'Eid ul Fitr');
      expect(displayName('Pakistan Day', 'ur'), 'یومِ پاکستان');
    });
    test('unknown names and English stay as written', () {
      expect(displayClass('Hifz Group', 'ur'), 'Hifz Group');
      expect(displaySubject('Robotics', 'ur'), 'Robotics');
      expect(displayName('Essay writing - part 2', 'ur'), 'Essay writing - part 2');
      expect(displayName('Revision: algebraic expressions', 'ur'), 'Revision: algebraic expressions');
      expect(displayClass('Class 5 - A', 'en'), 'Class 5 - A');
      expect(displaySubject('Mathematics', 'en'), 'Mathematics');
      expect(displayName('Monthly tuition — Class 5', 'en'), 'Monthly tuition — Class 5');
    });
  });

  testWidgets('BalancedText never leaves the last word alone on a line', (tester) async {
    const text = 'one two three four five six seven eight nine ten eleven';
    const style = TextStyle(fontSize: 16);
    await tester.pumpWidget(const MaterialApp(
      home: Scaffold(body: Center(child: SizedBox(width: 300, child: BalancedText(text, style: style, maxLines: 5)))),
    ));
    final plain = TextPainter(text: const TextSpan(text: text, style: style), textDirection: TextDirection.ltr)..layout(maxWidth: 300);
    final lines = plain.computeLineMetrics();
    expect(lines.length, greaterThan(1));
    final box = tester.getSize(find.text(text));
    // Same number of lines, but narrower than the full width: the lines are even.
    final narrow = TextPainter(text: const TextSpan(text: text, style: style), textDirection: TextDirection.ltr)..layout(maxWidth: box.width);
    expect(narrow.computeLineMetrics().length, lines.length);
    expect(box.width, lessThan(300));
    expect(box.width, greaterThan(300 / lines.length));

    // One line stays as it is.
    await tester.pumpWidget(const MaterialApp(home: Scaffold(body: Center(child: SizedBox(width: 300, child: BalancedText('short', style: style))))));
    expect(tester.takeException(), isNull);
  });
}
