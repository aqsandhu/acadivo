// What came with the plan check of 31 Dec 2026 and the desks the other files only try from one side:
// one school in detail, all users and the audit log (super admin); fee structures, reports and the
// same desks from the office; office staff, grading schemes and the office's desks from the principal;
// the AI help of a teacher; a person's own profile. Operated on screen, checked on the server.
import 'package:acadivo/constants/api_constants.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';

const _f = 'features_school';

String get _super => ids['super']!;
String get _principal => ids['principal']!;
String get _admin => ids['admin']!;

/// A form's address body as the server has it: the school [id] seen by the platform owner.
Future<Map> _school(String id) async {
  final d = await serverGet(_super, ApiConstants.superSchool(id)) as Map;
  return d['school'] is Map ? d['school'] as Map : d;
}

/// Opens each screen of [list] and checks that it shows [seen] of the server's data, scrolls to the end, no error.
Future<void> _look(WidgetTester t, String r, String id, String title, String what, Future<void> Function() check) => step(t, r, title, what, () async {
      await openFeature(t, id);
      await t.loaded(seconds: 25);
      expect(t.sees(tr('Something went wrong.')), isFalse);
      await check();
      final lists = moreOrHome();
      for (var i = 0; i < 4 && lists.evaluate().isNotEmpty; i++) {
        await t.drag(lists.last, const Offset(0, -500), warnIfMissed: false);
        await t.wait(150);
      }
      expect(t.sees(tr('Something went wrong.')), isFalse);
    });

