import 'package:acadivo/app.dart';
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/constants/shared_contract.dart';
import 'package:acadivo/core/realtime.dart';
import 'package:acadivo/core/school_day.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/ads/offers_screen.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/chat/chat_screen.dart';
import 'package:acadivo/features/homework/homework_screens.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/features/timetable/timetable_editor.dart';
import 'package:acadivo/models/class_section.dart';
import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

/// Signs a user in (through the real controller) before showing [child].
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
  Widget build(BuildContext context) =>
      ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

final _studentDashboard = {
  'profile': {
    'firstName': 'Ayesha',
    'rollNumber': '12',
    'class': {'name': 'Class 8'},
    'section': {'name': 'B'},
  },
  'today': {
    'dayOfWeek': 1,
    'classes': [
      {
        'startTime': '08:00', 'endTime': '08:40',
        'subject': {'name': 'Mathematics'},
        'teacher': {'user': {'firstName': 'Bilal', 'lastName': 'Ahmed'}},
      },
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
    {'id': 'n1', 'title': 'Winter holidays', 'content': 'School closed from 25 Dec', 'isPinned': true},
  ],
};

(int, Object?) _api(RequestOptions r, String role, {Map<String, Object?> extra = const {}}) {
  if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
  if (extra.containsKey(r.path)) return (200, ok(extra[r.path]));
  if (r.path == ApiConstants.notificationsUnread) return (200, ok({'count': 3}));
  if (r.path == ApiConstants.messagesUnread) return (200, ok({'messages': 1, 'conversations': 1}));
  return (200, ok(<String, dynamic>{}));
}

void main() {
  testWidgets('student dashboard: greeting, numbers, features and notices', (tester) async {
    // Tall enough for the whole dashboard (phase 2 added library, canteen, online classes, van, alumni tiles).
    tester.view.physicalSize = const Size(1080, 6000);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final adapter = FakeAdapter((r) => _api(r, 'STUDENT', extra: {ApiConstants.studentDashboard: _studentDashboard}));
    await tester.pumpWidget(testApp(const _SignedIn(child: HomeShell()), adapter: adapter));
    await tester.pumpAndSettle();

    expect(find.text('Ayesha Khan'), findsOneWidget);
    expect(find.textContaining('Class 8 - B'), findsOneWidget);
    expect(find.text('92.5%'), findsOneWidget);
    expect(find.text('3'), findsWidgets); // 2 pending + 1 overdue homework, and 3 unread alerts
    expect(findPlain('Rs 4,500'), findsOneWidget);
    expect(find.text('Mathematics'), findsWidgets);
    expect(find.text('Fractions worksheet'), findsOneWidget);
    expect(find.text('Winter holidays'), findsOneWidget);
    for (final id in ['timetable', 'homework', 'qa', 'attendance', 'results', 'reports', 'notices', 'fees']) {
      expect(find.byKey(Key('feature-$id')), findsOneWidget, reason: id);
    }
    // Role isolation + no ads on the daily-work screen.
    expect(find.byKey(const Key('feature-people')), findsNothing);
    expect(find.byKey(const Key('feature-marks')), findsNothing);
    expect(find.text('Offers'), findsNothing);
    expect(find.text('Ad'), findsNothing);
    expect(adapter.to(ApiConstants.adFeed), isEmpty);
  });

  testWidgets('teacher sees teacher tools, not student ones', (tester) async {
    tester.view.physicalSize = const Size(1080, 4200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final adapter = FakeAdapter((r) => _api(r, 'TEACHER', extra: {
          ApiConstants.teacherDashboard: {
            'stats': {'classes': 3, 'students': 96, 'pendingQuestions': 4, 'homeworkToGrade': 7, 'pendingReportRequests': 2},
            'today': {'classes': <Object>[]},
          }
        }));
    await tester.pumpWidget(testApp(const _SignedIn(child: HomeShell()), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('96'), findsOneWidget);
    for (final id in ['attendance', 'homework', 'qa', 'reports', 'notify', 'students', 'marks']) {
      expect(find.byKey(Key('feature-$id')), findsOneWidget, reason: id);
    }
    expect(find.byKey(const Key('feature-fees')), findsNothing);
    expect(adapter.to(ApiConstants.studentDashboard), isEmpty);
  });

  testWidgets('offline: red banner + last saved dashboard is shown', (tester) async {
    tester.view.physicalSize = const Size(1080, 4200);
    tester.view.devicePixelRatio = 3;
    addTearDown(tester.view.reset);
    final store = MemoryStore();
    var offline = false;
    final adapter = FakeAdapter((r) {
      if (offline && r.path != ApiConstants.login) FakeAdapter.offline(r);
      return _api(r, 'STUDENT', extra: {ApiConstants.studentDashboard: _studentDashboard});
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: HomeShell()), adapter: adapter, store: store));
    await tester.pumpAndSettle();
    expect(find.text('92.5%'), findsOneWidget);

    // Start the app again with no internet: same store, new widget tree.
    offline = true;
    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pumpWidget(testApp(
      const OfflineBanner(child: _SignedIn(child: HomeShell())),
      adapter: adapter,
      store: store,
      online: false,
    ));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('offline-banner')), findsOneWidget);
    expect(find.text('92.5%'), findsOneWidget);
    expect(find.text('Showing saved data'), findsOneWidget);
  });

  testWidgets('More menu → Offers page lists the ad feed and tracks the view', (tester) async {
    final adapter = FakeAdapter((r) => _api(r, 'PARENT', extra: {
          ApiConstants.adFeed: [
            {'id': 'ad1', 'title': 'School bags 20% off', 'description': 'This week only', 'advertiserName': 'Bag House'},
          ],
        }));
    await tester.pumpWidget(testApp(const _SignedIn(child: OffersScreen()), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('School bags 20% off'), findsOneWidget);
    expect(find.text('Bag House'), findsOneWidget);
    expect(adapter.to(ApiConstants.adView('ad1')), hasLength(1));
  });

  testWidgets('teacher marks attendance: everyone present by default, tap to change, save', (tester) async {
    final adapter = FakeAdapter((r) => _api(r, 'TEACHER', extra: {
          ApiConstants.attendanceClassSheet: {
            'isMarked': false,
            'editable': true,
            'students': [
              {'studentId': 's1', 'name': 'Ali Raza', 'rollNumber': '1', 'status': null},
              {'studentId': 's2', 'name': 'Sara Noor', 'rollNumber': '2', 'status': null},
            ],
          },
        }));
    const cs = ClassSection(classId: 'c1', sectionId: 'sec1', className: 'Class 5', sectionName: 'A');
    await tester.pumpWidget(testApp(const _SignedIn(child: MarkAttendanceScreen(classSection: cs)), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('Ali Raza'), findsOneWidget);

    await tester.tap(find.byKey(const Key('att-ABSENT')).last); // Sara absent
    await tester.pump();
    await tester.tap(find.byKey(const Key('attendance-save')));
    await tester.pumpAndSettle();

    final body = adapter.to(ApiConstants.attendanceMark).single.data as Map;
    expect(body['classId'], 'c1');
    expect(body['sectionId'], 'sec1');
    expect(body['records'], [
      {'studentId': 's1', 'status': 'PRESENT'},
      {'studentId': 's2', 'status': 'ABSENT'},
    ]);
  });

  testWidgets('teacher on the school\'s rest day: a friendly holiday note, then "Mark anyway" brings the usual sheet', (tester) async {
    final adapter = FakeAdapter((r) => _api(r, 'TEACHER', extra: {
          ApiConstants.attendanceClassSheet: {
            'isMarked': false,
            'editable': true,
            'schoolDay': {'date': pakistanToday(), 'isSchoolDay': false, 'nextSchoolDay': '2030-01-07'},
            'students': [
              {'studentId': 's1', 'name': 'Ali Raza', 'rollNumber': '1', 'status': null},
            ],
          },
        }));
    const cs = ClassSection(classId: 'c1', sectionId: 'sec1', className: 'Class 5', sectionName: 'A');
    await tester.pumpWidget(testApp(const _SignedIn(child: MarkAttendanceScreen(classSection: cs)), adapter: adapter));
    await tester.pumpAndSettle();
    expect(find.text('Today is a holiday'), findsOneWidget);
    expect(find.text('Ali Raza'), findsNothing);
    expect(find.byKey(const Key('attendance-save')), findsNothing);

    // Never blocked: some schools open on their rest day.
    await tester.tap(find.text('Mark anyway'));
    await tester.pumpAndSettle();
    expect(find.text('Today is a holiday'), findsNothing);
    expect(find.text('Ali Raza'), findsOneWidget);
    await tester.tap(find.byKey(const Key('attendance-save')));
    await tester.pumpAndSettle();
    expect((adapter.to(ApiConstants.attendanceMark).single.data as Map)['records'], [
      {'studentId': 's1', 'status': 'PRESENT'},
    ]);
  });

  testWidgets('student submits homework text', (tester) async {
    final adapter = FakeAdapter((r) => _api(r, 'STUDENT', extra: {
          ApiConstants.homeworkSubmit('hw1'): {'status': 'SUBMITTED', 'submittedAt': '2026-12-01T10:00:00.000Z', 'submissionText': 'My answer'},
        }));
    final hw = {'id': 'hw1', 'title': 'Essay', 'description': 'Write about Lahore', 'dueDate': '2030-01-01T00:00:00.000Z', 'subject': {'name': 'English'}};
    await tester.pumpWidget(testApp(_SignedIn(child: HomeworkDetailScreen(homework: hw)), adapter: adapter));
    await tester.pumpAndSettle();
    await tester.enterText(find.byKey(const Key('hw-answer')), 'My answer');
    await tester.ensureVisible(find.byKey(const Key('hw-submit')));
    await tester.tap(find.byKey(const Key('hw-submit')));
    await tester.pumpAndSettle();
    expect(adapter.to(ApiConstants.homeworkSubmit('hw1')).single.data, {'submissionText': 'My answer'});
    expect(find.text('Your submission'), findsOneWidget);
  });

  testWidgets('chat: sent ✓, seen ✓✓ after message:read, typing indicator', (tester) async {
    late FakeRealtime realtime;
    final adapter = FakeAdapter((r) {
      if (r.path == ApiConstants.conversations && r.method == 'POST') return (200, ok({'id': 'conv1'}));
      if (r.path == ApiConstants.conversationMessages('conv1') && r.method == 'GET') {
        return (200, ok([
          {'id': 'm1', 'senderId': 'u-1', 'content': 'Assalam-o-Alaikum sir', 'createdAt': '2026-12-01T09:00:00.000Z', 'isRead': false},
        ]));
      }
      if (r.path == ApiConstants.conversationMessages('conv1') && r.method == 'POST') {
        return (201, ok({'id': 'm2', 'senderId': 'u-1', 'content': 'Thank you', 'createdAt': '2026-12-01T09:05:00.000Z'}));
      }
      return _api(r, 'PARENT');
    });
    await tester.pumpWidget(testApp(
      const _SignedIn(child: ChatScreen(userId: 'teacher-1', name: 'Sir Bilal')),
      adapter: adapter,
      overrides: [realtimeProvider.overrideWith((ref) => realtime = FakeRealtime())],
    ));
    await tester.pumpAndSettle();
    // Socket events arrive asynchronously: one pump delivers, the next paints.
    Future<void> deliver() async {
      await tester.pump();
      await tester.pump();
    }

    expect(find.text('Assalam-o-Alaikum sir'), findsOneWidget);
    expect(find.byKey(const Key('receipt-sent')), findsOneWidget);
    expect(adapter.to(ApiConstants.conversationRead('conv1')), isNotEmpty); // we told the server we saw the chat

    // The teacher reads it → double tick.
    realtime.emitLocal(SocketEvents.messageRead, {'conversationId': 'conv1', 'messageIds': ['m1'], 'readerId': 'teacher-1'});
    await deliver();
    expect(find.byKey(const Key('receipt-read')), findsOneWidget);
    expect(find.byKey(const Key('receipt-sent')), findsNothing);

    // The teacher is typing…
    realtime.emitLocal(SocketEvents.typing, {'senderId': 'teacher-1', 'isTyping': true});
    await deliver();
    expect(find.byKey(const Key('typing-indicator')), findsOneWidget);

    // …and replies.
    realtime.emitLocal(SocketEvents.messageNew,
        {'id': 'm3', 'conversationId': 'conv1', 'senderId': 'teacher-1', 'content': 'Wa-Alaikum-Salam', 'createdAt': '2026-12-01T09:02:00.000Z'});
    await deliver();
    expect(find.text('Wa-Alaikum-Salam'), findsOneWidget);
    expect(find.byKey(const Key('typing-indicator')), findsNothing);

    // Send a message.
    await tester.enterText(find.byKey(const Key('chat-input')), 'Thank you');
    await tester.tap(find.byKey(const Key('chat-send')));
    await tester.pumpAndSettle(const Duration(seconds: 4));
    expect(find.text('Thank you'), findsOneWidget);
    final posts = adapter.requests.where((r) => r.path == ApiConstants.conversationMessages('conv1') && r.method == 'POST');
    expect((posts.single.data as Map)['content'], 'Thank you');
  });

  testWidgets('chat: presence (online / last seen) and a file attachment bubble', (tester) async {
    late FakeRealtime realtime;
    final adapter = FakeAdapter((r) {
      if (r.path == ApiConstants.conversations && r.method == 'POST') return (200, ok({'id': 'conv1'}));
      if (r.path == ApiConstants.conversationMessages('conv1') && r.method == 'GET') {
        return (200, ok([
          {
            'id': 'm1', 'senderId': 'teacher-1', 'content': 'datesheet.pdf', 'messageType': 'FILE', 'createdAt': '2026-12-01T09:00:00.000Z',
            'attachments': [{'url': '/uploads/datesheet.pdf', 'name': 'datesheet.pdf', 'mimeType': 'application/pdf', 'size': 20480}],
          },
        ]));
      }
      return _api(r, 'PARENT');
    });
    await tester.pumpWidget(testApp(
      const _SignedIn(child: ChatScreen(userId: 'teacher-1', name: 'Sir Bilal')),
      adapter: adapter,
      overrides: [realtimeProvider.overrideWith((ref) => realtime = FakeRealtime())],
    ));
    await tester.pumpAndSettle();
    expect(realtime.watched, contains('teacher-1'));
    // The attachment shows as a file card with its size; the file name is not repeated as text.
    expect(find.text('datesheet.pdf'), findsOneWidget);
    expect(find.text('20 KB'), findsOneWidget);
    expect(find.byKey(const Key('chat-attach')), findsOneWidget);

    expect(find.byKey(const Key('presence-online')), findsNothing);
    realtime.emitLocal(SocketEvents.presence, {'userId': 'teacher-1', 'online': true, 'lastSeen': null});
    await tester.pump();
    expect(find.byKey(const Key('presence-online')), findsOneWidget);
    realtime.emitLocal(SocketEvents.presence, {'userId': 'teacher-1', 'online': false, 'lastSeen': DateTime.now().toUtc().toIso8601String()});
    await tester.pump();
    expect(find.byKey(const Key('presence-online')), findsNothing);
    expect(find.text('Last seen just now'), findsOneWidget);
    // Someone else's presence does not leak into this chat.
    realtime.emitLocal(SocketEvents.presence, {'userId': 'other', 'online': true});
    await tester.pump();
    expect(find.byKey(const Key('presence-online')), findsNothing);
  });

  testWidgets('timetable editor: a clash from the server is explained in the form (Urdu)', (tester) async {
    const cs = ClassSection(classId: 'c1', sectionId: 's1', className: 'Class 5', sectionName: 'A');
    final adapter = FakeAdapter((r) {
      if (r.path == ApiConstants.adminSubjects) return (200, ok([{'id': 'sub1', 'name': 'English'}]));
      if (r.path == ApiConstants.adminTeachers) return (200, ok([{'id': 't1', 'firstName': 'Sadia', 'lastName': 'Malik'}]));
      if (r.path == ApiConstants.adminAssignments) return (200, ok([{'subjectId': 'sub1', 'teacherId': 't1'}]));
      if (r.path == ApiConstants.timetableEntry('p1') && r.method == 'PUT') {
        return (409, {
          'success': false, 'message': 'Timetable clash detected',
          'error': {'code': 'TIMETABLE_CLASH', 'details': {'entries.0': ['TEACHER_BUSY: Teacher already has Class 8 - B on Monday 08:00-08:40']}},
        });
      }
      return _api(r, 'ADMIN');
    });
    await tester.pumpWidget(testApp(
      const _SignedIn(
          child: PeriodFormScreen(classSection: cs, entry: {
        'id': 'p1', 'dayOfWeek': 1, 'periodNumber': 1, 'startTime': '08:00', 'endTime': '08:40', 'subjectId': 'sub1', 'teacherId': 't1',
      })),
      adapter: adapter,
      locale: const Locale('ur'),
    ));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('timetable-clash')), findsNothing);
    await tester.scrollUntilVisible(find.byKey(const Key('period-save')), 120, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.byKey(const Key('period-save')));
    await tester.tap(find.byKey(const Key('period-save')));
    await tester.pumpAndSettle();
    final sent = adapter.to(ApiConstants.timetableEntry('p1')).single.data as Map;
    expect(sent['startTime'], '08:00');
    expect(sent['dayOfWeek'], 1);
    expect(sent['classId'], 'c1');
    await tester.scrollUntilVisible(find.byKey(const Key('timetable-clash')), -120, scrollable: find.byType(Scrollable).first);
    expect(find.byKey(const Key('timetable-clash')), findsOneWidget);
    expect(find.text('اس وقت یہ استاد کسی دوسری کلاس کو پڑھا رہے ہیں'), findsOneWidget);
    expect(find.textContaining('Class 8 - B'), findsOneWidget);
    expect(find.byType(PeriodFormScreen), findsOneWidget, reason: 'the form stays open so the time can be fixed');
  });
}
