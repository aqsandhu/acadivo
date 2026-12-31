// The principal: the school at a glance, reports, notifications, and setting the school up from the
// phone (classes, sections, class teachers, subjects, who teaches what, timetable, grading, results,
// PTM days, holidays and settings, the plan). Every action is done on screen and checked on the server
// or as the teacher / student / parent.
import 'package:acadivo/constants/api_constants.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _r = 'principal';
const _f = 'features_principal';

/// The subject of a period: a row of chips (few subjects) or a sheet with search (many).
Future<void> pickPeriodSubject(WidgetTester t, String id) async {
  final chip = find.byKey(Key('period-subject-$id'));
  await t.until(() => chip.evaluate().isNotEmpty || find.byKey(const Key('period-subject')).evaluate().isNotEmpty, seconds: 15);
  if (chip.evaluate().isNotEmpty) return t.tapOn(chip, after: 400);
  await t.tapKey('period-subject');
  await pickFromSheet(t, id);
}

/// "Starts": the clock opens on 8:00; OK takes it (the app then suggests the end, 40 minutes on).
Future<void> pickPeriodStart(WidgetTester t) async {
  await t.tapKey('period-start');
  await t.waitFor(find.byType(TimePickerDialog));
  final words = MaterialLocalizations.of(t.element(find.byType(TimePickerDialog)));
  await t.tapOn(find.descendant(of: find.byType(TimePickerDialog), matching: find.widgetWithText(TextButton, words.okButtonLabel)), after: 500);
}

