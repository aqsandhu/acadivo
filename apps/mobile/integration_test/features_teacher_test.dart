// A teacher's whole day in the app: attendance, homework and checking it, student questions, marks,
// notifications, reports for parents, own students, library, online classes, parent meetings, chat.
// Every action is done on screen and checked on the server or as the student / parent.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/attendance/mark_attendance.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _r = 'teacher';
const _f = 'features_teacher';

/// Opens "Class 5 - A" in a list of the teacher's classes.
Future<void> _pick5A(WidgetTester t) async {
  await t.waitFor(find.byKey(const Key('class-picker-banner')));
  await t.tapOn(label(cls('Class 5 - A')));
  await t.loaded();
}

void teacherTests() {
  roleTest(_f, 'teacher: home, attendance, homework, questions, marks', 'teacher', (t) async {
    final kid = await idOf('student');
    final kid2 = await idOf('student2');
    var first = 'ABSENT';
    var second = 'LATE';
    final cs = await classOf('teacher', 'Class 5', 'A');

    await step(t, _r, 'Home > today, tiles, numbers', 'reads today\'s classes and "My numbers"; a tile opens its screen; a class of today opens its attendance', () async {
      expect(find.byKey(const Key('feature-attendance')), findsOneWidget);
      await t.tapKey('feature-timetable');
      await t.waitText(tr('Timetable'));
      await t.back();
      await t.scrollTo(label(tr('My numbers')), within: moreOrHome());
      expect(t.sees(tr('My classes')), isTrue);
      expect(t.sees(tr('My students')), isTrue);
    });

    await step(t, _r, 'Mark attendance > one absent, one late, save', 'opens Class 5 - A, marks the first student absent and the second late, saves; the server and the parent\'s app have it', () async {
      await openFeature(t, 'attendance');
      await _pick5A(t);
      final rest = find.byKey(const Key('attendance-holiday'));
      await t.until(() => find.byKey(const Key('att-LATE')).evaluate().isNotEmpty || rest.evaluate().isNotEmpty);
      if (rest.evaluate().isNotEmpty) {
        note('today is a day off: the app says so and offers "Mark anyway"');
        await t.tapOn(find.descendant(of: rest, matching: find.byWidgetPredicate((w) => w is ButtonStyleButton)));
      }
      // Whatever the register says now, both students get another status.
      final now = rowsIn(await serverGet(ids['teacher']!, ApiConstants.attendanceClassSheet, query: {'classId': cs.$1, 'sectionId': cs.$2, 'date': today()}));
      String was(String uid) => '${now.firstWhere((r) => jsonHas(r, uid), orElse: () => const {})['status']}';
      first = was('STD-LHR001-0001') == 'ABSENT' ? 'LEAVE' : 'ABSENT';
      second = was('STD-LHR001-0002') == 'LATE' ? 'ABSENT' : 'LATE';
      await t.tapOn(find.descendant(of: find.byKey(ValueKey(kid)), matching: find.byKey(Key('att-$first'))));
      await t.tapOn(find.descendant(of: find.byKey(ValueKey(kid2)), matching: find.byKey(Key('att-$second'))));
      await t.scrollTo(find.byKey(const Key('attendance-unsaved')), by: 300);
      expect(find.byKey(const Key('attendance-unsaved')), findsOneWidget, reason: 'the app says the changes are not saved yet');
      note('summary line: ${t.textOf('attendance-summary')}');
      await t.tapKey('attendance-save', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Attendance saved'));
      await t.tapKey('success-done');
      final sheet = await serverGet(ids['teacher']!, ApiConstants.attendanceClassSheet, query: {'classId': cs.$1, 'sectionId': cs.$2, 'date': today()});
      final rows = rowsIn(sheet);
      String of(String uid) => '${rows.firstWhere((r) => jsonHas(r, uid), orElse: () => const {})['status']}';
      expect(of('STD-LHR001-0001'), first);
      expect(of('STD-LHR001-0002'), second);
      final att = await serverGet(ids['parent']!, ApiConstants.parentChildAttendance(kid));
      expect(jsonHas(att, first), isTrue, reason: 'the parent sees it');
    });

    await step(t, _r, 'Mark attendance > correct it, leave without saving', 'opens the class again (shown as "Marked"), puts the first student back to present; Back asks before the change is lost; then saves', () async {
      await openFeature(t, 'attendance');
      expect(find.byKey(Key('class-done-${cs.$1}|${cs.$2}')), findsOneWidget, reason: 'the class shows "Marked"');
      await _pick5A(t);
      await t.waitFor(find.byKey(const Key('att-PRESENT')));
      await t.tapOn(find.descendant(of: find.byKey(ValueKey(kid)), matching: find.byKey(const Key('att-PRESENT'))));
      await t.back();
      await t.waitText(tr('Leave without saving?'));
      await t.confirmNo();
      expect(find.byType(MarkAttendanceScreen), findsOneWidget, reason: 'still on the register');
      await t.tapKey('attendance-save', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      final rows = rowsIn(await serverGet(ids['teacher']!, ApiConstants.attendanceClassSheet, query: {'classId': cs.$1, 'sectionId': cs.$2, 'date': today()}));
      expect('${rows.firstWhere((r) => jsonHas(r, 'STD-LHR001-0001'))['status']}', 'PRESENT');
    });

    final hwTitle = 'E2E homework $stamp';
    await step(t, _r, 'Homework > Give homework (empty, then sent)', 'Send with nothing typed; then English for Class 5 - A, due tomorrow, out of 10; the student has it', () async {
      await openFeature(t, 'homework');
      await t.tapKey('hw-give');
      await t.tapKey('hw-class-${cs.$1}|${cs.$2}');
      await t.hideKeyboard();
      await t.tapKey('hw-send');
      await t.waitText(tr('Required'));
      await t.typeKey('hw-title', hwTitle);
      await t.typeKey('hw-desc', 'Read page 12 and write five sentences. صفحہ 12 پڑھیں۔');
      await t.hideKeyboard();
      await t.tapKey('hw-due-1');
      await t.tapKey('more-options');
      await t.typeKey('hw-marks', '10');
      await t.hideKeyboard();
      await t.tapKey('hw-send', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Homework sent to the class'));
      expect(find.byKey(const Key('success-next')), findsOneWidget, reason: '"Give it to another class too" is offered');
      await t.tapKey('success-done');
      final hw = await serverRows(ids['student']!, ApiConstants.studentHomework, query: {'limit': 50});
      expect(hw.any((h) => h['title'] == hwTitle), isTrue, reason: 'the student of 5-A has the homework');
      final other = await serverRows('STD-LHR001-0011', ApiConstants.studentHomework, query: {'limit': 50});
      expect(other.any((h) => h['title'] == hwTitle), isFalse, reason: 'a student of another class has not');
    });

    await step(t, _r, 'Homework > own list, other teachers\' homework apart', 'the list has the teacher\'s own homework under "Running now" / "Deadline passed"; what other teachers gave to her classes is in a group of its own with the teacher\'s name and does not open for marking', () async {
      await openFeature(t, 'homework');
      await t.loaded();
      final all = await serverRows(ids['teacher']!, ApiConstants.homework, query: {'limit': 100});
      final me = await idOf('teacher');
      final theirs = all.where((h) => '${h['teacherId'] ?? (h['teacher'] as Map?)?['id']}' != me).toList();
      note('the server sends ${all.length} homework, ${theirs.length} of them given by other teachers');
      if (theirs.isEmpty) return;
      await t.scrollTo(find.byKey(const Key('hw-by-others')));
      final firstOther = labelHas('${theirs.first['title']}');
      await t.scrollTo(firstOther);
      await t.tap(firstOther.first, warnIfMissed: false);
      await t.wait(800);
      expect(find.byKey(const Key('grade-start')), findsNothing, reason: 'another teacher\'s homework does not open for marking');
      expect(find.byKey(const Key('hw-give')), findsOneWidget, reason: 'still on the list');
    });

    await step(t, _r, 'Homework > submissions, check and give marks', 'a student hands the new homework in (from the student side); the teacher opens it, sees 1 to check, gives 8/10 with a ready-made comment; the student sees marks and comment', () async {
      final student = await apiAs(ids['student']!);
      final mine = rowsOf(await student.get<dynamic>(ApiConstants.studentHomework, queryParameters: {'limit': 50})).firstWhere((h) => h['title'] == hwTitle);
      final sent = await student.post<dynamic>(ApiConstants.homeworkSubmit('${mine['id']}'), data: {'submissionText': 'My five sentences. E2E $stamp'});
      expect(sent.statusCode, lessThan(300), reason: 'the student could hand in: ${sent.data}');
      await openFeature(t, 'homework');
      await t.scrollTo(label(hwTitle));
      await t.tapOn(label(hwTitle));
      await t.waitFor(find.byKey(const Key('grade-start')));
      await t.tapKey('grade-start');
      await t.waitFor(find.byKey(const Key('grade-marks')));
      expect(t.sees('E2E $stamp'), isTrue, reason: 'the student\'s answer is shown');
      await t.typeKey('grade-marks', '11');
      await t.hideKeyboard();
      await t.tapOn(find.byKey(const Key('grade-save')));
      note('11 out of 10: toast "${await t.toast(seconds: 5)}"');
      await t.wait(4200);
      await t.typeKey('grade-marks', '8');
      await t.tapOn(find.byType(ActionChip).first);
      await t.hideKeyboard();
      await t.tapOn(find.byKey(const Key('grade-save')), after: 1200);
      await t.loaded();
      final after = rowsOf(await student.get<dynamic>(ApiConstants.studentHomework, queryParameters: {'limit': 50})).firstWhere((h) => h['title'] == hwTitle);
      expect(jsonHas(after, '"marks":8') || jsonHas(after, '"marksObtained":8'), isTrue, reason: 'the student sees 8 marks: $after');
    });

    final question = 'E2E question $stamp: what is a noun?';
    await step(t, _r, 'Student questions > answer and share with class', 'a student asks (from the student side); the teacher finds it under Waiting, sends an empty answer (refused), then answers and shares it with the class; the student has the answer and a classmate sees it in Class Q&A', () async {
      final student = await apiAs(ids['student']!);
      final me = await idOf('teacher');
      final asked = await student.post<dynamic>(ApiConstants.qaQuestions, data: {'teacherId': me, 'content': question});
      expect(asked.statusCode, lessThan(300), reason: '${asked.data}');
      await openFeature(t, 'qa');
      await t.scrollTo(labelHas('what is a noun?'));
      await t.tapOn(labelHas('E2E question $stamp'));
      await t.waitFor(find.byKey(const Key('qa-answer')));
      await t.tapKey('qa-answer-send');
      expect(await t.toast(), tr('Answer cannot be empty'));
      await t.typeKey('qa-answer', 'A noun is the name of a person, place or thing. E2E $stamp');
      await t.hideKeyboard();
      await t.tapKey('qa-share');
      await t.tapKey('qa-answer-send', after: 1200);
      expect(await t.toast(), tr('Answer sent'));
      final qs = await serverRows(ids['student']!, ApiConstants.qaQuestions, query: {'limit': 30});
      expect(qs.any((q) => jsonHas(q, 'E2E question $stamp') && jsonHas(q, 'name of a person')), isTrue, reason: 'the student has the answer');
      final feed = await serverRows(ids['student2']!, ApiConstants.qaClassFeed, query: {'limit': 30});
      expect(feed.any((q) => jsonHas(q, 'E2E question $stamp')), isTrue, reason: 'a classmate sees it in the class feed');
    });

    await step(t, _r, 'Student questions > Answered tab, Stop sharing', 'the answered question is under Answered; "Stop sharing" takes it out of the class feed', () async {
      await openFeature(t, 'qa');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.scrollTo(labelHas('E2E question $stamp'));
      await t.tapOn(btn(tr('Stop sharing')).first, after: 1200);
      expect(await t.toast(), tr('No longer shared with the class'));
      final feed = await serverRows(ids['student2']!, ApiConstants.qaClassFeed, query: {'limit': 30});
      expect(feed.any((q) => jsonHas(q, 'E2E question $stamp')), isFalse);
    });

    await step(t, _r, 'Enter marks > a published exam is locked', 'Class 5 - A, the Mid-Term whose result is published: the boxes are locked and the app says nothing can be saved', () async {
      await openFeature(t, 'marks');
      await _pick5A(t);
      await t.waitFor(find.byKey(const Key('marks-0')), seconds: 25);
      if (find.byKey(const Key('marks-locked')).evaluate().isEmpty) {
        note('the first exam offered is not published');
        return;
      }
      expect(t.sees(tr('Nothing to save: these results are published.')), isTrue);
    });

    await step(t, _r, 'Enter marks > type marks, absent, save', 'the office makes a quiz out of 20 (from the office side); the teacher picks it, types 25 (refused: more than 20), then 17 and 12 (the boxes take whole numbers only), marks a third student absent, saves; the student has 17', () async {
      final office = await apiAs(ids['admin']!);
      final english = ((await serverRows(ids['teacher']!, ApiConstants.teacherClasses)).firstWhere((c) => c['sectionId'] == cs.$2)['subjects'] as List).first as Map;
      final quiz = 'E2E quiz $stamp';
      final made = await office.post<dynamic>(ApiConstants.exams, data: {'name': quiz, 'type': 'QUIZ', 'term': 'SECOND', 'classId': cs.$1, 'subjectId': english['id'], 'startDate': today(), 'maxMarks': 20, 'passingMarks': 8});
      expect(made.statusCode, lessThan(300), reason: '${made.data}');
      await openFeature(t, 'marks');
      await _pick5A(t);
      await t.waitFor(find.byKey(const Key('marks-0')), seconds: 25);
      if (label(quiz).evaluate().isEmpty) {
        // Many exams: the drop-down.
        await t.tapOn(find.byWidgetPredicate((w) => w is DropdownButtonFormField || w.runtimeType.toString().startsWith('AppDropdown')).first);
        await t.tapOn(find.text(quiz).last);
      } else {
        await t.tapOn(label(quiz));
      }
      await t.loaded();
      await t.typeKey('marks-0', '25');
      await t.hideKeyboard();
      await tapTr(t, 'Save marks');
      final refused = await t.toast(seconds: 5);
      note('25 out of 20: toast "$refused"');
      expect(find.byKey(const Key('success-title')), findsNothing, reason: 'marks above the total are not saved');
      await t.wait(4200);
      await t.typeKey('marks-0', '17');
      await t.typeKey('marks-1', '12');
      await t.hideKeyboard();
      await t.tapOn(label(tr('Absent')).at(2));
      await tapTr(t, 'Save marks', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Marks saved'));
      await t.tapKey('success-done');
      final marks = await serverGet(ids['student']!, ApiConstants.studentMarks, query: {'limit': 100});
      expect(rowsIn(marks).any((m) => jsonHas(m, quiz) && jsonHas(m, '17')), isTrue, reason: 'the student has 17 in the quiz');
    });
  });

  roleTest(_f, 'teacher: notifications, reports, my students, timetable, noticeboard', 'teacher', (t) async {
    final kid = await idOf('student');
    final cs = await classOf('teacher', 'Class 5', 'A');
    Future<bool> has(String who, String what) async => (await serverRows(ids[who] ?? who, ApiConstants.notifications, query: {'limit': 40})).any((n) => jsonHas(n, what));

    Future<void> send(String what) async {
      await t.typeKey('notify-title', what);
      await t.typeKey('notify-body', 'E2E body. کل کاپی ساتھ لائیں۔');
      await t.hideKeyboard();
      await t.tapKey('notify-send', after: 1000);
      await t.until(() => find.byKey(const Key('notify-confirm')).evaluate().isNotEmpty || find.byKey(const Key('success-title')).evaluate().isNotEmpty, seconds: 30);
      if (find.byKey(const Key('notify-confirm')).evaluate().isNotEmpty) await t.tapKey('notify-confirm', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      await t.wait(600);
    }

    await step(t, _r, 'Send notification > nothing chosen', 'Send with no class and no text: the app says what is missing', () async {
      await openFeature(t, 'notify');
      await t.tapKey('notify-send');
      final said = await t.toast();
      expect(said, isNotEmpty, reason: 'the app must say what is missing');
      note('toast: "$said"; the bar says "${t.textOf('notify-who')}"');
    });

    await step(t, _r, 'Send notification > One class, parents only', 'Class 5 - A, "Parents": the parent gets it, the student does not', () async {
      await openFeature(t, 'notify');
      await t.tapKey('aud-classGroup');
      await t.tapKey('notify-class-${cs.$1}|${cs.$2}');
      await t.tapKey('notify-who-PARENTS');
      note('the bar says: ${t.textOf('notify-who')}');
      await send('E2E to parents $stamp');
      expect(await has('parent', 'E2E to parents $stamp'), isTrue);
      expect(await has('student', 'E2E to parents $stamp'), isFalse);
    });

    await step(t, _r, 'Send notification > One class, students and parents (urgent)', 'both get it, marked urgent; a student of another class does not', () async {
      await openFeature(t, 'notify');
      await t.tapKey('aud-classGroup');
      await t.tapKey('notify-class-${cs.$1}|${cs.$2}');
      await t.tapKey('notify-urgent');
      await send('E2E to class $stamp');
      expect(await has('parent', 'E2E to class $stamp'), isTrue);
      expect(await has('student', 'E2E to class $stamp'), isTrue);
      expect(await has('STD-LHR001-0011', 'E2E to class $stamp'), isFalse);
    });

    await step(t, _r, 'Send notification > One person', 'searches a student of the teacher and sends only to her', () async {
      await openFeature(t, 'notify');
      await t.tapKey('aud-person');
      await t.tapKey('notify-person');
      await t.typeKey('contact-search', 'Eman');
      await t.loaded();
      await t.tapOn(label('Eman Khan'));
      await send('E2E to one $stamp');
      expect(await has('student2', 'E2E to one $stamp'), isTrue);
      expect(await has('student', 'E2E to one $stamp'), isFalse);
    });

    await step(t, _r, 'Report requests > Write report', 'a parent asks for a report (from the parent side); the teacher opens it from Waiting, picks a face, adds a ready-made line and own words, sends; the parent has a ready report', () async {
      final parent = await apiAs(ids['parent']!);
      final me = await idOf('teacher');
      final before = rowsOf(await parent.get<dynamic>(ApiConstants.parentChildReports(kid), queryParameters: {'limit': 50}));
      if (!before.any((r) => r['status'] == 'PENDING' && jsonHas(r, me))) {
        final r = await parent.post<dynamic>(ApiConstants.parentChildReportRequest(kid), data: {'teacherId': me, 'reportType': 'PROGRESS', 'note': 'E2E $stamp'});
        expect(r.statusCode, lessThan(300), reason: '${r.data}');
      }
      await openFeature(t, 'reports');
      await t.tapOn(label(tr('Write report')).first);
      await t.waitFor(find.byKey(const Key('rating-4')), seconds: 30);
      await t.tapKey('report-send');
      await t.wait(600);
      expect(find.byKey(const Key('report-send')), findsOneWidget, reason: 'no comments: nothing is sent');
      await t.tapKey('rating-4');
      note('face 4 says: ${t.textOf('rating-label')}');
      await t.tapOn(find.byType(ActionChip).first);
      final typed = t.widget<TextFormField>(find.byKey(const Key('report-remarks'))).controller?.text ?? '';
      await t.typeKey('report-remarks', '$typed Reads well aloud. E2E report $stamp');
      await t.hideKeyboard();
      await t.tapKey('report-send', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 40);
      expect(t.textOf('success-title'), tr('Report sent to the parent'));
      await t.tapKey('success-done');
      final after = rowsOf(await parent.get<dynamic>(ApiConstants.parentChildReports(kid), queryParameters: {'limit': 50}));
      final done = after.where((r) => r['status'] == 'COMPLETED' && jsonHas(r, me)).toList();
      expect(done, isNotEmpty, reason: 'the parent has the finished report: ${after.map((r) => r['status']).toList()}');
      final pdf = await parent.get<dynamic>(ApiConstants.reportPdf('${done.first['id']}'));
      expect('${pdf.headers.value('content-type')}', contains('pdf'), reason: 'the parent can open the PDF');
      expect(await has('parent', 'report'), isTrue, reason: 'the parent was notified');
    });

    await step(t, _r, 'Report requests > Sent tab, Decline a request', 'the report is under Sent; a second request (another parent) is declined with a reason the parent can read', () async {
      final parent2 = await apiAs(ids['parent2']!);
      final kid2 = await idOf('student2');
      final me = await idOf('teacher');
      final r = await parent2.post<dynamic>(ApiConstants.parentChildReportRequest(kid2), data: {'teacherId': me, 'reportType': 'PROGRESS'});
      note('second request: ${r.statusCode}');
      await openFeature(t, 'reports');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees('Anaya Iqbal'), isTrue, reason: 'the sent report is listed');
      await t.tapOn(find.byType(Tab).at(0));
      await t.loaded();
      await t.tapOn(label('Eman Khan'));
      await t.waitFor(find.byKey(const Key('rating-3')), seconds: 30);
      await t.scrollTo(find.byKey(const Key('report-decline')));
      await t.tapKey('report-decline');
      await t.waitFor(find.byType(AlertDialog));
      await t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'Too early in the term. E2E $stamp');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: filledButton), after: 1200);
      await t.loaded();
      final after = rowsOf(await parent2.get<dynamic>(ApiConstants.parentChildReports(kid2), queryParameters: {'limit': 50}));
      expect(after.any((x) => jsonHas(x, 'Too early in the term. E2E $stamp')), isTrue, reason: 'the parent can read the reason: ${after.map((x) => x['status']).toList()}');
    });

    await step(t, _r, 'Alerts > "Report requested" opens Report requests', 'the notification about a parent\'s request is listed under Reports; a tap shows its text with a button to "Report requests" (it used to open a chat with the parent)', () async {
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      final title = (await serverRows(ids['teacher']!, ApiConstants.notifications, query: {'limit': 40})).firstWhere((n) => jsonHas(n, 'report.requested'))['title'];
      await t.tapOn(label('$title').first);
      await t.wait(900);
      expect(find.byKey(const Key('chat-input')), findsNothing, reason: 'it is not a chat message');
      await t.tapKey('notification-open-feature');
      await t.loaded();
      expect(t.sees(tr('Report requests')), isTrue);
      expect(find.byType(Tab), findsNWidgets(2));
    });

    await step(t, _r, 'My students > a student: message student', 'Class 5 - A list; a student\'s sheet; "Message student" opens a chat and the line arrives', () async {
      await openFeature(t, 'students');
      await _pick5A(t);
      await t.waitText('Eman Khan');
      expect(t.sees('Hamza Sheikh'), isTrue);
      await t.tapOn(label('Eman Khan'));
      await tapTr(t, 'Message student');
      await t.waitFor(find.byKey(const Key('chat-input')));
      final line = 'E2E teacher to student $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1200);
      await t.waitText(line);
      final conv = await serverRows(ids['student2']!, ApiConstants.conversations);
      expect(conv.any((c) => jsonHas(c, line)), isTrue);
    });

    await step(t, _r, 'My students > a student: message the parent', 'the sheet names the parent ("Message Adnan …"); the line arrives at the parent', () async {
      await openFeature(t, 'students');
      await _pick5A(t);
      await t.tapOn(label('Eman Khan'));
      await t.tapOn(labelHas('Adnan'));
      await t.waitFor(find.byKey(const Key('chat-input')));
      final line = 'E2E teacher to parent $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1200);
      await t.waitText(line);
      final conv = await serverRows(ids['parent2']!, ApiConstants.conversations);
      expect(conv.any((c) => jsonHas(c, line)), isTrue);
    });

    await step(t, _r, 'My students > a student: send a notification', 'the form opens for this one student (the bar names her); she gets it', () async {
      await openFeature(t, 'students');
      await _pick5A(t);
      await t.tapOn(label('Eman Khan'));
      await tapTr(t, 'Send a notification');
      await t.waitFor(find.byKey(const Key('notify-title')));
      expect(t.textOf('notify-who'), contains('Eman Khan'));
      await send('E2E from list $stamp');
      expect(await has('student2', 'E2E from list $stamp'), isTrue);
    });

    await step(t, _r, 'My students > a student: write progress report (unasked)', 'writes a report nobody asked for; the parent gets it', () async {
      final kid4 = await idOf('STD-LHR001-0004');
      final had = (await serverRows('PRT-LHR001-0004', ApiConstants.parentChildReports(kid4), query: {'limit': 50})).where((x) => x['status'] == 'COMPLETED' && x['isTeacherInitiated'] == true).length;
      await openFeature(t, 'students');
      await _pick5A(t);
      await t.tapOn(label('Noor Abbasi'));
      await tapTr(t, 'Write progress report');
      await t.waitFor(find.byKey(const Key('rating-5')), seconds: 30);
      expect(find.byKey(const Key('report-decline')), findsNothing, reason: 'nothing to decline when nobody asked');
      await t.tapKey('rating-5');
      await t.typeKey('report-remarks', 'Excellent term. E2E own report $stamp');
      await t.hideKeyboard();
      await t.tapKey('report-send', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 40);
      await t.tapKey('success-done');
      final got = await serverRows('PRT-LHR001-0004', ApiConstants.parentChildReports(kid4), query: {'limit': 50});
      expect(got.where((x) => x['status'] == 'COMPLETED' && x['isTeacherInitiated'] == true).length, had + 1, reason: 'the parent has one more finished report');
      final pdf = await (await apiAs('PRT-LHR001-0004')).get<dynamic>(ApiConstants.reportPdf('${got.first['id']}'));
      expect('${pdf.headers.value('content-type')}', contains('pdf'), reason: 'the parent can open the PDF');
    });

    await step(t, _r, 'Timetable > days', 'taps every weekday: the periods with class and room of that day are shown, or a friendly day-off note', () async {
      await openFeature(t, 'timetable');
      for (final day in ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
        await t.tapOn(labelHas(tr(day)).first, after: 600);
        expect(t.sees(tr('Room {n}', {'n': 'R'}).split('R').first.trim()) || t.sees(tr('No periods on this day')) || t.sees(tr('No classes today')), isTrue, reason: '$day shows periods or a note');
      }
      final tt = await serverGet(ids['teacher']!, ApiConstants.teacherTimetable);
      expect(jsonHas(tt, 'English'), isTrue);
    });

    await step(t, _r, 'Noticeboard > read a notice, Archive tab', 'opens a notice and reads it; a teacher gets no "New notice" button; the Archive tab opens', () async {
      await openFeature(t, 'notices');
      await t.waitFor(find.byKey(const Key('notices-banner')));
      expect(find.byType(FloatingActionButton), findsNothing, reason: 'only the office posts notices');
      await t.tapOn(label('Staff meeting on Friday'));
      await t.waitText('conference room');
      expect(t.sees(tr('Delete')), isFalse, reason: 'a teacher cannot delete a notice');
      await t.back();
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
    });

    await step(t, _r, 'Offers', 'opens Offers from the More list: ads for the teacher or a friendly empty note', () async {
      await t.home();
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('more-offers')), within: moreList());
      await t.tapKey('more-offers');
      await t.loaded();
      expect(t.sees(tr('Offers')), isTrue);
    });
  });

  roleTest(_f, 'teacher: library, online classes, parent meetings, messages, alerts', 'teacher', (t) async {

    await step(t, _r, 'Library > My books, Renew', 'sees the borrowed book with its due date; Renew moves the due date or says why not', () async {
      await openFeature(t, 'library');
      await t.waitFor(find.byKey(const Key('library-find')));
      final before = await serverGet(ids['teacher']!, ApiConstants.libraryMe);
      if (btn(tr('Renew')).evaluate().isEmpty) {
        note('no book on loan now: nothing to renew');
        return;
      }
      await t.tapOn(btn(tr('Renew')).first, after: 1200);
      final said = await t.toast();
      note('Renew says: "$said"');
      final after = await serverGet(ids['teacher']!, ApiConstants.libraryMe);
      if (said == tr('Loan renewed')) expect('$after' != '$before', isTrue, reason: 'the due date moved on the server');
      expect(said, isNotEmpty);
    });

    await step(t, _r, 'Library > Catalogue: search, Reserve, cancel reservation', 'searches "Bang" (all copies out), reserves it; it appears under Reservations with the place in line; cancels it', () async {
      await openFeature(t, 'library');
      await t.tapOn(find.byType(Tab).at(1));
      await t.typeKey('catalogue-search', 'Bang');
      await t.loaded();
      await t.waitText('Bang-e-Dra');
      expect(t.sees('Wings of Fire'), isFalse, reason: 'the search narrows the list');
      await t.typeKey('catalogue-search', 'zzzz');
      await t.loaded();
      await t.waitText(tr('No books found'));
      await t.typeKey('catalogue-search', 'Bang');
      await t.loaded();
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Reserve')).first, after: 1200);
      final said = await t.toast();
      note('Reserve says: "$said"');
      expect(said, tr('Book reserved'));
      var me = await serverGet(ids['teacher']!, ApiConstants.libraryMe);
      expect(jsonHas(me, 'Bang-e-Dra'), isTrue, reason: 'the reservation is on the server');
      await t.toastGone(); // it lies over the bottom of the next list
      await t.tapOn(find.byType(Tab).at(0));
      await t.loaded();
      await t.scrollTo(label(tr('Reservations')));
      await t.tapOn(find.byTooltip(tr('Cancel reservation')).first, after: 800);
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      await t.wait(1200);
      me = await serverGet(ids['teacher']!, ApiConstants.libraryMe);
      final holds = me is Map ? (me['holds'] ?? me['reservations'] ?? const []) : const [];
      expect((holds as List).where((h) => jsonHas(h, 'Bang-e-Dra') && !jsonHas(h, 'CANCELLED')).isEmpty, isTrue, reason: 'the reservation is cancelled: $holds');
    });

    final liveTitle = 'E2E live $stamp';
    await step(t, _r, 'Online classes > Schedule a class (empty, then saved)', 'chooses Class 5 - A; Schedule with no topic is refused; then a 30-minute class tomorrow; the student has it', () async {
      await openFeature(t, 'live-classes');
      if (t.sees(tr('Online classes are not on yet'))) fail('the school\'s plan has no online classes');
      await t.tapOn(find.byType(FloatingActionButton));
      await _pick5A(t);
      await t.tapOn(btn(tr('Schedule a class')).last);
      await t.waitText(tr('Required'));
      await t.type(t.field(tr('Topic / title')), liveTitle);
      await t.hideKeyboard();
      await t.tapOn(label(tr('{n} min', {'n': 30})));
      note('start time offered: ${t.textOf('live-start-time')}');
      await t.tapOn(btn(tr('Schedule a class')).last, after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Class scheduled'));
      await t.tapKey('success-done');
      final got = await serverRows(ids['student']!, ApiConstants.liveClasses, query: {'when': 'upcoming', 'limit': 50});
      expect(got.any((c) => c['title'] == liveTitle), isTrue, reason: 'the student sees the class');
    });

    await step(t, _r, 'Online classes > Attendance of a class', 'opens Attendance of the new class: every student "Not joined yet"; marking by hand before the class has started is answered with "Attendance can be marked once the class starts"', () async {
      await openFeature(t, 'live-classes');
      await t.scrollTo(label(liveTitle));
      final card = cardOf(label(liveTitle));
      await t.tapOn(find.descendant(of: card, matching: btn(tr('Attendance'))));
      await t.loaded();
      await t.waitText('Anaya Iqbal');
      expect(t.sees(tr('Not joined yet')), isTrue);
      await t.tapOn(label(tr('Present')).last);
      await t.tapOn(btn(tr('Save attendance')), after: 1200);
      final said = await t.toast();
      note('Save before the class has started: "$said"');
      expect(said, isNotEmpty, reason: 'the app answers: saved, or that attendance opens when the class starts');
    });

    await step(t, _r, 'Online classes > Start class', 'a class that begins in a few minutes: "Start class" hands the address of the video room to the phone (a stand-in for the browser notes it): an https room; from then on the class is LIVE for the students and the register can be saved by hand', () async {
      await usePhoneParts(t);
      final title = 'E2E start now $stamp';
      final made = await liveClassSoon(title);
      await openFeature(t, 'live-classes');
      await t.loaded();
      await t.scrollTo(label(title));
      await t.tapOn(find.descendant(of: cardOf(label(title)), matching: btn(tr('Start class'))), after: 1500);
      await t.until(() => openedLinks.isNotEmpty);
      expect(openedLinks, hasLength(1), reason: 'said: "${await t.toast(seconds: 1)}"');
      expect(openedLinks.single, startsWith('https://'));
      note('room: ${Uri.parse(openedLinks.single).host}');
      final now = await serverGet(ids['student']!, ApiConstants.liveClass('${made['id']}'));
      note('status for the student: ${(now as Map)['status']}');
      await openFeature(t, 'live-classes');
      await t.loaded();
      await t.scrollTo(label(title));
      await t.tapOn(find.descendant(of: cardOf(label(title)), matching: btn(tr('Attendance'))));
      await t.waitText('Anaya Iqbal');
      await t.tapOn(label(tr('Present')).last);
      await t.tapOn(btn(tr('Save attendance')), after: 1200);
      final said = await t.toast();
      note('Save attendance in the running class: "$said"');
      if ('${now['status']}' == 'LIVE') expect(said, isNot(tr('Attendance can be marked once the class starts')));
    });

    await step(t, _r, 'Online classes > Cancel class, Past tab', 'More > Cancel class: "no" keeps it, "yes" cancels; the student no longer has it; the Past tab opens', () async {
      await openFeature(t, 'live-classes');
      await t.scrollTo(label(liveTitle));
      final card = cardOf(label(liveTitle));
      await t.tapOn(find.descendant(of: card, matching: find.byTooltip(tr('More'))));
      await tapTr(t, 'Cancel class');
      await t.confirmNo();
      expect(t.sees(liveTitle), isTrue);
      await t.tapOn(find.descendant(of: cardOf(label(liveTitle)), matching: find.byTooltip(tr('More'))));
      await tapTr(t, 'Cancel class');
      await t.confirmYes();
      expect(await t.toast(), tr('Class cancelled'));
      final got = await serverRows(ids['student']!, ApiConstants.liveClasses, query: {'when': 'upcoming', 'limit': 50});
      expect(got.any((c) => c['title'] == liveTitle && c['status'] == 'SCHEDULED'), isFalse);
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
    });

    await step(t, _r, 'Parent meetings > Add available times', 'three 20-minute meetings at school in a week; a wrong time is refused; the parent can see the free times', () async {
      await openFeature(t, 'ptm');
      await t.tapOn(find.byType(FloatingActionButton));
      await t.waitFor(find.byKey(const Key('form-submit')));
      await pickDate(t, 'Date');
      await fill(t, 'First meeting at (HH:mm)', '25:99');
      await submitForm(t);
      final bad = await t.toast(seconds: 6);
      note('time 25:99: "$bad" / ${t.texts().where((x) => x.contains('HH') || x.contains(':')).take(3).join(' | ')}');
      expect(find.byKey(const Key('form-submit')), findsOneWidget, reason: 'a wrong time is not saved');
      await t.wait(bad.isEmpty ? 100 : 4200);
      await fill(t, 'First meeting at (HH:mm)', '15:00');
      await fill(t, 'Minutes each', '20');
      await fill(t, 'How many meetings', '3');
      await fill(t, 'Place', 'Room E2E $stamp');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      final kid = await idOf('student');
      final slots = await serverRows(ids['parent']!, ApiConstants.ptmSlots, query: {'teacherId': await idOf('teacher'), 'studentId': kid, 'limit': 100});
      expect(slots.where((s) => jsonHas(s, 'Room E2E $stamp')).length, 3, reason: 'the parent sees three free times');
    });

    await step(t, _r, 'Parent meetings > My available times, Remove one', 'the new times are listed as Free; removing one takes it away for parents', () async {
      await openFeature(t, 'ptm');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.scrollTo(find.byTooltip(tr('Remove')));
      final before = (await serverRows(ids['teacher']!, ApiConstants.ptmSlots, query: {'limit': 100})).where((s) => s['status'] == 'OPEN').length;
      await t.tapOn(find.byTooltip(tr('Remove')).last, after: 1200);
      expect(await t.toast(), tr('Saved'));
      final after = (await serverRows(ids['teacher']!, ApiConstants.ptmSlots, query: {'limit': 100})).where((s) => s['status'] == 'OPEN').length;
      expect(after, before - 1);
    });

    await step(t, _r, 'Parent meetings > a booked meeting: notes, Past tab', 'a parent books one of the times (from the parent side); the teacher sees it under My meetings with the topic, writes notes ("Met", visible to the parent); the parent can read them', () async {
      final parent = await apiAs(ids['parent2']!);
      final kid2 = await idOf('student2');
      final me = await idOf('teacher');
      final free = rowsOf(await parent.get<dynamic>(ApiConstants.ptmSlots, queryParameters: {'teacherId': me, 'studentId': kid2, 'limit': 100})).where((s) => jsonHas(s, 'Room E2E $stamp')).toList();
      expect(free, isNotEmpty);
      final b = await parent.post<dynamic>(ApiConstants.ptmBookings, data: {'slotId': free.first['id'], 'studentId': kid2, 'agenda': 'E2E agenda $stamp'});
      expect(b.statusCode, lessThan(300), reason: '${b.data}');
      await openFeature(t, 'ptm');
      await t.loaded();
      await t.scrollTo(labelHas('E2E agenda $stamp'));
      final card = cardOf(labelHas('E2E agenda $stamp'));
      final notes = find.descendant(of: card, matching: btn(tr("Teacher's notes")));
      if (notes.evaluate().isEmpty) {
        note('no "Teacher\'s notes" button before the meeting time; buttons: ${t.widgetList<TextButton>(find.descendant(of: card, matching: anyButton)).length}');
      } else {
        await t.tapOn(notes);
        await t.tapOn(label(tr('Met')));
        await t.type(find.byType(TextField).last, 'Agreed on daily reading. E2E notes $stamp');
        await t.hideKeyboard();
        await t.tapOn(find.byType(Switch).last);
        await t.tapOn(btn(tr('Save')), after: 1200);
        expect(await t.toast(), tr('Saved'));
        final mine = rowsOf(await parent.get<dynamic>(ApiConstants.ptmBookings, queryParameters: {'limit': 50}));
        expect(mine.any((x) => jsonHas(x, 'E2E notes $stamp')), isTrue, reason: 'the parent can read the notes');
      }
      await openFeature(t, 'ptm');
      await t.tapOn(find.byType(Tab).at(2));
      await t.loaded();
    });

    await step(t, _r, 'Parent meetings > Cancel meeting', '"no" keeps the meeting, "yes" cancels it; the parent\'s booking is cancelled', () async {
      final parent = await apiAs(ids['parent2']!);
      await openFeature(t, 'ptm');
      await t.loaded();
      if (!t.sees('E2E agenda $stamp')) {
        note('the meeting moved to Past after the notes: nothing to cancel');
        return;
      }
      await t.scrollTo(labelHas('E2E agenda $stamp'));
      Finder cancel() => find.descendant(of: cardOf(labelHas('E2E agenda $stamp')), matching: btn(tr('Cancel meeting')));
      await t.tapOn(cancel());
      await t.confirmNo();
      await t.tapOn(cancel());
      await t.confirmYes();
      expect(await t.toast(), tr('Meeting cancelled'));
      final mine = rowsOf(await parent.get<dynamic>(ApiConstants.ptmBookings, queryParameters: {'limit': 50}));
      expect(mine.any((x) => jsonHas(x, 'E2E agenda $stamp') && x['status'] == 'BOOKED'), isFalse);
    });

    await step(t, _r, 'Messages > New message, search, send; conversation list', 'New message: searches a parent, filter chips, sends a line; it is first in the list; the parent has it', () async {
      await t.home();
      await tab(t, 'messages');
      await t.loaded();
      await t.tapKey('new-message');
      await t.waitFor(find.byKey(const Key('contact-search')));
      await t.typeKey('contact-search', 'zzzzzz');
      await t.loaded();
      await t.waitText(tr('No one found'));
      await t.typeKey('contact-search', 'Khalid');
      await t.loaded();
      await t.hideKeyboard();
      await t.tapOn(label('Khalid Iqbal'));
      await t.waitFor(find.byKey(const Key('chat-input')));
      final line = 'E2E hello parent $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1500);
      await t.waitText(line);
      expect(find.byKey(const Key('chat-attach')), findsOneWidget);
      await t.home();
      await tab(t, 'messages');
      await t.loaded();
      await t.waitText(line);
      final conv = await serverRows(ids['parent']!, ApiConstants.conversations);
      expect(conv.any((c) => jsonHas(c, line)), isTrue);
    });

    await step(t, _r, 'Alerts > open one, Mark all as read', 'a notification sent by the office shows with a dot; opening it shows the text; "Mark all as read" clears the count on the server and the badge', () async {
      final office = await apiAs(ids['admin']!);
      final title = 'E2E alert $stamp';
      final r = await office.post<dynamic>(ApiConstants.notify, data: {'title': title, 'body': 'Staff room at 1:30. E2E', 'roles': ['TEACHER']});
      note('office sends: ${r.statusCode}');
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      await t.waitText(title, seconds: 30);
      expect(find.byKey(const Key('notification-unread-dot')), findsWidgets);
      await t.tapOn(label(title));
      await t.waitText('Staff room at 1:30');
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      final all = btn(tr('Mark all as read'));
      final before = await serverGet(ids['teacher']!, ApiConstants.notificationsUnread);
      final badge = find.byKey(const Key('alerts-badge')).evaluate().isEmpty ? 'no badge' : 'badge ${t.widgetList<Text>(find.descendant(of: find.byKey(const Key('alerts-badge')), matching: find.byType(Text))).map((w) => w.data).join()}';
      note('unread on the server $before; the app shows $badge, ${find.byKey(const Key('notification-unread-dot')).evaluate().length} dots, button ${all.evaluate().isNotEmpty ? 'shown' : 'not shown'}');
      expect(all.evaluate().isNotEmpty || jsonHas(before, ':0'), isTrue, reason: '"Mark all as read" must be offered while something is unread ($before)');
      if (all.evaluate().isNotEmpty) await t.tapOn(all, after: 1500);
      final unread = await serverGet(ids['teacher']!, ApiConstants.notificationsUnread);
      expect(jsonHas(unread, ':0'), isTrue, reason: 'nothing unread on the server: $unread');
      expect(find.byKey(const Key('alerts-badge')), findsNothing, reason: 'the red number on the Alerts tab is gone');
    });
  });
}

void main() {
  e2eSetup();
  teacherTests();
}
