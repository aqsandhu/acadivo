import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/live/live_class_screens.dart';
import 'package:acadivo/features/ptm/ptm_screens.dart';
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
  Widget build(BuildContext context) => ref.watch(authProvider).isSignedIn ? widget.child : const SizedBox.shrink();
}

typedef _Route = (int, Object?) Function(RequestOptions r);

FakeAdapter _adapter(String role, Map<String, _Route> routes) => FakeAdapter((r) {
      if (r.path == ApiConstants.login) return (200, ok(loginPayload(role)));
      final h = routes['${r.method} ${r.path}'];
      if (h != null) return h(r);
      return (200, ok(<dynamic>[]));
    });

Future<void> _settle(WidgetTester tester) async {
  for (var i = 0; i < 10; i++) {
    await tester.pump(const Duration(milliseconds: 50));
  }
  await tester.pumpAndSettle();
}

Future<void> _tall(WidgetTester tester) async {
  tester.view.physicalSize = const Size(1080, 4200);
  tester.view.devicePixelRatio = 3;
  addTearDown(tester.view.reset);
}

String _in(int minutes) => DateTime.now().add(Duration(minutes: minutes)).toUtc().toIso8601String();

Map<String, dynamic> _lc({String status = 'SCHEDULED', String teacherId = 'u-1', Map<String, dynamic> extra = const {}}) => {
      'id': 'lc1',
      'title': 'Fractions live',
      'startAt': _in(-5),
      'endAt': _in(35),
      'status': status,
      'provider': 'JITSI',
      'teacherId': teacherId,
      'teacher': {'id': teacherId, 'name': 'Maryam Khan'},
      'class': {'id': 'c1', 'name': 'Class 5'},
      'section': {'id': 's1', 'name': 'A'},
      'subject': {'id': 'm1', 'name': 'Mathematics'},
      ...extra,
    };

void main() {
  test('only plain https meeting links are opened', () {
    expect(isSafeMeetingLink('https://meet.jit.si/AcadivoRoom#config.x=1'), isTrue);
    expect(isSafeMeetingLink('http://meet.jit.si/x'), isFalse);
    expect(isSafeMeetingLink('javascript:alert(1)'), isFalse);
    expect(isSafeMeetingLink('https://user:pw@zoom.us/j/1'), isFalse);
  });

  testWidgets('school without the feature: online classes show the upsell (402)', (tester) async {
    await _tall(tester);
    final adapter = _adapter('STUDENT', {
      'GET ${ApiConstants.liveClasses}': (_) => (402, err('This feature needs a paid Acadivo plan', code: 'FEATURE_NOT_IN_PLAN')),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: LiveClassesScreen()), adapter: adapter));
    await _settle(tester);
    expect(find.textContaining('has not turned on online classes'), findsOneWidget);
  });

  testWidgets('teacher sees a live class with Start, Attendance and the schedule button', (tester) async {
    await _tall(tester);
    final adapter = _adapter('TEACHER', {
      'GET ${ApiConstants.liveClasses}': (r) => (200, ok(r.queryParameters['when'] == 'past' ? <dynamic>[] : [_lc(status: 'LIVE')])),
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: LiveClassesScreen()), adapter: adapter));
    await _settle(tester);
    expect(find.text('Fractions live'), findsOneWidget);
    expect(find.text('Start class'), findsOneWidget);
    expect(find.text('Attendance'), findsOneWidget);
    expect(find.text('Schedule a class'), findsOneWidget);
  });

  testWidgets('parent books a time with a teacher of the child', (tester) async {
    await _tall(tester);
    Map<String, dynamic>? posted;
    final adapter = _adapter('PARENT', {
      'GET ${ApiConstants.ptmTeachers}': (_) => (
            200,
            ok([
              {'teacherId': 't1', 'name': 'Tariq Khan', 'isClassTeacher': true, 'subjects': [{'id': 'e', 'name': 'English'}], 'openSlots': 2, 'activeBooking': null},
            ])
          ),
      'GET ${ApiConstants.ptmSlots}': (_) => (
            200,
            ok([
              {'id': 'sl1', 'teacherId': 't1', 'startAt': _in(3000), 'endAt': _in(3010), 'mode': 'IN_PERSON', 'status': 'OPEN'},
              {'id': 'sl2', 'teacherId': 't1', 'startAt': _in(3015), 'endAt': _in(3025), 'mode': 'ONLINE', 'status': 'OPEN'},
            ])
          ),
      'POST ${ApiConstants.ptmBookings}': (r) {
        posted = Map<String, dynamic>.from(r.data as Map);
        return (201, ok({'id': 'b1', 'status': 'BOOKED'}));
      },
    });
    await tester.pumpWidget(testApp(const _SignedIn(child: ParentPtmScreen(studentId: 's1', childName: 'Sara')), adapter: adapter));
    await _settle(tester);
    expect(find.text('Tariq Khan'), findsOneWidget);
    expect(find.text('Class teacher · English'), findsOneWidget);
    await tester.tap(find.text('Book'));
    await _settle(tester);
    await tester.tap(find.byKey(const Key('slot-sl2')));
    await _settle(tester);
    await tester.enterText(find.byType(TextField), 'Reading progress');
    await tester.tap(find.text('Book this time'));
    await _settle(tester);
    expect(posted, {'slotId': 'sl2', 'studentId': 's1', 'agenda': 'Reading progress'});
  });

  testWidgets('Urdu: teacher meetings screen is translated', (tester) async {
    await _tall(tester);
    final adapter = _adapter('TEACHER', {});
    await tester.pumpWidget(testApp(const _SignedIn(child: TeacherPtmScreen()), adapter: adapter, locale: const Locale('ur')));
    await _settle(tester);
    expect(find.text('والدین سے ملاقاتیں'), findsOneWidget);
    expect(find.text('دستیاب اوقات شامل کریں'), findsWidgets); // the button, and the empty list's first step
  });
}
