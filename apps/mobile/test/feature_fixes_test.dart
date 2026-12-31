// Faults found by operating the app (integration_test/features_*_test.dart), each with its check.
import 'package:acadivo/features/notifications/notification_center.dart';
import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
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
