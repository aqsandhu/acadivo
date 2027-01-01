/// HTTP client for the Acadivo API: bearer auth, one-shot token refresh on
/// 401, uniform `{success, message, data, meta}` unwrapping and friendly errors.
library;

import 'dart:async';

import 'package:dio/dio.dart';

import '../constants/api_constants.dart';
import '../l10n/l10n.dart' show trKey;
import 'files.dart';
import 'json.dart';
import 'storage.dart';

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode, this.code, this.isNetwork = false, this.details, this.args});
  final String message;
  final int? statusCode;
  final String? code;

  /// True when the server could not be reached (offline / timeout).
  final bool isNetwork;
  final dynamic details;

  /// Values for `{placeholders}` in [message] (e.g. the wait time), filled after translation.
  final Map<String, Object?>? args;

  /// Seconds the API asks us to wait (429 TOO_MANY_ATTEMPTS / OTP cool-down), if it said.
  int? get retryAfterSeconds => retryAfterOf(details);

  @override
  String toString() {
    var s = message;
    args?.forEach((k, v) => s = s.replaceAll('{$k}', '${v ?? ''}'));
    return s;
  }
}

/// "maxStorageMb" / "items.0.quantity" as words a person can read ("Max storage mb", "Quantity");
/// empty for "root" (the form as a whole).
String fieldWords(String path) {
  final name = path.split('.').lastWhere((p) => p.isNotEmpty && int.tryParse(p) == null, orElse: () => '');
  if (name.isEmpty || name == 'root' || name == 'body') return '';
  final words = name.replaceAllMapped(RegExp('([a-z0-9])([A-Z])'), (m) => '${m[1]} ${m[2]}').replaceAll('_', ' ').toLowerCase();
  return words[0].toUpperCase() + words.substring(1);
}

int? retryAfterOf(dynamic details) {
  final v = details is Map ? details['retryAfterSeconds'] : null;
  final n = v is num ? v : num.tryParse('${v ?? ''}');
  return n == null || n <= 0 ? null : n.ceil();
}

/// Friendly text for API error codes the app explains itself (security review section 8).
/// English text is the key: `errorText()` translates it, then fills [ApiException.args].
/// Returns null to keep the server's own message.
({String message, Map<String, Object?>? args})? knownApiError(String? code, dynamic details) {
  switch (code) {
    case 'PAYMENT_EXPIRED':
    case 'PAYMENT_NOT_PENDING':
      return (message: trKey('This checkout has expired. Please start the payment again.'), args: null);
    case 'STUDENT_NOT_ACTIVE':
      return (message: trKey('The Student AI plan is only for current students.'), args: null);
    case 'CONFIRM_NOT_ALLOWED':
      return (message: trKey('This payment is confirmed by the payment provider, not here.'), args: null);
    case 'IMPORT_TOO_LARGE':
      return (message: trKey('The file is too large. Import at most 1,000 rows at a time, or save it again as .xlsx or .csv.'), args: null);
    case 'WRITE_RATE_LIMITED':
      return (message: trKey('You have made a lot of changes in a short time. Please wait a few minutes and try again.'), args: null);
    case 'UPLOAD_RATE_LIMITED':
      return (message: trKey('Too many uploads in a short time. Please wait a few minutes and try again.'), args: null);
    case 'RATE_LIMITED':
      return (message: trKey('Too many requests right now. Please wait a moment and try again.'), args: null);
    case 'LOGIN_RATE_LIMITED':
      return (message: trKey('Too many failed attempts for this account. Please try again in 15 minutes.'), args: null);
    case 'AUTH_RATE_LIMITED':
      return (message: trKey('Too many sign-in attempts. Please wait a few minutes and try again.'), args: null);
    case 'OTP_RATE_LIMITED':
      return (message: trKey('Too many code requests. Please wait a few minutes and try again.'), args: null);
    case 'INVALID_CREDENTIALS':
      return (message: trKey('The ID or password is not correct.'), args: null);
    case 'TOO_MANY_ATTEMPTS':
      final s = retryAfterOf(details);
      if (s == null) return (message: trKey('Too many failed attempts. Please wait a few minutes and try again.'), args: null);
      if (s < 60) return (message: trKey('Too many failed attempts. Please try again in {n} seconds.'), args: {'n': s});
      return (message: trKey('Too many failed attempts. Please try again in {n} minutes.'), args: {'n': (s / 60).ceil()});
    case 'OTP_COOLDOWN':
      final s = retryAfterOf(details) ?? 60;
      return (message: trKey('Please wait {n} seconds before asking for a new code.'), args: {'n': s});
  }
  return null;
}

class ApiResult {
  ApiResult({this.data, this.meta = const {}, this.message = ''});
  final dynamic data;
  final Json meta;
  final String message;

