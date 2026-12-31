// 31 Dec 2026: the super admin's "School record" of one person (plan section 13), as on the
// website: GET /super-admin/users/:id/data shown under the profile in All users.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/superadmin/oversight_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

Future<void> _phone(WidgetTester tester) async {
  tester.view.physicalSize = const Size(390, 844) * 2;
  tester.view.devicePixelRatio = 2;
  addTearDown(tester.view.reset);
}

Future<void> _reach(WidgetTester tester, Finder f) async {
  await tester.scrollUntilVisible(f, 200, scrollable: find.byType(Scrollable).first);
  await tester.pumpAndSettle();
}

Map<String, dynamic> _user(String role) => {
      'user': {'id': 'u1', 'uniqueId': 'X-LHR001-0001', 'role': role, 'firstName': 'Ali', 'lastName': 'Raza', 'isActive': true, 'tenant': {'name': 'Noor School', 'code': 'LHR001'}},
    };

final _student = {
  'user': {'id': 'u1', 'role': 'STUDENT'},
  'student': {
    'class': {'id': 'c5', 'name': 'Class 5'},
    'section': {'id': 's', 'name': 'A'},
    'parents': [
      {'id': 'p1', 'uniqueId': 'PRT-LHR001-0001', 'name': 'Tariq Raza', 'phone': '03001234567', 'relation': 'FATHER', 'isPrimary': true},
    ],
    'attendance': {
      'summary': {'total': 3, 'present': 1, 'late': 1, 'absent': 1, 'leave': 0, 'excused': 0, 'percentage': 66.7},
      'days': [
        {'date': '2026-12-03', 'status': 'ABSENT'},
        {'date': '2026-12-02', 'status': 'LATE'},
        {'date': '2026-12-01', 'status': 'PRESENT'},
      ],
    },
    'results': [
      {'id': 'r1', 'academicYear': '2026-2027', 'term': 'MID_TERM', 'obtainedMarks': 410, 'totalMarks': 500, 'percentage': 82, 'grade': 'A', 'rank': 3, 'status': 'PASS', 'isPublished': false},
    ],
    'fees': {
      'totals': {'balance': 3500, 'overdue': 3500, 'paid': 7000},
      'nextDue': null,
      'records': [
        {'id': 'b1', 'name': 'Monthly tuition fee', 'period': '2026-12', 'dueDate': '2026-12-10', 'finalAmount': 3500, 'paidAmount': 0, 'balance': 3500, 'status': 'PENDING', 'isOverdue': true},
      ],
    },
  },
};

