import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/files.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../core/storage.dart';
import '../../models/user.dart';

enum AuthStatus { unknown, signedOut, signedIn }

class AuthState {
  const AuthState({this.status = AuthStatus.unknown, this.user});
  final AuthStatus status;
  final AppUser? user;
  bool get isSignedIn => status == AuthStatus.signedIn && user != null;
}

/// What the server answered to a login attempt.
sealed class LoginOutcome {
  const LoginOutcome();
}

class LoginSuccess extends LoginOutcome {
  const LoginSuccess(this.user);
  final AppUser user;
}

/// The account has 2FA switched on: ask for the 6-digit code.
class LoginNeedsTwoFactor extends LoginOutcome {
  const LoginNeedsTwoFactor(this.tempToken);
  final String tempToken;
}

/// First login of a parent (or any account without a password yet):
/// go to "ID → OTP → set password".
class LoginNeedsPasswordSetup extends LoginOutcome {
  const LoginNeedsPasswordSetup(this.uniqueId, {this.maskedPhone = '', this.setupToken = ''});
  final String uniqueId;
  final String maskedPhone;

  /// Set when the user signed in with a temporary password from the school (403
  /// PASSWORD_SETUP_REQUIRED, error.details.setupToken): it proves who they are for ~10
  /// minutes, so they choose their own password straight away — no SMS code needed.
  /// Kept in memory only (never stored).
  final String setupToken;
  bool get hasSetupToken => setupToken.isNotEmpty;
}

/// Pure parsing of the login response (unit-tested).
LoginOutcome parseLoginResponse(dynamic data, {String uniqueId = ''}) {
  final d = asJson(data);
  if (jBool(d, ['requires2FA', 'requiresTwoFactor', 'twoFactorRequired'])) {
    return LoginNeedsTwoFactor(jStr(d, ['tempToken', 'twoFactorToken']));
  }
  if (jBool(d, ['passwordSetupRequired', 'requiresPasswordSetup', 'user.passwordSetupRequired']) &&
      jStr(d, ['tokens.accessToken', 'accessToken']).isEmpty) {
    return LoginNeedsPasswordSetup(uniqueId, maskedPhone: jStr(d, ['maskedPhone', 'phone']));
  }
  final access = jStr(d, ['tokens.accessToken', 'accessToken']);
  final user = asJson(d['user']);
  if (access.isEmpty || user.isEmpty) {
    throw ApiException('Unexpected answer from the server. Please update the app.');
  }
  final u = AppUser.fromJson(user);
  if (u.role == UserRole.unknown) {
    throw ApiException('This account type is not supported in the app.');
  }
  return LoginSuccess(u);
}

const _passwordSetupCodes = {'PASSWORD_SETUP_REQUIRED', 'PASSWORD_NOT_SET', 'PARENT_PASSWORD_NOT_SET'};

class AuthController extends StateNotifier<AuthState> {
  AuthController({required this.api, required this.tokens, required this.store}) : super(const AuthState()) {
    api.onSessionExpired = _expire;
  }

  final ApiClient api;
  final TokenStore tokens;
  final KeyValueStore store;
  static const _userKey = 'auth.user';

  /// Restores the previous session. Works offline: the saved profile is used
  /// straight away and refreshed from the server in the background.
  Future<void> bootstrap() async {
    await tokens.load();
    final saved = store.getJson(_userKey);
    if ((tokens.accessToken?.isNotEmpty ?? false) && saved is Map) {
      final user = AppUser.fromJson(asJson(saved));
      if (user.role != UserRole.unknown && user.id.isNotEmpty) {
        state = AuthState(status: AuthStatus.signedIn, user: user);
        refreshProfile();
        return;
      }
    }
    state = const AuthState(status: AuthStatus.signedOut);
  }

  Future<void> refreshProfile() async {
    try {
      final r = await api.get(ApiConstants.me);
      final j = asJson(jAny(r.data, ['user']) ?? r.data);
      if (j.isEmpty || !mounted || state.user == null) return;
      final fresh = AppUser.fromJson({...state.user!.toJson(), ...j});
      if (fresh.role == UserRole.unknown) return;
      await _setUser(fresh);
    } catch (_) {
      // Offline or server problem: keep the saved profile.
    }
  }

  Future<LoginOutcome> login(String uniqueId, String password) async {
    final id = uniqueId.trim().toUpperCase();
    try {
      final r = await api.post(ApiConstants.login, body: {'uniqueId': id, 'password': password});
      return _complete(parseLoginResponse(r.data, uniqueId: id), r.data);
    } on ApiException catch (e) {
      if (_passwordSetupCodes.contains(e.code)) {
        return LoginNeedsPasswordSetup(
          jStr(e.details, ['uniqueId']).isEmpty ? id : jStr(e.details, ['uniqueId']),
          maskedPhone: jStr(e.details, ['maskedPhone', 'phone']),
          setupToken: jStr(e.details, ['setupToken']),
        );
      }
      rethrow;
    }
  }

  Future<LoginOutcome> verifyTwoFactor(String code, String tempToken) async {
    final r = await api.post(ApiConstants.twoFactorLogin, body: {'code': code.trim(), 'twoFactorToken': tempToken});
    return _complete(parseLoginResponse(r.data), r.data);
  }

