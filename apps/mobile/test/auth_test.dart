import 'package:acadivo/constants/api_constants.dart';
import 'package:acadivo/core/api_client.dart';
import 'package:acadivo/core/repo.dart';
import 'package:acadivo/core/storage.dart';
import 'package:acadivo/features/auth/auth_controller.dart';
import 'package:acadivo/models/user.dart';
import 'package:flutter_test/flutter_test.dart';

import 'helpers.dart';

void main() {
  group('role parsing', () {
    test('API role strings map to the right role', () {
      expect(UserRole.fromApi('SUPER_ADMIN'), UserRole.superAdmin);
      expect(UserRole.fromApi('PRINCIPAL'), UserRole.principal);
      expect(UserRole.fromApi('ADMIN'), UserRole.admin);
      expect(UserRole.fromApi('TEACHER'), UserRole.teacher);
      expect(UserRole.fromApi('STUDENT'), UserRole.student);
      expect(UserRole.fromApi('PARENT'), UserRole.parent);
    });

    test('tolerates case and legacy spellings, rejects garbage', () {
      expect(UserRole.fromApi('super_admin'), UserRole.superAdmin);
      expect(UserRole.fromApi('super-admin'), UserRole.superAdmin);
      expect(UserRole.fromApi('SCHOOL_ADMIN'), UserRole.admin);
      expect(UserRole.fromApi('janitor'), UserRole.unknown);
      expect(UserRole.fromApi(null), UserRole.unknown);
    });

    test('every role round-trips through its API name', () {
      for (final r in UserRole.values.where((r) => r != UserRole.unknown)) {
        expect(UserRole.fromApi(r.apiName), r);
      }
    });
  });

  group('login response parsing', () {
    test('reads data.user and data.tokens.accessToken', () {
      final o = parseLoginResponse(loginPayload('TEACHER', uniqueId: 'TCH-LHR001-0045'));
      expect(o, isA<LoginSuccess>());
      final u = (o as LoginSuccess).user;
      expect(u.role, UserRole.teacher);
      expect(u.uniqueId, 'TCH-LHR001-0045');
      expect(u.fullName, 'Ayesha Khan');
      expect(u.schoolName, 'Lahore Model School');
      expect(u.tenantId, 't-1');
    });

    test('the old {token} shape is not accepted as a login', () {
      expect(() => parseLoginResponse({'token': 'abc', 'user': userJson('STUDENT')}), throwsA(isA<ApiException>()));
    });

    test('2FA challenge', () {
      final o = parseLoginResponse({'requires2FA': true, 'tempToken': 'tmp'});
      expect(o, isA<LoginNeedsTwoFactor>());
      expect((o as LoginNeedsTwoFactor).tempToken, 'tmp');
    });

    test('parent first login → password setup', () {
      final o = parseLoginResponse({'passwordSetupRequired': true, 'maskedPhone': '03*******12'}, uniqueId: 'PRT-LHR001-0123');
      expect(o, isA<LoginNeedsPasswordSetup>());
      expect((o as LoginNeedsPasswordSetup).uniqueId, 'PRT-LHR001-0123');
    });

    test('unknown role is refused instead of showing an empty app', () {
      expect(() => parseLoginResponse(loginPayload('ALIEN')), throwsA(isA<ApiException>()));
    });

    test('super admin permissions', () {
      final u = AppUser.fromJson({...userJson('SUPER_ADMIN'), 'permissions': ['ADS_MANAGE']});
      expect(u.can('ADS_MANAGE'), isTrue);
      expect(u.can('SCHOOLS_MANAGE'), isFalse);
      expect(AppUser.fromJson({...userJson('SUPER_ADMIN'), 'isOwner': true, 'permissions': <String>[]}).can('X'), isTrue);
      expect(AppUser.fromJson(userJson('TEACHER')).can('anything'), isTrue);
    });
  });

  group('AuthController', () {
    late FakeAdapter adapter;
    late MemoryTokenStore tokens;
    late MemoryStore store;
    late AuthController auth;

    setUp(() {
      tokens = MemoryTokenStore();
      store = MemoryStore();
      adapter = FakeAdapter((r) => (404, err('not found')));
      auth = AuthController(api: fakeApi(adapter, tokens: tokens), tokens: tokens, store: store);
    });

    test('changing the password keeps the new tokens the server answers with (the person stays signed in)', () async {
      tokens.accessToken = 'old-access';
      tokens.refreshToken = 'old-refresh';
      adapter.handler = (r) => (200, ok({'changed': true, 'tokens': {'accessToken': 'new-access', 'refreshToken': 'new-refresh'}}));
      await auth.changePassword('Old12345', 'New12345');
      expect(adapter.to(ApiConstants.changePassword).single.data, {'currentPassword': 'Old12345', 'newPassword': 'New12345'});
      expect(tokens.accessToken, 'new-access');
      expect(tokens.refreshToken, 'new-refresh');
      // An older server that sends no tokens: nothing is overwritten with an empty value.
      adapter.handler = (r) => (200, ok({'changed': true}));
      await auth.changePassword('New12345', 'Newer1234');
      expect(tokens.accessToken, 'new-access');
    });

    test('login sends ID + password, stores tokens securely and signs in', () async {
      adapter.handler = (r) => (200, ok(loginPayload('PARENT', uniqueId: 'PRT-LHR001-0123')));
      final o = await auth.login(' prt-lhr001-0123 ', 'Secret123');
      expect(o, isA<LoginSuccess>());
      final req = adapter.to(ApiConstants.login).single;
      expect(req.data, {'uniqueId': 'PRT-LHR001-0123', 'password': 'Secret123'});
      expect(req.headers.containsKey('Authorization'), isFalse);
      expect(tokens.accessToken, 'access-1');
      expect(tokens.refreshToken, 'refresh-1');
      expect(auth.state.status, AuthStatus.signedIn);
      expect(auth.state.user!.role, UserRole.parent);
    });

    test('wrong password gives a short, translatable message and stays signed out', () async {
      adapter.handler = (r) => (401, err('Invalid ID or password', code: 'INVALID_CREDENTIALS'));
      await expectLater(
        auth.login('STD-LHR001-0001', 'bad'),
        throwsA(isA<ApiException>()
            .having((e) => e.message, 'message', 'The ID or password is not correct.')
            .having((e) => e.code, 'code', 'INVALID_CREDENTIALS')),
      );
      expect(auth.state.isSignedIn, isFalse);
      expect(tokens.accessToken, isNull);
    });

    test('PASSWORD_SETUP_REQUIRED error code leads to the OTP flow', () async {
      adapter.handler = (r) => (403, err('Set your password first', code: 'PASSWORD_SETUP_REQUIRED'));
      expect(await auth.login('PRT-LHR001-0123', 'x'), isA<LoginNeedsPasswordSetup>());
    });

    test('2FA: second step completes the login', () async {
      adapter.handler = (r) => r.path == ApiConstants.login
          ? (200, ok({'requires2FA': true, 'tempToken': 'tmp-9'}))
          : (200, ok(loginPayload('PRINCIPAL', uniqueId: 'PRN-LHR001-0001')));
      final first = await auth.login('PRN-LHR001-0001', 'Secret123');
      expect(first, isA<LoginNeedsTwoFactor>());
      expect(auth.state.isSignedIn, isFalse);
      await auth.verifyTwoFactor('123456', (first as LoginNeedsTwoFactor).tempToken);
      expect(adapter.to(ApiConstants.twoFactorLogin).single.data, {'code': '123456', 'twoFactorToken': 'tmp-9'});
      expect(auth.state.user!.role, UserRole.principal);
    });

    test('session is restored offline from the saved profile', () async {
      adapter.handler = (r) => (200, ok(loginPayload('STUDENT')));
      await auth.login('STD-LHR001-0123', 'Secret123');

      final offline = FakeAdapter(FakeAdapter.offline);
      final restored = AuthController(api: fakeApi(offline, tokens: tokens), tokens: tokens, store: store);
      await restored.bootstrap();
      expect(restored.state.status, AuthStatus.signedIn);
      expect(restored.state.user!.uniqueId, 'STD-LHR001-0123');
    });

    test('bootstrap without tokens → signed out', () async {
      await auth.bootstrap();
      expect(auth.state.status, AuthStatus.signedOut);
    });

    test('logout revokes the refresh token and wipes cached data', () async {
      adapter.handler = (r) => (200, ok(r.path == ApiConstants.login ? loginPayload('STUDENT') : {}));
      await auth.login('STD-LHR001-0123', 'Secret123');
      await store.put('${DataRepo.cachePrefix}u-1./student/dashboard?', '{}');
      await auth.logout();
      expect(adapter.to(ApiConstants.logout).single.data, {'refreshToken': 'refresh-1'});
      expect(tokens.accessToken, isNull);
      expect(store.keys.where((k) => k.startsWith(DataRepo.cachePrefix)), isEmpty);
      expect(auth.state.status, AuthStatus.signedOut);
    });

    test('logout still works with no internet', () async {
      adapter.handler = (r) => (200, ok(loginPayload('STUDENT')));
      await auth.login('STD-LHR001-0123', 'Secret123');
      adapter.handler = FakeAdapter.offline;
      await auth.logout();
      expect(auth.state.status, AuthStatus.signedOut);
    });

    test('parent first login: ID → OTP → set password → signed in', () async {
      adapter.handler = (r) => r.path == ApiConstants.firstLoginRequestOtp
          ? (200, ok({'maskedPhone': '0300*****67'}))
          : (200, ok(loginPayload('PARENT', uniqueId: 'PRT-LHR001-0123')));
      expect(await auth.requestParentOtp('prt-lhr001-0123'), '0300*****67');
      expect((adapter.to(ApiConstants.firstLoginRequestOtp).single.data as Map)['uniqueId'], 'PRT-LHR001-0123');
      expect(adapter.to(ApiConstants.firstLoginRequestOtp).single.headers.containsKey('Authorization'), isFalse);

      final signedIn = await auth.setParentPassword(uniqueId: 'PRT-LHR001-0123', otp: '123456', password: 'Secret123');
      expect(adapter.to(ApiConstants.firstLoginSetPassword).single.data,
          {'uniqueId': 'PRT-LHR001-0123', 'otp': '123456', 'newPassword': 'Secret123'});
      expect(signedIn, isTrue);
      expect(auth.state.user!.role, UserRole.parent);
      expect(tokens.accessToken, 'access-1');
    });

    test('forgot password: code by SMS, then reset with ID + code', () async {
      adapter.handler = (r) => (200, ok({'maskedPhone': '0300*****67'}));
      expect(await auth.requestPasswordReset('std-lhr001-0001'), '0300*****67');
      await auth.resetPassword(uniqueId: 'std-lhr001-0001', code: '654321', password: 'Secret123');
      expect(adapter.to(ApiConstants.resetPassword).single.data,
          {'uniqueId': 'STD-LHR001-0001', 'otp': '654321', 'newPassword': 'Secret123'});
      expect(auth.state.isSignedIn, isFalse);
    });
  });
}