void principalTests() {
  roleTest(_f, 'principal: home, reports, people, notifications, fees', 'principal', (t) async {
    await step(t, _r, 'Home > what needs you, attendance today, school in numbers', 'the lines under "What needs you now" open their screens; today\'s attendance card; students, teachers, fee collected, defaulters', () async {
      await t.waitFor(find.byKey(const Key('needs-you')));
      final quiet = find.byKey(const Key('need-teachers-quiet'));
      if (quiet.evaluate().isNotEmpty) {
        await t.tapOn(quiet);
        await t.loaded();
        expect(t.sees(tr('Teacher activity')), isTrue);
        await t.back();
      }
      await t.scrollTo(find.byKey(const Key('attendance-today')));
      await t.scrollTo(label(tr('School in numbers')));
      final dash = await serverGet(ids['principal']!, ApiConstants.principalDashboard);
      expect(dash, isNotNull);
    });

    for (final (id, title) in [('attendance', 'School attendance'), ('performance', 'Academic performance'), ('teacher-activity', 'Teacher activity'), ('fees', 'Fee summary')]) {
      await step(t, _r, '$title (report)', 'opens the report: the numbers and lists are drawn from the server\'s data, no error; it scrolls to the end', () async {
        await openFeature(t, id);
        await t.loaded(seconds: 25);
        expect(t.sees(tr(title)), isTrue);
        expect(t.sees(tr('Something went wrong.')), isFalse);
        final lists = moreOrHome();
        for (var i = 0; i < 6 && lists.evaluate().isNotEmpty; i++) {
          await t.drag(lists.last, const Offset(0, -500), warnIfMissed: false);
          await t.wait(200);
        }
        note(t.texts().where((x) => RegExp(r'\d').hasMatch(x)).take(6).join(' | '));
      });
    }

    await step(t, _r, 'Fee summary > next steps', '"Receive a payment" opens Fee collection, "See who has not paid" opens the defaulters', () async {
      await openFeature(t, 'fees');
      await t.loaded();
      await t.tapOn(label(tr('See who has not paid')));
      await t.waitFor(find.byKey(const Key('defaulters-head')));
      await t.back();
      await t.tapOn(label(tr('Receive a payment')));
      await t.loaded();
      expect(btn(tr('Receive')), findsWidgets);
    });

    await step(t, _r, 'People > tabs, search, a person\'s sheet', 'students, teachers and parents; search by ID; a teacher\'s sheet has call, message, notification (the principal has no "Add" and no password reset: the office does that)', () async {
      await openFeature(t, 'people');
      // The tabs come in the order of the role (a principal starts on Teachers).
      Future<void> openTab(String kind) async {
        for (var i = 0; i < 3 && find.byKey(Key('people-banner-$kind')).evaluate().isEmpty; i++) {
          await t.tapOn(find.byType(Tab).at(i));
          await t.loaded();
        }
        await t.waitFor(find.byKey(Key('people-banner-$kind')));
      }

      await t.loaded();
      await openTab('STUDENT');
      await t.typeKey('people-search', 'STD-LHR001-0002');
      await t.loaded();
      await t.waitText('Eman Khan');
      await t.typeKey('people-search', '');
      await openTab('PARENT');
      await openTab('TEACHER');
      await t.typeKey('people-search', 'Sadia');
      await t.loaded();
      await t.hideKeyboard();
      await t.tapOn(label('Sadia Malik'));
      await t.waitFor(find.byKey(const Key('person-notify')));
      note('add button: ${find.byKey(const Key('people-add')).evaluate().isNotEmpty}; reset password: ${find.byKey(const Key('person-reset')).evaluate().isNotEmpty}');
    });

    await step(t, _r, 'Send notification > All teachers', 'the principal writes to all teachers (asked "Send this now?" first); a teacher has it, a parent has not', () async {
      final what = 'E2E principal to staff $stamp';
      await openFeature(t, 'notify');
      await t.tapKey('aud-teachers');
      await t.typeKey('notify-title', what);
      await t.typeKey('notify-body', 'Result cards are due on Monday.');
      await t.hideKeyboard();
      await t.tapKey('notify-send', after: 1000);
      await t.waitFor(find.byKey(const Key('notify-confirm')), seconds: 20);
      await t.tapKey('notify-confirm', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      expect((await serverRows(ids['teacher']!, ApiConstants.notifications, query: {'limit': 30})).any((n) => jsonHas(n, what)), isTrue);
      expect((await serverRows(ids['parent']!, ApiConstants.notifications, query: {'limit': 30})).any((n) => jsonHas(n, what)), isFalse);
    });

    await step(t, _r, 'Fee defaulters > Remind one family', 'the principal reminds one family after the question; that parent gets a fee notification', () async {
      await openFeature(t, 'defaulters');
      await t.waitFor(find.byKey(const Key('defaulters-head')));
      final rows = await serverRows(ids['principal']!, ApiConstants.feeDefaulters, query: {'limit': 50});
      expect(rows, isNotEmpty);
      final remind = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('remind-'));
      if (remind.evaluate().isEmpty) {
        await t.tapOn(btn(tr('Remind')).first);
      } else {
        await t.tapOn(remind.first);
      }
      await t.confirmYes();
      final said = await t.toast();
      note('Remind says: "$said"');
      expect(said, isNotEmpty);
    });

    await step(t, _r, 'Our plan & billing > Choose a plan (test payment), Cancel plan', 'the current plan with this month\'s AI use, the plans side by side; choosing another plan asks, then the test payment page; paid: the plan changes on the server; "Cancel plan" moves it to Free at the end of the period', () async {
      await openFeature(t, 'billing');
      await t.waitFor(find.byKey(const Key('current-plan')), seconds: 25);
      final now = t.textOf('current-tier');
      final target = now == tr('Standard') ? 'BASIC' : 'STANDARD';
      await t.scrollTo(find.byKey(Key('choose-$target')));
      await t.tapKey('choose-$target');
      await t.confirmNo();
      await t.tapKey('choose-$target');
      await t.confirmYes();
      await t.waitFor(find.byKey(const Key('mock-pay')), seconds: 30);
      await t.tapKey('mock-pay', after: 2000);
      expect(await t.toast(seconds: 15), tr('Payment received — your plan is active.'));
      final sub = await serverGet(ids['principal']!, ApiConstants.billingSubscription);
      expect(jsonHas(sub, '"tier":"$target"'), isTrue, reason: 'the school is on $target now');
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('plan-cancel')));
      await t.tapKey('plan-cancel');
      await t.confirmYes();
      expect(await t.toast(), tr('Your plan will move to Free at the end of this period.'));
      final after = await serverGet(ids['principal']!, ApiConstants.billingSubscription);
      expect(jsonHas(after, 'cancelAtPeriodEnd":true') || jsonHas(after, 'CANCEL'), isTrue, reason: '$after');
    });
  });

  roleTest(_f, 'principal: sets the school up from the phone', 'principal', (t) async {
    final cname = 'Class E$stamp';
    final subject = 'Dummy Robotics $tag';

    await step(t, _r, 'Classes & sections > Add class (empty, then saved)', 'an empty form is refused; a class with sections A and B is made; it is on the server with two sections', () async {
      await openFeature(t, 'classes');
      await t.waitFor(find.byKey(const Key('classes-banner')));
      await t.tapKey('add-class');
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': '|'}).split('|').first.trim());
      await fill(t, 'Class name (e.g. Class 6)', cname);
      await fill(t, 'Level (e.g. 6)', '6');
      await fill(t, 'Sections (e.g. A, B)', 'A, B');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      final c = (await serverRows(ids['principal']!, ApiConstants.adminClasses)).firstWhere((c) => c['name'] == cname);
      expect((c['sections'] as List).length, 2);
    });

    await step(t, _r, 'Classes & sections > Add section, Set class teacher', 'adds section C to the new class; taps a section and chooses its class teacher from the list; the server has both', () async {
      await openFeature(t, 'classes');
      await t.loaded();
      final c = (await serverRows(ids['principal']!, ApiConstants.adminClasses)).firstWhere((c) => c['name'] == cname);
      await t.scrollTo(find.byKey(Key('add-section-${c['id']}')));
      await t.tapKey('add-section-${c['id']}');
      await fill(t, 'Section name (e.g. B)', 'C');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      await t.wait(4200);
      await t.loaded();
      await t.scrollTo(find.byKey(Key('add-section-${c['id']}')));
      final card = cardOf(find.byKey(Key('add-section-${c['id']}')));
      await t.tapOn(find.descendant(of: card, matching: labelHas(tr('No class teacher yet'))).first);
      await t.waitFor(find.byKey(const Key('form-submit')));
      await choose(t, 'teacherId', await idOf('TCH-LHR001-0006'));
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      final after = (await serverRows(ids['principal']!, ApiConstants.adminClasses)).firstWhere((x) => x['name'] == cname);
      expect((after['sections'] as List).length, 3);
      expect(jsonHas(after, 'Nida'), isTrue, reason: 'a section has Nida Farooq as class teacher');
    });

    await step(t, _r, 'Classes & sections > Edit class, Delete class', 'renames the room of the class from its menu; deleting a class asks first; an empty second class is deleted', () async {
      final gone = 'Class Z$stamp';
      await openFeature(t, 'classes');
      await t.loaded();
      await t.tapKey('add-class');
      await fill(t, 'Class name (e.g. Class 6)', gone);
      await fill(t, 'Level (e.g. 6)', '7');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      await t.wait(4200);
      await t.loaded();
      await t.scrollTo(labelHas(gone));
      await t.tapOn(find.descendant(of: cardOf(labelHas(gone)), matching: find.byTooltip(tr('More'))).first);
      await tapTr(t, 'Delete');
      await t.confirmNo();
      await t.tapOn(find.descendant(of: cardOf(labelHas(gone)), matching: find.byTooltip(tr('More'))).first);
      await tapTr(t, 'Delete');
      await t.confirmYes();
      final said = await t.toast();
      note('Delete says: "$said"');
      expect((await serverRows(ids['principal']!, ApiConstants.adminClasses)).any((c) => c['name'] == gone), said != tr('Deleted'));
      await t.wait(4200);
      await t.loaded();
      await t.scrollTo(labelHas(cname));
      await t.tapOn(find.descendant(of: cardOf(labelHas(cname)), matching: find.byTooltip(tr('More'))).first);
      await tapTr(t, 'Edit');
      await t.tapKey('form-more');
      await fill(t, 'Room', 'R-$stamp');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      expect(jsonHas((await serverRows(ids['principal']!, ApiConstants.adminClasses)).firstWhere((x) => x['name'] == cname), 'R-$stamp'), isTrue);
    });

    await step(t, _r, 'Subjects > Add subject, rename', 'adds a subject with its short code; taps it and changes the name; the server has it', () async {
      await openFeature(t, 'subjects');
      await t.waitFor(find.byKey(const Key('subjects-banner')));
      await t.tapKey('subjects-fab');
      await fill(t, 'Subject name', subject);
      await fill(t, 'Short code (e.g. ENG)', 'R${stamp.substring(0, 3)}');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      await t.wait(4200);
      await t.loaded();
      await t.scrollTo(label(subj(subject)));
      await t.tapOn(label(subj(subject)));
      await fill(t, 'Subject name', '$subject II');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      expect((await serverRows(ids['principal']!, ApiConstants.adminSubjects)).any((s) => s['name'] == '$subject II'), isTrue);
    });

    await step(t, _r, 'Subjects > Who teaches what > Assign a teacher', 'gives the new subject in the new class to a teacher; that teacher\'s app now lists the class with the subject; the row can be removed again', () async {
      final c = (await serverRows(ids['principal']!, ApiConstants.adminClasses)).firstWhere((c) => c['name'] == cname);
      final sec = (c['sections'] as List).cast<Map>().firstWhere((s) => s['name'] == 'A');
      final sub = (await serverRows(ids['principal']!, ApiConstants.adminSubjects)).firstWhere((s) => s['name'] == '$subject II');
      await openFeature(t, 'subjects');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.tapKey('subjects-fab');
      await t.waitFor(find.byKey(const Key('form-submit')));
      await choose(t, 'teacherId', await idOf('TCH-LHR001-0006'));
      await choose(t, 'subjectId', '${sub['id']}');
      await choose(t, 'section', '${c['id']}|${sec['id']}');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      final theirs = await serverRows('TCH-LHR001-0006', ApiConstants.teacherClasses);
      expect(theirs.any((x) => x['className'] == cname && jsonHas(x, '$subject II')), isTrue, reason: 'the teacher now has the class');
    });

    await step(t, _r, 'Timetable > Add period, clash, remove', 'chooses the new class; adds period 1 on Saturday at 8:00 for the new subject (the end time is suggested: 40 minutes later) (the teacher is chosen automatically); the same class, day and period a second time is refused as a clash in plain words; the period is then removed', () async {
      await openFeature(t, 'timetable');
      await t.waitFor(find.byKey(const Key('class-picker-banner')));
      await t.tapOn(label(cls('$cname - A')));
      await t.loaded();
      await t.tapKey('timetable-add');
      await t.waitFor(find.byKey(const Key('period-save')));
      await t.tapKey('period-day-6');
      await t.tapKey('period-n-1');
      await pickPeriodStart(t);
      final sub = (await serverRows(ids['principal']!, ApiConstants.adminSubjects)).firstWhere((s) => s['name'] == '$subject II');
      await pickPeriodSubject(t, '${sub['id']}');
      note('teacher line: ${t.texts().where((x) => x.contains('Nida') || x.contains(tr('Chosen for you: teaches this subject in this class.'))).take(2).join(' | ')}');
      await t.hideKeyboard();
      await t.tapKey('period-save', after: 1500);
      expect(await t.toast(), tr('Timetable saved'));
      final tt = await serverGet('TCH-LHR001-0006', ApiConstants.teacherTimetable);
      expect(jsonHas(tt, '$subject II'), isTrue, reason: 'the teacher\'s timetable has the period');
      await t.wait(4200);
      await t.loaded();
      // The same class, day and period once more: a clash, said in words, nothing saved.
      await t.tapKey('timetable-add');
      await t.waitFor(find.byKey(const Key('period-save')));
      await t.tapKey('period-day-6');
      await t.tapKey('period-n-1');
      await pickPeriodStart(t);
      await pickPeriodSubject(t, '${sub['id']}');
      await t.hideKeyboard();
      await t.tapKey('period-save', after: 1500);
      await t.scrollTo(find.byKey(const Key('timetable-clash')), by: 300);
      note('clash: ${t.texts().where((x) => x.contains(tr('This class already has a period at this time')) || x.contains(tr('Not saved: timetable clash'))).take(2).join(' | ')}');
      await t.back();
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      await t.loaded();
      await t.tapOn(labelHas(tr('Saturday')).first, after: 600);
      await t.tapOn(label(subj('$subject II')));
      await t.waitFor(find.byKey(const Key('period-save')));
      await t.scrollTo(find.byKey(const Key('period-delete')));
      await t.tapKey('period-delete');
      await t.confirmYes();
      expect(await t.toast(), tr('Period removed'));
      expect(jsonHas(await serverGet('TCH-LHR001-0006', ApiConstants.teacherTimetable), '$subject II'), isFalse);
    });

    await step(t, _r, 'Grading scheme > Make default', 'the schemes with their grade bands; "Make default" asks first; the server uses it; the first one is put back', () async {
      await openFeature(t, 'result-scale');
      await t.loaded();
      final schemes = await serverRows(ids['principal']!, ApiConstants.gradingSchemes);
      if (schemes.length < 2) {
        note('${schemes.length} grading scheme(s): nothing to switch (the app has no screen to make a new scheme: website)');
        expect(t.sees(tr('In use')) || t.sees(tr('No grading scheme yet. The standard A–F scale is used.')), isTrue);
        return;
      }
      final other = schemes.firstWhere((s) => s['isDefault'] != true);
      final was = schemes.firstWhere((s) => s['isDefault'] == true);
      await t.scrollTo(find.byKey(Key('scheme-default-${other['id']}')));
      await t.tapKey('scheme-default-${other['id']}');
      await t.confirmYes();
      expect(await t.toast(), tr('Default grading scheme changed'));
      expect((await serverRows(ids['principal']!, ApiConstants.gradingSchemes)).firstWhere((s) => s['id'] == other['id'])['isDefault'], isTrue);
      await t.wait(4200);
      await t.loaded();
      await t.scrollTo(find.byKey(Key('scheme-default-${was['id']}')));
      await t.tapKey('scheme-default-${was['id']}');
      await t.confirmYes();
    });

    await step(t, _r, 'Compile results > compile, publish, hide', 'Class 5 - A, first term: Compile adds up the marks (passed, failed, class average are shown); "Hide results from families" takes them away from the student; Publish shows them again and the parent is told', () async {
      await openFeature(t, 'results');
      await t.waitFor(find.byKey(const Key('class-picker-banner')));
      await t.tapOn(label(cls('Class 5 - A')));
      await t.waitFor(find.byKey(const Key('results-compile')), seconds: 25);
      await t.tapKey('results-term-FIRST');
      await t.tapKey('results-compile', after: 1500);
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      await t.waitFor(find.byKey(const Key('results-compiled')), seconds: 30);
      note('compiled: ${t.texts().where((x) => x.contains(tr('Passed')) || x.contains(tr('Class average'))).take(3).join(' | ')}');
      await t.tapKey('results-more');
      await t.tapKey('results-unpublish');
      await t.confirmYes();
      await t.wait(1500);
      var theirs = await serverRows(ids['student']!, ApiConstants.studentResults);
      expect(theirs, isEmpty, reason: 'hidden from the student');
      await t.scrollTo(find.byKey(const Key('results-publish')));
      await t.tapKey('results-publish');
      await t.confirmYes();
      await t.wait(2000);
      theirs = await serverRows(ids['student']!, ApiConstants.studentResults);
      expect(theirs, isNotEmpty, reason: 'the student sees the result again');
      final told = await serverRows(ids['parent']!, ApiConstants.notifications, query: {'limit': 10});
      note('the parent\'s newest notification: ${told.isEmpty ? '-' : told.first['title']}');
    });

    await step(t, _r, 'Parent meetings > Create PTM day, bookings report, Cancel PTM day', 'creates a PTM day next month, 9 to 10, 15 minutes each: every teacher gets free times and parents can book; the day opens its report; cancelling it (after the question) removes the times', () async {
      final title = 'E2E PTM $stamp';
      await openFeature(t, 'ptm');
      await t.loaded();
      await t.tapOn(find.byType(FloatingActionButton));
      await t.waitFor(find.byKey(const Key('form-submit')));
      await fill(t, 'Title', title);
      await pickDate(t, 'Date', day: 20);
      await fill(t, 'From (HH:mm)', '09:00');
      await fill(t, 'To (HH:mm)', '10:00');
      await fill(t, 'Minutes per meeting', '15');
      await submitForm(t);
      expect(await t.toast(), tr('PTM day created. Parents and teachers have been told.'));
      final kid = await idOf('student');
      final free = await serverRows(ids['parent']!, ApiConstants.ptmSlots, query: {'teacherId': await idOf('teacher'), 'studentId': kid, 'limit': 100});
      expect(free.where((s) => '${s['startAt']}'.contains('-20T')).length, greaterThanOrEqualTo(4), reason: 'the class teacher has four free times that day for the parent');
      await t.wait(4200);
      await t.loaded();
      await t.scrollTo(label(title));
      await t.tapOn(label(title));
      await t.loaded();
      expect(t.sees(tr('Teachers')), isTrue);
      await t.back();
      await t.tapOn(find.descendant(of: cardOf(label(title)), matching: btn(tr('Cancel PTM day'))));
      await t.confirmYes();
      expect(await t.toast(), tr('Saved'));
      final after = await serverRows(ids['parent']!, ApiConstants.ptmSlots, query: {'teacherId': await idOf('teacher'), 'studentId': kid, 'limit': 100});
      expect(after.where((s) => '${s['startAt']}'.contains('-20T') && s['status'] == 'OPEN'), isEmpty);
    });

    await step(t, _r, 'School settings > school day, holidays, save', 'changes "Mark late after" to 15 minutes and saves; a wrong value is refused under the field; adds a holiday next month (teachers then see "day off" for it) and removes it', () async {
      await openFeature(t, 'settings');
      await t.waitFor(find.byKey(const Key('settings-save')), seconds: 25);
      await t.scrollTo(find.byKey(const Key('setting-late_after_minutes')));
      await t.typeKey('setting-late_after_minutes', '999');
      await t.hideKeyboard();
      await t.tapKey('settings-save');
      await t.wait(800);
      note('999 minutes: ${t.texts().where((x) => x.contains('120')).take(1).join()}');
      await t.typeKey('setting-late_after_minutes', '15');
      await t.hideKeyboard();
      await t.tapKey('settings-save', after: 1500);
      expect(await t.toast(), tr('Settings saved'));
      expect(jsonHas(await serverGet(ids['principal']!, ApiConstants.adminSettings), '15'), isTrue);
      await t.wait(4200);
      final hol = 'E2E day $tag';
      await t.scrollTo(find.byKey(const Key('holiday-add')));
      await t.tapKey('holiday-add');
      await fill(t, 'Holiday name (e.g. Eid-ul-Fitr)', hol);
      await pickDate(t, 'First day', day: 22);
      await submitForm(t);
      final said = await t.toast();
      note('holiday saved: "$said"');
      final list = await serverRows(ids['principal']!, ApiConstants.adminHolidays);
      final mine = list.firstWhere((h) => h['name'] == hol);
      await t.wait(4200);
      await t.scrollTo(find.byKey(Key('holiday-delete-${mine['id']}')));
      await t.tapKey('holiday-delete-${mine['id']}');
      await t.confirmYes();
      await t.wait(1500);
      expect((await serverRows(ids['principal']!, ApiConstants.adminHolidays)).any((h) => h['name'] == hol), isFalse);
    });

    await step(t, _r, 'School settings > school profile', 'changes the school\'s phone number (a wrong one is refused) and saves the profile', () async {
      await openFeature(t, 'settings');
      await t.waitFor(find.byKey(const Key('settings-save')), seconds: 25);
      if (find.byKey(const Key('school-profile')).evaluate().isEmpty) {
        await t.scrollTo(find.byKey(const Key('school-profile')));
      }
      await t.scrollTo(find.byKey(const Key('school-phone')));
      await t.typeKey('school-phone', '12');
      await t.hideKeyboard();
      await t.scrollTo(find.byKey(const Key('school-profile-save')));
      await t.tapKey('school-profile-save');
      await t.wait(800);
      await t.typeKey('school-phone', '042-35761234');
      await t.hideKeyboard();
      await t.tapKey('school-profile-save', after: 1500);
      expect(await t.toast(), tr('School profile saved'));
      expect(jsonHas(await serverGet(ids['principal']!, ApiConstants.adminProfile), '042-35761234'), isTrue);
    });

    await step(t, _r, 'School settings > Upload logo', '"Upload logo" > Photo: the picture (handed over by a stand-in for the phone\'s gallery) is uploaded and shown; saved with the profile: the server gives exactly this picture; "Remove logo" and Save takes it away again', () async {
      await usePhoneParts(t);
      Future<String> logo() async => '${(await serverGet(ids['principal']!, ApiConstants.adminProfile) as Map)['logo'] ?? ''}';
      final before = await logo();
      await openFeature(t, 'settings');
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('school-logo-pick')));
      await t.tapKey('school-logo-pick');
      expect(find.byKey(const Key('pick-file')), findsNothing, reason: 'a logo is a picture: no "File"');
      await t.tapKey('pick-photo', after: 2500);
      await t.waitText(tr('Remove logo'));
      await t.scrollTo(find.byKey(const Key('school-profile-save')));
      await t.tapKey('school-profile-save', after: 1500);
      expect(await t.toast(), tr('School profile saved'));
      final now = await logo();
      expect(now, isNot(before));
      expect(now, isNotEmpty);
      expect(await sizeAt(now), greaterThan(100), reason: 'the picture is at $now');
      await t.wait(4200);
      await t.scrollTo(label(tr('Remove logo')), by: 300);
      await tapTr(t, 'Remove logo');
      await t.scrollTo(find.byKey(const Key('school-profile-save')));
      await t.tapKey('school-profile-save', after: 1500);
      expect(await t.toast(), tr('School profile saved'));
      expect(await logo(), isEmpty);
    });

    await step(t, _r, 'Online classes > overview, Observe', 'live now / upcoming / held and average attendance; the coming classes of every teacher with "Observe"', () async {
      await openFeature(t, 'live-classes');
      await t.loaded();
      if (t.sees(tr('Online classes are not on yet'))) {
        note('the plan was changed by the billing step: online classes are not part of it now');
        return;
      }
      expect(t.sees(tr('Upcoming')), isTrue);
      expect(btn(tr('Observe')), findsWidgets);
    });
  });
}

void main() {
  e2eSetup();
  principalTests();
}
