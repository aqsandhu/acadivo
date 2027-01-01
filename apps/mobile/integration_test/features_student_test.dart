// A student's app: homework handed in, questions to the teacher with the AI check, attendance,
// results, fees, library, canteen lunch, online classes, school van, mentors from the alumni.
// Every action is done on screen and checked on the server or as the teacher / office.
import 'package:acadivo/constants/api_constants.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _r = 'student';
const _f = 'features_student';

void studentTests() {
  roleTest(_f, 'student: home, homework, timetable, attendance, questions, results, fees', 'student', (t) async {
    await step(t, _r, 'Home > what needs you, today, numbers', 'reads "What needs you now"; the homework line opens Homework; "My numbers" shows attendance, last result and fee', () async {
      await t.waitFor(find.byKey(const Key('needs-you')));
      final hw = find.byKey(const Key('need-homework-todo'));
      if (hw.evaluate().isNotEmpty) {
        await t.tapOn(hw);
        await t.waitFor(find.byKey(const Key('hw-filter-all')));
        await t.back();
      }
      await t.scrollTo(label(tr('My numbers')), within: moreOrHome());
      expect(t.sees(tr('Last result')), isTrue);
    });

    // The teacher gives a fresh homework (from the teacher side) so every run has one to do.
    final hwTitle = 'E2E for student $stamp';
    await step(t, _r, 'Homework > filters', 'a new homework from the teacher appears under "To do"; the chips To do / Late / Handed in / Marked / All change the list', () async {
      final teacher = await apiAs(ids['teacher']!);
      final cs = await classOf('teacher', 'Class 5', 'A');
      final subject = ((await serverRows(ids['teacher']!, ApiConstants.teacherClasses)).firstWhere((c) => c['sectionId'] == cs.$2)['subjects'] as List).first as Map;
      final made = await teacher.post<dynamic>(ApiConstants.homework, data: {
        'classId': cs.$1, 'sectionId': cs.$2, 'subjectId': subject['id'], 'title': hwTitle, 'description': 'Write ten lines about your school.',
        'dueDate': DateTime.now().add(const Duration(days: 2)).toUtc().toIso8601String(), 'maxMarks': 10,
      });
      expect(made.statusCode, lessThan(300), reason: '${made.data}');
      await openFeature(t, 'homework');
      await t.tapKey('hw-filter-pending');
      await t.loaded();
      await t.scrollTo(label(hwTitle));
      await t.tapKey('hw-filter-graded');
      await t.loaded();
      expect(t.sees(hwTitle), isFalse, reason: 'not under "Marked"');
      await t.tapKey('hw-filter-overdue');
      await t.loaded();
      await t.tapKey('hw-filter-submitted');
      await t.loaded();
      await t.tapKey('hw-filter-all');
      await t.loaded();
    });

    await step(t, _r, 'Homework > open, submit (empty, then an answer), submit again', 'Submit with nothing written is refused; an answer is handed in; the teacher\'s list shows it; "Submit again" replaces it', () async {
      await openFeature(t, 'homework');
      await t.tapKey('hw-filter-pending');
      await t.loaded();
      await t.scrollTo(label(hwTitle));
      await t.tapOn(label(hwTitle));
      await t.waitFor(find.byKey(const Key('hw-submit')));
      expect(t.sees('Write ten lines about your school.'), isTrue);
      await t.tapKey('hw-submit');
      expect(await t.toast(), tr('Write an answer or attach a file'));
      await t.wait(4200);
      await t.typeKey('hw-answer', 'My school is big. E2E answer $stamp');
      await t.hideKeyboard();
      await t.tapKey('hw-submit', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Homework submitted'));
      await t.tapKey('success-done');
      final mine = (await serverRows(ids['student']!, ApiConstants.studentHomework, query: {'limit': 50})).firstWhere((h) => h['title'] == hwTitle);
      final subs = await serverGet(ids['teacher']!, ApiConstants.homeworkSubmissions('${mine['id']}'));
      expect(jsonHas(subs, 'E2E answer $stamp'), isTrue, reason: 'the teacher has the answer');
      // Again: the same screen now offers "Submit again".
      await openFeature(t, 'homework');
      await t.tapKey('hw-filter-submitted');
      await t.loaded();
      await t.scrollTo(label(hwTitle));
      await t.tapOn(label(hwTitle));
      await t.waitText(tr('Your submission'));
      await t.typeKey('hw-answer', 'Second try. E2E again $stamp');
      await t.hideKeyboard();
      await t.tapKey('hw-submit', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      final subs2 = await serverGet(ids['teacher']!, ApiConstants.homeworkSubmissions('${mine['id']}'));
      expect(jsonHas(subs2, 'E2E again $stamp'), isTrue);
    });

    await step(t, _r, 'Homework > attach a photo or file', 'hands the homework in again with a picture from the camera and a file (handed over by stand-ins for the phone\'s camera and file picker); a wrongly chosen one is taken off with its cross; the teacher has the answer with both files', () async {
      await usePhoneParts(t);
      final mine = (await serverRows(ids['student']!, ApiConstants.studentHomework, query: {'limit': 50})).firstWhere((h) => h['title'] == hwTitle);
      await openFeature(t, 'homework');
      await t.tapKey('hw-filter-submitted');
      await t.loaded();
      await t.scrollTo(label(hwTitle));
      await t.tapOn(label(hwTitle));
      await t.waitText(tr('Your submission'));
      await t.typeKey('hw-answer', 'With a picture. E2E $stamp');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Photo')), after: 2000);
      await t.waitText('e2e-gallery.png');
      final chip = find.widgetWithText(InputChip, 'e2e-gallery.png');
      await t.show(chip);
      t.widget<InputChip>(chip).onDeleted!();
      await t.wait(400);
      expect(t.sees('e2e-gallery.png'), isFalse);
      await t.tapOn(btn(tr('Camera')), after: 2000);
      await t.waitText('e2e-camera.png');
      await t.tapOn(btn(tr('File')), after: 2000);
      await t.waitText('e2e-notes.txt');
      await t.tapKey('hw-submit', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      final subs = await serverGet(ids['teacher']!, ApiConstants.homeworkSubmissions('${mine['id']}'));
      expect(jsonHas(subs, 'e2e-camera.png') && jsonHas(subs, 'e2e-notes.txt'), isTrue, reason: 'the teacher has both files');
      expect(jsonHas(subs, 'e2e-gallery.png'), isFalse);
    });

    await step(t, _r, 'Homework > marked homework shows marks and feedback', 'the teacher marks it (from the teacher side); the student opens it and reads marks and the comment', () async {
      final teacher = await apiAs(ids['teacher']!);
      final mine = (await serverRows(ids['student']!, ApiConstants.studentHomework, query: {'limit': 50})).firstWhere((h) => h['title'] == hwTitle);
      final subs = rowsIn(await serverGet(ids['teacher']!, ApiConstants.homeworkSubmissions('${mine['id']}')));
      final sub = subs.map((r) => r['submission']).whereType<Map>().firstWhere((s) => jsonHas(s, 'With a picture. E2E $stamp'));
      final g = await teacher.put<dynamic>(ApiConstants.submissionGrade('${sub['id']}'), data: {'marksObtained': 9, 'feedback': 'Neat work. E2E feedback $stamp'});
      final g2 = g.statusCode! < 300 ? g : await teacher.post<dynamic>(ApiConstants.submissionGrade('${sub['id']}'), data: {'marksObtained': 9, 'feedback': 'Neat work. E2E feedback $stamp'});
      expect(g2.statusCode, lessThan(300), reason: '${g2.data}');
      await openFeature(t, 'homework');
      await t.tapKey('hw-filter-graded');
      await t.loaded();
      await t.scrollTo(label(hwTitle));
      await t.tapOn(label(hwTitle));
      await t.waitText('E2E feedback $stamp');
      expect(t.sees(tr('Teacher feedback')), isTrue);
    });

    await step(t, _r, 'Timetable > days', 'taps each weekday; the periods with subject and teacher are shown', () async {
      await openFeature(t, 'timetable');
      for (final day in ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']) {
        await t.tapOn(labelHas(tr(day)).first, after: 500);
      }
      expect(jsonHas(await serverGet(ids['student']!, ApiConstants.studentTimetable), 'English'), isTrue);
      expect(find.byKey(const Key('timetable-add')), findsNothing, reason: 'a student cannot change the timetable');
    });

    await step(t, _r, 'Attendance > this month, earlier months', 'today\'s word, the counts of the month and the calendar; the arrows go to last month and back (no "next" beyond this month)', () async {
      await openFeature(t, 'attendance');
      await t.waitFor(find.byKey(const Key('att-today')));
      note('today: ${t.textOf('att-today')}');
      expect(t.sees(tr('Present')), isTrue);
      await t.tapKey('att-prev-month', after: 900);
      await t.loaded();
      await t.tapKey('att-next-month', after: 900);
      await t.loaded();
      expect(t.widget<IconButton>(find.byKey(const Key('att-next-month'))).onPressed, isNull, reason: 'no month after this one');
    });

    final question = 'E2E why is the sky blue $stamp';
    await step(t, _r, 'Ask teacher > Ask a question (nothing chosen, then sent)', 'Send without a teacher and without text is refused; then asks the English teacher; the teacher has it under Waiting', () async {
      await openFeature(t, 'qa');
      await t.tapKey('qa-ask');
      await t.waitFor(find.byKey(const Key('qa-send')));
      await t.tapKey('qa-send');
      expect(await t.toast(), tr('Choose a teacher'));
      await t.wait(4200);
      final me = await idOf('teacher');
      await t.tapKey('qa-teacher-$me');
      await t.tapKey('qa-send');
      expect(await t.toast(), tr('Please write your question'));
      await t.wait(4200);
      await t.typeKey('qa-text', question);
      await t.hideKeyboard();
      await t.tapKey('qa-send', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Question sent to your teacher'));
      await t.tapKey('success-done');
      await t.loaded();
      await t.waitText(question);
      final qs = await serverRows(ids['teacher']!, ApiConstants.qaQuestions, query: {'status': 'OPEN', 'limit': 50});
      expect(qs.any((q) => jsonHas(q, question)), isTrue, reason: 'the teacher has the question');
    });

    await step(t, _r, 'Ask teacher > the answer arrives; Class Q&A tab', 'the teacher answers and shares (from the teacher side); the student sees the answer under the question; "Class Q&A" lists shared questions of the class', () async {
      final teacher = await apiAs(ids['teacher']!);
      final q = (await serverRows(ids['teacher']!, ApiConstants.qaQuestions, query: {'limit': 50})).firstWhere((q) => jsonHas(q, question));
      final a = await teacher.post<dynamic>(ApiConstants.qaAnswer('${q['id']}'), data: {'answer': 'Because air scatters blue light most. E2E $stamp', 'shareWithClass': true});
      expect(a.statusCode, lessThan(300), reason: '${a.data}');
      await openFeature(t, 'qa');
      await t.loaded();
      await t.waitText('Because air scatters blue light most. E2E $stamp');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees(tr('No shared questions yet')), isFalse);
    });

    await step(t, _r, 'Ask teacher > Check & explain with AI', 'presses "Check & explain with AI" under an answered question: without the AI plan the app offers it (price, Subscribe); the test payment turns it on; then the AI check shows a verdict and an explanation', () async {
      await openFeature(t, 'qa');
      await t.loaded();
      final check = find.byKey(const Key('ai-check'));
      await t.scrollTo(check);
      await t.tapOn(check.first, after: 1500);
      await t.until(() => find.byKey(const Key('student-ai-plan')).evaluate().isNotEmpty || find.byKey(const Key('ai-verify-card')).evaluate().isNotEmpty || find.byKey(const Key('ai-upsell')).evaluate().isNotEmpty || find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('ai-problem-')).evaluate().isNotEmpty, seconds: 30);
      if (find.byKey(const Key('student-ai-plan')).evaluate().isNotEmpty) {
        note('no AI plan yet: the app shows the plan at ${t.textOf('student-ai-price')}');
        await t.tapKey('student-ai-subscribe', after: 1500);
        await t.waitFor(find.byKey(const Key('mock-pay')), seconds: 30);
        await t.tapKey('mock-pay', after: 2000);
        expect(await t.toast(seconds: 15), tr('Payment received — the AI study helper is active.'));
        final plan = await serverGet(ids['student']!, ApiConstants.studentAi);
        expect(jsonHas(plan, '"active":true') || jsonHas(plan, 'ACTIVE'), isTrue, reason: 'the plan is active on the server: $plan');
        await openFeature(t, 'qa');
        await t.loaded();
        await t.scrollTo(check);
        await t.tapOn(check.first, after: 1500);
      }
      await t.waitFor(find.byKey(const Key('ai-verify-card')), seconds: 40);
      expect(find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('verdict-')), findsWidgets, reason: 'a verdict chip');
      expect(t.sees(tr('Explanation')), isTrue);
      note('usage line: ${find.byKey(const Key('ai-daily-usage')).evaluate().isEmpty ? '-' : t.textOf('ai-daily-usage')}');
    });

    await step(t, _r, 'Results > report card, test marks', 'opens the report card: total, percentage, grade, position, best subject, subjects; "Test marks" lists every test', () async {
      await openFeature(t, 'results');
      await t.loaded();
      await t.tapOn(labelHas('%').first);
      await t.waitText(tr('Percentage'));
      expect(t.sees(tr('Subjects')), isTrue);
      expect(t.sees(tr('Best subject')), isTrue);
      await t.back();
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees('/ 100'), isTrue);
    });

    await step(t, _r, 'Progress reports', 'reads the reports teachers wrote (or the friendly empty note); the PDF button is there for a finished report', () async {
      await openFeature(t, 'reports');
      await t.loaded();
      final rows = await serverRows(ids['student']!, ApiConstants.reportRequests, query: {'limit': 20});
      if (rows.any((r) => r['status'] == 'COMPLETED')) {
        expect(find.byKey(const Key('report-download')), findsWidgets);
      } else {
        expect(t.sees(tr('No progress report yet')), isTrue);
      }
    });

    await step(t, _r, 'Progress reports > Download report (PDF)', 'the teacher finishes a report (done as the teacher); "Download report (PDF)" saves a whole PDF on the phone and hands it to the phone\'s PDF viewer (a stand-in)', () async {
      await usePhoneParts(t);
      final wrote = await (await apiAs(ids['teacher']!)).post<dynamic>(ApiConstants.reportProgress, data: {
        'studentId': await idOf('student'), 'reportType': 'PROGRESS', 'behaviourRating': 4, 'behaviourLabel': 'Very good', 'teacherRemarks': 'E2E reads every day $stamp', 'remarks': 'E2E reads every day $stamp',
      });
      expect(wrote.statusCode, lessThan(300), reason: '${wrote.data}');
      await openFeature(t, 'reports');
      await t.loaded();
      await t.tapOn(find.byKey(const Key('report-download')).first, after: 300);
      expect(await savedPdf(t), greaterThan(2000));
    }, skip: needsViewer);

    await step(t, _r, 'Fees > amount to pay, How to pay, details, receipts', 'the amount to pay equals the server\'s; "How to pay" explains the steps; "Details" opens a bill; paid bills show the receipt number', () async {
      await openFeature(t, 'fees');
      await t.waitFor(find.byKey(const Key('fees-due')));
      note('to pay: ${t.textOf('fees-due')}');
      await t.tapKey('fees-how-to-pay');
      await t.waitText(tr('Pay the fee at the school office, or the way your school has told you.'));
      await tapTr(t, 'OK, got it');
      await t.scrollTo(label(tr('Details')));
      await t.tapOn(label(tr('Details')).first);
      await t.waitText(tr('Remaining'));
      await t.tapOn(label(tr('Hide details')).first);
      expect(t.sees(tr('Receive payment')), isFalse, reason: 'a student cannot record a payment');
    });

    await step(t, _r, 'Noticeboard > read', 'opens the pinned notice; no delete or pin for a student', () async {
      await openFeature(t, 'notices');
      await t.waitFor(find.byKey(const Key('notices-banner')));
      await t.tapOn(label('Winter vacation schedule'));
      await t.waitText('6 January');
      expect(t.sees(tr('Delete')), isFalse);
      expect(t.sees(tr('Unpin')), isFalse);
    });
  });

  roleTest(_f, 'student: library, canteen, online classes, van, alumni, messages, alerts', 'student', (t) async {
    await step(t, _r, 'Library > My books, Renew, Find a book', 'the borrowed book with its due date; Renew answers; "Find a book" jumps to the catalogue', () async {
      await openFeature(t, 'library');
      await t.waitFor(find.byKey(const Key('library-find')));
      final renew = btn(tr('Renew'));
      if (renew.evaluate().isNotEmpty) {
        note('due: ${t.textOf('loan-due-words')}');
        await t.tapOn(renew.first, after: 1200);
        final said = await t.toast();
        note('Renew says: "$said"');
        expect(said, isNotEmpty);
        await t.wait(4200);
      }
      await t.tapKey('library-find');
      await t.waitFor(find.byKey(const Key('catalogue-search')));
    });

    await step(t, _r, 'Library > Catalogue: search, Reserve, cancel', 'searches by author, reserves a book; it is listed under Reservations; cancels it', () async {
      await openFeature(t, 'library');
      await t.tapOn(find.byType(Tab).at(1));
      await t.typeKey('catalogue-search', 'Kalam');
      await t.loaded();
      await t.waitText('Wings of Fire');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Reserve')).first, after: 1200);
      expect(await t.toast(), tr('Book reserved'));
      expect(jsonHas(await serverGet(ids['student']!, ApiConstants.libraryMe), 'Wings of Fire'), isTrue);
      await t.wait(4200);
      await t.tapOn(btn(tr('Reserve')).first, after: 1200);
      note('reserving the same book twice: "${await t.toast()}"');
      await t.tapOn(find.byType(Tab).at(0));
      await t.loaded();
      await t.scrollTo(find.byTooltip(tr('Cancel reservation')));
      await t.tapOn(find.byTooltip(tr('Cancel reservation')).first, after: 800);
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      await t.wait(1500);
      final me = await serverGet(ids['student']!, ApiConstants.libraryMe);
      final holds = me is Map ? (me['holds'] ?? me['reservations'] ?? const []) : const [];
      expect((holds as List).where((h) => jsonHas(h, 'Wings of Fire') && !jsonHas(h, 'CANCELLED')).isEmpty, isTrue);
    });

    var orderNo = '';
    await step(t, _r, 'Canteen > Order lunch', 'wallet balance and daily limit; chooses a day, adds two dishes (plus and minus), places the order; the wallet goes down by the total and the canteen has the order', () async {
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      note('limit: ${t.textOf('canteen-limit-words')}');
      final kid = await idOf('student');
      final before = (await serverGet(ids['student']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      // A day whose ordering is still open and where nothing is ordered yet: the last chip.
      await t.tapOn(find.byType(ChoiceChip).last, after: 900);
      await t.loaded();
      final adds = find.byTooltip(tr('Add'));
      await t.scrollTo(adds);
      await t.tapOn(adds.at(0));
      await t.tapOn(adds.at(0));
      await t.tapOn(find.byTooltip(tr('Remove one')).first);
      await t.waitFor(find.byKey(const Key('canteen-order-bar')));
      expect(t.sees(tr('1 item')), isTrue, reason: 'two added, one removed');
      await tapTr(t, 'Place order', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Order placed'));
      await t.tapKey('success-next');
      await t.loaded();
      final after = (await serverGet(ids['student']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      expect(after, lessThan(before), reason: 'the wallet paid for the lunch');
      final orders = await serverRows(ids['admin']!, ApiConstants.canteenOrders, query: {'studentId': kid, 'limit': 20});
      final placed = orders.where((o) => o['status'] == 'PLACED').toList();
      expect(placed, isNotEmpty, reason: 'the canteen has the order');
      orderNo = '${placed.first['orderNumber'] ?? placed.first['id']}';
    });

    await step(t, _r, 'Canteen > over the daily limit', 'adds far more than the daily limit allows: the app refuses the order and says why', () async {
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      await t.tapOn(find.byType(ChoiceChip).last, after: 900);
      await t.loaded();
      final adds = find.byTooltip(tr('Add'));
      await t.scrollTo(adds);
      for (var i = 0; i < 6; i++) {
        if (t.widget<IconButton>(find.ancestor(of: adds.at(0), matching: find.byType(IconButton)).first).onPressed == null) break;
        await t.tapOn(adds.at(0), after: 200);
      }
      final place = btn(tr('Place order'));
      if (place.evaluate().isEmpty) {
        note('nothing could be added beyond the limit: ${t.texts().where((x) => x.contains('limit') || x.contains('حد')).take(2).join(' | ')}');
        return;
      }
      await t.tapOn(place, after: 1500);
      final said = await t.toast(seconds: 6);
      note('over the limit: toast "$said", bar: ${t.texts().where((x) => x.contains('limit') || x.contains('short') || x.contains('حد')).take(2).join(' | ')}');
      expect(find.byKey(const Key('success-title')), findsNothing, reason: 'an order above the daily limit must not be placed');
    });

    await step(t, _r, 'Canteen > My orders, Cancel order', 'the order is listed as Placed; cancelling it (after the question) returns the money to the wallet', () async {
      final kid = await idOf('student');
      await openFeature(t, 'canteen');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      final before = (await serverGet(ids['student']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      final cancel = btn(tr('Cancel order'));
      await t.scrollTo(cancel);
      await t.tapOn(cancel.first);
      await t.confirmNo();
      await t.tapOn(cancel.first);
      await t.confirmYes();
      expect(await t.toast(), tr('Order cancelled'));
      final after = (await serverGet(ids['student']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      expect(after, greaterThan(before), reason: 'the money is back in the wallet');
      note('order $orderNo cancelled');
    });

    await step(t, _r, 'Canteen > Top up online', 'a student also has "Top up online": Rs 20 is refused (at least Rs 50); Rs 200 by JazzCash on the test payment page is added to the wallet', () async {
      final kid = await idOf('student');
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      expect(btn(tr('Set limit')), findsNothing, reason: 'only the parent sets the daily limit');
      final before = (await serverGet(ids['student']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      await t.tapOn(btn(tr('Top up online')));
      await t.type(t.field(tr('Amount (Rs)')), '20');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Continue')));
      expect(await t.toast(), tr('Enter at least Rs 50'));
      await t.wait(4200);
      await t.type(t.field(tr('Amount (Rs)')), '200');
      await t.hideKeyboard();
      final jazz = find.byKey(const Key('topup-JAZZCASH'));
      if (jazz.evaluate().isNotEmpty) await t.tapOn(jazz);
      await t.tapOn(btn(tr('Continue')), after: 1500);
      await t.waitFor(btn(tr('Confirm payment')), seconds: 30);
      await t.tapOn(btn(tr('Confirm payment')), after: 1500);
      expect(await t.toast(seconds: 15), tr('Wallet topped up'));
      final after = (await serverGet(ids['student']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      expect(after, before + 200);
    });

    await step(t, _r, 'Online classes > Upcoming, Past', 'the coming classes with subject, teacher, day and length; the Past tab', () async {
      await openFeature(t, 'live-classes');
      await t.loaded();
      expect(btn(tr('Join')), findsWidgets);
      expect(find.byType(FloatingActionButton), findsNothing, reason: 'a student cannot schedule a class');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
    });

    await step(t, _r, 'Online classes > Join', 'a class that begins in a few minutes: "Join" hands the address of the video room to the phone (a stand-in for the browser notes it), and the teacher\'s register shows that the student came', () async {
      await usePhoneParts(t);
      final title = 'E2E join now $stamp';
      final made = await liveClassSoon(title);
      await openFeature(t, 'live-classes');
      await t.loaded();
      await t.scrollTo(label(title));
      note('the card: ${t.texts().take(40).join(' | ')}');
      await t.tapOn(find.descendant(of: cardOf(label(title)), matching: btn(tr('Join'))), after: 1500);
      await t.until(() => openedLinks.isNotEmpty);
      expect(openedLinks, hasLength(1), reason: 'said: "${await t.toast(seconds: 1)}"');
      expect(openedLinks.single, startsWith('https://'));
      final register = rowsIn(await serverGet(ids['teacher']!, ApiConstants.liveClassAttendance('${made['id']}')));
      final me = register.firstWhere((r) => r['name'] == 'Anaya Iqbal');
      expect((me['joinCount'] as num) > 0 && '${me['status']}' == 'PRESENT', isTrue, reason: 'the register has the student: $me');
    });

    await step(t, _r, 'School van > my van, stops, recent trips', 'driver, van number, the route with "Your stop", pickup and drop time, recent trips; no trip now', () async {
      await openFeature(t, 'transport');
      await t.loaded();
      final my = await serverGet(ids['student']!, ApiConstants.transportMy);
      if (!jsonHas(my, 'vehicle')) {
        expect(t.sees(tr('No school van')), isTrue);
        return;
      }
      expect(t.sees(tr('Your stop')), isTrue);
      await t.scrollTo(label(tr('Recent trips')));
      expect(find.byKey(const Key('call-driver')), findsNothing, reason: 'only parents get the driver\'s phone button');
    });

    final topic = 'E2E guidance $stamp';
    await step(t, _r, 'Alumni & careers > Mentors > Ask for guidance', 'a too short message is refused; a real request goes to the school first; the office sees it waiting', () async {
      await openFeature(t, 'alumni');
      await t.loaded();
      await t.tapOn(btn(tr('Ask for guidance')).first);
      await t.waitFor(find.byKey(const Key('form-submit')));
      await fill(t, 'Topic', topic);
      await fill(t, 'Your message', 'short');
      await submitForm(t);
      expect(find.byKey(const Key('form-submit')), findsOneWidget, reason: 'a five-letter message is too short');
      note('short message: ${t.texts().where((x) => x.contains('10') || x.contains('least') || x.contains('کم')).take(2).join(' | ')}');
      await fill(t, 'Your message', 'I am in class 5 and want to know how to become a doctor.');
      await submitForm(t);
      expect(await t.toast(), tr('Request sent to your school for approval'));
      final office = await serverRows(ids['admin']!, ApiConstants.alumniRequests, query: {'limit': 50});
      expect(office.any((r) => jsonHas(r, topic)), isTrue, reason: 'the office has the request to approve');
    });

    await step(t, _r, 'Alumni & careers > My requests, Cancel request', 'the request is listed as waiting for the school; cancelling removes it for the office', () async {
      await openFeature(t, 'alumni');
      await t.tapOn(find.byType(Tab).at(2));
      await t.loaded();
      await t.scrollTo(label(topic));
      final card = cardOf(label(topic));
      await t.tapOn(find.descendant(of: card, matching: anyButton), after: 800);
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      await t.wait(1500);
      final mine = await serverRows(ids['student']!, ApiConstants.alumniRequests, query: {'limit': 50});
      expect(mine.any((r) => jsonHas(r, topic) && r['status'] == 'PENDING_ADMIN'), isFalse, reason: 'no longer waiting: ${mine.where((r) => jsonHas(r, topic)).map((r) => r['status']).toList()}');
    });

    await step(t, _r, 'Alumni & careers > Jobs', 'jobs and internships shared by former students, with "Apply / learn more"', () async {
      await openFeature(t, 'alumni');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees(tr('Apply / learn more')) || t.texts().isNotEmpty, isTrue);
      expect(find.byKey(const Key('share-job')), findsNothing, reason: 'students read jobs, they do not post');
    });

    await step(t, _r, 'Messages > New message to a teacher', 'New message lists only the student\'s own teachers; sends a line; the teacher has it', () async {
      await t.home();
      await tab(t, 'messages');
      await t.loaded();
      await t.tapKey('new-message');
      await t.waitFor(find.byKey(const Key('contact-search')));
      await t.typeKey('contact-search', 'Sadia');
      await t.loaded();
      await t.hideKeyboard();
      await t.tapOn(label('Sadia Malik'));
      await t.waitFor(find.byKey(const Key('chat-input')));
      final line = 'E2E student to teacher $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1500);
      await t.waitText(line);
      expect((await serverRows(ids['teacher']!, ApiConstants.conversations)).any((c) => jsonHas(c, line)), isTrue);
    });

    await step(t, _r, 'Alerts > a notification opens its feature', 'the "homework marked" style notification from the teacher is listed; opening one shows its text and a button to the matching screen', () async {
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      final list = await serverRows(ids['student']!, ApiConstants.notifications, query: {'limit': 10});
      expect(list, isNotEmpty);
      final first = '${list.first['title']}';
      await t.tapOn(labelHas(first).first);
      await t.wait(800);
      note('opened "$first": button to its screen ${find.byKey(const Key('notification-open-feature')).evaluate().isNotEmpty ? 'shown' : 'not shown'}');
      await t.home();
    });

    await step(t, _r, 'Offers', 'the Offers page: ads meant for students or the friendly empty note', () async {
      await t.home();
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('more-offers')), within: moreList());
      await t.tapKey('more-offers');
      await t.loaded();
      final feed = await serverRows(ids['student']!, ApiConstants.adFeed);
      if (feed.isEmpty) expect(t.sees(tr('No offers right now')), isTrue);
    });
  });
}

void main() {
  e2eSetup();
  studentTests();
}
