import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:acadivo/l10n/ur.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('notices are labelled by what they are (mentorship, alumni, library, canteen, van…)', () {
    String label(Map<String, dynamic> n) => notificationStyleFor(n).label;
    expect(label({'type': 'ANNOUNCEMENT', 'data': {'kind': 'alumni', 'event': 'mentorship_request'}}), 'Mentorship');
    expect(label({'type': 'ANNOUNCEMENT', 'data': {'kind': 'alumni', 'event': 'post'}}), 'Alumni');
    expect(label({'type': 'ANNOUNCEMENT', 'data': {'kind': 'library-loan'}}), 'Library');
    expect(label({'type': 'FEE_DUE', 'data': {'kind': 'canteen-order'}}), 'Canteen');
    expect(label({'type': 'TIMETABLE_CHANGE', 'data': {'kind': 'live_class'}}), 'Online classes');
    expect(label({'type': 'TIMETABLE_CHANGE', 'data': {'kind': 'ptm_booking'}}), 'Parent meetings');
    expect(label({'type': 'TRANSPORT', 'data': {'kind': 'transport'}}), 'School van');
    expect(label({'type': 'HOMEWORK', 'data': {'kind': 'homework'}}), 'Homework');
    for (final l in ['Mentorship', 'Alumni', 'Library', 'Canteen', 'Online classes', 'Parent meetings', 'School van']) {
      expect(urduStrings[l], isNotNull, reason: l);
    }
  });
}
