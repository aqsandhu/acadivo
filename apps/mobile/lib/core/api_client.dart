/// HTTP client for the Acadivo API: bearer auth, one-shot token refresh on
/// 401, uniform `{success, message, data, meta}` unwrapping and friendly errors.
library;

import 'dart:async';

import 'package:dio/dio.dart';

import '../constants/api_constants.dart';
import 'json.dart';
import 'storage.dart';

class ApiException implements Exception {
  ApiException(this.message, {this.statusCode, this.code, this.isNetwork = false, this.details});
  final String message;
  final int? statusCode;
  final String? code;

  /// True when the server could not be reached (offline / timeout).
  final bool isNetwork;
  final dynamic details;
  @override
  String toString() => message;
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
  ApiClient({required this.tokens, Dio? dio, String? baseUrl, this.onSessionExpired})
      : dio = dio ??
            Dio(BaseOptions(
              baseUrl: baseUrl ?? ApiConstants.baseUrl,
              connectTimeout: const Duration(seconds: 20),
              receiveTimeout: const Duration(seconds: 30),
              sendTimeout: const Duration(seconds: 60),
              headers: {'Accept': 'application/json'},
            )) {
    this.dio.interceptors.add(QueuedInterceptorsWrapper(onRequest: _onRequest, onError: _onError));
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
        throw ApiException(_message(body) ?? 'Request failed',
            statusCode: res.statusCode, code: jStr(body, ['error.code', 'code']));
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
    return ApiException(_message(res.data) ?? fallback,
        statusCode: code,
        code: jStr(res.data, ['error.code', 'code']),
        details: jAny(res.data, ['error.details', 'data']));
  }
}
