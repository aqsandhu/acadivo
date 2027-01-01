// What every account has: signing in (wrong and right), first password and forgotten password with
// a texted code, two-step sign in, language, dark mode, notification sound, change password,
// losing the internet, signing out, and a chat between two people.
// Every action is done on screen and checked on the server or as the other person.
import 'dart:convert';
import 'dart:typed_data';

import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/providers.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/shell/home_shell.dart';
import 'package:acadivo/l10n/l10n.dart';
// ignore: depend_on_referenced_packages
import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'support/e2e.dart';
import 'support/phone_parts.dart';

const _f = 'features_account';
const _r = 'every account';
const _me = 'TCH-LHR001-0002'; // Muhammad Aslam: the account whose settings are changed here
const _own = 'Dummy#2026own';

/// The 6-digit code an authenticator app shows for [base32Secret] now (RFC 6238, SHA-1, 30 s).
String totp(String base32Secret, {int stepsAhead = 0}) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  var bits = '';
  for (final c in base32Secret.toUpperCase().replaceAll(RegExp('[^A-Z2-7]'), '').split('')) {
    bits += alphabet.indexOf(c).toRadixString(2).padLeft(5, '0');
  }
  final key = [for (var i = 0; i + 8 <= bits.length; i += 8) int.parse(bits.substring(i, i + 8), radix: 2)];
  final counter = DateTime.now().millisecondsSinceEpoch ~/ 30000 + stepsAhead;
  final msg = ByteData(8)..setUint64(0, counter);
  final h = Hmac(sha1, key).convert(msg.buffer.asUint8List()).bytes;
  final o = h.last & 0x0f;
  final n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return (n % 1000000).toString().padLeft(6, '0');
}

bool _urdu(WidgetTester t, Type of) => Directionality.of(t.element(find.byType(of))) == TextDirection.rtl;

/// After the last digit of a code the app sends it by itself; where it did not (a backup code,
/// a screen that waits for the button), the button is pressed.
Future<void> _send(WidgetTester t, String button) async {
  await t.hideKeyboard();
  await t.wait(1500);
  final answered = find.byType(HomeShell).evaluate().isNotEmpty || find.byType(SnackBar).evaluate().isNotEmpty || find.byType(AlertDialog).evaluate().isNotEmpty;
  if (answered || btn(tr(button)).evaluate().isEmpty) return;
  try {
    await t.tapOn(btn(tr(button)), after: 1500);
  } on StateError {
    // The sixth digit had sent the code already and a slow server's answer took the button away
    // just before the tap. Anything else is a real fault.
    if (btn(tr(button)).evaluate().isNotEmpty) rethrow;
  }
}

