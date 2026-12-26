// Renders key screens with the real fonts to PNG files, so the look can be
// checked without a phone: English/Urdu, light/dark, small (360 dp) screen.
//   ACADIVO_SCREENSHOTS=/some/folder flutter test test/screenshots_test.dart
// Skipped unless ACADIVO_SCREENSHOTS is set.
@Tags(['screenshots'])
library;

import 'dart:io';
import 'dart:ui' as ui;

import 'package:acadivo/app.dart';
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/core/theme.dart';
import 'package:acadivo/features/ads/offers_screen.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/chat/chat_screen.dart';
import 'package:acadivo/features/common/json_report.dart';
import 'package:acadivo/features/fees/fee_admin.dart';
import 'package:acadivo/features/notifications/notifications_screen.dart';
import 'package:acadivo/features/settings/settings_screen.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/features/superadmin/plans_screens.dart';
import 'package:acadivo/features/superadmin/team_screens.dart';
import 'package:acadivo/features/timetable/timetable_editor.dart';
import 'package:acadivo/features/timetable/timetable_screen.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

final _out = Platform.environment['ACADIVO_SCREENSHOTS'] ?? '';
final _shot = GlobalKey();

Future<void> _loadFonts() async {
  final flutterRoot = Platform.environment['FLUTTER_ROOT'] ?? File(Platform.resolvedExecutable).parent.parent.parent.parent.path;
  final dir = '$flutterRoot/bin/cache/artifacts/material_fonts';
  Future<ByteData> read(String p) async => ByteData.view(Uint8List.fromList(await File(p).readAsBytes()).buffer);
  final roboto = FontLoader('Roboto');
  for (final w in ['Regular', 'Medium', 'Bold']) {
    roboto.addFont(read('$dir/Roboto-$w.ttf'));
  }
  await roboto.load();
  await (FontLoader('MaterialIcons')..addFont(read('$dir/MaterialIcons-Regular.otf'))).load();
  final lexend = FontLoader(AppTheme.headingFont);
  for (final w in [500, 600, 700]) {
    lexend.addFont(rootBundle.load('assets/fonts/Lexend-$w.ttf'));
  }
  await lexend.load();
  final figtree = FontLoader(AppTheme.bodyFont);
  for (final w in [400, 500, 600, 700]) {
    figtree.addFont(rootBundle.load('assets/fonts/Figtree-$w.ttf'));
  }
  await figtree.load();
  await (FontLoader(AppTheme.urduFont)..addFont(rootBundle.load('assets/fonts/NotoNastaliqUrdu.ttf'))).load();
}

class _SignedIn extends ConsumerStatefulWidget {
  const _SignedIn({required this.child});
  final Widget child;
  @override
  ConsumerState<_SignedIn> createState() => _SignedInState();
}

class _SignedInState extends ConsumerState<_SignedIn> {
  @override
  void initState() {
    super.initState();
    Future.microtask(() => ref.read(authProvider.notifier).login('X', 'Secret123'));
  }

  @override
  Widget build(BuildContext context) => ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

Map<String, dynamic> _user(String role, String first, String last, String uid) => {
      'user': {
        'id': 'u-1', 'uniqueId': uid, 'role': role, 'tenantId': 't-1', 'firstName': first, 'lastName': last,
        'tenant': {'name': 'Allama Iqbal Public School'},
      },
      'tokens': {'accessToken': 'a', 'refreshToken': 'r'},
    };

final _studentDashboard = {
  'profile': {'firstName': 'Anaya', 'rollNumber': '101', 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}},
  'today': {
    'dayOfWeek': 1,
    'classes': [
      {'startTime': '08:00', 'endTime': '08:40', 'subject': {'name': 'English'}, 'teacher': {'user': {'firstName': 'Sadia', 'lastName': 'Malik'}}},
      {'startTime': '08:40', 'endTime': '09:20', 'subject': {'name': 'Mathematics'}, 'teacher': {'user': {'firstName': 'Bilal', 'lastName': 'Ahmed'}}},
    ],
  },
  'attendance': {'percentage': 92.5, 'present': 20, 'absent': 2},
  'homework': {
    'pending': 2, 'overdue': 1,
    'upcoming': [
      {'id': 'hw1', 'title': 'Fractions worksheet', 'dueDate': '2030-01-10T18:00:00.000Z', 'subject': {'name': 'Mathematics'}},
    ],
  },
  'latestResult': {'percentage': 81, 'grade': 'A'},
  'fees': {'outstanding': 4500},
  'announcements': [
    {'id': 'n1', 'title': 'Winter holidays', 'content': 'School will remain closed from 25 December to 5 January.', 'isPinned': true},
  ],
};

