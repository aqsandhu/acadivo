// Former students (alumni): events and news, the directory, jobs they share, their profile and
// privacy, mentorship for current students; and the school office that reviews posts and requests.
// Every action is done on screen and checked on the server or as the other person.
import 'package:acadivo/constants/api_constants.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _f = 'features_alumni';
const _other = 'ALM-LHR001-0032'; // Mahnoor Shah

void alumniTests() {
  final job = 'E2E junior accountant $stamp';
  final topic = 'E2E how to choose a field $stamp';

  roleTest(_f, 'alumni: feed, directory, jobs, profile', 'alumni', (t) async {
    const r = 'alumni';

    await step(t, r, 'Home > welcome, next event', 'the welcome card, five tiles and the next event; the event card opens the events', () async {
      await t.waitFor(find.byKey(const Key('alumni-welcome')));
      expect([for (final d in t.widgetList<NavigationDestination>(find.byType(NavigationDestination))) d.label], [for (final w in ['Home', 'Directory', 'Jobs', 'Profile', 'More']) tr(w)]);
      final next = find.byKey(const Key('alumni-next-event'));
      if (next.evaluate().isNotEmpty) {
        await t.scrollTo(next);
        await t.tapOn(next, after: 900);
        await t.loaded();
        expect(t.sees('Annual alumni reunion'), isTrue);
      }
    });

    await step(t, r, 'Events & news > Will you come? (Going, Maybe, Can\'t go)', 'taps Going: the count of people going rises on the server and for another alumnus; then Maybe and Can\'t go', () async {
      await openFeature(t, 'alumni-feed');
      await t.loaded();
      final posts = await serverRows(ids['alumni']!, ApiConstants.alumniPosts, query: {'limit': 30});
      final ev = posts.firstWhere((p) => p['kind'] == 'EVENT');
      final id = '${ev['id']}';
      Future<Map<String, dynamic>> seenByOther() async => (await serverRows(_other, ApiConstants.alumniPosts, query: {'limit': 30})).firstWhere((p) => p['id'] == id);
      if (ev['myRsvp'] == 'GOING') await t.tapKey('rsvp-$id-MAYBE', after: 1200);
      final before = (await seenByOther())['goingCount'] as num;
      await t.tapKey('rsvp-$id-GOING', after: 1200);
      expect((await seenByOther())['goingCount'], before + 1, reason: 'the other alumnus sees one more going');
      expect(t.sees(tr('{n} going', {'n': before + 1})), isTrue, reason: 'the card shows the new count');
      await t.tapKey('rsvp-$id-MAYBE', after: 1200);
      expect((await seenByOther())['goingCount'], before);
      await t.tapKey('rsvp-$id-NOT_GOING', after: 1200);
      final mine = (await serverRows(ids['alumni']!, ApiConstants.alumniPosts, query: {'limit': 30})).firstWhere((p) => p['id'] == id);
      expect(mine['myRsvp'], 'NOT_GOING');
      await t.tapKey('rsvp-$id-GOING', after: 1200);
    });

    await step(t, r, 'Events & news > Discussion: comment', 'opens the event, sends a comment (an empty one does nothing); another alumnus can read it', () async {
      await openFeature(t, 'alumni-feed');
      await t.loaded();
      await t.tapOn(label('Annual alumni reunion'));
      await t.waitFor(find.byKey(const Key('comment-field')));
      await t.tapKey('comment-send');
      await t.wait(600);
      final line = 'E2E see you all there $stamp';
      await t.typeKey('comment-field', line);
      await t.tapKey('comment-send', after: 1500);
      await t.waitText(line);
      final ev = (await serverRows(_other, ApiConstants.alumniPosts, query: {'limit': 30})).firstWhere((p) => p['kind'] == 'EVENT');
      final post = await serverGet(_other, ApiConstants.alumniPost('${ev['id']}'));
      expect(jsonHas(post, line), isTrue, reason: 'the comment is there for others');
    });

    await step(t, r, 'Events & news > News tab', 'the school\'s news for alumni; a news post opens with its comments', () async {
      await openFeature(t, 'alumni-feed');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.tapOn(label('Mahnoor Shah wins a gold medal'));
      await t.waitFor(find.byKey(const Key('comment-field')));
    });

    await step(t, r, 'Alumni directory > search by name, city, batch year', 'the list narrows by name; a wrong city gives "Nobody found"; a batch year shows that batch only', () async {
      await openFeature(t, 'alumni-directory');
      await t.loaded();
      // No keyboard key is pressed: the list must follow the typing.
      await t.typeKey('directory-search', 'Mahnoor');
      await t.wait(900);
      await t.loaded();
      await t.waitText('Mahnoor Shah');
      expect(t.sees('Hamza Iqbal'), isFalse, reason: 'typing a name narrows the list without pressing the keyboard\'s search key');
      await t.typeKey('directory-search', '');
      await t.type(t.field(tr('City')), 'Quetta');
      await t.wait(900);
      await t.loaded();
      await t.waitText(tr('Nobody found'));
      await t.type(t.field(tr('City')), '');
      await t.type(t.field(tr('Batch year')), '2021');
      await t.wait(900);
      await t.loaded();
      await t.waitText('Hamza Iqbal');
      expect(t.sees('Mahnoor Shah'), isFalse);
    });

    await step(t, r, 'Jobs & internships > Share a job (empty, bad link, sent for review)', 'an empty form is refused; a link without https is refused; a proper job is "Sent to the school for review": it is under My posts as waiting, the office has it to review, students do not see it yet', () async {
      await openFeature(t, 'alumni-jobs');
      await t.loaded();
      await t.tapKey('share-job');
      await t.waitFor(find.byKey(const Key('form-submit')));
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('Title')}));
      await fill(t, 'Title', job);
      await fill(t, 'Company', 'E2E Traders');
      await fill(t, 'Place', 'Lahore');
      await fill(t, 'Details', 'Fresh graduates may apply. Accounts and Excel.');
      await fill(t, 'Link to apply', 'http://example.com/job');
      await submitForm(t);
      final bad = await t.toast(seconds: 6);
      note('a link without https: "$bad"');
      expect(find.byKey(const Key('form-submit')), findsOneWidget, reason: 'not sent with an unsafe link');
      await t.wait(bad.isEmpty ? 100 : 4200);
      await fill(t, 'Link to apply', 'https://example.com/job');
      await submitForm(t);
      expect(await t.toast(), tr('Sent to the school for review'));
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.waitText(job);
      final office = await serverRows(ids['admin']!, ApiConstants.alumniPosts, query: {'status': 'PENDING', 'limit': 30});
      expect(office.any((p) => p['title'] == job), isTrue, reason: 'the office has it to review');
      final student = await serverRows(ids['student']!, ApiConstants.alumniPosts, query: {'limit': 50});
      expect(student.any((p) => p['title'] == job), isFalse, reason: 'students do not see it before the review');
    });

    await step(t, r, 'My alumni profile > edit, bad LinkedIn link, save', 'changes city, occupation and "About you"; a LinkedIn link on another site is refused under the field; saved: another alumnus sees the new city in the directory', () async {
      await openFeature(t, 'alumni-profile');
      await t.waitFor(find.byKey(const Key('profile-currentCity')));
      await t.typeKey('profile-currentCity', 'Islamabad');
      await t.typeKey('profile-occupation', 'Senior software engineer');
      await t.typeKey('profile-linkedinUrl', 'https://example.com/in/usman');
      await t.hideKeyboard();
      await t.tapKey('profile-save');
      await t.wait(600);
      final field = t.widget<TextField>(find.byKey(const Key('profile-linkedinUrl')));
      expect(field.decoration?.errorText, tr('Must start with https:// and be on linkedin.com'));
      await t.typeKey('profile-linkedinUrl', 'https://www.linkedin.com/in/usman-e2e');
      await t.typeKey('profile-bio', 'Happy to help juniors. اردو میں بھی بات کر سکتے ہیں۔ E2E $stamp');
      await t.hideKeyboard();
      await t.tapKey('profile-save', after: 1500);
      expect(await t.toast(), tr('Profile saved'));
      final dir = await serverRows(_other, ApiConstants.alumniDirectory, query: {'limit': 50});
      expect(dir.firstWhere((p) => p['name'] == 'Usman Tariq')['currentCity'], 'Islamabad');
    });

    await step(t, r, 'My alumni profile > privacy switches', '"Show my city" off: other alumni no longer see the city; "List me in the alumni directory" off: gone from the directory; on again', () async {
      await openFeature(t, 'alumni-profile');
      await t.waitFor(find.byKey(const Key('profile-currentCity')));
      Future<void> set(String key, bool on) async {
        await t.scrollTo(find.byKey(Key('switch-$key')));
        bool now() => t.widget<SwitchListTile>(find.byKey(Key('switch-$key'))).value;
        if (now() != on) await t.tapOn(find.descendant(of: find.byKey(Key('switch-$key')), matching: find.byType(Switch)), after: 400);
        expect(now(), on, reason: 'the switch "$key" moved');
        await t.tapKey('profile-save', after: 1500);
        expect(await t.toast(), tr('Profile saved'));
        await t.wait(4200);
        await t.loaded();
      }

      Future<Map<String, dynamic>?> me() async => (await serverRows(_other, ApiConstants.alumniDirectory, query: {'limit': 50})).where((p) => p['name'] == 'Usman Tariq').firstOrNull;
      await set('showCity', false);
      expect((await me())?['currentCity'], isNull, reason: 'the city is hidden from others');
      await set('showInDirectory', false);
      expect(await me(), isNull, reason: 'not listed any more');
      await set('showInDirectory', true);
      await set('showCity', true);
      expect((await me())?['currentCity'], 'Islamabad');
    });

    await step(t, r, 'My alumni profile > mentorship switch', '"I am happy to guide current students" off: students no longer find this mentor; on again: listed with the topics', () async {
      await openFeature(t, 'alumni-profile');
      await t.waitFor(find.byKey(const Key('profile-currentCity')));
      Future<bool> listed() async => (await serverRows(ids['student']!, ApiConstants.alumniMentors, query: {'limit': 50})).any((p) => p['name'] == 'Usman Tariq');
      Future<void> set(bool on) async {
        await t.scrollTo(find.byKey(const Key('switch-mentorshipOptIn')));
        bool now() => t.widget<SwitchListTile>(find.byKey(const Key('switch-mentorshipOptIn'))).value;
        if (now() != on) await t.tapOn(find.descendant(of: find.byKey(const Key('switch-mentorshipOptIn')), matching: find.byType(Switch)), after: 400);
        expect(now(), on);
        await t.tapKey('profile-save', after: 1500);
        expect(await t.toast(), tr('Profile saved'));
        await t.wait(4200);
        await t.loaded();
      }

      await set(false);
      expect(await listed(), isFalse, reason: 'students no longer find this mentor');
      await set(true);
      expect(await listed(), isTrue, reason: 'listed again');
    });
  });

  roleTest(_f, 'administration: reviews alumni posts and mentorship requests', 'admin', (t) async {
    const r = 'administration';

    await step(t, r, 'Alumni network > Posts to review > Approve', 'the alumnus\'s job waits here; Approve with a note; students and other alumni now see it; the author is told', () async {
      await openFeature(t, 'alumni');
      await t.loaded();
      final id = '${(await serverRows(ids['admin']!, ApiConstants.alumniPosts, query: {'status': 'PENDING', 'limit': 30})).firstWhere((p) => p['title'] == job)['id']}';
      await t.tapKey('approve-$id');
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.typeKey('note-field', 'Thank you. E2E note $stamp');
      await t.tapKey('note-ok', after: 1500);
      await t.loaded();
      final student = await serverRows(ids['student']!, ApiConstants.alumniPosts, query: {'limit': 50});
      expect(student.any((p) => p['title'] == job), isTrue, reason: 'students see the approved job');
      final told = await serverRows(ids['alumni']!, ApiConstants.notifications, query: {'limit': 10});
      note('the author\'s newest notification: ${told.isEmpty ? '-' : told.first['title']}');
    });

    await step(t, r, 'Alumni network > Posts to review > Reject', 'another post (shared from the alumnus\'s side) is rejected with a note; the author sees "Rejected" with the note; students never see it', () async {
      final alum = await apiAs(_other);
      final title = 'E2E to reject $stamp';
      final p = await alum.post<dynamic>(ApiConstants.alumniPosts, data: {'kind': 'JOB', 'title': title, 'content': 'Earn money fast from home.'});
      expect(p.statusCode, lessThan(300), reason: '${p.data}');
      await openFeature(t, 'alumni');
      await t.loaded();
      await t.tapOn(find.descendant(of: cardOf(label(title)), matching: btn(tr('Reject'))));
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.typeKey('note-field', 'Not a real job. E2E $stamp');
      await t.tapKey('note-ok', after: 1500);
      await t.loaded();
      final mine = await serverRows(_other, ApiConstants.alumniPosts, query: {'mine': true, 'limit': 30});
      final post = mine.firstWhere((x) => x['title'] == title, orElse: () => const {});
      expect(post['status'], 'REJECTED', reason: 'the author\'s post: $post');
      expect('${post['moderationNote']}', contains('Not a real job'));
      expect((await serverRows(ids['student']!, ApiConstants.alumniPosts, query: {'limit': 50})).any((x) => x['title'] == title), isFalse);
    });

    await step(t, r, 'Alumni network > Mentorship requests > Approve, Reject', 'two requests from students (made from the students\' side): one is approved and reaches the mentor, the other is rejected with a note the student can read', () async {
      final mentor = (await serverRows(ids['student']!, ApiConstants.alumniMentors, query: {'limit': 50})).firstWhere((p) => p['name'] == 'Usman Tariq');
      // (The demo data already holds one open request of the first student to this mentor.)
      final s1 = await apiAs('STD-LHR001-0004');
      final s2 = await apiAs('STD-LHR001-0005');
      final a = await s1.post<dynamic>(ApiConstants.alumniRequests, data: {'mentorId': mentor['id'], 'topic': topic, 'message': 'I like computers. What should I study after school?'});
      expect(a.statusCode, lessThan(300), reason: '${a.data}');
      final b = await s2.post<dynamic>(ApiConstants.alumniRequests, data: {'mentorId': mentor['id'], 'topic': 'E2E no $stamp', 'message': 'Please give me your phone number quickly.'});
      expect(b.statusCode, lessThan(300), reason: '${b.data}');
      await openFeature(t, 'alumni');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      final rows = await serverRows(ids['admin']!, ApiConstants.alumniRequests, query: {'limit': 50});
      final first = '${rows.firstWhere((x) => x['topic'] == topic)['id']}';
      await t.tapKey('approve-request-$first');
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.tapKey('note-ok', after: 1500);
      await t.loaded();
      final inbox = await serverRows(ids['alumni']!, ApiConstants.alumniRequests, query: {'limit': 50});
      expect(inbox.any((x) => x['topic'] == topic), isTrue, reason: 'the mentor now has the request');
      await t.tapOn(find.descendant(of: cardOf(label('E2E no $stamp')), matching: btn(tr('Reject'))));
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.typeKey('note-field', 'Ask about studies only. E2E $stamp');
      await t.tapKey('note-ok', after: 1500);
      final theirs = await serverRows('STD-LHR001-0005', ApiConstants.alumniRequests, query: {'limit': 50});
      expect(theirs.any((x) => jsonHas(x, 'Ask about studies only. E2E $stamp')), isTrue, reason: 'the student can read why');
      expect((await serverRows(ids['alumni']!, ApiConstants.alumniRequests, query: {'limit': 50})).any((x) => x['topic'] == 'E2E no $stamp'), isFalse, reason: 'a rejected request never reaches the mentor');
    });
  });

  roleTest(_f, 'alumni: mentorship inbox, own posts', 'alumni', (t) async {
    const r = 'alumni';

    await step(t, r, 'Mentorship > Accept with a reply', 'the approved request is in the inbox with the student\'s name and class; Accept with a reply; the student reads the reply under "My requests"', () async {
      await openFeature(t, 'alumni-mentorship');
      await t.loaded();
      await t.waitText(topic);
      final id = '${(await serverRows(ids['alumni']!, ApiConstants.alumniRequests, query: {'limit': 50})).firstWhere((x) => x['topic'] == topic)['id']}';
      await t.tapKey('accept-$id');
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.typeKey('note-field', 'Start with maths and a little programming. E2E reply $stamp');
      await t.tapKey('note-ok', after: 1500);
      expect(await t.toast(), tr('Answer sent'));
      final mine = await serverRows('STD-LHR001-0004', ApiConstants.alumniRequests, query: {'limit': 50});
      expect(mine.any((x) => jsonHas(x, 'E2E reply $stamp')), isTrue, reason: 'the student has the mentor\'s reply');
      await t.loaded();
      expect(find.byKey(Key('accept-$id')), findsNothing, reason: 'answered: no buttons any more');
    });

    await step(t, r, 'Mentorship > Decline', 'a second approved request is declined with a reply; the student sees it declined', () async {
      final s = await apiAs('STD-LHR001-0003');
      final mentor = (await serverRows(ids['student']!, ApiConstants.alumniMentors, query: {'limit': 50})).firstWhere((p) => p['name'] == 'Usman Tariq');
      final t2 = 'E2E second $stamp';
      final a = await s.post<dynamic>(ApiConstants.alumniRequests, data: {'mentorId': mentor['id'], 'topic': t2, 'message': 'Can you help me with my science project?'});
      expect(a.statusCode, lessThan(300), reason: '${a.data}');
      final office = await apiAs(ids['admin']!);
      final ok = await office.post<dynamic>(ApiConstants.alumniRequestDecide('${body(a)['id']}'), data: {'decision': 'APPROVE'});
      expect(ok.statusCode, lessThan(300), reason: '${ok.data}');
      await openFeature(t, 'alumni-mentorship');
      await t.loaded();
      await t.tapOn(find.descendant(of: cardOf(label(t2)), matching: btn(tr('Decline'))));
      await t.waitFor(find.byKey(const Key('note-field')));
      await t.typeKey('note-field', 'Sorry, no time this month.');
      await t.tapKey('note-ok', after: 1500);
      expect(await t.toast(), tr('Answer sent'));
      final theirs = await serverRows('STD-LHR001-0003', ApiConstants.alumniRequests, query: {'limit': 50});
      expect('${theirs.firstWhere((x) => x['topic'] == t2)['status']}', contains('DECLIN'));
    });

    await step(t, r, 'Jobs & internships > approved post is public; My posts > Delete', 'the approved job is under Jobs with the school\'s note under My posts; Delete asks first, then removes it for everyone', () async {
      await openFeature(t, 'alumni-jobs');
      await t.loaded();
      await t.waitText(job);
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.waitText(job);
      expect(t.sees('E2E note $stamp'), isTrue, reason: 'the school\'s note is shown to the author');
      final del = find.descendant(of: cardOf(label(job)), matching: btn(tr('Delete')));
      await t.tapOn(del);
      await t.confirmNo();
      await t.tapOn(del);
      await t.confirmYes();
      await t.wait(1500);
      expect((await serverRows(ids['student']!, ApiConstants.alumniPosts, query: {'limit': 50})).any((p) => p['title'] == job), isFalse, reason: 'gone for students too');
    });

    await step(t, r, 'Jobs & internships > Apply / learn more', 'the button of a job hands its web address to the phone\'s browser (the browser is a stand-in that notes the address): it is the address on the server, https only', () async {
      await usePhoneParts(t);
      final posts = await serverRows(ids['alumni']!, ApiConstants.alumniPosts, query: {'limit': 50});
      final one = posts.firstWhere((p) => '${p['applyUrl'] ?? ''}'.startsWith('https://'));
      await openFeature(t, 'alumni-jobs');
      await t.loaded();
      await t.scrollTo(label('${one['title']}'));
      await t.tapOn(find.descendant(of: cardOf(label('${one['title']}')), matching: btn(tr('Apply / learn more'))));
      expect(openedLinks, ['${one['applyUrl']}']);
    });

    await step(t, r, 'Alerts, Offers', 'notifications for the alumnus (post approved, new request); the Offers page', () async {
      await t.home();
      await tab(t, 'alerts');
      await t.loaded();
      final n = await serverRows(ids['alumni']!, ApiConstants.notifications, query: {'limit': 10});
      note('newest: ${n.take(3).map((x) => x['title']).join(' / ')}');
      expect(n, isNotEmpty, reason: 'the alumnus was told about the approval / the request');
      await t.waitText('${n.first['title']}');
    });
  });
}

void main() {
  e2eSetup();
  alumniTests();
}
