// Faults found by operating the app (integration_test/features_*_test.dart), each with its check.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/canteen/canteen_screens.dart';
import 'package:acadivo/features/common/form_page.dart';
import 'package:acadivo/features/common/feedback.dart';
import 'package:acadivo/features/fees/fees_screen.dart';
import 'package:acadivo/features/notifications/notification_center.dart';
import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
  // "Payment received" with a long name in Urdu was cut at half the screen: the buttons stood outside.
  testWidgets('the "saved" sheet shows its buttons whatever its words need, on a small phone too', (t) async {
    await t.binding.setSurfaceSize(const Size(360, 560));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await t.pumpWidget(testApp(
        Builder(
            builder: (context) => TextButton(
                onPressed: () => showSuccessSheet(context,
                    title: 'محمد عبدالرحمان صدیقی کے خاندان سے 12,500 روپے وصول ہو گئے', message: 'رسید نمبر RCP-LHR001-270101-0004۔ اس بل کے 2,000 روپے ابھی باقی ہیں۔ خاندان کو ایپ میں اطلاع مل گئی ہے۔ ' * 2, nextLabel: 'اگلی ادائیگی وصول کریں'),
                child: const Text('open'))),
        adapter: FakeAdapter((_) => (200, ok(null))),
        locale: const Locale('ur')));
    await t.tap(find.text('open'));
    await t.pumpAndSettle();
    expect(t.takeException(), isNull);
    await t.ensureVisible(find.byKey(const Key('success-done')));
    await t.pumpAndSettle();
    await t.tap(find.byKey(const Key('success-done')));
    await t.pumpAndSettle();
    expect(find.byKey(const Key('success-done')), findsNothing);
  });

  // The details of a bill slid shut while the row still had the short height: "overflowed by 148 pixels".
  testWidgets('a fee bill opens and closes its details without a drawing error', (t) async {
    final adapter = FakeAdapter((_) => (
          200,
          ok({
            'records': [
              {'id': 'f1', 'period': '2027-01', 'amount': 4500, 'paidAmount': 0, 'balance': 4500, 'status': 'UNPAID', 'dueDate': '2027-01-10', 'feeStructure': {'name': 'Monthly tuition'}},
              {'id': 'f2', 'period': '2026-12', 'amount': 4500, 'paidAmount': 0, 'balance': 4500, 'status': 'UNPAID', 'dueDate': '2026-12-10', 'feeStructure': {'name': 'Monthly tuition'}},
            ],
          })
        ));
    await t.binding.setSurfaceSize(const Size(392, 1400));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await t.pumpWidget(testApp(const FeesScreen(path: ApiConstants.studentFees), adapter: adapter));
    await t.pumpAndSettle();
    await t.tap(find.text('Details').first);
    await t.pumpAndSettle();
    expect(find.text('Remaining'), findsOneWidget);
    await t.tap(find.text('Hide details').first);
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(milliseconds: 20));
      expect(t.takeException(), isNull);
    }
    await t.pumpAndSettle();
    expect(find.text('Remaining'), findsNothing);
  });

  group('a report request is not a chat message', () {
    // As the API sends it: type MESSAGE, a sender (the parent), no data.kind.
    const asked = {
      'type': 'MESSAGE',
      'title': 'Report requested',
      'senderId': 'parent-1',
      'data': {'templateKey': 'report.requested', 'templateParams': {'parent': 'Khalid Iqbal'}},
    };
    const chat = {'type': 'MESSAGE', 'title': 'Khalid Iqbal', 'senderId': 'parent-1', 'data': <String, dynamic>{}};

    test('tapping it does not open a chat with the parent', () {
      expect(targetForNotification(asked), NotificationTarget.notifications);
      expect(targetForNotification(chat), NotificationTarget.chat, reason: 'a real chat message still opens the chat');
    });

    test('its sheet offers "Report requests" and it is listed under Reports', () {
      expect(featuresForNotification(asked), contains('reports'));
      expect(notificationStyleFor(asked).label, 'Reports');
      expect(notificationStyleFor(chat).label, 'Messages');
    });

    test('a declined request (data.kind REPORT_REJECTED) is a report too', () {
      const declined = {'type': 'MESSAGE', 'senderId': 't-1', 'data': {'kind': 'REPORT_REJECTED'}};
      expect(targetForNotification(declined), NotificationTarget.notifications);
      expect(notificationStyleFor(declined).label, 'Reports');
    });
  });

  // With the keyboard open "Daily spend limit" had 3.5 pixels too little room in Urdu on a real Android.
  testWidgets('the daily limit of the canteen: every button is reached with the keyboard open', (t) async {
    num? saved = -1;
    final adapter = FakeAdapter((r) {
      if (r.method != 'GET') saved = (r.data as Map)['dailyLimit'] as num?;
      if (r.path == ApiConstants.canteenWallet('c1')) return (200, ok({'balance': 500, 'dailyLimit': 400, 'lowBalance': false}));
      return (200, ok(<Object>[]));
    });
    t.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(411, 731)
      ..padding = const FakeViewPadding(top: 24, bottom: 24)
      ..viewPadding = const FakeViewPadding(top: 24, bottom: 24);
    addTearDown(t.view.reset);
    await t.pumpWidget(testApp(const CanteenFamilyScreen(studentId: 'c1', childName: 'Ali'), adapter: adapter, locale: const Locale('ur')));
    await t.pumpAndSettle();
    await t.tap(find.text('حد مقرر کریں'));
    await t.pumpAndSettle();
    final box = find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField));
    await t.tap(box);
    for (final keyboard in [300.0, 400.0]) {
      t.view
        ..padding = const FakeViewPadding(top: 24)
        ..viewInsets = FakeViewPadding(bottom: keyboard);
      await t.pumpAndSettle();
      expect(t.takeException(), isNull, reason: 'keyboard of $keyboard');
    }
    final noLimit = find.descendant(of: find.byType(AlertDialog), matching: find.byType(ActionChip)).last;
    await t.ensureVisible(noLimit);
    await t.pumpAndSettle();
    await t.tap(noLimit);
    await t.pumpAndSettle();
    expect(t.widget<TextField>(box).controller!.text, '');
    await t.tap(find.descendant(of: find.byType(AlertDialog), matching: find.byType(FilledButton)));
    await t.pumpAndSettle();
    expect(saved, isNull, reason: 'saved as "no limit"');
    expect(find.byType(AlertDialog), findsNothing);
  });

  // The first box of a long form, left empty and scrolled away, was not checked: the form was sent without it.
  testWidgets('a long form finds the empty box far above the screen', (t) async {
    var sent = 0;
    t.view
      ..devicePixelRatio = 1
      ..physicalSize = const Size(411, 731);
    addTearDown(t.view.reset);
    await t.pumpWidget(testApp(
        FormPage(
          title: 'New plan',
          fields: [
            const FieldSpec('name', 'Plan name'),
            for (var i = 0; i < 14; i++) FieldSpec('n$i', 'Number $i', type: FieldType.number, required: false),
          ],
          onSubmit: (_, __) async => sent++,
        ),
        adapter: FakeAdapter((_) => (200, ok(null)))));
    await t.pumpAndSettle();
    final list = find.byWidgetPredicate((w) => w is Scrollable && w.axisDirection == AxisDirection.down).first;
    for (var i = 0; i < 4; i++) {
      await t.drag(list, const Offset(0, -400));
      await t.pumpAndSettle();
    }
    expect(t.state<ScrollableState>(list).position.pixels, greaterThan(300));
    await t.tap(find.byKey(const Key('form-submit')));
    await t.pumpAndSettle();
    expect(sent, 0, reason: 'nothing is sent without the name');
    expect(find.text('Please enter: Plan name').hitTestable(), findsOneWidget, reason: 'the form scrolled back to the empty box');
  });
}