final _notifications = [
  {'id': '1', 'type': 'HOMEWORK', 'title': 'New homework: English', 'body': 'Write five sentences about your school. Due on Thursday.', 'isRead': false, 'createdAt': DateTime.now().subtract(const Duration(minutes: 12)).toIso8601String()},
  {'id': '2', 'type': 'FEE_DUE', 'title': 'Fee reminder', 'body': 'Rs 4,500 tuition fee for December is due on 10 December.', 'isRead': false, 'createdAt': DateTime.now().subtract(const Duration(hours: 3)).toIso8601String()},
  {'id': '3', 'type': 'ATTENDANCE_ALERT', 'title': 'Absent today', 'body': 'Anaya was marked absent on Monday.', 'isRead': true, 'createdAt': DateTime.now().subtract(const Duration(days: 1)).toIso8601String()},
  {'id': '4', 'type': 'ANNOUNCEMENT', 'title': 'Parent-teacher meeting', 'body': 'Saturday at 10 AM in the main hall.', 'isRead': true, 'createdAt': DateTime.now().subtract(const Duration(days: 2)).toIso8601String()},
];

final _plans = [
  {'id': 'p1', 'name': 'Free', 'tier': 'FREE', 'priceMonthly': 0, 'priceYearly': 0, 'maxStudents': 100, 'maxTeachers': 10, 'features': ['Attendance', 'Homework', 'Notices'], 'isActive': true, '_count': {'subscriptions': 3}},
  {'id': 'p2', 'name': 'Standard', 'tier': 'STANDARD', 'priceMonthly': 12000, 'priceYearly': 120000, 'maxStudents': 1000, 'maxTeachers': 80, 'features': ['Everything in Basic', 'Fee management', 'Reports', 'SMS alerts'], 'isActive': true, '_count': {'subscriptions': 14}},
  {'id': 'p3', 'name': 'Premium', 'tier': 'PREMIUM', 'priceMonthly': 25000, 'priceYearly': 250000, 'maxStudents': 5000, 'maxTeachers': 400, 'features': ['Everything in Standard', 'Priority support'], 'isActive': true, '_count': {'subscriptions': 6}},
];

final _permissions = [
  {'key': 'SCHOOLS_MANAGE', 'label': 'Manage schools', 'labelUr': 'اسکول مینیج کریں', 'description': 'Onboard, edit, suspend and delete schools.'},
  {'key': 'SUBSCRIPTIONS_MANAGE', 'label': 'Manage subscriptions', 'labelUr': 'سبسکرپشن مینیج کریں', 'description': 'Plans and school subscriptions.'},
  {'key': 'ADS_MANAGE', 'label': 'Manage advertisements', 'labelUr': 'اشتہارات مینیج کریں', 'description': 'Create and publish ads.'},
  {'key': 'ANALYTICS_VIEW', 'label': 'View analytics', 'labelUr': 'اعداد و شمار دیکھیں', 'description': 'Platform statistics.'},
];

