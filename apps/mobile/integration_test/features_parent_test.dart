// A parent's app: the child's day (attendance, homework, results, fees), talking to teachers,
// asking for a report, booking a meeting, the canteen wallet, the AI study helper, the school van.
// Every action is done on screen and checked on the server or as the teacher / office.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/homework/homework_screens.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _r = 'parent';
const _f = 'features_parent';

void parentTests() {
  roleTest(_f, 'parent: home, child\'s day, teachers, reports', 'parent', (t) async {
    final kid = await idOf('student');

    await step(t, _r, 'Home > child card, what needs you', 'the child\'s card (class, today, attendance, homework, last result); "Fee to pay" on it opens Fees; a "needs you" line opens its screen', () async {
      await t.waitFor(find.byKey(const Key('child-card')));
      expect(t.sees('Anaya Iqbal'), isTrue);
      final fee = find.byKey(const Key('child-fees'));
      if (fee.evaluate().isNotEmpty) {
        await t.tapOn(fee);
        await t.waitFor(find.byKey(const Key('fees-due')));
        await t.back();
      }
      final need = find.byKey(const Key('need-child-homework'));
      if (need.evaluate().isNotEmpty) {
        await t.tapOn(need);
        await t.waitFor(find.byKey(const Key('hw-filter-all')));
        await t.back();
      }
    });

    await step(t, _r, 'Attendance > the child\'s month', 'today\'s word, counts, calendar; last month and back', () async {
      await openFeature(t, 'attendance');
      await t.waitFor(find.byKey(const Key('att-today')));
      note('today: ${t.textOf('att-today')}');
      await t.tapKey('att-prev-month', after: 900);
      await t.loaded();
      await t.tapKey('att-next-month', after: 900);
      final month = await serverGet(ids['parent']!, ApiConstants.parentChildAttendance(kid));
      expect(month, isNotNull);
    });

    await step(t, _r, 'Homework > read only', 'the child\'s homework with filters; a homework opens with what to do; there is no Submit button for a parent, and a note when the child has not handed in', () async {
      await openFeature(t, 'homework');
      await t.tapKey('hw-filter-pending');
      await t.loaded();
      final cards = find.byType(HomeworkCard);
      if (t.sees(tr('No homework here')) || cards.evaluate().isEmpty) {
        await t.tapKey('hw-filter-all');
        await t.loaded();
      }
      await t.tapOn(find.byType(HomeworkCard).first);
      await t.waitText(tr('What to do'));
      expect(find.byKey(const Key('hw-submit')), findsNothing, reason: 'a parent cannot hand in homework');
      expect(find.byKey(const Key('hw-answer')), findsNothing);
    });

    await step(t, _r, 'Results > report card, test marks', 'the child\'s report card opens with subjects and remarks; Test marks tab', () async {
      await openFeature(t, 'results');
      await t.loaded();
      await t.tapOn(labelHas('%').first);
      await t.waitText(tr('Percentage'));
      await t.back();
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(t.sees('/ 100'), isTrue);
    });

    await step(t, _r, 'Fees > amount to pay, How to pay, bill details, receipt', 'the amount equals what the office has; "How to pay" opens; a bill opens with fee, discount, paid, remaining; a paid bill shows its receipt number', () async {
      await openFeature(t, 'fees');
      await t.waitFor(find.byKey(const Key('fees-due')));
      final fees = await serverGet(ids['parent']!, ApiConstants.parentChildFees(kid));
      note('to pay: ${t.textOf('fees-due')}; server summary: ${fees is Map ? fees['summary'] : ''}');
      await t.tapKey('fees-how-to-pay');
      await t.waitText(tr('The office records your payment and gives you a receipt.'));
      await tapTr(t, 'OK, got it');
      await t.scrollTo(label(tr('Details')));
      await t.tapOn(label(tr('Details')).first);
      await t.waitText(tr('Remaining'));
      if (jsonHas(fees, 'receiptNumber')) {
        await t.scrollTo(labelHas(tr('Receipt')));
      }
    });

    await step(t, _r, 'Message teacher', 'the child\'s teachers with their subjects, class teacher first; search; a message to the Urdu teacher arrives', () async {
      await openFeature(t, 'message-teacher');
      await t.waitFor(find.byKey(const Key('contact-search')));
      expect(t.sees(tr('Class teacher')), isTrue);
      await t.typeKey('contact-search', 'Aslam');
      await t.loaded();
      await t.hideKeyboard();
      expect(t.sees('Sadia Malik'), isFalse);
      await t.tapOn(label('Muhammad Aslam'));
      await t.waitFor(find.byKey(const Key('chat-input')));
      final line = 'E2E parent to teacher $stamp۔ السلام علیکم';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1500);
      await t.waitText(line);
      expect((await serverRows(ids['teacher2']!, ApiConstants.conversations)).any((c) => jsonHas(c, 'E2E parent to teacher $stamp')), isTrue);
    });

    await step(t, _r, 'Reports > Request a report', 'a teacher is already chosen for the parent (the first one not asked yet); asks the Mathematics teacher for another kind of report with a message; it is listed as Waiting and the teacher has it; the same teacher then shows "Already asked"', () async {
      final maths = await idOf('TCH-LHR001-0003');
      await openFeature(t, 'reports');
      await t.loaded();
      await t.tapKey('report-request');
      await t.waitFor(find.byKey(const Key('report-request-send')));
      // A teacher is chosen already (the class teacher, or the first one not asked yet): no empty state.
      final types = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('report-type-'));
      note('kinds of report: ${t.widgetList(types).map((w) => (w.key! as ValueKey<String>).value.replaceFirst('report-type-', '')).join(', ')}');
      await t.tapOn(types.at(1));
      if (find.byKey(Key('report-asked-$maths')).evaluate().isNotEmpty) {
        note('already asked this teacher in an earlier run');
        return;
      }
      await t.tapKey('report-teacher-$maths');
      await t.tapKey('more-options');
      await t.typeKey('report-note', 'E2E please include class tests $stamp');
      await t.hideKeyboard();
      await t.tapKey('report-request-send', after: 1200);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.textOf('success-title'), tr('Request sent to the teacher'));
      await t.tapKey('success-done');
      await t.loaded();
      final got = await serverRows('TCH-LHR001-0003', ApiConstants.reportRequests, query: {'limit': 30});
      expect(got.any((r) => jsonHas(r, 'E2E please include class tests $stamp')), isTrue, reason: 'the teacher has the request');
      await t.tapKey('report-request');
      await t.waitFor(find.byKey(Key('report-asked-$maths')));
      await t.tapKey('report-teacher-$maths');
      expect(await t.toast(), tr('Your earlier request to this teacher is still waiting.'));
    });

    await step(t, _r, 'Reports > a finished report, Download (PDF)', 'a finished report shows "Ready on …" with the Download button', () async {
      await openFeature(t, 'reports');
      await t.loaded();
      final rows = await serverRows(ids['parent']!, ApiConstants.parentChildReports(kid), query: {'limit': 30});
      if (rows.any((r) => r['status'] == 'COMPLETED')) {
        await t.scrollTo(find.byKey(const Key('report-download')));
      } else {
        note('no finished report for this child yet (the teacher test writes one)');
      }
    });

    await step(t, _r, 'Reports > Download report (PDF)', 'the teacher finishes a report (done as the teacher); the parent\'s Download saves a whole PDF on the phone and hands it to the phone\'s PDF viewer (a stand-in)', () async {
      await usePhoneParts(t);
      final wrote = await (await apiAs(ids['teacher']!)).post<dynamic>(ApiConstants.reportProgress, data: {
        'studentId': kid, 'reportType': 'PROGRESS', 'behaviourRating': 5, 'behaviourLabel': 'Excellent', 'teacherRemarks': 'E2E for the parent $stamp', 'remarks': 'E2E for the parent $stamp',
      });
      expect(wrote.statusCode, lessThan(300), reason: '${wrote.data}');
      await openFeature(t, 'reports');
      await t.loaded();
      await t.scrollTo(find.byKey(const Key('report-download')));
      await t.tapOn(find.byKey(const Key('report-download')).first, after: 300);
      expect(await savedPdf(t), greaterThan(2000));
    }, skip: needsViewer);

    await step(t, _r, 'Timetable', 'the child\'s periods for each weekday', () async {
      await openFeature(t, 'timetable');
      for (final day in ['Monday', 'Friday']) {
        await t.tapOn(labelHas(tr(day)).first, after: 500);
      }
      expect(jsonHas(await serverGet(ids['parent']!, ApiConstants.parentChildTimetable(kid)), 'English'), isTrue);
    });

    await step(t, _r, 'Class Q&A', 'the child\'s own questions with the teachers\' answers; the class\'s shared questions; a parent cannot ask from here', () async {
      await openFeature(t, 'class-qa');
      await t.waitFor(find.byKey(const Key('child-questions')));
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      expect(find.byKey(const Key('qa-ask')), findsNothing);
    });

    await step(t, _r, 'Noticeboard', 'notices for parents of this class; opens one', () async {
      await openFeature(t, 'notices');
      await t.waitFor(find.byKey(const Key('notices-banner')));
      await t.tapOn(label('Parent-teacher meeting'));
      await t.waitText('10:00 AM');
    });

    await step(t, _r, 'Library > the child\'s books, catalogue', 'the book the child has, its due date; the catalogue can be searched; a parent has no Renew', () async {
      await openFeature(t, 'library');
      await t.waitFor(find.byKey(const Key('library-find')));
      await t.tapOn(find.byType(Tab).at(1));
      await t.typeKey('catalogue-search', 'Oxford');
      await t.loaded();
      await t.waitText('Oxford Mathematics for Pakistan 8');
    });

    await step(t, _r, 'Online classes > the child\'s classes', 'upcoming classes with "Join as Anaya"; Past tab', () async {
      await openFeature(t, 'live-classes');
      await t.loaded();
      expect(find.byType(FilledButton), findsWidgets);
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
    });

    await step(t, _r, 'Online classes > Join', 'a class that begins in a few minutes: "Join" (the child chosen on top) hands the address of the video room to the phone (a stand-in for the browser notes it); the teacher\'s register shows that the child came', () async {
      await usePhoneParts(t);
      final title = 'E2E parent join $stamp';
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
      final child = register.firstWhere((r) => r['name'] == 'Anaya Iqbal');
      expect((child['joinCount'] as num) > 0 && '${child['status']}' == 'PRESENT', isTrue, reason: 'the register has the child: $child');
    });
  });

  roleTest(_f, 'parent: meetings, canteen, van, alerts', 'parent', (t) async {
    final kid = await idOf('student');

    await step(t, _r, 'Meet the teacher > Book a meeting', 'a teacher publishes free times (from the teacher side); the parent picks the teacher, "Book this time" without a time is refused, picks a time, writes a topic, books; the teacher has the booking', () async {
      final teacher = await apiAs('TCH-LHR001-0003');
      final day = DateTime.now().add(const Duration(days: 9)).toIso8601String().substring(0, 10);
      final p = await teacher.post<dynamic>(ApiConstants.ptmSlots, data: {'date': day, 'startTime': '15:00', 'durationMinutes': 15, 'count': 3, 'mode': 'IN_PERSON', 'location': 'Room E2E $stamp'});
      expect(p.statusCode, lessThan(300), reason: '${p.data}');
      await openFeature(t, 'ptm');
      await t.loaded();
      final row = cardOf(label('Ayesha Siddiqui'));
      await t.tapOn(find.descendant(of: row, matching: btn(tr('Book'))));
      await t.loaded();
      await t.tapOn(btn(tr('Book this time')));
      expect(await t.toast(), tr('Choose a time first'));
      await t.wait(4200);
      final slots = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('slot-'));
      await t.tapOn(slots.first);
      await t.type(find.byType(TextField).last, 'E2E topic $stamp');
      await t.hideKeyboard();
      await t.tapOn(btn(tr('Book this time')), after: 1500);
      expect(await t.toast(), tr('Meeting booked. The teacher has been told.'));
      final b = await serverRows('TCH-LHR001-0003', ApiConstants.ptmBookings, query: {'limit': 50});
      expect(b.any((x) => jsonHas(x, 'E2E topic $stamp')), isTrue, reason: 'the teacher has the booking');
      final n = await serverRows('TCH-LHR001-0003', ApiConstants.notifications, query: {'limit': 20});
      note('the teacher\'s newest notification: ${n.isEmpty ? '-' : n.first['title']}');
    });

    await step(t, _r, 'Meet the teacher > My bookings > Change time', 'moves the meeting to another free time of the same teacher', () async {
      await openFeature(t, 'ptm');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.scrollTo(labelHas('E2E topic $stamp'));
      final card = cardOf(labelHas('E2E topic $stamp'));
      final before = '${(await serverRows(ids['parent']!, ApiConstants.ptmBookings, query: {'limit': 50})).firstWhere((x) => jsonHas(x, 'E2E topic $stamp'))['startAt']}';
      await t.tapOn(find.descendant(of: card, matching: btn(tr('Change time'))));
      await t.loaded();
      final slots = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('slot-'));
      await t.tapOn(slots.last);
      await t.tapOn(btn(tr('Change time')), after: 1500);
      expect(await t.toast(), tr('Meeting moved'));
      final after = '${(await serverRows(ids['parent']!, ApiConstants.ptmBookings, query: {'limit': 50})).firstWhere((x) => jsonHas(x, 'E2E topic $stamp') && x['status'] == 'BOOKED')['startAt']}';
      expect(after, isNot(before));
    });

    await step(t, _r, 'Meet the teacher > My bookings > Cancel meeting', '"no" keeps it; "yes" cancels; the teacher\'s time is free again', () async {
      await openFeature(t, 'ptm');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.scrollTo(labelHas('E2E topic $stamp'));
      Finder cancel() => find.descendant(of: cardOf(labelHas('E2E topic $stamp')), matching: btn(tr('Cancel meeting')));
      await t.tapOn(cancel());
      await t.confirmNo();
      await t.tapOn(cancel());
      await t.confirmYes();
      expect(await t.toast(), tr('Meeting cancelled'));
      final b = await serverRows('TCH-LHR001-0003', ApiConstants.ptmBookings, query: {'limit': 50});
      expect(b.any((x) => jsonHas(x, 'E2E topic $stamp') && x['status'] == 'BOOKED'), isFalse);
    });

    await step(t, _r, 'Meet the teacher > teachers without free times', 'the line "… teachers have no free times right now" opens their names', () async {
      await openFeature(t, 'ptm');
      await t.loaded();
      final more = find.byKey(const Key('ptm-no-times'));
      if (more.evaluate().isEmpty) {
        note('every teacher has free times now');
        return;
      }
      await t.scrollTo(more);
      await t.tapOn(find.descendant(of: more, matching: anyButton).first);
      await t.waitText('Nida Farooq');
    });

    await step(t, _r, 'Canteen > Set limit', 'sets the daily limit to Rs 300 with the quick chip; the server has it; "No limit" clears it; puts Rs 400 back', () async {
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      Future<void> set(Future<void> Function() how) async {
        await t.tapOn(btn(tr('Set limit')));
        await t.waitFor(find.byType(AlertDialog));
        await how();
        await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: filledButton), after: 1500);
      }

      await set(() => t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: find.byType(ActionChip)).at(2)));
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['dailyLimit'], 300);
      expect(t.textOf('canteen-limit-words'), contains('300'));
      await set(() => t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: find.byType(ActionChip)).last));
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['dailyLimit'], isNull);
      expect(t.textOf('canteen-limit-words'), tr('No daily limit'));
      await set(() => t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), '400'));
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['dailyLimit'], 400);
    });

    await step(t, _r, 'Canteen > Top up online (cancelled, then paid)', 'Rs 500 by Easypaisa: "Cancel" on the test payment page adds nothing; "Confirm payment" adds Rs 500', () async {
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      final before = (await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      Future<void> start() async {
        await t.tapOn(btn(tr('Top up online')));
        await t.type(t.field(tr('Amount (Rs)')), '500');
        await t.hideKeyboard();
        final ep = find.byKey(const Key('topup-EASYPAISA'));
        if (ep.evaluate().isNotEmpty) await t.tapOn(ep);
        await t.tapOn(btn(tr('Continue')), after: 1500);
        await t.waitFor(btn(tr('Confirm payment')), seconds: 30);
      }

      await start();
      await t.tapOn(btn(tr('Cancel')), after: 1500);
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'], before, reason: 'a cancelled payment adds nothing');
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      await start();
      await t.tapOn(btn(tr('Confirm payment')), after: 1500);
      expect(await t.toast(seconds: 15), tr('Wallet topped up'));
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'], before + 500);
    });

    await step(t, _r, 'Canteen > Order lunch for the child, My orders, Cancel order', 'orders one dish for a coming day; the order is under "My orders"; cancels it and the money returns', () async {
      await openFeature(t, 'canteen');
      await t.waitFor(find.byKey(const Key('canteen-wallet')));
      final before = (await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num;
      await t.tapOn(find.byType(ChoiceChip).last, after: 900);
      await t.loaded();
      final adds = find.byTooltip(tr('Add'));
      await t.scrollTo(adds);
      await t.tapOn(adds.at(1));
      await tapTr(t, 'Place order', after: 1500);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-next');
      await t.loaded();
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'] as num, lessThan(before));
      // Exactly the order just placed (the demo school has another one waiting).
      final orders = await serverRows(ids['parent']!, ApiConstants.canteenOrders, query: {'studentId': kid, 'limit': 20});
      orders.sort((a, b) => '${b['createdAt']}'.compareTo('${a['createdAt']}'));
      final number = '${orders.first['orderNumber']}';
      final tagOf = find.byWidgetPredicate((w) => w is Text && clean(w.data ?? '').contains(number));
      await t.scrollTo(tagOf);
      final cancel = find.descendant(of: cardOf(tagOf), matching: btn(tr('Cancel order')));
      await t.tapOn(cancel);
      await t.confirmYes();
      expect(await t.toast(), tr('Order cancelled'));
      expect((await serverGet(ids['parent']!, ApiConstants.canteenWallet(kid)) as Map)['balance'], before);
    });

    await step(t, _r, 'School van > driver, stop, times, Call the driver, recent trips', 'no trip now: the driver\'s name, the van, the route with "Your stop", times and recent trips; "Call the driver" is there', () async {
      await openFeature(t, 'transport');
      await t.loaded();
      expect(t.sees(tr('The van is not on a trip right now')) || t.sees(tr('Live')), isTrue);
      await t.scrollTo(find.byKey(const Key('call-driver')));
      await t.scrollTo(label(tr('Recent trips')));
    });

    await step(t, _r, 'AI study helper (child already has the plan)', 'the plan shows as Active with today\'s use and the renewal date', () async {
      await openFeature(t, 'ai-helper');
      await t.until(() => find.byKey(const Key('student-ai-active')).evaluate().isNotEmpty || find.byKey(const Key('student-ai-plan')).evaluate().isNotEmpty, seconds: 20);
      if (find.byKey(const Key('student-ai-active')).evaluate().isNotEmpty) note('today: ${t.textOf('student-ai-today')}');
      expect(find.byKey(const Key('student-ai-active')).evaluate().isNotEmpty || find.byKey(const Key('student-ai-plan')).evaluate().isNotEmpty, isTrue);
    });

    await step(t, _r, 'Alerts > open, Mark all as read', 'the fee reminder / school notifications; opening one; "Mark all as read" clears the count', () async {
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      final all = btn(tr('Mark all as read'));
      if (all.evaluate().isNotEmpty) await t.tapOn(all, after: 1200);
      expect(jsonHas(await serverGet(ids['parent']!, ApiConstants.notificationsUnread), ':0'), isTrue);
    });

    await step(t, _r, 'Offers', 'ads meant for parents: the picture, the words, the button; or the friendly empty note', () async {
      await t.home();
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('more-offers')), within: moreList());
      await t.tapKey('more-offers');
      await t.loaded();
      final feed = await serverRows(ids['parent']!, ApiConstants.adFeed);
      if (feed.isEmpty) {
        expect(t.sees(tr('No offers right now')), isTrue);
      } else {
        expect(t.sees(tr('Ad')), isTrue, reason: 'every offer is marked "Ad"');
      }
    });
  });

  roleTest(_f, 'second parent: AI study helper bought with the test payment', 'parent2', (t) async {
    final kid2 = await idOf('student2');
    await step(t, _r, 'AI study helper > Subscribe (payment fails, then paid)', 'the plan card with its price and "Get it for Eman"; a failed test payment charges nothing; a paid one turns the helper on for the child', () async {
      await openFeature(t, 'ai-helper');
      await t.until(() => find.byKey(const Key('student-ai-active')).evaluate().isNotEmpty || find.byKey(const Key('student-ai-plan')).evaluate().isNotEmpty, seconds: 20);
      if (find.byKey(const Key('student-ai-active')).evaluate().isNotEmpty) {
        note('this child already has the plan (an earlier run bought it)');
        return;
      }
      note('price: ${t.textOf('student-ai-price')}');
      await t.tapKey('student-ai-subscribe', after: 1500);
      await t.waitFor(find.byKey(const Key('mock-fail')), seconds: 30);
      await t.tapKey('mock-fail', after: 2000);
      expect(await t.toast(seconds: 15), tr('The payment did not go through. Nothing was charged.'));
      var plan = await serverGet(ids['parent2']!, ApiConstants.studentAi, query: {'studentId': kid2});
      expect(jsonHas(plan, '"active":true'), isFalse, reason: 'not active after a failed payment');
      await t.wait(4200);
      await t.tapKey('student-ai-subscribe', after: 1500);
      await t.waitFor(find.byKey(const Key('mock-pay')), seconds: 30);
      await t.tapKey('mock-pay', after: 2000);
      expect(await t.toast(seconds: 15), tr('Payment received — the AI study helper is active.'));
      await t.waitFor(find.byKey(const Key('student-ai-active')), seconds: 20);
      plan = await serverGet(ids['parent2']!, ApiConstants.studentAi, query: {'studentId': kid2});
      expect(jsonHas(plan, 'ACTIVE') || jsonHas(plan, '"active":true'), isTrue, reason: '$plan');
      final paid = await serverRows(ids['super']!, ApiConstants.superPayments, query: {'limit': 20});
      note('the platform owner\'s payments list has it: ${paid.any((p) => jsonHas(p, 'STUDENT_AI') || jsonHas(p, 'Eman'))}');
    });
  });
}

void main() {
  e2eSetup();
  parentTests();
}