  factory ApiResult.fromBody(dynamic body) {
    if (body is Map && (body.containsKey('success') || body.containsKey('data'))) {
      return ApiResult(
        data: body['data'],
        meta: asJson(body['meta'] ?? body['pagination'] ?? jAt(body, 'data.meta') ?? jAt(body, 'data.pagination')),
        message: (body['message'] ?? '').toString(),
      );
    }
    return ApiResult(data: body);
  }

  Json get map => asJson(data);
  List<Json> list([List<String> hints = const []]) => jList(data, hints);
  int get totalPages => jInt(meta, ['totalPages', 'pages'], 1);
}

class ApiClient {
  /// AI answers take a while to write: the API allows them up to ~60 s, so wait 90 s like the web.
  static const aiTimeout = Duration(seconds: 90);
  static const defaultReceiveTimeout = Duration(seconds: 30);

  /// Per-request receive timeout: long for `/ai/...`, null (the 30 s default) for everything else.
  static Duration? timeoutFor(String path) {
    var p = Uri.tryParse(path)?.path ?? path;
    final api = RegExp(r'/api/v\d+').firstMatch(p);
    if (api != null) p = p.substring(api.end);
    if (!p.startsWith('/')) p = '/$p';
    return p.startsWith('/ai/') ? aiTimeout : null;
  }

  ApiClient({required this.tokens, Dio? dio, String? baseUrl, this.onSessionExpired})
      : dio = dio ??
            Dio(BaseOptions(
              baseUrl: baseUrl ?? ApiConstants.baseUrl,
              connectTimeout: const Duration(seconds: 20),
              receiveTimeout: defaultReceiveTimeout,
              sendTimeout: const Duration(seconds: 60),
              headers: {'Accept': 'application/json'},
            )) {
    this.dio.interceptors.add(QueuedInterceptorsWrapper(onRequest: _onRequest, onError: _onError));
    // Private files load from their stable address with the bearer token (core/files.dart).
    FileAuth.accessToken = () => tokens.accessToken;
  }

  final Dio dio;
  final TokenStore tokens;

  /// Called once when the refresh token is rejected; the app then signs out.
  void Function()? onSessionExpired;
  String languageCode = 'en';

  static const _noAuthPaths = [
    ApiConstants.login,
    ApiConstants.refresh,
    ApiConstants.forgotPassword,
    ApiConstants.resetPassword,
    ApiConstants.twoFactorLogin,
    ApiConstants.firstLoginRequestOtp,
    ApiConstants.firstLoginSetPassword,
  ];

  bool _isPublic(String path) => _noAuthPaths.any(path.endsWith);

  void _onRequest(RequestOptions o, RequestInterceptorHandler h) {
    final t = tokens.accessToken;
    if (t != null && t.isNotEmpty && !_isPublic(o.path)) {
      o.headers['Authorization'] = 'Bearer $t';
    }
    o.headers['Accept-Language'] = languageCode;
    final long = timeoutFor(o.path);
    if (long != null) o.receiveTimeout = long;
    h.next(o);
  }

  Future<void> _onError(DioException e, ErrorInterceptorHandler h) async {
    final req = e.requestOptions;
    final canRefresh = e.response?.statusCode == 401 &&
        !_isPublic(req.path) &&
        req.extra['retried'] != true &&
        (tokens.refreshToken?.isNotEmpty ?? false);
    if (!canRefresh) return h.next(e);

    // Another queued request may already have refreshed the token.
    final sent = req.headers['Authorization'];
    if (sent != null && sent != 'Bearer ${tokens.accessToken}') {
      return _retry(req, h, e);
    }
    try {
      final plain = Dio(BaseOptions(
        baseUrl: dio.options.baseUrl,
        connectTimeout: dio.options.connectTimeout,
        receiveTimeout: dio.options.receiveTimeout,
      ))
        ..httpClientAdapter = dio.httpClientAdapter;
      final res = await plain.post(ApiConstants.refresh, data: {'refreshToken': tokens.refreshToken});
      final data = ApiResult.fromBody(res.data).map;
      final access = jStr(data, ['tokens.accessToken', 'accessToken', 'token']);
      if (access.isEmpty) throw StateError('no access token in refresh response');
      final refresh = jStr(data, ['tokens.refreshToken', 'refreshToken']);
      await tokens.save(accessToken: access, refreshToken: refresh.isEmpty ? null : refresh);
      return _retry(req, h, e);
    } on DioException catch (re) {
      if (re.response != null) {
        // Refresh token rejected: the session is really over.
        await tokens.clear();
        onSessionExpired?.call();
      }
      return h.next(e);
    } catch (_) {
      await tokens.clear();
      onSessionExpired?.call();
      return h.next(e);
    }
  }

  Future<void> _retry(RequestOptions req, ErrorInterceptorHandler h, DioException original) async {
    try {
      req.extra['retried'] = true;
      req.headers['Authorization'] = 'Bearer ${tokens.accessToken}';
      final retryDio = Dio(dio.options)..httpClientAdapter = dio.httpClientAdapter;
      h.resolve(await retryDio.fetch(req));
    } on DioException catch (e2) {
      h.next(e2);
    } catch (_) {
      h.next(original);
    }
  }