  Future<LoginOutcome> _complete(LoginOutcome o, dynamic data) async {
    if (o is LoginSuccess) {
      await tokens.save(
        accessToken: jStr(data, ['tokens.accessToken', 'accessToken']),
        refreshToken: jStr(data, ['tokens.refreshToken', 'refreshToken']),
      );
      await _setUser(o.user);
    }
    return o;
  }

  Future<void> _setUser(AppUser u) async {
    await store.putJson(_userKey, stripSignedFileUrls(u.toJson()));
    if (mounted) state = AuthState(status: AuthStatus.signedIn, user: u);
  }

  /// Hook run before the session is dropped (e.g. unregister the push token).
  Future<void> Function()? beforeLogout;

  Future<void> logout() async {
    try {
      await beforeLogout?.call();
      final rt = tokens.refreshToken;
      if (rt != null && rt.isNotEmpty) {
        await api.post(ApiConstants.logout, body: {'refreshToken': rt});
      }
    } catch (_) {
      // Signing out must always work, even offline.
    }
    await _clear();
  }

  void _expire() => _clear();

  Future<void> _clear() async {
    await tokens.clear();
    await store.delete(_userKey);
    await DataRepo.clearAll(store);
    if (mounted) state = const AuthState(status: AuthStatus.signedOut);
  }

  // ── Password setup / reset by OTP ──────────────────────────────────────

  /// Step 1 (first login): ask the API to send an OTP to the phone number the school
  /// stored for this ID. The API answers every ID the same way (200, `maskedPhone: null`)
  /// and explains in `data.message` that a code went out *if* the ID is waiting for its
  /// first password — show that message. Older servers still return a masked phone.
  Future<({String sentTo, String message})> requestFirstLoginCode(String uniqueId) async {
    final id = uniqueId.trim().toUpperCase();
    final r = await api.post(ApiConstants.firstLoginRequestOtp, body: {'uniqueId': id});
    final message = jStr(r.data, ['message']);
    return (sentTo: jStr(r.data, ['maskedPhone', 'smsSentTo', 'sentTo']), message: message.isEmpty ? r.message : message);
  }

  /// The masked phone only (kept for older callers).
  Future<String> requestParentOtp(String uniqueId) async => (await requestFirstLoginCode(uniqueId)).sentTo;

  /// Step 2: verify the OTP and set the password. The API signs the user in
  /// straight away; returns true when that happened.
  Future<bool> setParentPassword({required String uniqueId, required String otp, required String password}) async {
    final r = await api.post(ApiConstants.firstLoginSetPassword,
        body: {'uniqueId': uniqueId.trim().toUpperCase(), 'otp': otp.trim(), 'newPassword': password});
    if (jStr(r.data, ['tokens.accessToken']).isEmpty) return false;
    try {
      return await _complete(parseLoginResponse(r.data), r.data) is LoginSuccess;
    } on ApiException {
      return false; // password is set; the user can sign in normally
    }
  }

  /// First login after a temporary password: choose the password with the setupToken from
  /// the login answer (no SMS). The API signs the user in; returns true when that happened.
  Future<bool> setPasswordWithSetupToken({required String uniqueId, required String setupToken, required String password}) async {
    final r = await api.post(ApiConstants.firstLoginSetPassword,
        body: {'identifier': uniqueId.trim().toUpperCase(), 'setupToken': setupToken, 'newPassword': password});
    if (jStr(r.data, ['tokens.accessToken']).isEmpty) return false;
    try {
      return await _complete(parseLoginResponse(r.data), r.data) is LoginSuccess;
    } on ApiException {
      return false;
    }
  }

  /// Forgot password: the server sends a 6-digit code by SMS to the stored phone.
  Future<String> requestPasswordReset(String uniqueId) async {
    final r = await api.post(ApiConstants.forgotPassword, body: {'uniqueId': uniqueId.trim().toUpperCase(), 'channel': 'sms'});
    return jStr(r.data, ['maskedPhone', 'maskedEmail', 'sentTo']);
  }

  Future<void> resetPassword({required String uniqueId, required String code, required String password}) =>
      api.post(ApiConstants.resetPassword,
          body: {'uniqueId': uniqueId.trim().toUpperCase(), 'otp': code.trim(), 'newPassword': password});

  /// The server ends every session of the account and answers with a new pair of tokens for this
  /// phone: they are kept, so the person stays signed in here. (They used to be thrown away: the
  /// next tap then said "Password was changed. Please sign in again." and the app signed out.)
  Future<void> changePassword(String current, String next) async {
    final r = await api.post(ApiConstants.changePassword, body: {'currentPassword': current, 'newPassword': next});
    final access = jStr(r.data, ['tokens.accessToken', 'accessToken']);
    final refresh = jStr(r.data, ['tokens.refreshToken', 'refreshToken']);
    if (access.isNotEmpty && refresh.isNotEmpty) await tokens.save(accessToken: access, refreshToken: refresh);
  }
}

final authProvider = StateNotifierProvider<AuthController, AuthState>((ref) {
  return AuthController(
    api: ref.watch(apiProvider),
    tokens: ref.watch(tokenStoreProvider),
    store: ref.watch(kvStoreProvider),
  );
});

final currentUserProvider = Provider<AppUser?>((ref) => ref.watch(authProvider).user);
