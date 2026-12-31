import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/features/shell/shell_tab.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';

Feature _f(String id, String title) => Feature(id, title, (_) => const SizedBox());

void main() {
  group('bottom bar per role (same everyday pages as the website\'s phone bar)', () {
    test('five cells at most, Home first, More last, for every role', () {
      for (final role in UserRole.values) {
        final bar = shellBar(role);
        expect(bar.length, lessThanOrEqualTo(5), reason: '$role');
        expect(bar.first, ShellTab.home);
        expect(bar.last, ShellTab.more);
        expect(bar.toSet().length, bar.length);
      }
    });

    test('teacher: Attendance, Homework, Messages; student: Homework, Ask, Results; parent: Attendance, Homework, Fees', () {
      expect(shellBar(UserRole.teacher), [ShellTab.home, ShellTab.job(0), ShellTab.job(1), ShellTab.messages, ShellTab.more]);
      expect(shellJobs[UserRole.teacher], ['attendance', 'homework']);
      expect(shellJobs[UserRole.student], ['homework', 'qa', 'results']);
      expect(shellJobs[UserRole.parent], ['attendance', 'homework', 'fees']);
      expect(shellJobs[UserRole.superAdmin], ['schools', 'analytics']);
      expect(shellJobs[UserRole.principal], ['notify', 'attendance', 'fee-collection']);
      expect(shellJobs[UserRole.admin], ['people', 'fee-collection', 'notices']);
      expect(shellJobs[UserRole.alumni], ['alumni-directory', 'alumni-jobs', 'alumni-profile']);
    });

    test('owner and driver keep Alerts in the bar; no Messages cell for roles without chat', () {
      for (final role in [UserRole.superAdmin, UserRole.driver]) {
        expect(shellBar(role), contains(ShellTab.alerts), reason: '$role');
      }
      for (final role in [UserRole.superAdmin, UserRole.driver, UserRole.alumni]) {
        expect(shellBar(role), isNot(contains(ShellTab.messages)), reason: '$role');
      }
    });

    test('every job in a bar has a short label with Urdu', () {
      for (final id in shellJobs.values.expand((e) => e)) {
        final label = shellJobLabels[id];
        expect(label, isNotNull, reason: id);
        expect(translate('ur', label!), isNot(label), reason: label);
      }
    });
  });

  test('find a feature: every word typed must fit, English name, shown name or id', () {
    final all = [_f('fees', 'Fees'), _f('message-teacher', 'Message teacher'), _f('qa', 'Ask teacher')];
    String ur(String en) => {'Fees': 'فیس', 'Ask teacher': 'استاد سے پوچھیں'}[en] ?? en;
    expect(findFeatures(all, 'teach', ur).map((f) => f.id), ['message-teacher', 'qa']);
    expect(findFeatures(all, 'ask teacher', ur).map((f) => f.id), ['qa']);
    expect(findFeatures(all, 'فیس', ur).map((f) => f.id), ['fees']);
    expect(findFeatures(all, 'zzz', ur), isEmpty);
    expect(findFeatures(all, '  ', ur).length, 3);
  });
}