  Future<ApiResult> get(String path, {Map<String, dynamic>? query}) =>
      _send(() => dio.get(path, queryParameters: _clean(query)));
  Future<ApiResult> post(String path, {Object? body, Map<String, dynamic>? query}) =>
      _send(() => dio.post(path, data: body, queryParameters: _clean(query)));
  Future<ApiResult> put(String path, {Object? body}) => _send(() => dio.put(path, data: body));
  Future<ApiResult> patch(String path, {Object? body}) => _send(() => dio.patch(path, data: body));
  Future<ApiResult> delete(String path, {Object? body}) => _send(() => dio.delete(path, data: body));

  Future<ApiResult> request(String method, String path, {Object? body}) =>
      _send(() => dio.request(path, data: body, options: Options(method: method)));

  /// Multipart upload (field name `file`). Returns the uploaded file info
  /// (`url`, `name`, ...), whatever wrapper the API uses.
  Future<Json> upload(String path, String filePath, {String field = 'file', String? filename}) async {
    final form = FormData.fromMap({field: await MultipartFile.fromFile(filePath, filename: filename)});
    final res = await _send(() => dio.post(path, data: form));
    final m = res.map;
    final inner = asJson(jAny(m, ['file', 'upload', 'result']) ?? m);
    final url = jStr(inner, ['url', 'secureUrl', 'secure_url', 'fileUrl', 'path', 'location']);
    return {...inner, 'url': url, 'name': filename ?? filePath.split('/').last};
  }

  /// Downloads a (protected) file to [savePath].
  Future<void> download(String urlOrPath, String savePath) async {
    try {
      await dio.download(urlOrPath, savePath);
    } on DioException catch (e) {
      throw toApiException(e);
    }
  }

  Map<String, dynamic>? _clean(Map<String, dynamic>? q) {
    if (q == null) return null;
    final out = <String, dynamic>{};
    q.forEach((k, v) {
      if (v != null && v.toString().isNotEmpty) out[k] = v;
    });
    return out;
  }

  Future<ApiResult> _send(Future<Response<dynamic>> Function() run) async {
    try {
      final res = await run();
      final body = res.data;
      if (body is Map && body['success'] == false) {
        final code = jStr(body, ['error.code', 'code']);
        final details = jAny(body, ['error.details']);
        final known = knownApiError(code, details);
        throw ApiException(known?.message ?? _message(body) ?? 'Request failed',
            statusCode: res.statusCode, code: code, details: details, args: known?.args);
      }
      return ApiResult.fromBody(body);
    } on DioException catch (e) {
      throw toApiException(e);
    }
  }

  static String? _message(dynamic body) {
    if (body is! Map) return null;
    final details = jAny(body, ['error.details', 'errors', 'details']);
    if (details is List && details.isNotEmpty) {
      final first = details.first;
      final m = first is Map ? jStr(first, ['message', 'msg']) : first.toString();
      if (m.isNotEmpty) return m;
    }
    // The API's own shape for a refused form: `{field: [messages]}` ("root" = the form as a whole).
    if (details is Map && details.isNotEmpty) {
      final first = details.entries.first;
      final v = first.value;
      final m = (v is List ? (v.isEmpty ? '' : v.first) : v ?? '').toString().trim();
      if (m.isNotEmpty) {
        final field = fieldWords('${first.key}');
        // A whole sentence speaks for itself; a bare "Required" needs the name of its field.
        return field.isEmpty || (m.length > 24 && m.contains(' ')) ? m : '$field: $m';
      }
    }
    final m = jStr(body, ['message', 'error.message']);
    if (m.isNotEmpty) return m;
    final err = body['error'];
    return err is String && err.isNotEmpty ? err : null;
  }

  static ApiException toApiException(DioException e) {
    final res = e.response;
    if (res == null) {
      final timeout = e.type == DioExceptionType.connectionTimeout ||
          e.type == DioExceptionType.receiveTimeout ||
          e.type == DioExceptionType.sendTimeout;
      return ApiException(timeout ? 'The connection is too slow. Please try again.' : 'No internet connection.',
          isNetwork: true);
    }
    final code = res.statusCode ?? 0;
    final fallback = switch (code) {
      401 => 'Please sign in again.',
      403 => 'You are not allowed to do this.',
      404 => 'Not found.',
      429 => 'Too many attempts. Please wait a moment.',
      >= 500 => 'The server has a problem. Please try again later.',
      _ => 'Something went wrong.',
    };
    final errorCode = jStr(res.data, ['error.code', 'code']);
    final details = jAny(res.data, ['error.details', 'data']);
    final known = knownApiError(errorCode, details);
    return ApiException(known?.message ?? _message(res.data) ?? fallback,
        statusCode: code, code: errorCode, details: details, args: known?.args);
  }
}
