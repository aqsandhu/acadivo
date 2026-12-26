// Fixes from the real-browser walkthrough of the app (WALK-6, 2026-12-23).
import 'dart:convert';

import 'package:acadivo/features/common/json_report.dart';
import 'package:acadivo/features/superadmin/super_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
  testWidgets('super admin adds a school from the app and sees the principal sign-in once', (tester) async {
    tester.view.physicalSize = const Size(1080, 2400);
    tester.view.devicePixelRatio = 2.6;
    addTearDown(tester.view.reset);
    Map<String, dynamic>? sent;
    final adapter = FakeAdapter((o) {
      if (o.path == '/super-admin/schools' && o.method == 'POST') {
        sent = o.data is String ? jsonDecode(o.data as String) as Map<String, dynamic> : Map<String, dynamic>.from(o.data as Map);
        return (201, ok({
          'school': {'id': 's9', 'code': 'LHR009', 'name': 'Iqbal Grammar School'},
          'account': {'uniqueId': 'PRN-LHR009-0001', 'temporaryPassword': 'Temp#12345'},
        }));
      }
      if (o.path == '/super-admin/schools') return (200, ok([], meta: {'page': 1, 'totalPages': 1}));
      return (404, err('nope'));
    });
    await tester.pumpWidget(testApp(const SchoolsScreen(), adapter: adapter));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const Key('add-school')));
    await tester.pumpAndSettle();

    Future<void> type(String label, String text) async {
      final f = find.widgetWithText(TextFormField, label);
      await tester.ensureVisible(f);
      await tester.enterText(f, text);
    }

    Future<void> next() async {
      await tester.tap(find.byKey(const Key('form-next')));
      await tester.pumpAndSettle();
    }

    // Three short steps: the school, its address, the principal.
    await type('School name', 'Iqbal Grammar School');
    await next();
    await type('City', 'Lahore');
    await type('Address', '12 Mall Road, Lahore');
    await type('School phone', '04235870009');
    await type('School email', 'office@igs.edu.pk');
    await next();
    await type('Principal first name', 'Sana');
    await type('Principal last name', 'Javed');
    await type('Principal email', 'sana@igs.edu.pk');
    await type('Principal mobile number', '03001234599');
    final submit = find.widgetWithText(FilledButton, 'Add school');
    await tester.tap(submit);
    await tester.pumpAndSettle();

    expect(sent, isNotNull);
    expect(sent!['name'], 'Iqbal Grammar School');
    expect(sent!['type'], 'SCHOOL');
    expect(sent!['province'], 'Punjab');
    expect(sent!['plan'], 'FREE');
    expect(sent!.containsKey('code'), isFalse, reason: 'empty code: the server suggests one');
    expect(sent!['admin'], {'role': 'PRINCIPAL', 'firstName': 'Sana', 'lastName': 'Javed', 'email': 'sana@igs.edu.pk', 'phone': '03001234599'});
    // The one-time sign-in details are shown.
    expect(find.text('School added'), findsOneWidget);
    expect(find.text('PRN-LHR009-0001'), findsOneWidget);
    expect(find.text('Temp#12345'), findsOneWidget);
  });

  testWidgets('report rows: a nested status count never repeats a label (Present 102 vs By status: Present 100)', (tester) async {
    await tester.pumpWidget(testApp(
      const Scaffold(
        body: SingleChildScrollView(
          child: JsonReport(data: {
            'byClass': [
              {'className': 'Class 8', 'sectionName': 'B', 'total': 110, 'present': 102, 'byStatus': {'PRESENT': 100, 'LATE': 2}},
            ],
            'billed': 326700,
            'byStatus': {'PAID': 47},
          }),
        ),
      ),
      adapter: FakeAdapter((o) => (404, null)),
    ));
    await tester.pumpAndSettle();
    expect(find.text('Present'), findsOneWidget);
    expect(find.text('By status: Present'), findsOneWidget);
    expect(find.text('Late'), findsOneWidget);
    // Amounts are money, status counts are plain numbers.
    expect(find.text('Rs 326,700'), findsOneWidget);
    expect(find.text('47'), findsOneWidget);
  });
}