(int, Object?) _api(RequestOptions r, Map<String, dynamic> login) {
  final p = r.path;
  if (p == ApiConstants.login) return (200, ok(login));
  if (p == ApiConstants.notificationsUnread) return (200, ok({'count': 2}));
  if (p == ApiConstants.messagesUnread) return (200, ok({'messages': 1, 'conversations': 1}));
  if (p == ApiConstants.studentDashboard) return (200, ok(_studentDashboard));
  if (p == ApiConstants.notifications) return (200, ok(_notifications, meta: {'page': 1, 'totalPages': 1}));
  if (p == ApiConstants.superPlans) return (200, ok(_plans));
  if (p == ApiConstants.superPermissions) return (200, ok(_permissions));
  if (p == ApiConstants.superAdmins) {
    return (200, ok([
      {'id': 'a1', 'uniqueId': 'SA-0001', 'firstName': 'Abdul', 'lastName': 'Qadir', 'isOwner': true, 'isActive': true, 'permissions': <String>[]},
      {'id': 'a2', 'uniqueId': 'SA-0002', 'firstName': 'Hina', 'lastName': 'Raza', 'isOwner': false, 'isActive': true, 'permissions': ['ADS_MANAGE', 'ANALYTICS_VIEW']},
    ]));
  }
  if (p == ApiConstants.conversations && r.method == 'POST') return (200, ok({'id': 'conv1'}));
  if (p == ApiConstants.conversationMessages('conv1')) {
    return (200, ok([
      {'id': 'm1', 'senderId': 'teacher-1', 'content': 'Assalam-o-Alaikum. Anaya did very well in the class test today.', 'createdAt': '2026-12-01T09:00:00.000Z'},
      {'id': 'm2', 'senderId': 'u-1', 'content': 'Wa-Alaikum-Salam, thank you for telling me!', 'createdAt': '2026-12-01T09:05:00.000Z', 'isRead': true},
      {'id': 'm3', 'senderId': 'teacher-1', 'content': 'Second term datesheet.pdf', 'messageType': 'FILE', 'createdAt': '2026-12-01T09:06:00.000Z', 'attachments': [{'url': '/uploads/datesheet.pdf', 'name': 'Second term datesheet.pdf', 'mimeType': 'application/pdf', 'size': 184320}]},
      {'id': 'm4', 'senderId': 'u-1', 'content': 'Received, JazakAllah.', 'createdAt': '2026-12-01T09:08:00.000Z'},
    ]));
  }
  if (p == ApiConstants.attendanceClassSheet) {
    return (200, ok({
      'isMarked': false, 'editable': true,
      'students': [
        for (final (i, n) in ['Anaya Iqbal', 'Eman Khan', 'Hamza Ali', 'Zainab Fatima', 'Ibrahim Sheikh', 'Maryam Noor'].indexed)
          {'studentId': 's$i', 'name': n, 'rollNumber': '${101 + i}', 'status': 'PRESENT'},
      ],
    }));
  }
  if (p == ApiConstants.adFeed) {
    return (200, ok([
      {'id': 'ad1', 'title': 'Back-to-school uniform sale — 20% off', 'description': 'Quality school uniforms and shoes at 20% discount for Acadivo families.', 'advertiserName': 'Uniform House', 'ctaLabel': 'View offer', 'linkUrl': 'https://example.com'},
      {'id': 'ad2', 'title': 'Winter science camp', 'description': 'Hands-on science activities for classes 5 to 8 during the holidays.', 'advertiserName': 'STEM Club Lahore', 'ctaLabel': 'Register'},
    ], meta: {'page': 1, 'totalPages': 1}));
  }
  if (p == ApiConstants.adminSubjects) return (200, ok([{'id': 'sub1', 'name': 'English'}, {'id': 'sub2', 'name': 'Urdu'}]));
  if (p == ApiConstants.adminTeachers) return (200, ok([{'id': 't1', 'firstName': 'Sadia', 'lastName': 'Malik'}]));
  if (p == ApiConstants.adminAssignments) return (200, ok([{'subjectId': 'sub1', 'teacherId': 't1'}]));
  if (p == ApiConstants.timetableEntry('p1')) {
    return (409, {
      'success': false, 'message': 'Timetable clash detected',
      'error': {'code': 'TIMETABLE_CLASH', 'details': {'entries.0': ['TEACHER_BUSY: Teacher already has Class 8 - B on Monday 08:00-08:40']}},
    });
  }
  if (p == ApiConstants.timetable) {
    return (200, ok({
      'entries': [
        {'id': 'p1', 'dayOfWeek': 1, 'periodNumber': 1, 'startTime': '08:00', 'endTime': '08:40', 'roomNumber': 'R-5', 'subject': {'name': 'English'}, 'teacher': {'name': 'Sadia Malik'}},
        {'id': 'p2', 'dayOfWeek': 1, 'periodNumber': 2, 'startTime': '08:40', 'endTime': '09:20', 'roomNumber': 'R-5', 'subject': {'name': 'Mathematics'}, 'teacher': {'name': 'Bilal Ahmed'}},
        {'id': 'p3', 'dayOfWeek': 1, 'periodNumber': 3, 'startTime': '09:20', 'endTime': '10:00', 'subject': {'name': 'Urdu'}, 'teacher': {'name': 'Muhammad Aslam'}},
      ],
    }));
  }
  if (p == ApiConstants.adminAttendanceReport) {
    return (200, ok({
      'overall': {'records': 660, 'attendancePercentage': 95, 'byStatus': {'PRESENT': 610, 'ABSENT': 21, 'LATE': 17, 'LEAVE': 12}},
      'bySection': [
        {'className': 'Class 5', 'sectionName': 'A', 'records': 110, 'absences': 3, 'attendancePercentage': 96.4},
        {'className': 'Class 8', 'sectionName': 'B', 'records': 110, 'absences': 4, 'attendancePercentage': 91.8},
      ],
    }));
  }
  if (p == ApiConstants.feeRecords) {
    return (200, ok([
      {'id': 'f1', 'status': 'OVERDUE', 'balance': 6500, 'finalAmount': 6500, 'paidAmount': 0, 'dueDate': '2026-12-10T00:00:00.000Z', 'feeStructure': {'name': 'Monthly tuition — Class 10'}, 'student': {'user': {'firstName': 'Hira', 'lastName': 'Malik', 'uniqueId': 'STD-LHR001-0030'}, 'class': {'name': 'Class 10'}, 'section': {'name': 'B'}}},
      {'id': 'f2', 'status': 'PARTIAL', 'balance': 2000, 'finalAmount': 4500, 'paidAmount': 2500, 'dueDate': '2026-12-10T00:00:00.000Z', 'feeStructure': {'name': 'Monthly tuition — Class 5'}, 'student': {'user': {'firstName': 'Anaya', 'lastName': 'Iqbal', 'uniqueId': 'STD-LHR001-0001'}, 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}}},
      {'id': 'f3', 'status': 'PAID', 'balance': 0, 'finalAmount': 4500, 'paidAmount': 4500, 'dueDate': '2026-12-10T00:00:00.000Z', 'feeStructure': {'name': 'Monthly tuition — Class 5'}, 'student': {'user': {'firstName': 'Eman', 'lastName': 'Khan', 'uniqueId': 'STD-LHR001-0002'}, 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}}},
    ], meta: {'page': 1, 'totalPages': 1}));
  }
  return (200, ok(<String, dynamic>{}));
}