void main() {
  FakeAdapter adapter(String role, Map<String, dynamic> data, {bool failData = false}) => FakeAdapter((r) {
        if (r.path == ApiConstants.superUserData('u1')) return failData ? (500, <String, dynamic>{'success': false, 'message': 'x'}) : (200, ok(data));
        if (r.path == ApiConstants.superUserData('p1')) return (200, ok({'user': {'role': 'PARENT'}, 'parent': {'children': <Object>[], 'totals': <String, dynamic>{}}}));
        return (200, ok(_user(role)));
      });

  testWidgets('student: attendance, latest result, fees, bills and parents; a parent opens their profile', (tester) async {
    await _phone(tester);
    final a = adapter('STUDENT', _student);
    await tester.pumpWidget(testApp(const UserProfileScreen(id: 'u1', name: 'Ali Raza'), adapter: a));
    await tester.pumpAndSettle();
    await _reach(tester, find.byKey(const Key('record-attendance')));
    expect(find.text('School record'), findsOneWidget);
    expect(find.text('2 of 3 days present'), findsOneWidget, reason: 'late counts as present, like the website');
    await _reach(tester, find.byKey(const Key('record-fees')));
    expect(find.text('Grade \u2066A\u2069'), findsOneWidget);
    expect(find.text('Still to pay'), findsOneWidget);
    await _reach(tester, find.byKey(const Key('record-parents')));
    expect(find.textContaining('410 of 500 marks'), findsOneWidget);
    expect(find.textContaining('Not shown to the family yet'), findsOneWidget);
    expect(find.textContaining('Paid so far: '), findsOneWidget);
    expect(find.textContaining('Main contact'), findsOneWidget);
    expect(a.to(ApiConstants.superUserData('u1')), hasLength(1));
    await tester.tap(find.text('Tariq Raza'));
    await tester.pumpAndSettle();
    expect(a.to(ApiConstants.superUser('p1')), hasLength(1));
    await _reach(tester, find.text('No child is linked to this parent.'));
    expect(tester.takeException(), isNull);
  });

  testWidgets('teacher, parent and office records; Urdu dark lays out', (tester) async {
    await _phone(tester);
    final teacher = {
      'user': {'role': 'TEACHER'},
      'teacher': {
        'classTeacherOf': {'class': {'name': 'Class 5'}, 'section': {'name': 'A'}},
        'assignments': [
          {'subject': {'name': 'Mathematics'}, 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}},
        ],
        'activity': {'logins': 12, 'attendanceSessionsMarked': 20, 'homeworkPosted': 4, 'submissionsGraded': 9, 'questionsAnswered': 2, 'messagesSent': 5, 'reportsSent': 1, 'reportRequestsPending': 2},
      },
    };
    await tester.pumpWidget(testApp(const UserProfileScreen(id: 'u1'), adapter: adapter('TEACHER', teacher)));
    await tester.pumpAndSettle();
    await _reach(tester, find.text('Reports waiting'));
    expect(find.byKey(const Key('record-teaches')), findsOneWidget);
    expect(find.text('Homework checked'), findsOneWidget);

    final parent = {
      'user': {'role': 'PARENT'},
      'parent': {
        'children': [
          {'id': 'k1', 'name': 'Ali Raza', 'relation': 'FATHER', 'class': {'name': 'Class 5'}, 'section': {'name': 'A'}, 'attendance': {'total': 10, 'percentage': 90}, 'fees': {'balance': 3500, 'overdue': 0}},
          {'id': 'k2', 'name': 'Sara Raza', 'relation': 'FATHER', 'class': {'name': 'Class 2'}, 'section': {'name': 'B'}, 'attendance': {'total': 0}, 'fees': {'balance': 0, 'overdue': 0}},
        ],
        'totals': {'balance': 3500, 'overdue': 0},
      },
    };
    await tester.pumpWidget(testApp(const UserProfileScreen(id: 'u1', key: Key('p')), adapter: adapter('PARENT', parent), locale: const Locale('ur'), themeMode: ThemeMode.dark));
    await tester.pumpAndSettle();
    await _reach(tester, find.byKey(const Key('record-total-due')));
    expect(find.byKey(const Key('record-children')), findsOneWidget);
    expect(find.text('کچھ باقی نہیں'), findsOneWidget);

    final staff = {
      'user': {'role': 'ADMIN'},
      'staff': {
        'school': {'students': 120, 'teachers': 9, 'parents': 100, 'classes': 10},
        'activity': {'logins': 7, 'actions': 31, 'recent': [
          {'id': 'a1', 'action': 'CREATE', 'entityType': 'Student', 'createdAt': DateTime.now().subtract(const Duration(hours: 2)).toIso8601String()},
        ]},
      },
    };
    await tester.pumpWidget(testApp(const UserProfileScreen(id: 'u1', key: Key('s')), adapter: adapter('ADMIN', staff)));
    await tester.pumpAndSettle();
    await _reach(tester, find.byKey(const Key('record-recent')));
    expect(find.text('Things added or changed'), findsOneWidget);
    expect(find.textContaining('Added: '), findsOneWidget);
    expect(tester.takeException(), isNull);
  });

  testWidgets('a platform account has no record; a failed load says so and can be tried again', (tester) async {
    await _phone(tester);
    await tester.pumpWidget(testApp(const UserProfileScreen(id: 'u1'), adapter: adapter('SUPER_ADMIN', {'user': {'role': 'SUPER_ADMIN'}})));
    await tester.pumpAndSettle();
    await _reach(tester, find.textContaining('It has no school record'));

    var fail = true;
    final a = FakeAdapter((r) {
      if (r.path == ApiConstants.superUserData('u1')) return fail ? (500, <String, dynamic>{'success': false, 'message': 'x'}) : (200, ok({'user': {'role': 'DRIVER'}}));
      return (200, ok(_user('DRIVER')));
    });
    await tester.pumpWidget(testApp(const UserProfileScreen(id: 'u1', key: Key('d')), adapter: a));
    await tester.pumpAndSettle();
    await _reach(tester, find.byKey(const Key('person-record-retry')));
    fail = false;
    await tester.tap(find.byKey(const Key('person-record-retry')));
    await tester.pumpAndSettle();
    expect(find.text('There is no school record for this kind of account.'), findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