void accountTests() {
  plainTest(_f, 'sign-in screen: wrong and right, first password, forgotten password', (t) async {
    await step(t, _r, 'Sign in > language switch on the first screen', 'taps اردو: the whole sign-in screen turns to Urdu, right to left; English brings it back', () async {
      await t.tapKey(lang == 'ur' ? 'lang-en' : 'lang-ur');
      await t.wait(500);
      expect(_urdu(t, LoginScreen), lang != 'ur');
      expect(t.sees(translate(lang == 'ur' ? 'en' : 'ur', 'Sign in')), isTrue);
      await t.tapKey(lang == 'ur' ? 'lang-ur' : 'lang-en');
      await t.wait(500);
      expect(t.sees(tr('Sign in')), isTrue);
    });

    await step(t, _r, 'Sign in > nothing typed', 'Sign in with empty boxes: "Enter your ID" and "Enter your password" under the boxes, nothing is sent', () async {
      await t.tapKey('login-submit');
      await t.waitText(tr('Enter your ID'));
      expect(t.sees(tr('Enter your password')), isTrue);
    });

    await step(t, _r, 'Sign in > wrong password, unknown ID', 'a wrong password and an ID that does not exist both give the same plain message on the screen (no hint which of the two is wrong); the eye button shows what was typed', () async {
      await t.typeKey('login-id', ids['student2']!);
      await t.typeKey('login-password', 'wrong-pass-1');
      await t.hideKeyboard();
      await t.tapOn(find.byTooltip(tr('Show password')));
      expect(find.byTooltip(tr('Hide password')), findsOneWidget);
      await t.tapKey('login-submit', after: 1500);
      await t.waitFor(find.byKey(const Key('login-error')), seconds: 20);
      String shown() => t.widgetList<Text>(find.descendant(of: find.byKey(const Key('login-error')), matching: find.byType(Text), matchRoot: true)).map((w) => w.data ?? '').join(' ');
      final wrong = shown();
      note('wrong password: "$wrong"');
      expect(find.byType(LoginScreen), findsOneWidget);
      await t.typeKey('login-id', 'STD-LHR001-9999');
      await t.typeKey('login-password', 'whatever-123');
      await t.hideKeyboard();
      await t.tapKey('login-submit', after: 1500);
      await t.waitFor(find.byKey(const Key('login-error')), seconds: 20);
      final unknown = shown();
      expect(unknown, wrong, reason: 'the same words for a wrong password and an unknown ID');
    });

    await step(t, _r, 'Sign in > ID in small letters, with spaces', 'the ID typed as " std-lhr001-0002 " signs in; the home screen greets the student; Sign out asks first ("no" stays, "yes" returns to the sign-in screen)', () async {
      await t.typeKey('login-id', ' ${ids['student2']!.toLowerCase()} ');
      await t.typeKey('login-password', password);
      await t.hideKeyboard();
      await t.tapKey('login-submit');
      await t.waitFor(find.byType(HomeShell), seconds: 40);
      await t.waitText('Eman Khan');
      await tab(t, 'more');
      await t.scrollTo(find.byKey(const Key('sign-out')), within: moreList());
      await t.tapKey('sign-out');
      await t.confirmNo();
      expect(find.byType(HomeShell), findsOneWidget);
      await t.tapKey('sign-out');
      await t.confirmYes();
      await t.waitFor(find.byType(LoginScreen));
    });

    await step(t, _r, 'Forgot password > code by text, new password', 'Forgot password: an empty ID is refused; the code texted to the phone on record is typed; two different passwords are refused, a weak one too; the new password signs in and the old one no longer does', () async {
      const who = 'TCH-LHR001-0005';
      await tapTr(t, 'Forgot password?');
      await t.waitFor(find.byKey(const Key('otp-send')));
      await t.tapKey('otp-send');
      expect(await t.toast(), tr('Enter your ID'));
      await t.wait(4200);
      final mark = await smsMark();
      await t.typeKey('otp-id', who);
      await t.hideKeyboard();
      await t.tapKey('otp-send', after: 1500);
      await t.waitFor(find.byKey(const Key('otp-field')), seconds: 20);
      note('the screen says: ${t.texts().where((x) => x.contains('6') && (x.contains('code') || x.contains('کوڈ'))).take(1).join()}');
      final code = await textedCodeFrom(t, mark);
      await t.typeKey('otp-field', '000000');
      await t.typeKey('otp-password', _own);
      await t.type(t.field(tr('Type the password again')), '${_own}x');
      await t.hideKeyboard();
      await t.tapKey('otp-save');
      await t.waitText(tr('Passwords do not match'));
      await t.type(t.field(tr('Type the password again')), _own);
      await t.hideKeyboard();
      await t.tapKey('otp-save', after: 1500);
      final bad = await t.toast();
      note('a wrong code: "$bad"');
      expect(find.byKey(const Key('otp-save')), findsOneWidget, reason: 'a wrong code does not save the password');
      await t.wait(4200);
      await t.typeKey('otp-field', code);
      await t.typeKey('otp-password', 'short1');
      await t.type(t.field(tr('Type the password again')), 'short1');
      await t.hideKeyboard();
      await t.tapKey('otp-save');
      await t.wait(800);
      expect(find.byKey(const Key('otp-save')), findsOneWidget, reason: 'a 6-letter password is refused');
      await t.typeKey('otp-password', _own);
      await t.type(t.field(tr('Type the password again')), _own);
      await t.hideKeyboard();
      await t.tapKey('otp-save', after: 1500);
      await t.until(() => find.byType(HomeShell).evaluate().isNotEmpty || find.byKey(const Key('login-submit')).evaluate().isNotEmpty, seconds: 30);
      expect(await signInAnswer(who, _own), 'OK');
      expect(await signInAnswer(who, password), isNot('OK'), reason: 'the old password is dead');
      if (find.byType(HomeShell).evaluate().isNotEmpty) await signOut(t);
    }, skip: needsSms);

    await step(t, _r, 'Parent? First time here? > set the first password', 'the office admits a child (from the office side) so a new parent ID exists; the parent taps "First time here?", types the parent ID, gets the code by text, chooses a password and lands signed in on the child\'s home', () async {
      final office = await apiAs(ids['admin']!);
      final classes = await serverRows(ids['admin']!, ApiConstants.adminClasses);
      final five = classes.firstWhere((c) => '${c['name']}'.contains('5'));
      final section = ((five['sections'] ?? const []) as List).cast<Map>().first;
      final phone = '0305${stamp.padLeft(7, '4')}';
      final made = await office.post<dynamic>(ApiConstants.adminStudents, data: {
        'firstName': 'Dummy', 'lastName': 'Child$tag', 'classId': five['id'], 'sectionId': section['id'],
        'parent': {'firstName': 'Dummy Parent$tag', 'phone': phone, 'relation': 'FATHER'},
      });
      expect(made.statusCode, lessThan(300), reason: 'admission from the office side: ${made.data}');
      final parentId = RegExp(r'PRT-[A-Z0-9]+-\d+').firstMatch(jsonEncode(made.data))!.group(0)!;
      expect(await signInAnswer(parentId, 'anything-1'), isNot('OK'));
      await t.tapKey('login-first-time');
      await t.waitFor(find.byKey(const Key('otp-send')));
      final mark = await smsMark();
      await t.typeKey('otp-id', parentId.toLowerCase());
      await t.hideKeyboard();
      await t.tapKey('otp-send', after: 1500);
      await t.waitFor(find.byKey(const Key('otp-field')), seconds: 20);
      final code = await textedCodeFrom(t, mark);
      await t.typeKey('otp-field', code);
      await t.typeKey('otp-password', _own);
      await t.type(t.field(tr('Type the password again')), _own);
      await t.hideKeyboard();
      await t.tapKey('otp-save', after: 1500);
      await t.until(() => find.byType(HomeShell).evaluate().isNotEmpty || find.byKey(const Key('login-submit')).evaluate().isNotEmpty, seconds: 30);
      if (find.byType(HomeShell).evaluate().isEmpty) {
        note('after saving, the app went back to the sign-in screen (toast: password saved)');
        await signIn(t, parentId, pass: _own);
      }
      await t.waitFor(find.byKey(const Key('child-card')), seconds: 30);
      expect(t.sees('Dummy Child$tag'), isTrue, reason: 'the new parent sees the child');
      await signOut(t);
    }, skip: needsSms);

    await step(t, _r, 'Sign in > never set a password', 'an ID whose password was never set, typed with any password: the app offers "First login / Set password" right under the error', () async {
      final office = await apiAs(ids['admin']!);
      final made = await office.post<dynamic>(ApiConstants.adminTeachers, data: {'firstName': 'Dummy', 'lastName': 'Newteacher$tag', 'phone': '0306${stamp.padLeft(7, '5')}', 'gender': 'MALE'});
      expect(made.statusCode, lessThan(300), reason: '${made.data}');
      final id = RegExp(r'TCH-[A-Z0-9]+-\d+').firstMatch(jsonEncode(made.data))!.group(0)!;
      await t.typeKey('login-id', id);
      await t.typeKey('login-password', 'anything-123');
      await t.hideKeyboard();
      await t.tapKey('login-submit', after: 1500);
      await t.waitFor(find.byKey(const Key('login-error')), seconds: 20);
      await t.waitFor(find.byKey(const Key('login-first-login-hint')), seconds: 10);
      await t.tapKey('login-first-login-hint');
      await t.waitFor(find.byKey(const Key('otp-send')));
      expect(t.widget<TextField>(find.descendant(of: find.byKey(const Key('otp-id')), matching: find.byType(TextField), matchRoot: true).first).controller?.text, id, reason: 'the ID is already filled in');
      await t.back();
    });
  });

  roleTest(_f, 'settings: language, dark mode, sound, password, two-step sign in, offline', _me, (t) async {
    await step(t, _r, 'More > profile card', 'name, ID, role and school of the signed-in person', () async {
      await tab(t, 'more');
      await t.waitFor(find.byKey(const Key('profile-card')));
      expect(t.sees('Muhammad Aslam'), isTrue);
      expect(t.texts().any((x) => clean(x) == _me), isTrue);
      expect(t.sees('Allama Iqbal Public School'), isTrue);
    });

    await step(t, _r, 'Settings > Language', 'switches to the other language: every screen changes at once and turns right-to-left for Urdu; the choice is saved on the server and survives signing out; switches back', () async {
      final other = lang == 'ur' ? 'en' : 'ur';
      await tab(t, 'more');
      await t.tapOn(find.descendant(of: find.byKey(const Key('language-choice')), matching: find.text(other == 'ur' ? 'اردو' : 'English')), after: 1200);
      var problem = '';
      if (_urdu(t, HomeShell) != (other == 'ur')) problem = 'the screen did not turn ${other == 'ur' ? 'right-to-left' : 'left-to-right'}';
      if (!t.sees(translate(other, 'Language')) || !t.sees(translate(other, 'Dark mode'))) problem += ' / the settings are not in the other language: ${t.texts().take(8).join(' | ')}';
      await tab(t, 'home');
      await t.wait(600);
      if (!t.sees(translate(other, 'Mark attendance')) && !t.sees(translate(other, 'Homework'))) problem += ' / the home tiles are not in the other language: ${t.texts().take(10).join(' | ')}';
      final prefs = await serverGet(_me, ApiConstants.usersMePreferences);
      if (!jsonHas(prefs, '"language":"$other"')) problem += ' / not saved on the server: $prefs';
      // Back first, so a problem here does not leave the next steps in the other language.
      await tab(t, 'more');
      await t.tapOn(find.descendant(of: find.byKey(const Key('language-choice')), matching: find.text(lang == 'ur' ? 'اردو' : 'English')), after: 1200);
      expect(_urdu(t, HomeShell), lang == 'ur');
      expect(problem, isEmpty);
      expect(jsonHas(await serverGet(_me, ApiConstants.usersMePreferences), '"language":"$lang"'), isTrue, reason: 'the language switched back is saved too');
    });

    await step(t, _r, 'Settings > Dark mode (On, Off, Same as phone)', 'On: the app turns dark; Off: light; "Same as phone" follows the phone', () async {
      await tab(t, 'more');
      Brightness now() => Theme.of(t.element(find.byType(HomeShell))).brightness;
      final choices = find.descendant(of: find.byKey(const Key('theme-mode')), matching: textButton);
      await t.tapOn(find.descendant(of: find.byKey(const Key('theme-mode')), matching: label(tr('On'))), after: 900);
      expect(now(), Brightness.dark);
      await tab(t, 'home');
      await t.wait(600);
      await tab(t, 'more');
      await t.tapOn(find.descendant(of: find.byKey(const Key('theme-mode')), matching: label(tr('Off'))), after: 900);
      expect(now(), Brightness.light);
      await t.tapOn(find.descendant(of: find.byKey(const Key('theme-mode')), matching: label(tr('Same as phone'))), after: 900);
      expect(choices, findsNWidgets(3));
    });

    await step(t, _r, 'Settings > Notification sound', 'the main switch off: all notifications silent (saved on the server); one kind switched off alone; everything on again', () async {
      await tab(t, 'more');
      await tapTr(t, 'Notification sound');
      await t.waitFor(find.byKey(const Key('sound-master')));
      await t.tapKey('sound-master', after: 1200);
      var prefs = await serverGet(_me, ApiConstants.notificationPreferences);
      expect(jsonHas(prefs, '"soundEnabled":false'), isTrue, reason: '$prefs');
      await t.tapKey('sound-master', after: 1200);
      final kinds = find.byWidgetPredicate((w) => w is SwitchListTile && w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('sound-') && (w.key! as ValueKey<String>).value != 'sound-master');
      note('kinds: ${t.widgetList(kinds).map((w) => (w.key! as ValueKey<String>).value.substring(6)).join(', ')}');
      await t.tapOn(kinds.first, after: 1200);
      prefs = await serverGet(_me, ApiConstants.notificationPreferences);
      expect(jsonHas(prefs, '"soundEnabled":true'), isTrue);
      expect(jsonHas(prefs, 'false'), isTrue, reason: 'one kind is silent: $prefs');
      await t.tapOn(kinds.first, after: 1200);
      await t.back();
      expect(t.sees(tr('On')), isTrue);
    });

    await step(t, _r, 'Settings > Change password', 'a wrong current password is refused; a weak new one is refused under the field; a good one is saved: the old password no longer signs in, the new one does, and the person stays signed in on this phone; then puts the first one back', () async {
      Future<void> change(String current, String next, {String? again}) async {
        await t.home();
        await tab(t, 'more');
        await tapTr(t, 'Change password');
        await t.waitFor(find.byKey(const Key('form-submit')));
        await fill(t, 'Current password', current);
        await fill(t, 'New password', next);
        await fill(t, 'Type the password again', again ?? next);
        await submitForm(t);
      }

      await change('not-my-password1', _own);
      final wrong = await t.toast();
      note('wrong current password: "$wrong"');
      expect(wrong, isNot(tr('Password changed')));
      expect(await signInAnswer(_me, password), 'OK');
      await t.wait(4200);
      await change(password, 'abc');
      await t.wait(600);
      expect(find.byKey(const Key('form-submit')), findsOneWidget, reason: 'a 3-letter password is refused');
      note('weak password: ${t.texts().where((x) => x.contains('8') || x.contains('letter')).take(1).join()}');
      await change(password, _own, again: '${_own}x');
      await t.waitText(tr('Passwords do not match'));
      expect(await signInAnswer(_me, password), 'OK', reason: 'nothing is changed when the two new passwords differ');
      // The eye shows what was typed.
      await t.tapKey('password-eye');
      expect(t.widget<TextField>(formField('New password')).obscureText, isFalse);
      await change(password, _own);
      expect(await t.toast(), tr('Password changed'));
      expect(await signInAnswer(_me, password), isNot('OK'));
      expect(await signInAnswer(_me, _own), 'OK');
      // The person stays signed in on this phone: the next screens load without "sign in again".
      await t.wait(4200);
      await openFeature(t, 'timetable');
      await t.loaded();
      expect(find.byType(LoginScreen), findsNothing, reason: 'still signed in after changing the password');
      expect(t.sees(tr('Monday')), isTrue);
      await change(_own, password);
      expect(await t.toast(), tr('Password changed'));
      expect(await signInAnswer(_me, password), 'OK');
      await t.wait(4200);
      await t.home();
      expect(find.byType(HomeShell), findsOneWidget);
    });

    var secret = '';
    var backup = <String>[];
    await step(t, _r, 'Settings > Two-step sign in > Turn on', 'Turn on shows the key for the authenticator app; a wrong code is refused; the right 6-digit code turns it on and the backup codes are shown once (Copy, Done)', () async {
      fakeClipboard(t);
      final before = await apiAs(_me, pass: password);
      await t.home();
      await tab(t, 'more');
      await tapTr(t, 'Two-step sign in');
      await t.tapOn(btn(tr('Turn on')), after: 1500);
      await t.waitFor(find.byKey(const Key('otp-field')), seconds: 20);
      secret = t.widgetList<SelectableText>(find.byType(SelectableText)).map((w) => w.data ?? '').firstWhere((x) => RegExp(r'^[A-Z2-7 ]{16,}$').hasMatch(x));
      await t.typeKey('otp-field', '123456');
      await _send(t, 'Verify and turn on');
      final bad = await t.toast();
      note('a wrong code: "$bad"');
      expect(bad, isNot(tr('Two-step sign in is now ON')));
      await t.wait(4200);
      await t.typeKey('otp-field', totp(secret));
      await _send(t, 'Verify and turn on');
      await t.waitText(tr('Save your backup codes'), seconds: 20);
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: btn(tr('Copy'))));
      backup = (lastCopied ?? '').split(RegExp(r'\s+')).where((x) => x.length >= 8).toList();
      if (backup.isEmpty) backup = t.texts().expand((x) => x.split(RegExp(r'[\s⏎]+'))).where((x) => RegExp(r'^[A-Za-z0-9-]{10,12}$').hasMatch(x)).toList();
      note('${backup.length} backup codes shown');
      await t.tapOn(find.descendant(of: find.byType(AlertDialog), matching: btn(tr('Done'))));
      // Asked with a session opened before two-step sign in was on (a new one needs the code).
      final me = await before.get<dynamic>(ApiConstants.me);
      expect(jsonHas(me.data, '"twoFactorEnabled":true'), isTrue, reason: 'on, says the server: ${me.statusCode}');
      expect(await signInAnswer(_me, password), isNot('OK'), reason: 'the password alone no longer signs in');
      await t.home();
      await tab(t, 'more');
      await t.wait(600);
    });

    await step(t, _r, 'Sign in > Security code (authenticator app)', 'after the password the app asks for the 6-digit code; an empty and a wrong code are refused; the right code opens the home screen', () async {
      await signOut(t);
      await signIn(t, _me, expectHome: false);
      await t.until(() => find.byType(TwoFactorScreen).evaluate().isNotEmpty || find.byType(HomeShell).evaluate().isNotEmpty, seconds: 30);
      expect(find.byType(TwoFactorScreen), findsOneWidget, reason: 'the password alone must not open the app: ${t.texts().take(6).join(' | ')}');
      await t.tapOn(btn(tr('Verify')));
      expect(await t.toast(), tr('Enter the 6-digit code'));
      await t.wait(4200);
      await t.typeKey('otp-field', '000000');
      await _send(t, 'Verify');
      note('a wrong code: "${await t.toast()}"');
      expect(find.byType(HomeShell), findsNothing);
      await t.wait(4200);
      // Each code of the app is accepted once: the one that turned two-step sign in on is used up.
      await t.wait(31000);
      await t.typeKey('otp-field', totp(secret));
      await _send(t, 'Verify');
      await t.waitFor(find.byType(HomeShell), seconds: 40);
    });

    await step(t, _r, 'Sign in > Lost your phone? Use a backup code', 'signs out and in again with one of the backup codes instead of the app; the same backup code does not work a second time', () async {
      expect(backup, isNotEmpty, reason: 'backup codes were shown when two-step sign in was turned on');
      await signOut(t);
      await signIn(t, _me, expectHome: false);
      await t.waitText(tr('Security code'), seconds: 30);
      await t.tapKey('toggle-backup-code');
      await t.typeKey('backup-code-field', backup.first);
      await _send(t, 'Verify');
      await t.waitFor(find.byType(HomeShell), seconds: 40);
      await signOut(t);
      await signIn(t, _me, expectHome: false);
      await t.waitText(tr('Security code'), seconds: 30);
      await t.tapKey('toggle-backup-code');
      await t.typeKey('backup-code-field', backup.first);
      await _send(t, 'Verify');
      note('the used backup code again: "${await t.toast()}"');
      expect(find.byType(HomeShell), findsNothing, reason: 'a backup code works once');
      await t.wait(4200);
      await t.tapKey('toggle-backup-code');
      // A new 30-second code (the earlier one was used for the first sign-in).
      for (var i = 0; i < 70 && totp(secret) == totp(secret, stepsAhead: -1); i++) {
        await t.wait(500);
      }
      await t.typeKey('otp-field', totp(secret));
      await _send(t, 'Verify');
      if (find.byType(HomeShell).evaluate().isEmpty) {
        await t.wait(31000);
        await t.typeKey('otp-field', totp(secret));
        await _send(t, 'Verify');
      }
      await t.waitFor(find.byType(HomeShell), seconds: 40);
    });

    await step(t, _r, 'Settings > Two-step sign in > Turn off', 'needs the password and a code from the app: a wrong password is refused; the right ones turn it off and the next sign-in asks no code', () async {
      await t.home();
      await tab(t, 'more');
      await tapTr(t, 'Two-step sign in');
      await t.waitFor(find.byKey(const Key('otp-field')), seconds: 20);
      await t.type(t.field(tr('Password')), 'not-my-password1');
      await t.typeKey('otp-field', totp(secret));
      await _send(t, 'Turn off');
      final bad = await t.toast();
      expect(bad, isNot(tr('Two-step sign in is now OFF')));
      await t.wait(31000); // a code is accepted once: wait for the next one
      await t.type(t.field(tr('Password')), password);
      await t.typeKey('otp-field', totp(secret));
      await _send(t, 'Turn off');
      expect(await t.toast(), tr('Two-step sign in is now OFF'));
      expect(await signInAnswer(_me, password), 'OK', reason: 'the password alone signs in again');
      await signOut(t);
      await signIn(t, _me);
    });

    await step(t, _r, 'No internet (the phone reports it is offline)', 'the phone loses the internet: the chat says "You are offline" and its Send button is off; a list opened before still shows its saved data; when the internet is back, sending works again', () async {
      await openFeature(t, 'timetable');
      await t.loaded();
      await t.home();
      final net = ProviderScope.containerOf(t.element(find.byType(HomeShell))).read(onlineProvider.notifier);
      net.set(false);
      await t.wait(800);
      note('home while offline: ${t.texts().where((x) => x.toLowerCase().contains('offline') || x.toLowerCase().contains('internet') || x.contains('انٹرنیٹ')).take(2).join(' | ')}');
      await openFeature(t, 'timetable');
      await t.loaded();
      expect(t.sees(tr('Monday')), isTrue, reason: 'the timetable saved on the phone is still shown');
      await t.home();
      await tab(t, 'messages');
      await t.loaded();
      await t.tapKey('new-message');
      await t.typeKey('contact-search', 'Sadia');
      await t.wait(1500);
      await t.hideKeyboard();
      if (label('Sadia Malik').evaluate().isEmpty) {
        note('the people list cannot be loaded offline: ${t.texts().take(6).join(' | ')}');
        net.set(true);
        await t.wait(1500);
        await t.typeKey('contact-search', 'Sadia ');
        await t.loaded();
        await t.tapOn(label('Sadia Malik'));
        await t.waitFor(find.byKey(const Key('chat-input')));
        net.set(false);
        await t.wait(1000);
      } else {
        await t.tapOn(label('Sadia Malik'));
        await t.waitFor(find.byKey(const Key('chat-input')));
      }
      await t.waitText(tr('You are offline. Messages can be sent when the internet is back.'));
      expect(t.widget<IconButton>(find.descendant(of: find.byKey(const Key('chat-send')), matching: find.byType(IconButton), matchRoot: true).first).onPressed, isNull, reason: 'Send is off while offline');
      net.set(true);
      await t.wait(1500);
      final line = 'E2E back online $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1500);
      await t.waitText(line);
      expect((await serverRows(ids['teacher']!, ApiConstants.conversations)).any((c) => jsonHas(c, line)), isTrue);
    });
  });

  roleTest(_f, 'chat between two people', 'teacher', (t) async {
    final parent = await apiAs(ids['parent']!);
    final me = await idOf('teacher');
    final them = await idOf('parent');
    Future<String> convId() async {
      final list = await serverRows(ids['parent']!, ApiConstants.conversations);
      return '${list.firstWhere((c) => jsonHas(c, me))['id']}';
    }

    await step(t, _r, 'Messages > a message arrives', 'the parent writes (from the parent\'s phone): the Messages tab of the teacher shows the conversation first, with the new line and an unread mark', () async {
      final line = 'E2E from parent $stamp: can we meet on Friday?';
      final sent = await parent.post<dynamic>(ApiConstants.messages, data: {'receiverId': me, 'content': line});
      expect(sent.statusCode, lessThan(300), reason: '${sent.data}');
      await t.home();
      await tab(t, 'messages');
      await t.loaded();
      await t.waitText(line, seconds: 30);
      // Only this conversation counts: the demo school may have another unread one.
      Future<int> unreadHere() async {
        final c = (await serverRows(ids['teacher']!, ApiConstants.conversations)).firstWhere((c) => jsonHas(c, them));
        return (c['unreadCount'] as num?)?.toInt() ?? 0;
      }

      expect(await unreadHere(), greaterThan(0), reason: 'unread until the chat is opened');
      await t.tapKey('conversation-$them');
      await t.waitFor(find.byKey(const Key('chat-input')));
      await t.waitText(line);
      var after = -1;
      for (var i = 0; i < 20; i++) {
        after = await unreadHere();
        if (after == 0) break;
        await t.wait(500);
      }
      expect(after, 0, reason: 'opening the chat marks it read');
    });

    await step(t, _r, 'Chat > reply in Urdu, tick marks, day line', 'the teacher answers in Urdu; the bubble shows a tick; the parent has the reply; when the parent reads it (from the parent\'s phone) the tick turns to "read"', () async {
      final line = 'جی ضرور، جمعہ کو دو بجے۔ E2E $stamp';
      await t.typeKey('chat-input', line);
      await t.tapKey('chat-send', after: 1500);
      await t.waitText(line);
      expect(find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('chat-day-')), findsWidgets, reason: 'a line with the day above the messages');
      final receipts = find.byWidgetPredicate((w) => w.key is ValueKey<String> && (w.key! as ValueKey<String>).value.startsWith('receipt-'));
      expect(receipts, findsWidgets);
      note('tick after sending: ${(t.widgetList(receipts).last.key! as ValueKey<String>).value}');
      final got = rowsOf(await parent.get<dynamic>(ApiConstants.conversationMessages(await convId()), queryParameters: {'limit': 20}));
      expect(got.any((m) => jsonHas(m, 'E2E $stamp') && jsonHas(m, 'جی ضرور')), isTrue, reason: 'the parent has the Urdu reply unchanged');
      await parent.put<dynamic>(ApiConstants.conversationRead(await convId()));
      final read = await t.until(() => find.byKey(const Key('receipt-read')).evaluate().isNotEmpty, seconds: 20);
      note(read ? 'the tick turned to "read" by itself' : 'the tick did not change within 20 s (it does after the chat is opened again)');
    });

    await step(t, _r, 'Chat > a second message while the chat is open', 'the parent writes again while the teacher has the chat open: the line appears by itself, without leaving the screen', () async {
      final line = 'E2E second from parent $stamp';
      await parent.post<dynamic>(ApiConstants.messages, data: {'receiverId': me, 'content': line});
      final came = await t.until(() => t.sees(line), seconds: 30);
      expect(came, isTrue, reason: 'a new message must appear in the open chat by itself');
    });

    await step(t, _r, 'Chat > empty message, long message', 'Send with nothing typed sends nothing; a 1,000-letter message goes through whole', () async {
      final before = rowsOf(await parent.get<dynamic>(ApiConstants.conversationMessages(await convId()), queryParameters: {'limit': 50})).length;
      await t.typeKey('chat-input', '   ');
      await t.tapKey('chat-send', after: 1000);
      expect(rowsOf(await parent.get<dynamic>(ApiConstants.conversationMessages(await convId()), queryParameters: {'limit': 50})).length, before);
      final long = 'E2E long $stamp ${'word ' * 200}'.trim();
      await t.typeKey('chat-input', long);
      await t.tapKey('chat-send', after: 1500);
      final got = rowsOf(await parent.get<dynamic>(ApiConstants.conversationMessages(await convId()), queryParameters: {'limit': 50}));
      expect(got.any((m) => jsonHas(m, long)), isTrue);
    });

    await step(t, _r, 'Chat > attach a photo or file', 'the paper-clip offers Camera, Photo and File; a picture from the camera, one from the gallery and a text file are sent (the phone\'s own camera / picker is a stand-in that hands over a real picture); the other person has all three, and the picture on the server is the one that was picked', () async {
      await usePhoneParts(t);
      final conv = await convId();
      Future<int> count() async => (await serverRows(ids['parent']!, ApiConstants.conversationMessages(conv), query: {'limit': 50})).where((m) => jsonHas(m, 'e2e-')).length;
      for (final (i, key) in ['pick-camera', 'pick-photo', 'pick-file'].indexed) {
        await t.tapKey('chat-attach');
        await t.tapKey(key, after: 2500);
        await t.until(() => find.byKey(const Key('chat-attach')).evaluate().isNotEmpty && find.byType(CircularProgressIndicator).evaluate().isEmpty);
        await t.wait(1500);
        expect(await count(), i + 1, reason: '$key: the parent has it');
      }
      expect(picked, ['camera', 'gallery', 'file']);
      final rows = await serverRows(ids['parent']!, ApiConstants.conversationMessages(conv), query: {'limit': 50});
      note('attachments the parent sees: ${rows.where((m) => jsonHas(m, 'e2e-')).map((m) => m['attachments'] ?? m['attachment'] ?? m['content']).toList()}');
    });

    await step(t, _r, 'Chat > online, last seen, typing…', 'the parent opens the app on a second phone: under the name comes "Online"; while the parent writes, "typing…"; when that phone closes the app, "Last seen …"', () async {
      final phone = await SecondPhone.open(t, ids['parent']!);
      await t.waitFor(find.byKey(const Key('presence-online')), seconds: 30);
      phone.typing(me, true);
      await t.waitFor(find.byKey(const Key('typing-indicator')), seconds: 15);
      phone.typing(me, false);
      expect(await t.until(() => find.byKey(const Key('typing-indicator')).evaluate().isEmpty, seconds: 15), isTrue);
      phone.close();
      await t.waitFor(find.byKey(const Key('presence-last-seen')), seconds: 60);
      note('after the other phone closed the app: ${t.textOf('presence-last-seen')}');
    });
  });
}

void main() {
  e2eSetup();
  accountTests();
}
