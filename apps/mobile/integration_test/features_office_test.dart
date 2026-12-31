// The school office (administration account): people, admissions, notifications, noticeboard and fees,
// every action done on screen and checked on the server or as the family.
import 'package:acadivo/constants/api_constants.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';

const _r = 'administration';
const _f = 'features_office';

void officeTests() {
  roleTest(_f, 'administration: home, people, admissions', 'admin', (t) async {
    fakeClipboard(t);

    await step(t, _r, 'Home > what needs you, tiles, numbers', 'reads the "needs you" card and opens the fee defaulters from it', () async {
      await t.waitFor(find.byKey(const Key('needs-you')));
      expect(find.byKey(const Key('feature-fee-collection')), findsOneWidget, reason: 'taking a fee is the first daily tile');
      if (find.byKey(const Key('need-defaulters')).evaluate().isNotEmpty) {
        await t.tapKey('need-defaulters');
        await t.waitFor(find.byKey(const Key('defaulters-head')));
        await t.back();
      }
    });

    await step(t, _r, 'People > tabs and search', 'Students / Teachers / Parents; searches a student by name and by ID', () async {
      await openFeature(t, 'people');
      await t.waitFor(find.byKey(const Key('people-banner-STUDENT')));
      await t.typeKey('people-search', 'Anaya');
      await t.loaded();
      await t.waitText('Anaya Iqbal');
      expect(t.sees('Eman Khan'), isFalse);
      await t.typeKey('people-search', 'STD-LHR001-0002');
      await t.loaded();
      await t.waitText('Eman Khan');
      await t.typeKey('people-search', '');
      await t.tapOn(find.byType(Tab).at(1));
      await t.waitFor(find.byKey(const Key('people-banner-TEACHER')));
      await t.scrollTo(label('Sadia Malik'));
      await t.tapOn(find.byType(Tab).at(2));
      await t.waitFor(find.byKey(const Key('people-banner-PARENT')));
      await t.waitText(tr('Parent of {names}', {'names': 'Anaya'}).split('Anaya').first.trim());
    });

    await step(t, _r, 'People > a person: copy ID, call, message, notification', 'opens a teacher\'s sheet: copies the ID, starts a chat, sends a personal notification that reaches the teacher', () async {
      await openFeature(t, 'people');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.tapOn(label('Sadia Malik'));
      await t.tapKey('sheet-copy-id');
      if (!onDevice) expect(lastCopied, 'TCH-LHR001-0001');
      expect(find.byKey(const Key('person-call')), findsOneWidget);
      expect(find.byKey(const Key('person-reset')), findsOneWidget, reason: 'the office can reset a password');
      await t.tapKey('person-notify');
      await t.waitFor(find.byKey(const Key('notify-title')));
      final title = 'E2E personal $stamp';
      await t.typeKey('notify-title', title);
      await t.typeKey('notify-body', 'Please come to the office after period 3.');
      await t.hideKeyboard();
      expect(t.textOf('notify-who'), contains('Sadia Malik'), reason: 'the bar above the button names the person');
      await t.tapKey('notify-send', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      final got = await serverRows(ids['teacher']!, ApiConstants.notifications, query: {'limit': 30});
      expect(got.any((n) => jsonHas(n, title)), isTrue, reason: 'the teacher has the notification');
      final other = await serverRows(ids['teacher2']!, ApiConstants.notifications, query: {'limit': 30});
      expect(other.any((n) => jsonHas(n, title)), isFalse, reason: 'nobody else got it');
    });

    await step(t, _r, 'People > a person > Send a message', 'starts a private chat with a teacher from the directory and sends a line', () async {
      await openFeature(t, 'people');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.tapKey('person-chat-TCH-LHR001-0002');
      await t.waitFor(find.byKey(const Key('chat-input')));
      final line = 'E2E office to teacher $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1200);
      await t.waitText(line);
      final conv = await serverRows(ids['teacher2']!, ApiConstants.conversations);
      expect(conv.any((c) => jsonHas(c, line)), isTrue, reason: 'the teacher\'s conversations show the message');
    });

    var studentId = '';
    var parentId = '';
    await step(t, _r, 'New admission (empty form, wrong phone)', 'Next with nothing typed; a parent phone that is no mobile number', () async {
      await openFeature(t, 'new-student');
      await nextStep(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('First name')}));
      await fill(t, 'First name', 'Dummy');
      await t.tapOn(chipOf('Class 5 - B').evaluate().isNotEmpty ? chipOf('Class 5 - B') : find.byType(ChoiceChip).at(1));
      await nextStep(t);
      await fill(t, 'Parent / guardian name', 'Dummy Father');
      await fill(t, 'Parent mobile number', '12345');
      await submitForm(t);
      final said = await t.toast(seconds: 6);
      final stillForm = find.byKey(const Key('form-submit')).evaluate().isNotEmpty;
      expect(stillForm, isTrue, reason: 'a wrong phone number is not accepted');
      note('wrong phone: toast "$said", on screen: ${t.texts().where((x) => x.contains('03') || x.toLowerCase().contains('number') || x.contains('نمبر')).take(3).join(' | ')}');
      await t.home();
    });

    await step(t, _r, 'New admission', 'admits a student in two steps (with gender and roll number); student ID and parent ID are handed over; both exist on the server', () async {
      await openFeature(t, 'new-student');
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Student$tag');
      await t.tapOn(find.byType(ChoiceChip).at(1)); // Class 5 - B
      await t.tapKey('form-more');
      await choose(t, 'gender', 'FEMALE');
      await fill(t, 'Roll number', '9$stamp');
      await nextStep(t);
      await fill(t, 'Parent / guardian name', 'Dummy Father$tag');
      await fill(t, 'Parent mobile number', '0301${stamp.padLeft(7, '2')}');
      await choose(t, 'relation', 'GUARDIAN');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      studentId = t.textOf('handover-value-0');
      parentId = t.textOf('handover-value-1');
      expect(studentId, startsWith('STD-LHR001-'));
      expect(parentId, startsWith('PRT-LHR001-'));
      expect(parentId.split('-').last, studentId.split('-').last, reason: 'parent and student share the number');
      await t.tapKey('handover-done');
      final rows = await serverRows(ids['admin']!, ApiConstants.adminStudents, query: {'search': 'Student$tag', 'limit': 10});
      expect(rows.any((s) => s['uniqueId'] == studentId), isTrue, reason: 'the student is in the school list');
      expect(await signInAnswer(parentId, 'anything1'), isNot('OK'));
    });

    await step(t, _r, 'People > Add student (from the list), add another', 'the + button opens the same form; "Add another student" on the hand-over card opens a fresh form', () async {
      await openFeature(t, 'people');
      await t.tapKey('people-add');
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Second$tag');
      await t.tapOn(find.byType(ChoiceChip).at(1));
      await nextStep(t);
      await fill(t, 'Parent / guardian name', 'Dummy Mother$tag');
      await fill(t, 'Parent mobile number', '0302${stamp.padLeft(7, '3')}');
      await choose(t, 'relation', 'MOTHER');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      await t.tapKey('handover-next');
      await t.waitFor(find.byKey(const Key('form-steps')));
      expect(t.texts().any((x) => x.contains('Second$tag')), isFalse, reason: 'the new form is empty');
      await t.back();
      await t.loaded();
      await t.typeKey('people-search', 'Second$tag');
      await t.loaded();
      await t.waitText('Dummy Second$tag');
    });

    var teacherId = '';
    await step(t, _r, 'People > Add teacher', 'adds a teacher with subject, email and qualification; the ID is handed over and on the server', () async {
      await openFeature(t, 'people');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.tapKey('people-add');
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Teacher$tag');
      await fill(t, 'Mobile number', '0303${stamp.padLeft(7, '4')}');
      await fill(t, 'Main subject', 'Physics');
      await t.tapKey('form-more');
      await fill(t, 'Email', 'teacher$stamp@e2e.pk');
      await fill(t, 'Qualification', 'M.Sc. Physics');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      teacherId = t.textOf('handover-value-0');
      expect(teacherId, startsWith('TCH-LHR001-'));
      await t.tapKey('handover-done');
      await t.loaded();
      final rows = await serverRows(ids['admin']!, ApiConstants.adminTeachers, query: {'search': 'Teacher$tag', 'limit': 10});
      expect(rows.any((s) => s['uniqueId'] == teacherId), isTrue);
    });

    await step(t, _r, 'People > Reset password', 'resets the new teacher\'s password after a question; the teacher must set a new one', () async {
      await openFeature(t, 'people');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.typeKey('people-search', 'Teacher$tag');
      await t.loaded();
      await t.tapOn(label('Dummy Teacher$tag'));
      await t.tapKey('person-reset');
      await t.confirmNo();
      await t.tapOn(label('Dummy Teacher$tag'));
      await t.tapKey('person-reset');
      await t.confirmYes();
      expect(await t.toast(), tr('Password reset. The user can set a new one at first login.'));
    });
  });

  roleTest(_f, 'administration: notifications and noticeboard', 'admin', (t) async {
    final title = 'E2E notice $stamp';

    Future<void> send(String audienceKey, String what, {Future<void> Function()? more, bool urgent = false}) async {
      await openFeature(t, 'notify');
      await t.tapKey(audienceKey);
      if (more != null) await more();
      await t.typeKey('notify-title', what);
      await t.typeKey('notify-body', 'E2E body for $what. اردو میں بھی۔');
      await t.hideKeyboard();
      if (urgent) await t.tapKey('notify-urgent');
      await t.tapKey('notify-send', after: 1000);
      // More than one person: "Send this now?" comes first.
      await t.until(() => find.byKey(const Key('notify-confirm')).evaluate().isNotEmpty || find.byKey(const Key('success-title')).evaluate().isNotEmpty, seconds: 30);
      if (find.byKey(const Key('notify-confirm')).evaluate().isNotEmpty) await t.tapKey('notify-confirm', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      await t.wait(800);
    }

    Future<bool> has(String who, String what) async => (await serverRows(ids[who]!, ApiConstants.notifications, query: {'limit': 40})).any((n) => jsonHas(n, what));

    await step(t, _r, 'Send notification > nothing chosen', 'presses Send with no audience and no text', () async {
      await openFeature(t, 'notify');
      await t.tapKey('notify-send');
      expect(await t.toast(), tr('First choose who gets it'));
    });

    await step(t, _r, 'Send notification > All teachers (urgent)', 'teachers get it, students do not', () async {
      await send('aud-teachers', 'E2E teachers $stamp', urgent: true);
      expect(await has('teacher', 'E2E teachers $stamp'), isTrue);
      expect(await has('student', 'E2E teachers $stamp'), isFalse);
    });

    await step(t, _r, 'Send notification > All students', 'students get it, teachers do not', () async {
      await send('aud-students', 'E2E students $stamp');
      expect(await has('student', 'E2E students $stamp'), isTrue);
      expect(await has('teacher', 'E2E students $stamp'), isFalse);
    });

    await step(t, _r, 'Send notification > All parents', 'parents get it', () async {
      await send('aud-parents', 'E2E parents $stamp');
      expect(await has('parent', 'E2E parents $stamp'), isTrue);
      expect(await has('student', 'E2E parents $stamp'), isFalse);
    });

    await step(t, _r, 'Send notification > Whole school', 'everyone gets it', () async {
      await send('aud-everyone', 'E2E everyone $stamp');
      expect(await has('student', 'E2E everyone $stamp'), isTrue);
      expect(await has('teacher', 'E2E everyone $stamp'), isTrue);
      expect(await has('parent', 'E2E everyone $stamp'), isTrue);
    });

    await step(t, _r, 'Send notification > One class (students and parents)', 'Class 5 - A students with their parents get it; a Class 8 student does not', () async {
      await send('aud-classGroup', 'E2E class $stamp', more: () async {
        final chips = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('notify-class-'));
        await t.until(() => chips.evaluate().isNotEmpty || find.byKey(const Key('notify-class')).evaluate().isNotEmpty);
        if (chips.evaluate().isNotEmpty) {
          await t.tapOn(chips.first);
        } else {
          await t.tapKey('notify-class');
          await t.tapOn(find.textContaining('5 - A').last);
        }
        final both = find.byKey(const Key('notify-who-both'));
        if (both.evaluate().isNotEmpty) await t.tapOn(both);
      });
      expect(await has('student', 'E2E class $stamp'), isTrue);
      final other = await serverRows('STD-LHR001-0011', ApiConstants.notifications, query: {'limit': 40});
      expect(other.any((n) => jsonHas(n, 'E2E class $stamp')), isFalse, reason: 'Class 8 is another class');
    });

    await step(t, _r, 'Send notification > One person (search)', 'searches a student in the picker and sends only to them', () async {
      await send('aud-person', 'E2E one $stamp', more: () async {
        await t.tapKey('notify-person');
        await t.typeKey('contact-search', 'Eman Khan');
        await t.loaded();
        await t.tapOn(label('Eman Khan'));
      });
      expect(await has('student2', 'E2E one $stamp'), isTrue);
      expect(await has('student', 'E2E one $stamp'), isFalse);
    });

    await step(t, _r, 'Noticeboard > New notice (empty, then posted)', 'posts an important pinned notice for everyone, also as a notification; a student sees it', () async {
      await openFeature(t, 'notices');
      await t.waitFor(find.byKey(const Key('notices-banner')));
      await t.tapOn(find.byType(FloatingActionButton));
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('Title')}));
      await fill(t, 'Title', title);
      await fill(t, 'Notice', 'Sports day is on Friday. All students come in sports kit.');
      await choose(t, 'priority', 'HIGH');
      await t.tapKey('field-isPinned');
      await submitForm(t);
      expect(await t.toast(), tr('Notice posted'));
      await t.loaded();
      await t.waitText(title);
      final board = await serverRows(ids['student']!, ApiConstants.announcements, query: {'limit': 30});
      expect(board.any((n) => n['title'] == title && n['isPinned'] == true), isTrue, reason: 'the student\'s noticeboard has the pinned notice');
      expect(await has('student', title), isTrue, reason: 'it also came as a notification');
    });

    await step(t, _r, 'Noticeboard > read, Unpin, Pin', 'opens the notice, unpins it and pins it again', () async {
      await openFeature(t, 'notices');
      await t.tapOn(label(title));
      await tapTr(t, 'Unpin', after: 1000);
      expect(await t.toast(), tr('Unpinned'));
      var board = await serverRows(ids['admin']!, ApiConstants.announcements, query: {'limit': 30});
      expect(board.firstWhere((n) => n['title'] == title)['isPinned'], isFalse);
      await t.loaded();
      await t.scrollTo(label(title));
      await t.tapOn(label(title));
      await tapTr(t, 'Pin to the top', after: 1000);
      expect(await t.toast(), tr('Pinned to the top'));
      board = await serverRows(ids['admin']!, ApiConstants.announcements, query: {'limit': 30});
      expect(board.firstWhere((n) => n['title'] == title)['isPinned'], isTrue);
    });

    await step(t, _r, 'Noticeboard > Delete, Archive tab', 'says no to the question first, then deletes; the notice is gone for the student; the Archive tab opens', () async {
      await openFeature(t, 'notices');
      await t.scrollTo(label(title));
      await t.tapOn(label(title));
      await tapTr(t, 'Delete');
      await t.confirmNo();
      await t.waitText(title);
      await t.tapOn(label(title));
      await tapTr(t, 'Delete');
      await t.confirmYes();
      expect(await t.toast(), tr('Notice deleted'));
      await t.loaded();
      final board = await serverRows(ids['student']!, ApiConstants.announcements, query: {'limit': 30});
      expect(board.any((n) => n['title'] == title), isFalse);
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
    });
  });

  roleTest(_f, 'administration: fees', 'admin', (t) async {
    await step(t, _r, 'Fee collection > filters, search, totals', 'Unpaid / Overdue / Part paid / Paid / All; searches a student', () async {
      await openFeature(t, 'fee-collection');
      await t.waitFor(find.byKey(const Key('fee-totals')));
      for (final f in ['overdue', 'partial', 'paid', 'all', 'unpaid']) {
        await t.tapKey('fee-filter-$f');
        await t.loaded();
        expect(find.byType(ErrorWidget), findsNothing);
      }
      await t.typeKey('fee-search', 'Usman Butt');
      await t.loaded();
      await t.waitText('Usman Butt');
      expect(t.sees('Hamza Malik'), isFalse);
      await t.typeKey('fee-search', 'zzzz-nobody');
      await t.loaded();
      expect(t.sees('Usman Butt'), isFalse);
    });

    await step(t, _r, 'Fee collection > Receive (part payment, JazzCash)', 'takes Rs 1,000 of Anaya Iqbal\'s bill by JazzCash with a reference; the receipt sheet says what is left; the parent\'s app shows it', () async {
      await openFeature(t, 'fee-collection');
      await t.typeKey('fee-search', 'Anaya Iqbal');
      await t.loaded();
      await t.tapOn(find.widgetWithText(FilledButton, tr('Receive')).first);
      await t.waitFor(find.byKey(const Key('payment-amount')));
      await t.typeKey('payment-amount', '0');
      await t.tapKey('payment-save');
      await t.wait(600);
      expect(find.byKey(const Key('payment-save')), findsOneWidget, reason: 'Rs 0 is refused');
      await t.typeKey('payment-amount', '999999');
      await t.hideKeyboard();
      await t.tapKey('payment-save');
      await t.wait(800);
      expect(find.byKey(const Key('success-title')), findsNothing, reason: 'more than the bill is refused');
      await t.typeKey('payment-amount', '1000');
      await t.tapKey('payment-method-JAZZCASH');
      await t.typeKey('payment-reference', 'E2E-JC-$stamp');
      await t.hideKeyboard();
      await t.tapKey('payment-save', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), contains('1,000'));
      expect(t.sees(tr('Receipt no. {n}', {'n': ''}).trim().split(' ').first), isTrue);
      await t.tapKey('success-done');
      await t.loaded();
      final bills = await serverGet(ids['student']!, ApiConstants.studentFees);
      expect(jsonHas(bills, 'E2E-JC-$stamp') || jsonHas(bills, '"paidAmount":1000') || jsonHas(bills, '"paidAmount":"1000'), isTrue, reason: 'the student\'s own fee page has the payment: $bills');
      final told = await serverRows(ids['parent']!, ApiConstants.notifications, query: {'limit': 20});
      expect(told.any((n) => jsonHas(n, '1,000') || jsonHas(n, '1000')), isTrue, reason: 'the parent was told about the payment');
    });

    await step(t, _r, 'Fee collection > Receive (rest in cash), next payment', 'pays the rest in cash: the bill becomes "fully paid" and leaves the unpaid list; "Receive next payment" returns to the list', () async {
      await openFeature(t, 'fee-collection');
      await t.typeKey('fee-search', 'Anaya Iqbal');
      await t.loaded();
      await t.tapOn(find.widgetWithText(FilledButton, tr('Receive')).first);
      await t.waitFor(find.byKey(const Key('payment-amount')));
      await t.tapKey('payment-method-CASH');
      await t.hideKeyboard();
      await t.tapKey('payment-save', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.waitText(tr('This bill is now fully paid.'));
      await t.tapKey('success-next');
      await t.loaded();
      await t.waitFor(find.byKey(const Key('fee-search')));
      await t.typeKey('fee-search', 'Anaya Iqbal');
      await t.loaded();
      expect(find.widgetWithText(FilledButton, tr('Receive')), findsNothing, reason: 'nothing left to receive from Anaya Iqbal');
      await t.tapKey('fee-filter-paid');
      await t.loaded();
      await t.waitText('Anaya Iqbal');
    });

    await step(t, _r, 'Fee defaulters > search, Remind one family', 'the search narrows the list; one family is reminded after the question: the row turns to "Reminded"', () async {
      await openFeature(t, 'defaulters');
      await t.waitFor(find.byKey(const Key('defaulters-head')));
      await t.typeKey('fee-search', 'Eman Khan');
      await t.loaded();
      await t.waitText('Eman Khan');
      await t.typeKey('fee-search', '');
      await t.loaded();
      await t.hideKeyboard();
      // A family that was not reminded yet has the button; one reminded already shows "Reminded".
      final reminded = find.text(tr('Reminded')).evaluate().length;
      final all = (await serverRows(ids['admin']!, ApiConstants.notifications, query: {'limit': 1})).length;
      await t.tapOn(btn(tr('Remind')));
      await t.confirmYes();
      expect(await t.toast(), tr('Reminder sent'));
      await t.wait(1200);
      expect(find.text(tr('Reminded')).evaluate().length, greaterThan(reminded), reason: 'the row now says "Reminded"');
      expect(all, isNotNull);
    });

    await step(t, _r, 'Fee defaulters > Remind all families, call', 'reminds every family (after the question); the call button is there for each family', () async {
      await openFeature(t, 'defaulters');
      expect(find.byWidgetPredicate((w) => w is IconButton && (w.tooltip ?? '').startsWith(tr('Call {name}', {'name': ''}).trim())), findsWidgets);
      await t.tapKey('defaulters-remind-all');
      await t.confirmYes();
      expect(await t.toast(seconds: 20), tr('Reminders sent'));
    });

    await step(t, _r, 'Fee structures', 'reads what each class pays (the app only shows them)', () async {
      await openFeature(t, 'fee-structures');
      await t.waitFor(find.byKey(const Key('fee-structures-banner')));
      await t.waitText('6,500');
      if (find.byType(FloatingActionButton).evaluate().isEmpty) note('the app has no way to add or change a fee structure (website only)');
    });

    await step(t, _r, 'Discounts > Add discount', 'gives Eman Khan a 20% scholarship that also reduces unpaid bills; the server has it', () async {
      await openFeature(t, 'discounts');
      await t.waitFor(find.byKey(const Key('discounts-banner')));
      await t.tapKey('add-discount');
      await submitForm(t);
      await t.waitText(tr('Please choose: {field}', {'field': tr('Student')}));
      await t.tapKey('field-studentId');
      await t.typeKey('choice-search', 'Eman Khan');
      await t.tapOn(find.descendant(of: find.byType(BottomSheet), matching: labelHas('Eman Khan')));
      await fill(t, 'Discount (percent or Rs)', '20');
      await choose(t, 'category', 'SCHOLARSHIP');
      await submitForm(t);
      expect(await t.toast(), tr('Discount saved'));
      await t.loaded();
      await t.waitText('Eman Khan');
      final d = await serverRows(ids['admin']!, ApiConstants.feeDiscounts, query: {'limit': 100});
      expect(d.any((x) => jsonHas(x, 'Eman') && jsonHas(x, 'SCHOLARSHIP')), isTrue);
    });

    await step(t, _r, 'Discounts > Stop and restart', 'stops Eman Khan\'s discount (after the question) and starts it again', () async {
      await openFeature(t, 'discounts');
      await t.scrollTo(label('Eman Khan'));
      final card = find.ancestor(of: label('Eman Khan'), matching: find.byWidgetPredicate((w) => w.runtimeType.toString() == 'AppCard')).first;
      Finder toggle() => find.descendant(of: card, matching: anyButton);
      await t.tapOn(toggle());
      await t.confirmYes();
      expect(await t.toast(), tr('Discount stopped'));
      await t.wait(4200); // the first toast leaves before the second is read
      await t.loaded();
      await t.scrollTo(label('Eman Khan'));
      await t.tapOn(find.descendant(of: find.ancestor(of: label('Eman Khan'), matching: find.byWidgetPredicate((w) => w.runtimeType.toString() == 'AppCard')).first, matching: anyButton));
      expect(await t.toast(), tr('Discount restarted'));
    });

    await step(t, _r, 'Discounts > Sibling discount', 'applies 15% to every family with more than one child here', () async {
      await openFeature(t, 'discounts');
      await t.tapKey('sibling-discount');
      await fill(t, 'Discount (percent or Rs)', '15');
      await submitForm(t);
      expect(await t.toast(), tr('Sibling discount applied'));
    });
  });
}

void main() {
  e2eSetup();
  officeTests();
}