void main() {
  final skip = _out.isEmpty ? 'set ACADIVO_SCREENSHOTS to an output folder' : null;
  const cs = ClassSection(classId: 'c1', sectionId: 's1', className: 'Class 5', sectionName: 'A');

  setUpAll(() async {
    if (_out.isEmpty) return;
    TestWidgetsFlutterBinding.ensureInitialized();
    await _loadFonts();
    Directory(_out).createSync(recursive: true);
  });

  Future<void> shoot(
    WidgetTester tester,
    String name,
    Widget screen, {
    String role = 'STUDENT',
    Locale locale = const Locale('en'),
    bool dark = false,
    bool online = true,
    bool signedIn = true,
    Future<void> Function()? act,
    FakeRealtime? realtime,
  }) async {
    debugDisableShadows = false; // draw real shadows instead of the test placeholder boxes
    tester.view.physicalSize = const Size(720, 1520); // 360 x 760 dp: a small, old phone
    tester.view.devicePixelRatio = 2;
    addTearDown(tester.view.reset);
    final login = switch (role) {
      'PARENT' => _user('PARENT', 'Khalid', 'Iqbal', 'PRT-LHR001-0001'),
      'TEACHER' => _user('TEACHER', 'Sadia', 'Malik', 'TCH-LHR001-0001'),
      'ADMIN' => _user('ADMIN', 'Rizwan', 'Akhtar', 'ADM-LHR001-0001'),
      'SUPER_ADMIN' => _user('SUPER_ADMIN', 'Abdul', 'Qadir', 'SA-0001'),
      _ => _user('STUDENT', 'Anaya', 'Iqbal', 'STD-LHR001-0001'),
    };
    final adapter = FakeAdapter((r) => _api(r, login));
    final rt = realtime ?? FakeRealtime();
    await tester.pumpWidget(RepaintBoundary(
      key: _shot,
      child: testApp(
        signedIn ? _SignedIn(child: screen) : screen,
        adapter: adapter,
        locale: locale,
        online: online,
        overrides: [realtimeProvider.overrideWith((ref) => rt)],
        themeMode: dark ? ThemeMode.dark : ThemeMode.light,
        builder: (context, child) => OfflineBanner(child: child ?? const SizedBox.shrink()),
      ),
    ));
    await tester.pumpAndSettle();
    if (act != null) {
      await act();
      await tester.pumpAndSettle();
    }
    final boundary = _shot.currentContext!.findRenderObject()! as RenderRepaintBoundary;
    await tester.runAsync(() async {
      final image = await boundary.toImage(pixelRatio: 2);
      final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
      File('$_out/$name.png').writeAsBytesSync(bytes!.buffer.asUint8List());
    });
    expect(File('$_out/$name.png').existsSync(), isTrue);
    debugDisableShadows = true; // the test binding checks this is restored
  }

  testWidgets('login · English light', (t) => shoot(t, '01_login_en_light', const LoginScreen(), signedIn: false), skip: skip != null);
  testWidgets('login · Urdu dark',
      (t) => shoot(t, '02_login_ur_dark', const LoginScreen(), signedIn: false, locale: const Locale('ur'), dark: true),
      skip: skip != null);
  testWidgets('student home · English light', (t) => shoot(t, '03_student_home_en_light', const HomeShell()), skip: skip != null);
  testWidgets('student home · Urdu light',
      (t) => shoot(t, '04_student_home_ur_light', const HomeShell(), locale: const Locale('ur')),
      skip: skip != null);
  testWidgets('student home · Urdu dark · offline',
      (t) => shoot(t, '05_student_home_ur_dark_offline', const HomeShell(), locale: const Locale('ur'), dark: true, online: false),
      skip: skip != null);
  testWidgets('notifications · English dark',
      (t) => shoot(t, '06_notifications_en_dark', const NotificationsScreen(), dark: true),
      skip: skip != null);
  testWidgets('chat with attachment and presence · English light', (t) async {
    final rt = FakeRealtime();
    await shoot(t, '07_chat_en_light', const ChatScreen(userId: 'teacher-1', name: 'Sadia Malik'), role: 'PARENT', realtime: rt, act: () async {
      rt.emitLocal(SocketEvents.presence, {'userId': 'teacher-1', 'online': true});
    });
  }, skip: skip != null);
  testWidgets('chat · Urdu dark',
      (t) => shoot(t, '08_chat_ur_dark', const ChatScreen(userId: 'teacher-1', name: 'سعدیہ ملک'), role: 'PARENT', locale: const Locale('ur'), dark: true),
      skip: skip != null);
  testWidgets('teacher marks attendance · Urdu light',
      (t) => shoot(t, '09_attendance_ur_light', const MarkAttendanceScreen(classSection: cs), role: 'TEACHER', locale: const Locale('ur')),
      skip: skip != null);
  testWidgets('offers · English light', (t) => shoot(t, '10_offers_en_light', const OffersScreen(), role: 'PARENT'), skip: skip != null);
  testWidgets('timetable (administration, editable) · English light', (t) => shoot(
      t,
      '11_timetable_admin_en_light',
      TimetableScreen(path: ApiConstants.timetable, title: 'Class 5 - A', onAdd: (_, __, ___) {}, onEdit: (_, __, ___) {}),
      role: 'ADMIN'), skip: skip != null);
  testWidgets('timetable clash · Urdu light', (t) => shoot(
        t,
        '12_timetable_clash_ur_light',
        const PeriodFormScreen(classSection: cs, entry: {
          'id': 'p1', 'dayOfWeek': 1, 'periodNumber': 1, 'startTime': '08:00', 'endTime': '08:40', 'subjectId': 'sub1', 'teacherId': 't1',
        }),
        role: 'ADMIN',
        locale: const Locale('ur'),
        act: () async {
          await t.scrollUntilVisible(find.byKey(const Key('period-save')), 120, scrollable: find.byType(Scrollable).first);
          await t.ensureVisible(find.byKey(const Key('period-save')));
          await t.tap(find.byKey(const Key('period-save')));
          await t.pumpAndSettle();
          await t.drag(find.byType(ListView).first, const Offset(0, 600));
        },
      ), skip: skip != null);
  testWidgets('attendance report · Urdu light', (t) => shoot(
      t,
      '13_report_ur_light',
      const ReportPage(title: 'اسکول کی حاضری', path: ApiConstants.adminAttendanceReport),
      role: 'ADMIN',
      locale: const Locale('ur')), skip: skip != null);
  testWidgets('fee collection · English dark',
      (t) => shoot(t, '14_fees_en_dark', const FeeRecordsScreen(), role: 'ADMIN', dark: true),
      skip: skip != null);
  testWidgets('plans · English light', (t) => shoot(t, '15_plans_en_light', const PlansScreen(), role: 'SUPER_ADMIN'), skip: skip != null);
  testWidgets('super admin team · Urdu light',
      (t) => shoot(t, '16_team_ur_light', const SuperAdminsScreen(), role: 'SUPER_ADMIN', locale: const Locale('ur')),
      skip: skip != null);
  testWidgets('timetable form · English light', (t) => shoot(
        t,
        '20_period_form_en_light',
        const PeriodFormScreen(classSection: cs, entry: {
          'id': 'p9', 'dayOfWeek': 1, 'periodNumber': 1, 'startTime': '08:00', 'endTime': '08:40', 'subjectId': 'sub1', 'teacherId': 't1', 'roomNumber': 'R-5',
        }),
        role: 'ADMIN',
      ), skip: skip != null);
  testWidgets('fee collection · Urdu light',
      (t) => shoot(t, '18_fees_ur_light', const FeeRecordsScreen(), role: 'ADMIN', locale: const Locale('ur')),
      skip: skip != null);
  testWidgets('notifications · Urdu light',
      (t) => shoot(t, '19_notifications_ur_light', const NotificationsScreen(), locale: const Locale('ur')),
      skip: skip != null);
  testWidgets('settings · Urdu dark',
      (t) => shoot(t, '17_settings_ur_dark', const NotificationSettingsScreen(), locale: const Locale('ur'), dark: true),
      skip: skip != null);
}
