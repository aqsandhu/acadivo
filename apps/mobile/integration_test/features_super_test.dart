// The platform owner (super admin): every screen operated, the outcome checked on the server.
// See support/e2e.dart for how to run.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _r = 'super admin';
const _f = 'features_super';

void superTests() {
  final school = 'E2E School $stamp';
  final ref = 'E2E-REF-$stamp';
  var code = '';
  var principalId = '';
  var tempPassword = '';

  roleTest(_f, 'super admin: home, schools, plans and payments', 'super', (t) async {
    fakeClipboard(t);

    await step(t, _r, 'Home > numbers and tiles', 'reads the platform numbers; a daily tile opens its screen', () async {
      expect(t.sees(tr('Platform in numbers')), isTrue);
      await t.tapKey('feature-schools');
      await t.waitFor(find.byKey(const Key('schools-banner')));
      await t.back();
      await t.waitFor(find.byKey(const Key('feature-schools')));
    });

    await step(t, _r, 'Schools > search and status filter', 'types a name, taps Active / Suspended / All', () async {
      await openFeature(t, 'schools');
      await t.type(t.field(tr('Search schools')), 'Quaid');
      await t.loaded();
      expect(t.sees('Quaid-e-Azam Science College'), isTrue);
      expect(t.sees('Allama Iqbal Public School'), isFalse, reason: 'search hides the other school');
      await t.type(t.field(tr('Search schools')), '');
      await t.loaded();
      await tapChip(t, 'Suspended');
      await t.loaded();
      await t.waitText(tr('No schools found'));
      expect(t.sees('Allama Iqbal Public School'), isFalse, reason: 'no school is suspended');
      await tapChip(t, 'Active');
      await t.loaded();
      await t.waitText('Allama Iqbal Public School');
      await tapChip(t, 'All');
    });

    await step(t, _r, 'Schools > Add school (empty form)', 'presses Next with nothing typed', () async {
      await openFeature(t, 'schools');
      await t.tapKey('add-school');
      await nextStep(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('School name')}));
      await t.back();
    });

    await step(t, _r, 'Schools > Add school', 'three steps; the hand-over card shows code, principal ID and password; the school is on the server', () async {
      await openFeature(t, 'schools');
      await t.tapKey('add-school');
      await fill(t, 'School name', school);
      await choose(t, 'type', 'ACADEMY');
      await nextStep(t);
      await fill(t, 'City', 'Multan');
      await fill(t, 'Address', '12 Test Road, Multan');
      await fill(t, 'School phone', '0614500${stamp.padLeft(5, '0').substring(0, 4)}');
      await fill(t, 'School email', 'office$stamp@e2e-school.pk');
      await nextStep(t);
      await fill(t, 'Principal first name', 'Dummy');
      await fill(t, 'Principal last name', 'Principal$stamp');
      await fill(t, 'Principal email', 'principal$stamp@e2e-school.pk');
      await fill(t, 'Principal mobile number', '03$stamp${stamp.substring(0, 4)}'.padRight(11, '7').substring(0, 11));
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      code = t.textOf('handover-value-0');
      principalId = t.textOf('handover-value-1');
      tempPassword = t.textOf('handover-value-2');
      expect(code, startsWith('MU'), reason: 'the code is made from the city');
      expect(principalId, startsWith('PRN-$code'));
      expect(tempPassword.length, greaterThanOrEqualTo(8));
      await t.tapKey('handover-copy');
      if (!onDevice) expect(lastCopied, contains(principalId), reason: '"Copy all" puts the ID on the clipboard');
      await t.tapKey('handover-done');
      await t.loaded();
      await t.waitText(school);
      final rows = await serverRows(ids['super']!, ApiConstants.superSchools, query: {'limit': 100});
      expect(rows.any((s) => s['name'] == school && s['code'] == code), isTrue, reason: 'the new school is on the server');
      // The password that was handed over is right; it is temporary, so the principal must choose an own one.
      expect(await signInAnswer(principalId, tempPassword), 'PASSWORD_SETUP_REQUIRED');
    });

    await step(t, _r, 'Schools > Suspend and Activate', 'suspends the new school with a reason (its principal can no longer sign in), then activates it', () async {
      await openFeature(t, 'schools');
      await t.type(t.field(tr('Search schools')), school);
      await t.loaded();
      await t.tapOn(label(school));
      await t.tapKey('school-suspend');
      await t.type(find.descendant(of: find.byType(AlertDialog), matching: find.byType(TextField)), 'E2E fee not paid');
      await t.confirmYes();
      expect(await t.toast(), tr('School updated'));
      await t.loaded();
      await t.waitText(tr('Suspended'));
      expect(await signInAnswer(principalId, tempPassword), isNot(anyOf('OK', 'PASSWORD_SETUP_REQUIRED')), reason: 'nobody of a suspended school signs in');
      await t.tapOn(label(school));
      await t.waitText('E2E fee not paid'); // the reason is shown on the sheet
      await t.tapKey('school-activate');
      await t.confirmYes();
      await t.loaded();
      expect(await signInAnswer(principalId, tempPassword), 'PASSWORD_SETUP_REQUIRED', reason: 'active again');
    });

    await step(t, _r, 'Schools > Change or renew plan (payment)', 'puts the new school on Basic, monthly, paid by JazzCash; the payment is saved', () async {
      await openFeature(t, 'schools');
      await t.type(t.field(tr('Search schools')), school);
      await t.loaded();
      await t.tapOn(label(school));
      await t.tapKey('school-plan');
      await choose(t, 'billingCycle', 'MONTHLY');
      await t.tapOn(chipOfStart('${tr('Basic')} — '));
      await nextStep(t);
      await t.waitFor(find.byKey(const Key('assign-summary')));
      expect(t.sees('2,999'), isTrue, reason: 'the monthly price of Basic is shown and filled in');
      await choose(t, 'paymentMethod', 'JAZZCASH');
      await submitForm(t); // no reference yet
      await t.waitText(tr('Please enter: {field}', {'field': tr('Reference / transaction ID')}));
      await fill(t, 'Reference / transaction ID', ref);
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      expect(t.widget<Text>(find.byKey(const Key('success-title'))).data, tr('Payment recorded'));
      await t.tapKey('success-done');
      await t.loaded();
      final pay = await serverRows(ids['super']!, ApiConstants.superPayments, query: {'q': ref, 'limit': 20});
      expect(pay.any((p) => jsonHas(p, ref) && jsonHas(p, '2999')), isTrue, reason: 'payment $ref of Rs 2,999 is in the ledger');
    });

    await step(t, _r, 'Payments received > search, kind filter, total', 'finds the payment by its reference; filters School plan / Student AI', () async {
      await openFeature(t, 'payments');
      await t.waitFor(find.byKey(const Key('payments-total')));
      await t.type(t.field(tr('Reference or school')), ref);
      await t.loaded();
      await t.waitText(ref);
      final demo = rowsOf(await (await apiAs(ids['super']!)).get<dynamic>(ApiConstants.superPayments, queryParameters: {'q': 'JC-LHR001', 'limit': 5}));
      final demoRef = RegExp(r'JC-LHR001-\d{6}-01').firstMatch('$demo')!.group(0)!; // named after the month of the demo data
      expect(t.sees(demoRef), isFalse);
      await t.type(t.field(tr('Reference or school')), '');
      await tapChip(t, 'Student AI');
      await t.loaded();
      await t.waitText(demoRef);
      expect(t.sees(ref), isFalse, reason: 'a school payment is not under Student AI');
      await tapChip(t, 'School plan');
      await t.loaded();
      await t.waitText(ref);
    });

    await step(t, _r, 'Payments received > Record payment (school plan, same reference)', 'records a second payment with the same reference: the app asks before saving it twice', () async {
      await openFeature(t, 'payments');
      await t.tapKey('record-payment');
      await t.tapKey('record-school');
      // Up to 8 schools are chips; more open a sheet with search.
      await t.until(() => find.byKey(const Key('field-schoolId')).evaluate().isNotEmpty || chipOfStart(school).evaluate().isNotEmpty);
      if (find.byKey(const Key('field-schoolId')).evaluate().isNotEmpty) {
        await t.tapKey('field-schoolId');
        await t.typeKey('choice-search', school);
        await t.tapOn(find.descendant(of: find.byType(BottomSheet), matching: find.textContaining(school)));
      } else {
        await t.tapOn(chipOfStart(school));
      }
      await t.tapOn(chipOfStart('${tr('Standard')} — '));
      await t.tapKey('field-extend');
      await nextStep(t);
      await choose(t, 'paymentMethod', 'JAZZCASH');
      await fill(t, 'Reference / transaction ID', ref);
      await submitForm(t);
      await t.waitText(tr('This reference was already recorded'));
      await t.confirmNo();
      await t.until(() => find.byType(AlertDialog).evaluate().isEmpty, seconds: 5);
      note('after "Cancel": ${await t.toast()} / dialog still open: ${find.byType(AlertDialog).evaluate().isNotEmpty}');
      await fill(t, 'Reference / transaction ID', '$ref-B');
      note('typed: ${t.texts().where((x) => x.startsWith('[typed')).join(' ')}');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('success-title')), seconds: 30);
      await t.tapKey('success-done');
      final pay = await serverRows(ids['super']!, ApiConstants.superPayments, query: {'q': '$ref-B', 'limit': 20});
      expect(pay, isNotEmpty);
    });

    await step(t, _r, 'Platform plans > Subscriptions tab, filters, cancel', 'filters the list and cancels the new school\'s subscription', () async {
      await openFeature(t, 'plans');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.waitText(school);
      await tapChip(t, 'Expired');
      await t.loaded();
      expect(t.sees(school), isFalse);
      await tapChip(t, 'Active');
      await t.loaded();
      await t.tapOn(label(school));
      await t.tapKey('sub-cancel');
      await t.confirmYes();
      expect(await t.toast(), tr('Subscription cancelled'));
      await tapChip(t, 'Cancelled');
      await t.loaded();
      await t.waitText(school);
    });

    await step(t, _r, 'Platform plans > New plan, change plan', 'makes a plan, then changes its price; the server has the new price', () async {
      await openFeature(t, 'plans');
      await t.scrollTo(find.byKey(const Key('plan-add')));
      await t.tapKey('plan-add');
      await fill(t, 'Plan name', 'E2E Plan $stamp');
      await choose(t, 'tier', 'PREMIUM');
      await fill(t, 'Price per month (Rs)', '19999');
      await fill(t, 'Price per year (Rs)', '199990');
      await fill(t, 'Features (one per line)', 'E2E feature one\nE2E feature two');
      await submitForm(t);
      final said = await t.toast();
      final plans = await serverRows(ids['super']!, ApiConstants.superPlans);
      final made = plans.where((p) => p['name'] == 'E2E Plan $stamp');
      if (made.isEmpty) {
        // One plan per level: the app must say so instead of saving nothing silently.
        expect(said, isNotEmpty, reason: 'a refused plan must say why');
        note('new plan refused: "$said"');
        await t.back();
      } else {
        expect(said, tr('Plan saved'));
      }
      // Change the price of Basic and put it back.
      await openFeature(t, 'plans');
      await t.tapOn(find.descendant(of: find.byKey(const Key('plan-card-BASIC')), matching: find.text(tr('Change plan'))));
      await fill(t, 'Price per month (Rs)', '3100');
      await submitForm(t);
      expect(await t.toast(), tr('Plan saved'));
      var basic = (await serverRows(ids['super']!, ApiConstants.superPlans)).firstWhere((p) => p['tier'] == 'BASIC' && p['name'] != 'E2E Plan $stamp');
      expect('${basic['priceMonthly']}', contains('3100'));
      await t.loaded();
      await t.waitText('3,100');
      await t.tapOn(find.descendant(of: find.byKey(const Key('plan-card-BASIC')), matching: find.text(tr('Change plan'))));
      await fill(t, 'Price per month (Rs)', '2999');
      await submitForm(t);
      await t.toast();
      basic = (await serverRows(ids['super']!, ApiConstants.superPlans)).firstWhere((p) => p['tier'] == 'BASIC' && p['name'] != 'E2E Plan $stamp');
      expect('${basic['priceMonthly']}', contains('2999'));
    });
  });

  roleTest(_f, 'super admin: announcement, ads, AI, analytics, team', 'super', (t) async {
    fakeClipboard(t);
    final title = 'E2E announcement $stamp';

    await step(t, _r, 'System announcement > send', 'sends an urgent announcement to teachers; a teacher has it, a student has not', () async {
      await openFeature(t, 'announcement');
      await submitForm(t);
      await t.waitText(tr('Please enter: {field}', {'field': tr('Title')}));
      await fill(t, 'Title', title);
      await fill(t, 'Message', 'Server maintenance tonight at 11 pm. اردو متن بھی');
      await choose(t, 'role', 'TEACHER');
      await t.tapKey('field-urgent');
      await submitForm(t);
      final said = await t.toast();
      expect(said, isNotEmpty);
      await t.wait(1500);
      final teacher = await serverRows(ids['teacher']!, ApiConstants.notifications, query: {'limit': 30});
      expect(teacher.any((n) => jsonHas(n, title)), isTrue, reason: 'the teacher got "$title" (the app said: $said)');
      final student = await serverRows(ids['student']!, ApiConstants.notifications, query: {'limit': 30});
      expect(student.any((n) => jsonHas(n, title)), isFalse, reason: 'students were not chosen');
    });

    final ad = 'E2E offer $stamp';
    await step(t, _r, 'Advertisements > New ad', 'makes an ad for parents and publishes it; a parent\'s Offers has it', () async {
      await openFeature(t, 'ads');
      await t.waitFor(find.byKey(const Key('ads-banner')));
      await t.tapKey('ad-new');
      await fill(t, 'Title', ad);
      await fill(t, 'Description', 'School bags at half price this week.');
      await fill(t, 'Button text', 'See bags');
      await fill(t, 'Link to open (https)', 'https://example.com/bags');
      await choose(t, 'role', 'PARENT');
      await submitForm(t);
      expect(await t.toast(), tr('Advertisement saved'));
      await t.loaded();
      await t.waitText(ad);
      final feed = await serverRows(ids['parent']!, ApiConstants.adFeed);
      expect(feed.any((a) => jsonHas(a, ad)), isTrue, reason: 'the parent\'s offers have the ad');
    });

    await step(t, _r, 'Advertisements > Pause and Resume', 'pauses the ad (parents no longer get it), resumes it', () async {
      await openFeature(t, 'ads');
      Finder button(String en) => find.descendant(
          of: find.ancestor(of: label(ad), matching: find.byWidgetPredicate((w) => w.runtimeType.toString() == 'AppCard')).first,
          matching: find.text(tr(en)));
      await t.scrollTo(label(ad));
      await t.tapOn(button('Pause'));
      await t.loaded();
      await t.waitFor(button('Resume'));
      var feed = await serverRows(ids['parent']!, ApiConstants.adFeed);
      expect(feed.any((a) => jsonHas(a, ad)), isFalse, reason: 'a paused ad is not shown');
      await t.tapOn(button('Resume'));
      await t.loaded();
      await t.waitFor(button('Pause'));
      feed = await serverRows(ids['parent']!, ApiConstants.adFeed);
      expect(feed.any((a) => jsonHas(a, ad)), isTrue);
    });

    await step(t, _r, 'Advertisements > New ad > picture', '"Add a picture" > Photo (handed over by a stand-in for the phone\'s gallery): it is shown with a cross to remove it, removed, added again; the ad is published with it: a parent\'s Offers has the ad with the picture, and the picture loads', () async {
      await usePhoneParts(t);
      final title = 'E2E picture ad $stamp';
      await openFeature(t, 'ads');
      await t.waitFor(find.byKey(const Key('ads-banner')));
      await t.tapKey('ad-new');
      await fill(t, 'Title', title);
      await fill(t, 'Description', 'With a picture.');
      await t.hideKeyboard();
      await choose(t, 'role', 'PARENT');
      Future<void> add() async {
        await t.scrollTo(find.byKey(const Key('ad-image-pick')));
        await t.tapKey('ad-image-pick');
        await t.tapKey('pick-photo', after: 2000);
        await t.waitFor(find.byKey(const Key('ad-image-preview')), seconds: 30);
      }

      await add();
      await t.tapOn(find.byTooltip(tr('Remove')));
      expect(find.byKey(const Key('ad-image-preview')), findsNothing);
      await add();
      await submitForm(t);
      expect(await t.toast(), tr('Advertisement saved'));
      final seen = (await serverRows(ids['parent']!, ApiConstants.adFeed)).firstWhere((a) => jsonHas(a, title));
      expect(await sizeAt('${seen['imageUrl']}'), greaterThan(100), reason: 'the picture of the ad is at ${seen['imageUrl']}');
    });

    await step(t, _r, 'Platform analytics', 'opens; schools, people by role, cities and activity are drawn', () async {
      await openFeature(t, 'analytics');
      await t.waitFor(find.byKey(const Key('report-hero')));
      for (final s in ['People using the app', 'Schools by plan', 'People by role']) {
        expect(t.sees(tr(s)), isTrue, reason: s);
      }
      await t.scrollTo(find.text(tr('Activity in this time')));
    });

    await step(t, _r, 'Student AI plans > search, filter', 'searches a student, filters Active / Expired', () async {
      await openFeature(t, 'student-ai');
      await t.typeKey('student-ai-search', 'Anaya');
      await t.loaded();
      await t.waitText('Anaya Iqbal');
      await tapChip(t, 'Expired');
      await t.loaded();
      expect(t.sees('Anaya Iqbal'), isFalse);
      await tapChip(t, 'All');
    });

    await step(t, _r, 'Student AI plans > Grant or extend (free), End plan', 'gives ${ids['student2']} one free month, then ends it with a reason', () async {
      await openFeature(t, 'student-ai');
      await t.tapKey('student-ai-grant');
      await t.typeKey('grant-student-ref', ids['student2']!);
      await t.hideKeyboard();
      await t.tapKey('grant-find');
      await t.waitFor(find.byKey(const Key('grant-student')));
      await t.tapKey('grant-months-1');
      await t.tapKey('grant-kind-FREE');
      await t.waitFor(find.byKey(const Key('grant-free-hint')));
      await t.tapKey('grant-save', after: 1200);
      await t.until(() => find.byKey(const Key('success-done')).evaluate().isNotEmpty || find.byKey(const Key('student-ai-grant')).evaluate().isNotEmpty);
      if (find.byKey(const Key('success-done')).evaluate().isNotEmpty) await t.tapKey('success-done');
      await t.loaded();
      var rows = await serverRows(ids['super']!, ApiConstants.superStudentAi, query: {'q': ids['student2'], 'limit': 20});
      expect(rows.any((r) => jsonHas(r, ids['student2']!) && jsonHas(r, 'ACTIVE')), isTrue, reason: 'the plan is active on the server');
      await t.typeKey('student-ai-search', ids['student2']!);
      await t.loaded();
      await t.tapOn(find.textContaining('Eman'));
      await t.tapKey('student-ai-revoke');
      await t.typeKey('revoke-reason', 'E2E given by mistake');
      await t.confirmYes();
      expect(await t.toast(), tr('Plan ended'));
      rows = await serverRows(ids['super']!, ApiConstants.superStudentAi, query: {'q': ids['student2'], 'limit': 20});
      expect(rows.any((r) => jsonHas(r, 'ACTIVE')), isFalse, reason: 'ended on the server');
    });

    await step(t, _r, 'AI models & pricing > premium features, save', 'unticks "Online classes" as a paid feature, saves, the server has it; puts it back', () async {
      await openFeature(t, 'ai-pricing');
      await t.waitFor(find.byKey(const Key('ai-settings-save')));
      final box = find.ancestor(of: label(tr('Online classes')), matching: find.byType(CheckboxListTile));
      Future<bool> paid() async => ((await serverGet(ids['super']!, ApiConstants.superAiSettings))['premiumFeatures'] as List).contains('ONLINE_CLASSES');
      final before = await paid();
      await t.tapOn(box);
      await t.tapKey('ai-settings-save', after: 1000);
      expect(await t.toast(), tr('AI settings saved'));
      expect(await paid(), !before, reason: 'the tick is saved on the server');
      await t.tapOn(box);
      await t.tapKey('ai-settings-save', after: 1000);
      await t.toast();
      expect(await paid(), before);
    });

    await step(t, _r, 'AI models & pricing > provider, plan model, usage tab', 'chooses the Mock provider for Basic and sets its monthly requests; opens "Usage by school"', () async {
      await openFeature(t, 'ai-pricing');
      await t.scrollTo(find.byKey(const Key('ai-tier-BASIC-provider-MOCK')));
      await t.tapKey('ai-tier-BASIC-provider-MOCK');
      await t.typeKey('ai-tier-BASIC-requests', '777');
      await t.hideKeyboard();
      await t.tapKey('ai-settings-save', after: 1000);
      expect(await t.toast(), tr('AI settings saved'));
      final s = await serverGet(ids['super']!, ApiConstants.superAiSettings);
      expect(jsonHas(s, '777'), isTrue, reason: 'requests a month saved');
      await t.tapOn(find.byType(Tab).at(1));
      await t.loaded();
      await t.waitText(tr('AI requests this month'));
    });

    var memberId = '';
    await step(t, _r, 'Super admin team > Add super admin', 'makes a helper who may only manage ads; the ID is handed over', () async {
      await openFeature(t, 'team');
      await t.waitFor(find.byKey(const Key('team-banner')));
      await t.tapKey('team-add');
      await fill(t, 'First name', 'Dummy');
      await fill(t, 'Last name', 'Helper$stamp');
      await fill(t, 'Email', 'helper$stamp@e2e.pk');
      await fill(t, 'Mobile number', '0345${stamp.padLeft(7, '1')}');
      await fill(t, 'Password', 'Helper#$stamp');
      await submitForm(t);
      expect(await t.toast(), isNotEmpty, reason: 'no permission ticked: the app says so');
      await t.scrollTo(find.byKey(const Key('perm-ADS_MANAGE')));
      await t.tapKey('perm-ADS_MANAGE');
      await submitForm(t);
      await t.waitFor(find.byKey(const Key('handover-card')), seconds: 30);
      memberId = t.textOf('handover-value-0');
      expect(memberId, startsWith('SA-'));
      await t.tapKey('handover-done');
      await t.loaded();
      await t.waitText('Helper$stamp');
    });

    await step(t, _r, 'Super admin team > change permissions, block', 'gives the helper analytics too; then blocks the account (it can no longer sign in)', () async {
      await openFeature(t, 'team');
      await t.tapOn(find.textContaining('Helper$stamp'));
      await t.tapKey('perm-ANALYTICS_VIEW');
      await t.tapKey('perm-save', after: 1000);
      expect(await t.toast(), tr('Permissions saved'));
      final team = await serverRows(ids['super']!, ApiConstants.superAdmins);
      final mine = team.firstWhere((a) => a['uniqueId'] == memberId);
      expect(jsonHas(mine, 'ANALYTICS_VIEW') && jsonHas(mine, 'ADS_MANAGE'), isTrue, reason: 'permissions on the server: $mine');
      if (find.byKey(const Key('perm-active')).evaluate().isEmpty) await t.tapOn(find.textContaining('Helper$stamp'));
      await t.scrollTo(find.byKey(const Key('perm-active')));
      await t.tapKey('perm-active');
      await t.confirmYes();
      await t.wait(1200);
      expect(await signInAnswer(memberId, 'Helper#$stamp'), isNot(anyOf('OK', 'PASSWORD_SETUP_REQUIRED')), reason: 'a blocked super admin cannot sign in');
      // Unblock for the next test.
      if (find.byKey(const Key('perm-active')).evaluate().isEmpty) {
        await openFeature(t, 'team');
        await t.tapOn(find.textContaining('Helper$stamp'));
      }
      await t.scrollTo(find.byKey(const Key('perm-active')));
      await t.tapKey('perm-active', after: 1200);
      expect(await signInAnswer(memberId, 'Helper#$stamp'), 'PASSWORD_SETUP_REQUIRED');
    });

    await step(t, _r, 'Limited super admin > first sign-in, sees only what is allowed', 'the helper signs in on the phone, must choose an own password, then sees only Advertisements and Platform analytics', () async {
      await signOut(t);
      await firstSignIn(t, memberId, 'Helper#$stamp', 'Own#$stamp');
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('sign-out')));
      await tab(t, 'home');
      expect(find.byKey(const Key('feature-ads')).evaluate(), isNotEmpty);
      expect(find.byKey(const Key('feature-analytics')).evaluate(), isNotEmpty);
      expect(find.byKey(const Key('feature-schools')).evaluate(), isEmpty, reason: 'schools are not allowed');
      expect(find.byKey(const Key('feature-team')).evaluate(), isEmpty);
      expect(find.byType(HomeShell), findsOneWidget);
    });
  });
}

/// The choice chip whose label starts with [start] ("Basic — Rs 2,999").
Finder chipOfStart(String start) => find.ancestor(of: find.textContaining(start), matching: find.byType(ChoiceChip));

void main() {
  e2eSetup();
  superTests();
}
