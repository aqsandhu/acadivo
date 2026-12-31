import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/core/router.dart';
import 'package:acadivo/core/settings.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/compose/compose_notification.dart';
import 'package:acadivo/features/notifications/notification_center.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

AppUser user(String role, {String? uniqueId}) => AppUser.fromJson(uniqueId == null ? userJson(role) : userJson(role, uniqueId: uniqueId));
List<String> ids(String role, {Set<String>? permissions, String? uniqueId}) =>
    featuresFor(user(role, uniqueId: uniqueId), child: const {'id': 'kid-1', 'firstName': 'Ali'}, permissions: permissions).map((f) => f.id).toList();

void main() {
  group('auth redirect', () {
    test('unknown → splash, signed out → login, signed in → home', () {
      expect(authRedirect(AuthStatus.unknown, Routes.home), Routes.splash);
      expect(authRedirect(AuthStatus.unknown, Routes.splash), isNull);
      expect(authRedirect(AuthStatus.signedOut, Routes.home), Routes.login);
      expect(authRedirect(AuthStatus.signedOut, Routes.offers), Routes.login);
      expect(authRedirect(AuthStatus.signedOut, Routes.login), isNull);
      expect(authRedirect(AuthStatus.signedIn, Routes.login), Routes.home);
      expect(authRedirect(AuthStatus.signedIn, Routes.splash), Routes.home);
      expect(authRedirect(AuthStatus.signedIn, Routes.offers), isNull);
    });
  });

  group('role → features (same functions as the website)', () {
    test('student', () {
      expect(ids('STUDENT'), containsAll(['timetable', 'homework', 'qa', 'attendance', 'results', 'reports', 'notices', 'fees']));
    });
    test('parent', () {
      expect(ids('PARENT'), containsAll(['attendance', 'homework', 'results', 'fees', 'reports', 'message-teacher', 'notices']));
    });
    test('teacher', () {
      expect(ids('TEACHER'), containsAll(['attendance', 'homework', 'qa', 'reports', 'notify', 'students', 'marks', 'timetable']));
    });
    test('principal', () {
      expect(ids('PRINCIPAL'), containsAll(['notify', 'people', 'notices', 'attendance', 'defaulters', 'performance']));
      // Requirements §7–§9: the principal builds the timetable, sets fees/discounts, records payments and publishes results.
      expect(ids('PRINCIPAL'),
          containsAll(['timetable', 'fees', 'fee-collection', 'fee-structures', 'discounts', 'result-scale', 'results']));
    });
    test('administration', () {
      expect(ids('ADMIN'), containsAll(['people', 'notify', 'fee-collection', 'defaulters', 'notices', 'attendance', 'timetable']));
    });
    test('super admin: owner sees everything, sub-admin only what was granted', () {
      expect(ids('SUPER_ADMIN'), ['schools', 'announcement', 'ads', 'analytics', 'plans', 'student-ai', 'payments', 'ai-pricing', 'cash-office', 'all-users', 'team', 'audit']);
      expect(ids('SUPER_ADMIN', permissions: {'ADS_MANAGE'}), ['ads']);
      expect(ids('SUPER_ADMIN', permissions: {'SUBSCRIPTIONS_MANAGE'}), ['plans', 'student-ai', 'payments', 'ai-pricing', 'cash-office']);
      // The team screen follows its own permission, as on the website and in the API (changed 31 Dec 2026:
      // it used to be owner-only in the app alone, so a helper trusted with SUPER_ADMINS_MANAGE had to use
      // the website). The server still keeps such a helper from the owner's account, from other managers,
      // from their own access and from granting what they do not hold.
      expect(ids('SUPER_ADMIN', permissions: {'SUPER_ADMINS_MANAGE', 'ADS_MANAGE'}), ['ads', 'team']);
      expect(ids('SUPER_ADMIN', permissions: {'ADS_MANAGE', 'AUDIT_VIEW'}), ['ads', 'audit']);
      expect(ids('SUPER_ADMIN', permissions: {}), isEmpty);
    });
    test('school cashier: the counter and the drawer, nothing else', () {
      expect(ids('CASHIER', uniqueId: 'CSH-LHR001-0001'), ['cash-collect', 'cash-dues', 'cash-receipts', 'cash-other', 'cash-drawer']);
      // Separation of duties: a cashier never sets fees, discounts or bills, and has no class-life tools.
      for (final no in ['fee-structures', 'discounts', 'fee-collection', 'people', 'notify', 'notices', 'cash-office', 'messages']) {
        expect(ids('CASHIER'), isNot(contains(no)), reason: no);
      }
    });
    test('super cashier: plan money only, never a school\'s own fees', () {
      expect(ids('SUPER_CASHIER', uniqueId: 'SC-0001'), ['plan-receive', 'plan-payments', 'plan-schools', 'cash-drawer']);
      for (final no in ['cash-collect', 'cash-dues', 'cash-other', 'schools', 'plans', 'team', 'cash-office', 'analytics']) {
        expect(ids('SUPER_CASHIER'), isNot(contains(no)), reason: no);
      }
    });
    test('the office gets "Cash office": principal, administration, and a super admin with SUBSCRIPTIONS_MANAGE', () {
      expect(ids('PRINCIPAL'), contains('cash-office'));
      expect(ids('ADMIN'), contains('cash-office'));
      expect(ids('SUPER_ADMIN', permissions: {'ADS_MANAGE', 'SUPER_ADMINS_MANAGE'}), isNot(contains('cash-office')));
      for (final role in ['STUDENT', 'PARENT', 'TEACHER', 'DRIVER', 'ALUMNI']) {
        expect(ids(role).where((id) => id.startsWith('cash') || id.startsWith('plan-')), isEmpty, reason: role);
      }
    });
    test('both cashiers are narrow roles: no chat, no offers', () {
      for (final r in [UserRole.cashier, UserRole.superCashier]) {
        expect(r.hasChat, isFalse);
        expect(r.hasOffers, isFalse);
        expect(r.isCashier, isTrue);
      }
      expect(UserRole.driver.hasChat, isFalse);
      expect(UserRole.driver.hasOffers, isFalse, reason: 'as on the website');
      expect(UserRole.superAdmin.hasOffers, isFalse);
      expect(UserRole.teacher.hasChat && UserRole.parent.hasChat && UserRole.principal.hasChat, isTrue);
      expect(UserRole.fromApi('CASHIER'), UserRole.cashier);
      expect(UserRole.fromApi('super-cashier'), UserRole.superCashier);
      expect(RoleNames.narrow, containsAll(RoleNames.cashiers));
    });
    test('roles never see each other\'s tools', () {
      expect(ids('STUDENT'), isNot(contains('people')));
      expect(ids('PARENT'), isNot(contains('marks')));
      expect(ids('TEACHER'), isNot(contains('fee-collection')));
      expect(ids('TEACHER'), isNot(contains('schools')));
    });
    test('ads are never a daily-work feature for any role', () {
      for (final role in ['STUDENT', 'PARENT', 'TEACHER', 'PRINCIPAL', 'ADMIN']) {
        final list = ids(role);
        expect(list.where((id) => id.contains('ad') && id != 'defaulters'), isEmpty, reason: role);
        expect(list, isNot(contains('offers')), reason: role);
      }
    });
    test('unknown role gets nothing', () {
      expect(featuresFor(const AppUser(id: 'x', uniqueId: 'x', role: UserRole.unknown)), isEmpty);
    });
  });

  group('notification taps', () {
    test('an ad notification opens the Offers page', () {
      expect(targetForNotification({'type': 'ADVERTISEMENT'}), NotificationTarget.offers);
      expect(targetForNotification({'data': {'type': 'ADVERTISEMENT'}}), NotificationTarget.offers);
    });
    test('a message opens the chat, everything else the history', () {
      expect(targetForNotification({'type': 'MESSAGE', 'senderId': 'u2'}), NotificationTarget.chat);
      expect(targetForNotification({'type': 'MESSAGE'}), NotificationTarget.notifications);
      expect(targetForNotification({'type': 'FEE_DUE'}), NotificationTarget.notifications);
      // A chat push carries the sender in its data.
      expect(targetForNotification({'type': 'MESSAGE', 'kind': 'MESSAGE', 'senderId': 'u2'}), NotificationTarget.chat);
    });
    test('Q&A / report notices (type MESSAGE with a sender) never open a chat (W5 review)', () {
      for (final kind in ['QA_QUESTION', 'QA_ANSWERED', 'QA_SHARED', 'REPORT_REQUESTED', 'REPORT_REJECTED']) {
        expect(targetForNotification({'type': 'MESSAGE', 'senderId': 'u2', 'data': {'kind': kind}}), NotificationTarget.notifications, reason: kind);
      }
      expect(targetForNotification({'type': 'MESSAGE', 'senderId': 'u2', 'data': {'kind': 'MESSAGE'}}), NotificationTarget.chat);
    });
    test('the detail sheet offers the screen a notice is about (walkthrough: van notice had no way to the van)', () {
      expect(featuresForNotification({'type': 'TRANSPORT', 'data': {'kind': 'transport', 'event': 'van_approaching'}}), ['transport', 'my-van']);
      expect(featuresForNotification({'type': 'TIMETABLE_CHANGE', 'data': {'kind': 'ptm_event'}}), ['ptm']);
      expect(featuresForNotification({'type': 'TIMETABLE_CHANGE', 'data': {'kind': 'live_class'}}), ['live-classes']);
      expect(featuresForNotification({'type': 'TIMETABLE_CHANGE', 'data': {'kind': 'timetable'}}), ['timetable']);
      expect(featuresForNotification({'type': 'REPORT_READY', 'data': {'kind': 'REPORT_READY'}}), ['reports']);
      expect(featuresForNotification({'type': 'MESSAGE', 'data': {'kind': 'REPORT_REQUESTED'}}), ['reports']);
      expect(featuresForNotification({'type': 'MESSAGE', 'data': {'kind': 'QA_ANSWERED'}}), ['qa', 'class-qa']);
      expect(featuresForNotification({'type': 'FEE_DUE', 'data': {'kind': 'fee-record'}}), ['fees', 'fee-collection']);
      expect(featuresForNotification({'type': 'HOMEWORK', 'data': {'kind': 'homework-graded'}}), ['homework']);
      expect(featuresForNotification({'type': 'RESULT'}), ['results']);
      expect(featuresForNotification({'type': 'ANNOUNCEMENT', 'data': {'kind': 'ANNOUNCEMENT', 'announcementId': 'a1'}}), ['notices']);
      // A teacher's broadcast is not a noticeboard post: nothing to open.
      expect(featuresForNotification({'type': 'ANNOUNCEMENT', 'data': {'kind': 'BROADCAST'}}), isEmpty);
      expect(featuresForNotification({'type': 'ANNOUNCEMENT'}), isEmpty);
      // Cash office: a closed/confirmed drawer and a take-back asked/decided. The office and the two cashiers
      // each have one of the listed features, so the sheet always has somewhere to go.
      final session = featuresForNotification({'type': 'ANNOUNCEMENT', 'data': {'kind': 'cash-session', 'sessionId': 's1'}});
      final reversal = featuresForNotification({'type': 'ANNOUNCEMENT', 'data': {'kind': 'cash-reversal', 'reversalId': 'r1'}});
      expect(session, ['cash-office', 'cash-drawer']);
      expect(reversal, ['cash-office', 'cash-receipts', 'plan-payments']);
      for (final (role, first) in [('PRINCIPAL', 'cash-office'), ('ADMIN', 'cash-office'), ('SUPER_ADMIN', 'cash-office'), ('CASHIER', 'cash-drawer'), ('SUPER_CASHIER', 'cash-drawer')]) {
        expect(session.firstWhere(ids(role).contains), first, reason: role);
      }
      expect(reversal.firstWhere(ids('CASHIER').contains), 'cash-receipts');
      expect(reversal.firstWhere(ids('SUPER_CASHIER').contains), 'plan-payments');
    });
  });

  group('notification sound settings', () {
    test('per-kind switches follow the server categories and persist', () {
      final store = MemoryStore();
      final c = SettingsController(store);
      expect(c.state.soundFor('HOMEWORK'), isTrue);
      c.setCategorySound(NotificationCategories.homework, false);
      expect(c.state.soundFor('HOMEWORK'), isFalse);
      expect(c.state.soundFor('FEE_DUE'), isTrue);
      // REPORT_READY and RESULT share the RESULT category on the server.
      c.setCategorySound(NotificationCategories.result, false);
      expect(c.state.soundFor('REPORT_READY'), isFalse);
      expect(c.state.soundFor('RESULT'), isFalse);

      final reloaded = SettingsController(store);
      expect(reloaded.state.soundFor('HOMEWORK'), isFalse);
      expect(reloaded.state.soundFor('MESSAGE'), isTrue);
    });

    test('master switch silences everything', () {
      final c = SettingsController(MemoryStore())..setSoundEnabled(false);
      for (final t in NotificationTypes.all) {
        expect(c.state.soundFor(t), isFalse);
      }
    });

    test('language and theme persist', () {
      final store = MemoryStore();
      SettingsController(store)
        ..setLocale(const Locale('ur'))
        ..setTheme(ThemeMode.dark);
      final s = SettingsController(store).state;
      expect(s.isUrdu, isTrue);
      expect(s.themeMode, ThemeMode.dark);
    });
  });

  group('send notification request', () {
    const cs = ClassSection(classId: 'c1', sectionId: 's1', className: '5', sectionName: 'A');

    test('principal → whole school (collective)', () {
      final r = buildNotifyRequest(
          sender: UserRole.principal, title: ' Holiday ', message: 'School is closed', urgent: true, audience: 'everyone');
      expect(r.path, ApiConstants.notify);
      expect(r.body, {
        'title': 'Holiday',
        'body': 'School is closed',
        'priority': 'URGENT',
        'roles': ['TEACHER', 'STUDENT', 'PARENT'],
      });
    });

    test('administration → parents of one class', () {
      final r = buildNotifyRequest(
          sender: UserRole.admin, title: 'Fee', message: 'Due', urgent: false, audience: 'classGroup', classSection: cs, classWho: 'PARENTS');
      expect(r.body['roles'], ['PARENT']);
      expect(r.body['classId'], 'c1');
      expect(r.body['sectionId'], 's1');
    });

    test('principal → one person (individual)', () {
      final r = buildNotifyRequest(
          sender: UserRole.principal, title: 'Hi', message: 'Meet me', urgent: false, audience: 'person', personId: 'u7');
      expect(r.body['userIds'], ['u7']);
      expect(r.body.containsKey('roles'), isFalse);
    });

    test('teacher → own class, students and parents', () {
      final r = buildNotifyRequest(
          sender: UserRole.teacher, title: 'Test', message: 'Tomorrow', urgent: false, audience: 'classGroup', classSection: cs);
      expect(r.path, ApiConstants.teacherNotify);
      expect(r.body['audience'], 'BOTH');
      expect(r.body['classId'], 'c1');
    });

    test('teacher → one student and their parents', () {
      final r = buildNotifyRequest(
          sender: UserRole.teacher,
          title: 'Well done',
          message: 'Great work',
          urgent: false,
          audience: 'person',
          personId: 'st1',
          personIsStudent: true,
          includeParents: true);
      expect(r.body['studentIds'], ['st1']);
      expect(r.body['includeParents'], isTrue);
    });
  });

  group('API paths (singular mounts, base /api/v1)', () {
    test('base URL and socket origin', () {
      expect(ApiConstants.baseUrl, endsWith('/api/v1'));
      expect(Uri.parse(ApiConstants.socketUrl).path, isEmpty);
    });
    test('paths match the API route files', () {
      expect(ApiConstants.login, '/auth/login');
      expect(ApiConstants.deviceToken, '/notifications/device-token');
      expect(ApiConstants.adFeed, '/advertisement/feed');
      expect(ApiConstants.studentDashboard, '/student/dashboard');
      expect(ApiConstants.teacherClasses, '/teacher/classes');
      expect(ApiConstants.parentChildAttendance('s1'), '/parent/children/s1/attendance');
      expect(ApiConstants.adminStudents, '/school-admin/students');
      expect(ApiConstants.superSchools, '/super-admin/schools');
      expect(ApiConstants.reportPdf('r1'), '/report/requests/r1/pdf');
      expect(ApiConstants.conversationMessages('c1'), '/communication/conversations/c1/messages');
    });
    test('socket event names follow the shared contract', () {
      expect(SocketEvents.messageNew, 'message:new');
      expect(SocketEvents.messageRead, 'message:read');
      expect(SocketEvents.notificationNew, 'notification:new');
      expect(SocketEvents.typing, 'typing');
      expect(SocketEvents.presence, 'presence');
      expect(RoleNames.all, ['SUPER_ADMIN', 'PRINCIPAL', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT', 'DRIVER', 'ALUMNI', 'CASHIER', 'SUPER_CASHIER']);
      // Every role the API names has a place in the app (no role lands on a blank home).
      for (final r in RoleNames.all) {
        expect(UserRole.fromApi(r), isNot(UserRole.unknown), reason: r);
      }
    });
    test('login ID prefixes: CSH for a school cashier, SC-0001 (no school code) for the super cashier', () {
      expect(IdPrefixes.roleOf('CSH-LHR001-0001'), 'CASHIER');
      expect(IdPrefixes.roleOf('sc-0001'), 'SUPER_CASHIER');
      expect(IdPrefixes.roleOf('SA-0001'), 'SUPER_ADMIN');
      expect(IdPrefixes.wellFormed('SC-0001'), isTrue);
      expect(IdPrefixes.wellFormed('SA-0001'), isTrue);
      expect(IdPrefixes.wellFormed('CSH-LHR001-0001'), isTrue);
      // The platform's IDs carry no school code; a school's always do.
      expect(IdPrefixes.wellFormed('SC-LHR001-0001'), isFalse);
      expect(IdPrefixes.wellFormed('CSH-0001'), isFalse);
      expect(IdPrefixes.wellFormed('XX-0001'), isFalse);
      expect(IdPrefixes.roleByPrefix.values.toSet(), RoleNames.all.toSet());
    });
    test('cash office paths follow docs/CASH_OFFICE_CONTRACT.md', () {
      expect(ApiConstants.cashSessionCurrent, '/cash/session/current');
      expect(ApiConstants.cashSessionOpen, '/cash/session/open');
      expect(ApiConstants.cashSessionClose, '/cash/session/close');
      expect(ApiConstants.cashSessionConfirm('s1'), '/cash/sessions/s1/confirm');
      expect(ApiConstants.cashSessionReport('s1'), '/cash/sessions/s1/report.pdf');
      expect(ApiConstants.cashReversalApprove('r1'), '/cash/reversals/r1/approve');
      expect(ApiConstants.cashReversalReject('r1'), '/cash/reversals/r1/reject');
      expect(ApiConstants.cashCashier('c1'), '/cash/cashiers/c1');
      expect(ApiConstants.cashWalletTopup('st1'), '/cash/wallets/st1/topup');
      expect(ApiConstants.cashFinePay('l1'), '/cash/fines/l1/pay');
      expect(ApiConstants.cashPlanSchoolPayments, '/cash/plans/school-payments');
      expect(ApiConstants.cashPlanStudentLookup, '/cash/plans/students/lookup');
      expect(ApiConstants.cashPlanReceiptPdf('p1'), '/cash/plans/payments/p1/receipt.pdf');
      expect(ApiConstants.feePaymentReceiptPdf('p1'), '/fee/payments/p1/receipt.pdf');
      expect(ApiConstants.feeRecordRemind('f1'), '/fee/records/f1/remind');
      expect(ApiConstants.feeStudent('st1'), '/fee/student/st1');
    });
  });
}
