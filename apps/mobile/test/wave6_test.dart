// Wave 6: newer API error codes, the AI timeout, signed file links and the
// temporary-password (setupToken) first login.
import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/files.dart';
import 'package:acadivo/core/repo.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/features/auth/login_screen.dart';
import 'package:acadivo/features/auth/password_otp_screen.dart';
import 'package:acadivo/features/shell/features.dart';
import 'package:acadivo/features/shell/today_cards.dart';
import 'package:acadivo/features/superadmin/manual_billing_screens.dart';
import 'package:acadivo/l10n/l10n.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

Map<String, dynamic> errWith(String message, String code, [Map<String, dynamic>? details]) => {
      'success': false,
      'message': message,
      'error': {'code': code, if (details != null) 'details': details},
    };

void main() {
  group('error codes', () {
    test('known codes get short English keys that have Urdu translations', () {
      for (final code in [
        'PAYMENT_EXPIRED', 'STUDENT_NOT_ACTIVE', 'CONFIRM_NOT_ALLOWED', 'IMPORT_TOO_LARGE', 'WRITE_RATE_LIMITED',
        'RATE_LIMITED', 'INVALID_CREDENTIALS', 'TOO_MANY_ATTEMPTS',
      ]) {
        final k = knownApiError(code, null);
        expect(k, isNotNull, reason: code);
        expect(translate('ur', k!.message), isNot(k.message), reason: 'no Urdu for $code');
      }
      expect(knownApiError('SOMETHING_NEW', null), isNull);
    });

    test('TOO_MANY_ATTEMPTS says how long to wait (minutes or seconds)', () {
      final m = knownApiError('TOO_MANY_ATTEMPTS', {'retryAfterSeconds': 170})!;
      expect(translate('en', m.message, m.args), 'Too many failed attempts. Please try again in 3 minutes.');
      expect(translate('ur', m.message, m.args), contains('3 منٹ'));
      final s = knownApiError('TOO_MANY_ATTEMPTS', {'retryAfterSeconds': 40})!;
      expect(translate('en', s.message, s.args), contains('40 seconds'));
    });

    test('the client maps 429 / 409 / 400 codes and keeps details', () async {
      final adapter = FakeAdapter((r) => switch (r.path) {
            '/library/loans' => (429, errWith('Too many changes', 'WRITE_RATE_LIMITED', {'limit': 300})),
            '/auth/login' => (429, errWith('Too many failed attempts', 'TOO_MANY_ATTEMPTS', {'retryAfterSeconds': 600})),
            _ => (409, errWith('This checkout has expired.', 'PAYMENT_EXPIRED')),
          });
      final api = fakeApi(adapter);
      await expectLater(
          api.post('/library/loans'),
          throwsA(isA<ApiException>()
              .having((e) => e.code, 'code', 'WRITE_RATE_LIMITED')
              .having((e) => e.message, 'message', contains('a lot of changes'))));
      try {
        await api.post(ApiConstants.login, body: const {});
        fail('should throw');
      } on ApiException catch (e) {
        expect(e.retryAfterSeconds, 600);
        expect(e.toString(), 'Too many failed attempts. Please try again in 10 minutes.');
      }
      await expectLater(api.post(ApiConstants.billingConfirm('p1')), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'PAYMENT_EXPIRED')));
    });
  });

  group('AI timeout', () {
    test('only /ai/... gets 90 s; everything else keeps the 30 s default', () {
      expect(ApiClient.timeoutFor('/ai/teacher/questions/q1/draft'), const Duration(seconds: 90));
      expect(ApiClient.timeoutFor('https://api.acadivo.com/api/v1/ai/student/questions/q1/verify'), const Duration(seconds: 90));
      expect(ApiClient.timeoutFor('/super-admin/ai/settings'), isNull);
      expect(ApiClient.timeoutFor('/homework'), isNull);
      expect(ApiClient.defaultReceiveTimeout, const Duration(seconds: 30));
    });

    test('the request to an AI endpoint carries the long receive timeout', () async {
      final adapter = FakeAdapter((r) => (200, ok({'text': 'x'})));
      final api = fakeApi(adapter);
      await api.post(ApiConstants.aiTeacherDraft('q1'), body: const {'mode': 'generate'});
      await api.get('/homework');
      expect(adapter.to(ApiConstants.aiTeacherDraft('q1')).single.receiveTimeout, const Duration(seconds: 90));
      expect(adapter.to('/homework').single.receiveTimeout, isNot(const Duration(seconds: 90)));
    });
  });

  group('signed file links', () {
    const signed = 'https://api.acadivo.com/uploads/t1/avatars/a.png?exp=1735000000&sig=abc';
    const canonical = 'https://api.acadivo.com/uploads/t1/avatars/a.png';

    tearDown(() => FileAuth.accessToken = null);

    test('canonical address drops exp/sig for private API files only', () {
      expect(isPrivateApiFile(signed), isTrue);
      expect(canonicalFileUrl(signed), canonical);
      expect(canonicalFileUrl('https://api.acadivo.com/uploads/public/logo.png?v=2'), 'https://api.acadivo.com/uploads/public/logo.png?v=2');
      expect(canonicalFileUrl('https://cdn.example.com/x.png?sig=1'), 'https://cdn.example.com/x.png?sig=1');
      expect(isPrivateApiFile('https://evil.example/uploads/a.png'), isFalse);
    });

    test('images load from the stable address with the bearer token, cached under that address', () {
      FileAuth.accessToken = () => 'tok-1';
      final s = fileSource(signed);
      expect(s.url, canonical);
      expect(s.headers, {'Authorization': 'Bearer tok-1'});
      expect(s.cacheKey, canonical);
      // A link that expired long ago still resolves to the same working request.
      expect(fileSource('$canonical?exp=1&sig=old').url, canonical);
      // The token never goes to another host.
      expect(fileSource('https://cdn.example.com/x.png').headers, isNull);
    });

    test('the offline cache never stores signed links; the live answer is untouched', () async {
      final adapter = FakeAdapter((r) => (200, ok({
            'avatar': signed,
            'attachments': [
              {'url': signed, 'name': 'a.png'}
            ],
            'note': 'see /uploads/ later?'
          })));
      final store = MemoryStore();
      final repo = DataRepo(api: fakeApi(adapter), store: store, userId: 'u1');
      final live = await repo.fetch('/student/profile');
      expect(live.map['avatar'], signed);
      final saved = repo.peek('/student/profile')!.map;
      expect(saved['avatar'], canonical);
      expect((saved['attachments'] as List).first['url'], canonical);
      expect(saved['note'], 'see /uploads/ later?');
    });
  });

  group('temporary password → setupToken', () {
    late FakeAdapter adapter;
    late AuthController auth;
    setUp(() {
      adapter = FakeAdapter((r) => (500, err('unexpected')));
      auth = AuthController(api: fakeApi(adapter), tokens: MemoryTokenStore(), store: MemoryStore());
    });

    test('403 PASSWORD_SETUP_REQUIRED keeps the setupToken for the choose-password step', () async {
      adapter.handler = (r) => (403, errWith('This is a temporary password.', 'PASSWORD_SETUP_REQUIRED',
          {'reason': 'TEMPORARY_PASSWORD', 'uniqueId': 'TCH-LHR001-0002', 'setupToken': 'setup-token-abcdefghijklmnop', 'expiresInSeconds': 600}));
      final o = await auth.login('tch-lhr001-0002', 'Temp1234');
      expect(o, isA<LoginNeedsPasswordSetup>());
      final s = o as LoginNeedsPasswordSetup;
      expect(s.uniqueId, 'TCH-LHR001-0002');
      expect(s.setupToken, 'setup-token-abcdefghijklmnop');
    });

    test('setting the password sends the setupToken, not an SMS code, and signs in', () async {
      adapter.handler = (r) => (200, ok(loginPayload('TEACHER', uniqueId: 'TCH-LHR001-0002')));
      final signedIn = await auth.setPasswordWithSetupToken(uniqueId: 'tch-lhr001-0002', setupToken: 'tok', password: 'Secret123');
      expect(signedIn, isTrue);
      expect(adapter.to(ApiConstants.firstLoginSetPassword).single.data,
          {'identifier': 'TCH-LHR001-0002', 'setupToken': 'tok', 'newPassword': 'Secret123'});
      expect(adapter.to(ApiConstants.firstLoginRequestOtp), isEmpty);
    });
  });

  group('login screen', () {
    Future<void> signIn(WidgetTester tester, String id, String password) async {
      await tester.enterText(find.byKey(const Key('login-id')), id);
      await tester.enterText(find.byKey(const Key('login-password')), password);
      await tester.tap(find.byKey(const Key('login-submit')));
      await tester.pumpAndSettle();
    }

    testWidgets('INVALID_CREDENTIALS points to "First login" with the ID filled in', (tester) async {
      final adapter = FakeAdapter((r) => r.path == ApiConstants.login
          ? (401, errWith('Invalid ID or password', 'INVALID_CREDENTIALS'))
          : (200, ok({'message': 'x', 'maskedPhone': null})));
      await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
      await signIn(tester, 'prt-lhr001-0123', 'whatever1');
      expect(find.text('The ID or password is not correct.'), findsOneWidget);
      final hint = find.byKey(const Key('login-first-login-hint'));
      expect(hint, findsOneWidget);
      await tester.ensureVisible(hint);
      await tester.tap(hint);
      await tester.pumpAndSettle();
      expect(find.byType(PasswordOtpScreen), findsOneWidget);
      final idField = tester.widget<TextFormField>(find.byKey(const Key('otp-id')));
      expect(idField.controller!.text, 'PRT-LHR001-0123');
    });

    testWidgets('TOO_MANY_ATTEMPTS shows the wait time and no first-login hint', (tester) async {
      final adapter = FakeAdapter((r) => (429, errWith('Too many failed attempts', 'TOO_MANY_ATTEMPTS', {'retryAfterSeconds': 120})));
      await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter));
      await signIn(tester, 'STD-LHR001-0001', 'nope');
      expect(find.text('Too many failed attempts. Please try again in 2 minutes.'), findsOneWidget);
      expect(find.byKey(const Key('login-first-login-hint')), findsNothing);
    });

    testWidgets('temporary password: straight to choosing a password, no SMS code', (tester) async {
      final adapter = FakeAdapter((r) => r.path == ApiConstants.login
          ? (403, errWith('This is a temporary password.', 'PASSWORD_SETUP_REQUIRED',
              {'uniqueId': 'TCH-LHR001-0002', 'setupToken': 'setup-token-abcdefghijklmnop', 'expiresInSeconds': 600}))
          : (200, ok(loginPayload('TEACHER', uniqueId: 'TCH-LHR001-0002'))));
      final tokens = MemoryTokenStore();
      await tester.pumpWidget(testApp(const LoginScreen(), adapter: adapter, tokens: tokens));
      await signIn(tester, 'TCH-LHR001-0002', 'Temp1234');
      expect(find.byType(PasswordOtpScreen), findsOneWidget);
      expect(find.byKey(const Key('otp-temp-password-notice')), findsOneWidget);
      expect(find.byKey(const Key('otp-field')), findsNothing);

      await tester.enterText(find.byKey(const Key('otp-password')), 'Secret123');
      await tester.enterText(find.widgetWithText(TextFormField, 'Type the password again'), 'Secret123');
      await tester.ensureVisible(find.byKey(const Key('otp-save')));
      await tester.tap(find.byKey(const Key('otp-save')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(adapter.to(ApiConstants.firstLoginRequestOtp), isEmpty);
      expect(adapter.to(ApiConstants.firstLoginSetPassword).single.data,
          {'identifier': 'TCH-LHR001-0002', 'setupToken': 'setup-token-abcdefghijklmnop', 'newPassword': 'Secret123'});
      expect(tokens.accessToken, 'access-1');
      final c = ProviderScope.containerOf(tester.element(find.byType(LoginScreen, skipOffstage: false)));
      expect(c.read(authProvider).isSignedIn, isTrue);
    });

    testWidgets('first-login code request shows the API message when no phone is revealed', (tester) async {
      const msg = 'If this ID is waiting for its first password, a 6-digit code has been sent to the mobile number registered with the school.';
      final adapter = FakeAdapter((r) => (200, ok({'message': msg, 'maskedPhone': null, 'resendAfterSeconds': 60})));
      await tester.pumpWidget(testApp(const PasswordOtpScreen(mode: OtpMode.firstLogin), adapter: adapter, locale: const Locale('ur')));
      await tester.enterText(find.byKey(const Key('otp-id')), 'PRT-LHR001-0123');
      await tester.tap(find.byKey(const Key('otp-send')));
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 100));
      expect(find.text(translate('ur', msg)), findsOneWidget);
      expect(find.textContaining('null'), findsNothing);
      await tester.pump(const Duration(seconds: 61));
    });
  });

  group('dashboard today cards', () {
    List<Feature> feats(List<String> opened) => [
          for (final id in ['live-classes', 'canteen', 'transport'])
            Feature(id, id, (_) {
              opened.add(id);
              return const Scaffold(body: Text('opened'));
            }),
        ];

    testWidgets('parent: next class, today\'s order and the van on a trip; tap opens the feature', (tester) async {
      final adapter = FakeAdapter((r) => switch (r.path) {
            ApiConstants.liveClasses => (200, ok([
                {'id': 'l1', 'title': 'Maths revision', 'status': 'LIVE', 'startAt': '2026-12-23T09:00:00Z'}
              ])),
            ApiConstants.canteenOrders => (200, ok([
                {'id': 'o1', 'orderNumber': 'CO-7', 'status': 'PREPARING'}
              ])),
            ApiConstants.transportMy => (200, ok([
                {'studentId': 's9', 'studentName': 'Ali', 'activeTrip': {'status': 'ACTIVE', 'eta': {'etaSeconds': 400}}},
                {'studentId': 's8', 'studentName': 'Sara', 'activeTrip': null},
              ])),
            _ => (404, err('no')),
          });
      final opened = <String>[];
      await tester.pumpWidget(testApp(Scaffold(body: ListView(children: [TodayCards(features: feats(opened), role: 'PARENT', studentId: 's9')])), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('Maths revision'), findsOneWidget);
      expect(find.text('Live now'), findsOneWidget);
      expect(find.textContaining('CO-7'), findsOneWidget);
      expect(find.textContaining('About 7 min to your stop'), findsOneWidget);
      expect(adapter.to(ApiConstants.liveClasses).single.queryParameters['studentId'], 's9');
      await tester.tap(find.byKey(const Key('today-van')));
      await tester.pumpAndSettle();
      expect(opened, ['transport']);
    });

    testWidgets('nothing to say (plan without online classes, no order, no trip) → no section at all', (tester) async {
      final adapter = FakeAdapter((r) => switch (r.path) {
            ApiConstants.liveClasses => (402, errWith('Upgrade', 'FEATURE_NOT_IN_PLAN')),
            ApiConstants.transportMy => (200, ok([
                {'studentId': 's1', 'activeTrip': null}
              ])),
            _ => (200, ok([])),
          });
      await tester.pumpWidget(testApp(Scaffold(body: ListView(children: [TodayCards(features: feats([]), role: 'STUDENT')])), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.text('Today'), findsNothing);
      expect(adapter.to(ApiConstants.canteenOrders), isEmpty);
    });
  });

  group('super admin: manual grants', () {
    test('a payment needs a reference and an amount; only an explicit free grant has no payment', () {
      // The bug: an empty reference silently turned "Record payment" into a free grant.
      expect(() => offlinePayment(method: 'JAZZCASH', reference: '', amount: 199), throwsA(isA<ApiException>()));
      expect(() => offlinePayment(method: 'CASH', reference: 'R-1'), throwsA(isA<ApiException>()));
      expect(offlinePayment(free: true, method: 'JAZZCASH', reference: 'TID-1', amount: 199), isNull);
      expect(offlinePayment(method: 'JAZZCASH', reference: ' TID-1 ', amount: 199), {'method': 'JAZZCASH', 'reference': 'TID-1', 'amount': 199});
      expect(() => offlinePayment(reference: 'TID-1'), throwsA(isA<ApiException>()));
    });

    testWidgets('grant a Student AI plan with a bank-transfer payment; a duplicate reference is confirmed', (tester) async {
      tester.view.physicalSize = const Size(1080, 4200);
      tester.view.devicePixelRatio = 3;
      addTearDown(tester.view.reset);
      var posts = 0;
      final adapter = FakeAdapter((r) {
        if (r.path == ApiConstants.superStudentAiLookup) {
          return (200, ok({
            'student': {'id': 'u9', 'uniqueId': 'STD-LHR001-0009', 'firstName': 'Ali', 'lastName': 'Raza', 'isCurrent': true},
            'school': {'name': 'Lahore Model School'},
            'parents': [],
            'subscription': null,
            'plan': {'dailyLimit': 20, 'dailyHardCap': 200, 'fallbackAfterLimit': true, 'enabled': true},
          }));
        }
        if (r.path == ApiConstants.superStudentAiGrants) {
          posts++;
          if ((r.data as Map)['allowDuplicateReference'] != true) {
            return (409, errWith('Already recorded', 'DUPLICATE_PAYMENT_REFERENCE', {'paymentId': 'p0'}));
          }
          return (201, ok({'extended': false, 'warnings': [], 'subscription': {}}));
        }
        return (404, err('no'));
      });
      await tester.pumpWidget(testApp(const GrantStudentAiScreen(), adapter: adapter));
      await tester.enterText(find.byKey(const Key('grant-student-ref')), 'std-lhr001-0009');
      await tester.tap(find.byKey(const Key('grant-find')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('grant-student')), findsOneWidget);
      expect(adapter.to(ApiConstants.superStudentAiLookup).single.queryParameters['student'], 'STD-LHR001-0009');
      // No monthly count: the grant form shows the daily limit, and sends no "verifications".
      expect(find.text('20 AI checks a day — after that answers continue with a simpler AI model. Change the limit in AI settings.'), findsOneWidget);

      await tester.enterText(find.byKey(const Key('grant-reference')), 'TID-55');
      await tester.enterText(find.byKey(const Key('grant-amount')), '199');
      await tester.ensureVisible(find.byKey(const Key('grant-save')));
      await tester.tap(find.byKey(const Key('grant-save')));
      // The save button spins while the question is open: pump, don't settle.
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(find.text('This reference was already recorded'), findsOneWidget);
      await tester.tap(find.text('Record again'));
      for (var i = 0; i < 10; i++) {
        await tester.pump(const Duration(milliseconds: 50));
      }
      expect(posts, 2);
      expect(adapter.to(ApiConstants.superStudentAiGrants).last.data, {
        'student': 'STD-LHR001-0009',
        'months': 1,
        'payment': {'method': 'BANK_TRANSFER', 'reference': 'TID-55', 'amount': 199},
        'allowDuplicateReference': true,
      });
    });

    testWidgets('a student who has left cannot be granted the plan', (tester) async {
      final adapter = FakeAdapter((r) => (200, ok({
            'student': {'id': 'u1', 'uniqueId': 'STD-LHR001-0001', 'firstName': 'Old', 'lastName': 'Boy', 'isCurrent': false},
            'school': {'name': 'Lahore Model School'},
            'subscription': null,
            'plan': {'enabled': true},
          })));
      await tester.pumpWidget(testApp(const GrantStudentAiScreen(student: 'STD-LHR001-0001'), adapter: adapter));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('grant-not-current')), findsOneWidget);
      expect(find.byKey(const Key('grant-save')), findsNothing);
    });
  });
}