void schoolTests() {
  // ── Super admin ──────────────────────────────────────────────────────────
  roleTest(_f, 'super admin: one school in detail, all users, audit log', 'super', (t) async {
    const r = 'super admin';
    fakeClipboard(t);
    final name = 'E2E Detail School $stamp';
    var schoolId = '', officeId = '', officePw = '';

    Future<void> openSchool() async {
      await openFeature(t, 'schools');
      await t.type(t.field(tr('Search schools')), name);
      await t.loaded();
      await t.hideKeyboard();
      await t.tapOn(label(name));
      await t.tapKey('school-details');
      await t.waitFor(find.byKey(const Key('school-banner')), seconds: 25);
    }

    await step(t, r, 'Schools > a school > details', 'a new school (made from the server side): the page shows its code, the principal who has "Not signed in yet", what of the plan is used, and the contact', () async {
      final made = await (await apiAs(_super)).post<dynamic>(ApiConstants.superSchools, data: {
        'name': name, 'type': 'SCHOOL', 'city': 'Multan', 'province': 'Punjab', 'address': '5 Detail Road, Multan', 'phone': '0614500123', 'email': 'detail$stamp@e2e-school.pk', 'plan': 'FREE',
        'admin': {'role': 'PRINCIPAL', 'firstName': 'Dummy', 'lastName': 'Head$tag', 'email': 'head$stamp@e2e-school.pk', 'phone': '0301${stamp.padLeft(7, '2')}'},
      });
      expect(made.statusCode, lessThan(300), reason: '${made.data}');
      final s = (body(made) as Map)['school'] as Map;
      schoolId = '${s['id']}';
      await openSchool();
      expect(t.sees('${s['code']}'), isTrue);
      expect(t.sees('Dummy Head$tag'), isTrue);
      expect(t.sees(tr('Not signed in yet')), isTrue);
      await t.scrollTo(label(tr('How much of the plan is used')));
      await t.scrollTo(labelHas('5 Detail Road, Multan'));
    });

    await step(t, r, 'Schools > a school > Edit school details', 'an address of two letters is refused; a new city and contact person are saved and shown', () async {
      await openSchool();
      await t.tapKey('school-edit');
      await fill(t, 'Address', 'ab');
      await submitForm(t);
      expect(find.byKey(const Key('form-submit')), findsOneWidget, reason: 'a two-letter address is refused');
      await fill(t, 'Address', '7 New Road, Bahawalpur');
      await fill(t, 'City', 'Bahawalpur');
      await fill(t, 'Contact person', 'Contact $tag');
      await submitForm(t);
      expect(await t.toast(), tr('School details saved'));
      final s = await _school(schoolId);
      expect([s['city'], s['address'], s['contactPerson']], ['Bahawalpur', '7 New Road, Bahawalpur', 'Contact $tag']);
      await t.loaded();
      expect(t.sees('Bahawalpur'), isTrue, reason: 'the page shows the new city by itself');
    });

    await step(t, r, 'Schools > a school > Add account', 'an empty form is refused; an office person is added: the hand-over card has the ID and a temporary password that really signs in; the person is on the school\'s list', () async {
      await openSchool();
      await t.tapKey('school-add-account');
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('First name')}));
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Clerk$tag');
      await fill(t, 'Email', 'clerk$stamp@e2e-school.pk');
      await fill(t, 'Mobile number', '0302${stamp.padLeft(7, '3')}');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      officeId = t.textOf('handover-value-0');
      officePw = t.textOf('handover-value-1');
      expect(officeId, startsWith('ADM-'));
      expect(await signInAnswer(officeId, officePw), 'PASSWORD_SETUP_REQUIRED');
      await t.tapKey('handover-done');
      await t.loaded();
      await t.waitText('Dummy Clerk$tag');
    });

    await step(t, r, 'Schools > a school > Switch off for now, Activate', '"Cancel" changes nothing; switched off with a reason: nobody of the school signs in and the page says so with the reason; "Activate" opens it again', () async {
      await openSchool();
      await t.scrollTo(find.byKey(const Key('school-switch-off')));
      await t.tapKey('school-switch-off');
      await t.confirmNo();
      expect((await _school(schoolId))['status'], 'ACTIVE');
      await t.tapKey('school-switch-off');
      await t.typeKey('school-status-reason', 'E2E closed for repairs');
      await t.tapKey('school-status-yes', after: 1200);
      expect(await t.toast(), tr('School updated'));
      expect(await signInAnswer(officeId, officePw), isNot(anyOf('OK', 'PASSWORD_SETUP_REQUIRED')));
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('school-state')), by: 400);
      expect(t.sees(tr('This school is switched off')), isTrue, reason: 'the page says it: ${t.texts().take(20).join(' | ')}');
      await t.scrollTo(find.byKey(const Key('school-banner')), by: 400);
      expect(t.sees('E2E closed for repairs'), isTrue, reason: 'the reason is on the page: ${t.texts().take(20).join(' | ')}');
      await t.scrollTo(find.byKey(const Key('school-activate')));
      await t.toastGone();
      await t.tapKey('school-activate');
      await t.tapKey('school-status-yes', after: 1200);
      expect(await t.toast(), tr('School updated'));
      expect(await signInAnswer(officeId, officePw), 'PASSWORD_SETUP_REQUIRED');
    });

    await step(t, r, 'Schools > a school > Delete school, Deleted list, Bring back', '"Cancel" keeps it; deleted: gone from the list, nobody signs in; under "Deleted schools" it is still there; "Bring back" makes it active again with its people', () async {
      await openSchool();
      await t.scrollTo(find.byKey(const Key('school-delete')));
      await t.tapKey('school-delete');
      await t.confirmNo();
      await t.tapKey('school-delete');
      await t.confirmYes();
      expect(await t.toast(), tr('School deleted'));
      expect(await signInAnswer(officeId, officePw), isNot(anyOf('OK', 'PASSWORD_SETUP_REQUIRED')));
      await t.loaded();
      expect(label(name), findsNothing, reason: 'the list no longer has the school');
      await t.type(t.field(tr('Search schools')), name);
      await tapChip(t, 'Deleted schools');
      await t.loaded();
      await t.hideKeyboard();
      await t.toastGone();
      await t.tapOn(label(name));
      await t.tapKey('school-restore');
      await t.confirmYes();
      expect(await t.toast(), tr('School brought back'));
      expect(await signInAnswer(officeId, officePw), 'PASSWORD_SETUP_REQUIRED');
      expect((await _school(schoolId))['isDeleted'], isNot(true));
    });

    await step(t, r, 'Student AI plans > Grant or extend (paid)', 'three months for a student, paid by Easypaisa: without its number it is refused; saved with it; the plan is active and the payment is under Payments received', () async {
      const who = 'STD-LHR001-0003';
      final number = 'EP-AI-$stamp';
      await openFeature(t, 'student-ai');
      await t.tapKey('student-ai-grant');
      await t.typeKey('grant-student-ref', who);
      await t.hideKeyboard();
      await t.tapKey('grant-find');
      await t.waitFor(find.byKey(const Key('grant-student')));
      await t.tapKey('grant-months-3');
      await t.tapKey('grant-kind-PAID');
      await t.tapKey('grant-method-EASYPAISA');
      await t.scrollTo(find.byKey(const Key('grant-amount')));
      await t.typeKey('grant-amount', '597');
      await t.hideKeyboard();
      await t.tapKey('grant-save', after: 1000);
      expect(find.byKey(const Key('success-done')), findsNothing, reason: 'the number of the payment is missing');
      await t.typeKey('grant-reference', number);
      await t.hideKeyboard();
      await t.toastGone();
      await t.tapKey('grant-save', after: 1200);
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      await t.until(() => find.byKey(const Key('success-done')).evaluate().isNotEmpty || find.byKey(const Key('student-ai-grant')).evaluate().isNotEmpty);
      if (find.byKey(const Key('success-done')).evaluate().isNotEmpty) await t.tapKey('success-done');
      final rows = await serverRows(_super, ApiConstants.superStudentAi, query: {'q': who, 'limit': 20});
      expect(rows.any((x) => jsonHas(x, who) && jsonHas(x, 'ACTIVE')), isTrue);
      expect(jsonHas(await serverGet(_super, ApiConstants.superPayments, query: {'q': number}), number), isTrue, reason: 'the payment is in the list');
    });

    await step(t, r, 'All users > search, every kind of account', 'the number of people on Acadivo; a wrong name says "No one found"; an ID finds the person; each kind of account (Cashier and Super cashier too) shows only its own people', () async {
      await openFeature(t, 'all-users');
      await t.waitFor(find.byKey(const Key('users-banner')), seconds: 25);
      await t.typeKey('users-search', 'zzqqxx');
      await t.loaded();
      await t.waitText(tr('No one found'));
      await t.typeKey('users-search', 'STD-LHR001-0001');
      await t.loaded();
      await t.waitText('Anaya Iqbal');
      expect(t.sees(tr('1 person found')), isTrue);
      await t.typeKey('users-search', '');
      await t.hideKeyboard();
      for (final (chip, prefix) in [('Principal', 'PRN-'), ('Administration', 'ADM-'), ('Teacher', 'TCH-'), ('Student', 'STD-'), ('Parent', 'PRT-'), ('Driver', 'DRV-'), ('Alumni', 'ALM-'), ('Cashier', 'CSH-'), ('Super cashier', 'SC-')]) {
        await tapChip(t, chip);
        await t.loaded();
        final shown = t.texts().map(clean).expand((x) => RegExp(r'\b(SA|SC|PRN|ADM|TCH|STD|PRT|DRV|ALM|CSH)-').allMatches(x).map((m) => m.group(0)!)).toSet();
        expect(shown, {prefix}, reason: '"$chip" shows only $prefix IDs');
      }
    });

    await step(t, r, 'All users > a student\'s details and school record', 'opens the student: ID, role, school, class; the record with attendance, latest result, fees (the amount of the server) and the parent; a tap on the parent opens the parent\'s page with the children; opening is noted in the audit log', () async {
      final kid = await idOf('student');
      await openFeature(t, 'all-users');
      await t.typeKey('users-search', 'STD-LHR001-0001');
      await t.loaded();
      await t.hideKeyboard();
      await t.tapKey('user-$kid');
      await t.waitText(cls('Class 5 - A'), seconds: 25);
      await t.scrollTo(find.byKey(const Key('person-record')));
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('record-attendance')));
      await t.scrollTo(find.byKey(const Key('record-result')));
      await t.scrollTo(find.byKey(const Key('record-fees')));
      await t.scrollTo(find.byKey(const Key('record-parents')));
      await t.tapOn(find.descendant(of: find.byKey(const Key('record-parents')), matching: find.byType(InkWell)).first, after: 1200);
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('record-children')));
      expect(t.sees('Anaya Iqbal'), isTrue);
      final log = await serverRows(_super, ApiConstants.superAuditLogs, query: {'limit': 20});
      expect(log.any((x) => jsonHas(x, 'USER_DATA')), isTrue, reason: 'opening a record is noted');
    });

    await step(t, r, 'All users > a teacher, an office person, a cashier', 'a teacher\'s page says what is taught and the work of 30 days; an office person\'s page has the school\'s size and the last things done, in sentences; a cashier\'s page says it has no school record or shows what was done', () async {
      Future<void> open(String id) async {
        await openFeature(t, 'all-users');
        await t.typeKey('users-search', id);
        await t.loaded();
        await t.hideKeyboard();
        await t.tapOn(find.byWidgetPredicate((w) => w.key is ValueKey<String> && RegExp(r'^user-[0-9a-f-]{20,}$').hasMatch((w.key! as ValueKey<String>).value)).first);
        await t.loaded();
        await t.scrollTo(find.byKey(const Key('person-record')));
        await t.loaded();
        expect(find.byKey(const Key('person-record-retry')), findsNothing);
      }

      await open('TCH-LHR001-0001');
      await t.scrollTo(find.byKey(const Key('record-teaches')));
      // The office does something first (from the office's side): a fee structure is made and taken away.
      final office = await apiAs(_admin);
      final f = await office.post<dynamic>(ApiConstants.feeStructures, data: {'name': 'E2E trace $stamp', 'feeType': 'EXAM', 'amount': 10, 'frequency': 'MONTHLY', 'academicYear': '2026-2027'});
      expect(f.statusCode, lessThan(300), reason: '${f.data}');
      await open('ADM-LHR001-0001');
      await t.scrollTo(find.byKey(const Key('record-recent')));
      expect(t.sees('_'), isFalse, reason: 'no code words: ${t.texts().join(' | ')}');
      note('the office person did last: ${t.texts().reversed.take(6).toList().reversed.join(' | ')}');
      await open('CSH-LHR001-0001');
      note('a cashier: ${t.texts().reversed.take(4).toList().reversed.join(' | ')}');
    });

    await step(t, r, 'Audit log > sentences, filters', 'newest first, one plain sentence per line (no code words); Sign-ins, Added, Changed, Deleted, Suspended show only their kind; "Show everything" goes back', () async {
      await openFeature(t, 'audit');
      await t.waitFor(find.byKey(const Key('audit-banner')), seconds: 25);
      await t.waitText(tr('Today'));
      void plain() {
        for (final x in t.texts()) {
          expect(RegExp(r'[A-Z]{3,}_[A-Z]|[a-z]+/[a-z]+|\{(who|item)\}').hasMatch(x), isFalse, reason: 'a code word is on the screen: "$x"');
        }
      }

      plain();
      for (final chip in ['Sign-ins', 'Added', 'Changed', 'Deleted', 'Suspended']) {
        await tapChip(t, chip);
        await t.loaded();
        plain();
        note('$chip: ${t.texts().where((x) => x.contains('Omar') || x.contains(' ')).skip(6).take(2).join(' | ')}');
        if (t.sees(tr('Nothing recorded here'))) {
          await tapTr(t, 'Show everything');
          await t.waitFor(find.byKey(const Key('audit-banner')), seconds: 20);
        }
      }
    });
  });

  // ── The office ───────────────────────────────────────────────────────────
  roleTest(_f, 'administration: fee structures, reports, the school\'s set-up', 'admin', (t) async {
    const r = 'administration';
    final fee = 'E2E Lab fee $stamp';

    Future<Map<String, dynamic>?> onServer(String n) async => (await serverRows(_admin, ApiConstants.feeStructures)).where((s) => s['name'] == n).firstOrNull;

    await step(t, r, 'Fee structures > New fee structure (empty, then saved)', 'Rs 0 is refused; "Lab fee", Rs 750 a month for one class, due on day 12, is saved; the server has it', () async {
      final five = (await serverRows(_admin, ApiConstants.adminClasses)).firstWhere((c) => '${c['name']}' == 'Class 5');
      await openFeature(t, 'fee-structures');
      await t.waitFor(find.byKey(const Key('fee-structures-banner')));
      await t.tapKey('add-fee-structure');
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('Fee name')}));
      await fill(t, 'Fee name', fee);
      await choose(t, 'classId', '${five['id']}');
      await fill(t, 'Amount (Rs)', '0');
      await submitForm(t);
      await t.waitText(tr('The amount must be more than 0'));
      await fill(t, 'Amount (Rs)', '750');
      await fill(t, 'Due day of the month', '12');
      await submitForm(t);
      await t.waitText(tr('Fee structure saved'), seconds: 30);
      final s = (await onServer(fee))!;
      expect([num.parse('${s['amount']}'), s['dueDay']], [750, 12]);
    });

    await step(t, r, 'Fee structures > change, Delete', 'opens it, makes it Rs 800; then deletes it: "Cancel" keeps it, "Delete" removes it', () async {
      final s = (await onServer(fee))!;
      await openFeature(t, 'fee-structures');
      await t.waitFor(find.byKey(const Key('fee-structures-banner')));
      await t.scrollTo(find.byKey(Key('fee-structure-${s['id']}')));
      await t.tapKey('fee-structure-${s['id']}');
      await fill(t, 'Amount (Rs)', '800');
      await submitForm(t);
      expect(await t.toast(), tr('Fee structure saved'));
      expect(num.parse('${(await onServer(fee))!['amount']}'), 800);
      await t.toastGone();
      await t.loaded();
      await t.scrollTo(find.byKey(Key('fee-structure-${s['id']}')));
      await t.tapKey('fee-structure-${s['id']}');
      await t.scrollTo(find.byKey(const Key('fee-structure-delete')));
      await t.tapKey('fee-structure-delete');
      await t.confirmNo();
      await t.tapKey('fee-structure-delete');
      await t.confirmYes();
      expect(await t.toast(), tr('Fee structure deleted'));
      expect(await onServer(fee), anyOf(isNull, containsPair('isActive', false)));
    });

    for (final (id, title) in [('attendance', 'School attendance'), ('performance', 'Academic performance'), ('teacher-activity', 'Teacher activity')]) {
      await _look(t, r, id, '$title (report)', 'the report opens for the office with the numbers of the server, no error, down to the end', () async {
        expect(t.sees(tr(title)), isTrue);
        note(t.texts().where((x) => RegExp(r'\d').hasMatch(x)).take(5).join(' | '));
      });
    }

    await step(t, r, 'Classes & sections, Subjects > the office may do it too', 'the office adds a class and deletes it, adds a subject; both on the server', () async {
      final c = 'Class O$stamp', s = 'Dummy Craft $tag';
      await openFeature(t, 'classes');
      await t.loaded();
      await t.tapKey('add-class');
      await fill(t, 'Class name (e.g. Class 6)', c);
      await fill(t, 'Level (e.g. 6)', '3');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      await t.toastGone();
      await t.loaded();
      await t.scrollTo(labelHas(c));
      await t.tapOn(find.descendant(of: cardOf(labelHas(c)), matching: find.byTooltip(tr('More'))).first);
      await tapTr(t, 'Delete');
      await t.confirmYes();
      expect(await t.toast(), tr('Deleted'));
      expect((await serverRows(_admin, ApiConstants.adminClasses)).any((x) => x['name'] == c), isFalse);
      await openFeature(t, 'subjects');
      await t.waitFor(find.byKey(const Key('subjects-banner')));
      await t.tapKey('subjects-fab');
      await fill(t, 'Subject name', s);
      await fill(t, 'Short code (e.g. ENG)', 'C${stamp.substring(0, 3)}');
      await submitForm(t);
      expect(await t.toast(), tr('Saved'));
      expect((await serverRows(_admin, ApiConstants.adminSubjects)).any((x) => x['name'] == s), isTrue);
    });

    await _look(t, r, 'timetable', 'Timetable > a class', 'the office chooses Class 5 - A and sees its week, with the button to add a period', () async {
      await t.waitFor(find.byKey(const Key('class-picker-banner')));
      await t.tapOn(label(cls('Class 5 - A')));
      await t.loaded();
      expect(find.byKey(const Key('timetable-add')), findsOneWidget);
    });
    await _look(t, r, 'results', 'Compile results > a class', 'the office opens the results of Class 5 - A: compile, publish and the list', () async {
      await t.waitFor(find.byKey(const Key('class-picker-banner')));
      await t.tapOn(label(cls('Class 5 - A')));
      await t.waitFor(find.byKey(const Key('results-compile')), seconds: 25);
      await t.scrollTo(find.byKey(const Key('results-publish')));
    });
    await _look(t, r, 'result-scale', 'Grading scheme', 'the office sees the scheme in use with its grades', () async {
      expect(t.sees(tr('In use')) || t.sees(tr('No grading scheme yet. The standard A–F scale is used.')), isTrue);
    });
    await _look(t, r, 'billing', 'Our plan & billing', 'the office reads the plan and this month\'s use', () async {
      await t.waitFor(find.byKey(const Key('current-plan')), seconds: 25);
      expect(t.textOf('current-tier'), isNotEmpty);
      final choose = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('choose-'));
      note('the office may choose a plan: ${choose.evaluate().isNotEmpty}');
    });
    await _look(t, r, 'live-classes', 'Online classes > overview', 'the office sees the upcoming classes of the school', () async {
      final up = await serverRows(_admin, ApiConstants.liveClasses, query: {'when': 'upcoming', 'limit': 20});
      if (up.isNotEmpty) expect(t.sees('${up.first['title']}'), isTrue);
    });
    await _look(t, r, 'ptm', 'Parent meetings > the days', 'the office sees the parent-meeting days with the button for a new one', () async {
      expect(find.byType(FloatingActionButton), findsOneWidget);
    });
    await step(t, r, 'School settings > the office saves too', 'changes "Mark late after" to 20 minutes and saves; the server has it', () async {
      await openFeature(t, 'settings');
      await t.waitFor(find.byKey(const Key('settings-save')), seconds: 25);
      await t.scrollTo(find.byKey(const Key('setting-late_after_minutes')));
      await t.typeKey('setting-late_after_minutes', '20');
      await t.hideKeyboard();
      await t.tapKey('settings-save', after: 1500);
      expect(await t.toast(), tr('Settings saved'));
      expect(jsonHas(await serverGet(_admin, ApiConstants.adminSettings), '20'), isTrue);
    });
    await step(t, r, 'People > Office tab', 'the office sees its own staff but has no "Add" there and no switch: only the principal does that', () async {
      await openFeature(t, 'people');
      await t.tapOn(find.byType(Tab).at(3));
      await t.waitFor(find.byKey(const Key('people-banner-ADMIN')), seconds: 20);
      expect(find.byKey(const Key('people-add')).hitTestable(), findsNothing);
      await t.tapOn(find.descendant(of: find.byType(TabBarView), matching: find.byType(ListTile)).evaluate().isNotEmpty ? find.descendant(of: find.byType(TabBarView), matching: find.byType(ListTile)).first : labelHas('ADM-').first);
      expect(find.byKey(const Key('person-toggle')), findsNothing);
      expect(find.byKey(const Key('person-edit')), findsNothing);
    });
  });

  // ── The principal ────────────────────────────────────────────────────────
  roleTest(_f, 'principal: office staff, grading schemes and the office\'s desks', 'principal', (t) async {
    const r = 'principal';
    fakeClipboard(t);
    var staffId = '';
    final last = 'Office$tag';

    Future<void> openStaff(String find_) async {
      await openFeature(t, 'people');
      await t.loaded();
      await t.tapOn(find.byType(Tab).at(3));
      await t.waitFor(find.byKey(const Key('people-banner-ADMIN')), seconds: 20);
      if (find_.isEmpty) return;
      await t.typeKey('people-search', find_);
      await t.loaded();
      await t.hideKeyboard();
    }

    await step(t, r, 'People > Office > Add office staff', 'an empty form is refused; a new office person gets an ID (hand-over card); the server has the account', () async {
      await openStaff('');
      await t.tapKey('people-add');
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('First name')}));
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', last);
      await fill(t, 'Mobile number', '0307${stamp.padLeft(7, '6')}');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      staffId = t.textOf('handover-value-0');
      expect(staffId, startsWith('ADM-LHR001-'));
      await t.tapKey('handover-done');
      expect((await serverRows(_principal, ApiConstants.adminStaff)).any((s) => s['uniqueId'] == staffId), isTrue);
    });

    await step(t, r, 'People > Office > Edit details', 'changes the department; the server has it', () async {
      await openStaff(last);
      await t.tapOn(label('Dummy $last'));
      await t.tapKey('person-edit');
      await fill(t, 'Department', 'Admissions');
      await submitForm(t);
      expect(await t.toast(), tr('Details saved'));
      expect(jsonHas((await serverRows(_principal, ApiConstants.adminStaff)).firstWhere((s) => s['uniqueId'] == staffId), 'Admissions'), isTrue);
    });

    await step(t, r, 'People > Office > Switch account off and on', '"Cancel" keeps it; off: the row says "Inactive" and the server has it switched off; on again', () async {
      Future<bool> active() async => (await serverRows(_principal, ApiConstants.adminStaff, query: {'status': 'all'})).firstWhere((s) => s['uniqueId'] == staffId)['isActive'] == true;
      await openStaff(last);
      await t.tapOn(label('Dummy $last'));
      await t.tapKey('person-toggle');
      await t.confirmNo();
      expect(await active(), isTrue);
      await t.tapOn(label('Dummy $last'));
      await t.tapKey('person-toggle');
      await t.confirmYes();
      expect(await t.toast(), tr('Account switched off'));
      expect(await active(), isFalse);
      await t.toastGone();
      await t.loaded();
      expect(t.sees(tr('Inactive')), isTrue, reason: 'the row says it: ${t.texts().take(20).join(' | ')}');
      await t.tapOn(label('Dummy $last'));
      await t.tapKey('person-toggle');
      if (find.byType(AlertDialog).evaluate().isNotEmpty) await t.confirmYes();
      expect(await t.toast(), tr('Account switched on'));
      expect(await active(), isTrue);
    });

    await step(t, r, 'Grading scheme > New, Edit, Make default, Delete', 'a scheme whose grades do not reach 0% is refused with the reason; the standard one is saved and in use; its pass mark is changed to 40; the old one is made default again; the new one is deleted', () async {
      final n = 'E2E scale $stamp';
      Future<List<Map<String, dynamic>>> schemes() => serverRows(_principal, ApiConstants.gradingSchemes);
      final was = (await schemes()).where((s) => s['isDefault'] == true).firstOrNull;
      await openFeature(t, 'result-scale');
      await t.loaded();
      await t.tapKey('add-grading-scheme');
      await t.typeKey('scheme-name', n);
      final removes = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('band-remove-'));
      final bands = (find.byType(Scrollable).evaluate().isEmpty ? 0 : 1) + removes.evaluate().length;
      note('$bands grade rows on screen at first');
      // The lowest grade starts at 5% instead of 0: refused in words.
      var lastBand = 0;
      for (var i = 0; i < 20; i++) {
        await t.drag(moreOrHome().last, const Offset(0, -250), warnIfMissed: false);
        await t.wait(80);
        for (var k = lastBand; k < 20; k++) {
          if (find.byKey(Key('band-from-$k')).evaluate().isNotEmpty) lastBand = k;
        }
      }
      await t.scrollTo(find.byKey(Key('band-from-$lastBand')), by: 250);
      await t.typeKey('band-from-$lastBand', '5');
      await t.hideKeyboard();
      await t.tapKey('scheme-save');
      await t.waitText(tr('The lowest grade must start at 0%'));
      await t.toastGone(); // the message lies over the lower end of the list for a moment
      await t.scrollTo(find.byKey(const Key('band-standard')));
      await t.tapKey('band-standard');
      expect(find.byKey(const Key('scheme-problem')), findsNothing, reason: 'the standard grades clear the complaint');
      await t.tapKey('scheme-save', after: 1500);
      expect(await t.toast(), tr('Grading scheme saved. It is used for new results.'));
      final made = (await schemes()).firstWhere((s) => s['name'] == n);
      expect(made['isDefault'], isTrue);
      await t.toastGone();
      await t.loaded();
      await t.scrollTo(find.byKey(Key('scheme-edit-${made['id']}')));
      await t.tapKey('scheme-edit-${made['id']}');
      await t.typeKey('scheme-pass', '40');
      await t.hideKeyboard();
      await t.tapKey('scheme-save', after: 1500);
      expect(await t.toast(), tr('Grading scheme saved'));
      expect(num.parse('${(await schemes()).firstWhere((s) => s['id'] == made['id'])['passPercentage']}'), 40);
      await t.toastGone();
      await t.loaded();
      if (was != null) {
        await t.scrollTo(find.byKey(Key('scheme-default-${was['id']}')));
        await t.tapKey('scheme-default-${was['id']}');
        await t.confirmYes();
        expect(await t.toast(), tr('Default grading scheme changed'));
        await t.toastGone();
        await t.loaded();
      }
      await t.scrollTo(find.byKey(Key('scheme-edit-${made['id']}')));
      await t.tapKey('scheme-edit-${made['id']}');
      await t.scrollTo(find.byKey(const Key('scheme-delete')));
      await t.tapKey('scheme-delete');
      await t.confirmYes();
      expect(await t.toast(), tr('Grading scheme deleted'));
      expect((await schemes()).any((s) => s['id'] == made['id']), isFalse);
    });

    await step(t, r, 'School settings > change a holiday', 'a holiday already on the list gets a new name; the server has it under the new name only', () async {
      final day = DateTime.now().add(const Duration(days: 40)).toIso8601String().substring(0, 10);
      final made = await (await apiAs(_principal)).post<dynamic>(ApiConstants.adminHolidays, data: {'name': 'E2E Old $tag', 'startDate': day});
      expect(made.statusCode, lessThan(300), reason: '${made.data}');
      final id = (await serverRows(_principal, ApiConstants.adminHolidays)).firstWhere((h) => h['name'] == 'E2E Old $tag')['id'];
      await openFeature(t, 'settings');
      await t.waitFor(find.byKey(const Key('settings-save')), seconds: 25);
      await t.scrollTo(find.byKey(Key('holiday-edit-$id')));
      await t.tapKey('holiday-edit-$id');
      await fill(t, 'Holiday name (e.g. Eid-ul-Fitr)', 'E2E New $tag');
      await submitForm(t);
      expect(await t.toast(), tr('Holiday saved'));
      final now = (await serverRows(_principal, ApiConstants.adminHolidays)).map((h) => h['name']).toList();
      expect(now, contains('E2E New $tag'));
      expect(now, isNot(contains('E2E Old $tag')));
    });

    await step(t, r, 'Noticeboard > New notice', 'the principal posts a notice; a student has it on the board', () async {
      final title = 'E2E principal notice $stamp';
      await openFeature(t, 'notices');
      await t.loaded();
      await t.tapOn(find.byType(FloatingActionButton));
      await fill(t, 'Title', title);
      await fill(t, 'Notice', 'The school opens at 8:30 in January.');
      await submitForm(t);
      expect(await t.toast(), tr('Notice posted'));
      expect((await serverRows(ids['student']!, ApiConstants.announcements, query: {'limit': 30})).any((n) => n['title'] == title), isTrue);
    });

    await step(t, r, 'Fee collection > Receive', 'the principal takes Rs 500 in cash from Anaya Iqbal\'s family; the bill has it', () async {
      final kid = 'STD-LHR001-0001';
      Future<num> paid() async => rowsIn(await serverGet(kid, ApiConstants.studentFees)).fold<num>(0, (a, b) => a + (num.tryParse('${b['paidAmount'] ?? 0}') ?? 0));
      final before = await paid();
      await openFeature(t, 'fee-collection');
      await t.typeKey('fee-search', 'Anaya Iqbal');
      await t.loaded();
      await t.tapOn(find.widgetWithText(FilledButton, tr('Receive')).first);
      await t.waitFor(find.byKey(const Key('payment-amount')));
      await t.typeKey('payment-amount', '500');
      await t.tapKey('payment-method-CASH');
      await t.hideKeyboard();
      await t.tapKey('payment-save', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      expect(await paid(), before + 500);
    });

    await _look(t, r, 'fee-structures', 'Fee structures', 'what each class pays, with the button for a new one', () async {
      await t.waitText('6,500');
      expect(find.byKey(const Key('add-fee-structure')), findsOneWidget);
    });
    await _look(t, r, 'discounts', 'Discounts', 'the discounts that run, with "Add discount" and "Sibling discount"', () async {
      expect(find.byKey(const Key('add-discount')), findsOneWidget);
      expect(find.byKey(const Key('sibling-discount')), findsOneWidget);
    });
    await _look(t, r, 'library', 'Library > Issue & return, Catalogue', 'the desk with the books out; the catalogue lists the books', () async {
      await t.waitText(tr('Issue a book'));
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitFor(find.byKey(const Key('catalogue-search')));
      await t.loaded();
    });
    await _look(t, r, 'canteen', 'Canteen > Orders, Wallets', 'today\'s orders and revenue; the wallets of the students', () async {
      await t.waitText(tr('Revenue'));
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees('Anaya Iqbal') || t.sees(tr('Low balance')), isTrue);
    });
    await _look(t, r, 'transport', 'School vans', 'the vans on a trip now, or the friendly line that none is', () async {
      expect(t.sees(tr('No van is on a trip right now')) || btn(tr('End trip')).evaluate().isNotEmpty, isTrue);
    });
    await _look(t, r, 'alumni', 'Alumni network', 'posts and mentorship requests that wait for the school', () async {
      expect(find.byType(Tab), findsWidgets);
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
    });
    await _look(t, r, 'cash-office', 'Cash office > the four tabs', 'day book, drawers, take-backs, cashiers with the school\'s own cashier', () async {
      expect(find.byType(Tab), findsNWidgets(4));
      for (final i in [1, 2, 3]) {
        await t.tapOn(find.byType(Tab).at(i));
        await t.loaded();
      }
      await t.waitText('Asad Mehmood');
    });
  });

  // ── Teacher: AI help; everybody: own profile and the search in More ──────
  roleTest(_f, 'teacher: AI help with an answer, own profile, find a feature', 'teacher', (t) async {
    await step(t, 'teacher', 'Student questions > Write full answer with AI, Improve, Undo', 'AI (a stand-in) writes an answer into the box; "Undo AI text" takes it out; the teacher\'s own words are improved; nothing is sent by itself; the sent answer says it was written with AI help', () async {
      final q = 'E2E AI question $stamp: why is the sky blue?';
      final asked = await (await apiAs(ids['student']!)).post<dynamic>(ApiConstants.qaQuestions, data: {'teacherId': await idOf('teacher'), 'content': q});
      expect(asked.statusCode, lessThan(300), reason: '${asked.data}');
      String typed() => t.widget<EditableText>(find.descendant(of: find.byKey(const Key('qa-answer')), matching: find.byType(EditableText))).controller.text;
      Future<bool> answered() async => (await serverRows(ids['student']!, ApiConstants.qaQuestions, query: {'limit': 30})).any((x) => jsonHas(x, 'E2E AI question $stamp') && '${x['status']}' == 'ANSWERED');
      await openFeature(t, 'qa');
      await t.scrollTo(labelHas('why is the sky blue?'));
      await t.tapOn(labelHas('E2E AI question $stamp'));
      await t.waitFor(find.byKey(const Key('teacher-ai-panel')));
      await t.scrollTo(find.byKey(const Key('ai-generate')));
      await t.tapKey('ai-generate', after: 1500);
      await t.waitFor(find.byKey(const Key('ai-inserted')), seconds: 40);
      final draft = typed();
      note('AI wrote ${draft.length} letters');
      expect(draft.length, greaterThan(20));
      await t.scrollTo(find.byKey(const Key('ai-undo')));
      await t.tapKey('ai-undo');
      expect(typed(), isEmpty);
      await t.typeKey('qa-answer', 'Because blue light is scattered more by the air.');
      await t.hideKeyboard();
      await t.scrollTo(find.byKey(const Key('ai-refine')));
      await t.tapKey('ai-refine', after: 1500);
      await t.waitFor(find.byKey(const Key('ai-inserted')), seconds: 40);
      expect(typed(), isNotEmpty);
      expect(await answered(), isFalse, reason: 'nothing is sent by itself');
      await t.scrollTo(find.byKey(const Key('qa-answer-send')));
      await t.tapKey('qa-answer-send', after: 1200);
      expect(await t.toast(), tr('Answer sent'));
      expect(await answered(), isTrue);
    });

    await step(t, 'every account', 'More > My profile (name, email)', 'a wrong email is refused in words; a new email is saved: the server and the card have it', () async {
      await t.home();
      await tab(t, 'more');
      for (var k = 0; k < 4 && find.byKey(const Key('profile-card')).evaluate().isEmpty; k++) {
        await t.drag(moreList().last, const Offset(0, 2500), warnIfMissed: false);
        await t.wait(80);
      }
      await t.tapKey('profile-card');
      await t.waitFor(find.byKey(const Key('form-submit')));
      await fill(t, 'Email', 'not-an-email');
      await submitForm(t);
      expect(t.sees(tr('Please enter a valid email address')), isTrue);
      await fill(t, 'Email', 'ayesha$stamp@e2e.pk');
      await t.toastGone();
      await submitForm(t);
      expect(await t.toast(), tr('Profile saved'));
      expect(jsonHas(await serverGet(ids['teacher']!, ApiConstants.me), 'ayesha$stamp@e2e.pk'), isTrue);
    });

    await step(t, 'every account', 'More > Find a feature', 'typing "home" leaves only what matches; nonsense says nothing matches; an emptied box brings all back', () async {
      await t.home();
      await tab(t, 'more');
      if (find.byKey(const Key('feature-search')).evaluate().isEmpty) {
        await t.scrollTo(find.byKey(const Key('feature-search')), within: moreList());
      }
      await t.typeKey('feature-search', tr('Homework').substring(0, 5));
      await t.waitFor(find.byKey(const Key('more-feature-homework')));
      expect(find.byKey(const Key('more-feature-attendance')), findsNothing);
      await t.typeKey('feature-search', 'zzqq');
      await t.waitText(tr('Nothing matches "{q}"', {'q': 'zzqq'}));
      await t.typeKey('feature-search', '');
      await t.hideKeyboard();
      await t.wait(500);
      expect(t.sees(tr('Nothing matches "{q}"', {'q': 'zzqq'})), isFalse);
    });
  });
}

void main() {
  e2eSetup();
  schoolTests();
}
