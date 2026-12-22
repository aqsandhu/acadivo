import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/auth/password_otp_screen.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
  Future<void> signIn(WidgetTester tester, String id, String password) async {
    await tester.enterText(find.byKey(const Key('login-id')), id);
    await tester.enterText(find.byKey(const Key('login-password')), password);
    await tester.tap(find.byKey(const Key('login-submit')));
    await tester.pumpAndSettle();
  }

  testWidgets('login screen shows ID + password and validates empty input', (tester) async {
    final adapter = FakeAdapter((r) => (500, err('should not be called')));
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
    expect(find.text('Acadivo'), findsOneWidget);
    expect(find.text('Your ID'), findsOneWidget);
    expect(find.text('Password'), findsOneWidget);

    await tester.tap(find.byKey(const Key('login-submit')));
    await tester.pumpAndSettle();
    expect(find.text('Enter your ID'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);
    expect(adapter.requests, isEmpty);
  });

  testWidgets('correct ID + password signs in with the right role', (tester) async {
    final adapter = FakeAdapter((r) => (200, ok(loginPayload('TEACHER', uniqueId: 'TCH-LHR001-0045'))));
    final tokens = MemoryTokenStore();
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter, tokens: tokens));
    await signIn(tester, 'tch-lhr001-0045', 'Secret123');

    expect(adapter.to(ApiConstants.login).single.data, {'uniqueId': 'TCH-LHR001-0045', 'password': 'Secret123'});
    final auth = ProviderScope.containerOf(tester.element(find.byType(LoginScreen))).read(authProvider);
    expect(auth.isSignedIn, isTrue);
    expect(auth.user!.role, UserRole.teacher);
    expect(tokens.accessToken, 'access-1');
  });

  testWidgets('wrong password shows the error and keeps the user on the screen', (tester) async {
    final adapter = FakeAdapter((r) => (401, err('Invalid ID or password')));
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
    await signIn(tester, 'STD-LHR001-0001', 'nope');
    expect(find.byKey(const Key('login-error')), findsOneWidget);
    expect(find.text('Invalid ID or password'), findsOneWidget);
    expect(find.byKey(const Key('login-submit')), findsOneWidget);
  });

  testWidgets('no internet shows a friendly message', (tester) async {
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: FakeAdapter(FakeAdapter.offline)));
    await signIn(tester, 'STD-LHR001-0001', 'Secret123');
    expect(find.text('No internet connection.'), findsOneWidget);
  });

  testWidgets('account with 2FA asks for the security code', (tester) async {
    final adapter = FakeAdapter((r) => (200, ok({'requires2FA': true, 'tempToken': 'tmp'})));
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
    await signIn(tester, 'PRN-LHR001-0001', 'Secret123');
    expect(find.byType(TwoFactorScreen), findsOneWidget);
    expect(find.text('Security code'), findsOneWidget);
  });

  testWidgets('2FA: a backup code can be used instead of the authenticator app', (tester) async {
    final adapter = FakeAdapter((r) {
      if (r.path == ApiConstants.twoFactorLogin) {
        return (200, ok({'user': {'id': 'u1', 'uniqueId': 'PRN-LHR001-0001', 'role': 'PRINCIPAL', 'tenantId': 't1', 'firstName': 'Farah'}, 'tokens': {'accessToken': 'a', 'refreshToken': 'r'}}));
      }
      return (200, ok({'requires2FA': true, 'tempToken': 'tmp-token-1234'}));
    });
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
    await signIn(tester, 'PRN-LHR001-0001', 'Secret123');
    expect(find.byKey(const Key('backup-code-field')), findsNothing);
    await tester.tap(find.byKey(const Key('toggle-backup-code')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('otp-field')), findsNothing);

    // Too short → friendly message, nothing sent.
    await tester.enterText(find.byKey(const Key('backup-code-field')), 'a1b2');
    await tester.tap(find.text('Verify'));
    await tester.pump();
    expect(find.text('Enter the 10-character backup code'), findsOneWidget);
    expect(adapter.to(ApiConstants.twoFactorLogin), isEmpty);

    await tester.enterText(find.byKey(const Key('backup-code-field')), 'a1b2c-3d4e5');
    await tester.tap(find.text('Verify'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    final sent = adapter.to(ApiConstants.twoFactorLogin).single.data as Map;
    expect(sent['code'], 'A1B2C-3D4E5');
    expect(sent['twoFactorToken'], 'tmp-token-1234');
  });

  testWidgets('parent first login: ID → OTP sent to stored phone → set password', (tester) async {
    final adapter = FakeAdapter((r) => (200, ok({'maskedPhone': '0300*****67'})));
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
    await tester.ensureVisible(find.text('Parent? First time here?'));
    await tester.tap(find.text('Parent? First time here?'));
    await tester.pumpAndSettle();
    expect(find.byType(PasswordOtpScreen), findsOneWidget);

    await tester.enterText(find.byKey(const Key('otp-id')), 'prt-lhr001-0123');
    await tester.tap(find.byKey(const Key('otp-send')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    expect((adapter.to(ApiConstants.firstLoginRequestOtp).single.data as Map)['uniqueId'], 'PRT-LHR001-0123');
    expect(find.textContaining('0300*****67'), findsOneWidget);

    await tester.enterText(find.byKey(const Key('otp-field')), '123456');
    await tester.enterText(find.byKey(const Key('otp-password')), 'weak');
    // The list builds lazily: scroll until the button exists, then bring it fully into view.
    await tester.scrollUntilVisible(find.byKey(const Key('otp-save')), 120, scrollable: find.byType(Scrollable).first);
    await tester.ensureVisible(find.byKey(const Key('otp-save')));
    await tester.tap(find.byKey(const Key('otp-save')));
    await tester.pump();
    expect(find.text('Use at least 8 characters'), findsOneWidget);
    expect(adapter.to(ApiConstants.firstLoginSetPassword), isEmpty);

    await tester.enterText(find.byKey(const Key('otp-password')), 'Secret123');
    await tester.enterText(find.widgetWithText(TextFormField, 'Type the password again'), 'Secret123');
    await tester.tap(find.byKey(const Key('otp-save')));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 100));
    final body = adapter.to(ApiConstants.firstLoginSetPassword).single.data as Map;
    expect(body['otp'], '123456');
    expect(body['newPassword'], 'Secret123');
    // Let the 60 s "send again" countdown finish so no timer is left running.
    await tester.pump(const Duration(seconds: 61));
    await tester.pumpAndSettle();
    expect(find.byType(PasswordOtpScreen), findsNothing);
  });

  testWidgets('Urdu: right-to-left layout with Urdu labels', (tester) async {
    final adapter = FakeAdapter((r) => (500, err('x')));
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter, locale: const Locale('ur')));
    await tester.pumpAndSettle();
    expect(find.text('سائن اِن'), findsOneWidget);
    expect(find.text('پاس ورڈ'), findsOneWidget);
    expect(Directionality.of(tester.element(find.byKey(const Key('login-submit')))), TextDirection.rtl);
    final style = Theme.of(tester.element(find.byKey(const Key('login-submit')))).textTheme.bodyMedium!;
    // Latin text keeps the system font; Urdu words fall back to Nastaliq with a tall line.
    expect(style.fontFamilyFallback, contains('NotoNastaliqUrdu'));
    expect(style.height, greaterThan(1.6));
  });

  testWidgets('dark theme renders', (tester) async {
    final adapter = FakeAdapter((r) => (500, err('x')));
    await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
    final c = ProviderScope.containerOf(tester.element(find.byType(LoginScreen)));
    expect(c.read(authProvider).isSignedIn, isFalse);
    expect(tester.takeException(), isNull);
  });
}
