// Faults found by operating the app (integration_test/features_*_test.dart), each with its check.
import 'package:acadivo/constants/api_constants.dart';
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
}
