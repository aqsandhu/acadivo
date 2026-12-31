// Faults found by operating the app (integration_test/features_*_test.dart), each with its check.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/fees/fees_screen.dart';
import 'package:acadivo/features/notifications/notification_center.dart';
import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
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
