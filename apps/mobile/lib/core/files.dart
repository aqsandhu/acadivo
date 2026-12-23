/// Private files (avatars, attachments, ad pictures, dish photos …).
///
/// The API signs every private file link in its answers: `<API>/uploads/<key>?exp=…&sig=…`,
/// valid for ~15 minutes. A signed link kept longer stops working, so the app:
///  - never stores signed links in the offline cache ([stripSignedFileUrls] keeps the stable
///    canonical address `<API>/uploads/<key>` instead), and
///  - loads private files from the canonical address with `Authorization: Bearer <token>`
///    (packages/api/README.md "Private files"), using that address as the image-cache key, so a
///    picture keeps showing after its link expired and is not downloaded again on every re-sign.
/// Public files (`/uploads/public/…`) and outside links are used exactly as given; the token is
/// only ever sent to the API's own origin.
library;

import '../constants/api_constants.dart';

/// Where the access token comes from (bound by [ApiClient]); null in tests that never sign in.
class FileAuth {
  static String? Function()? accessToken;
}

final _uploads = RegExp(r'/uploads/(?!public/)[^?#]+');

Uri? _apiOrigin() => Uri.tryParse(ApiConstants.baseUrl);

/// True for a private upload on the API's own origin (signed or not).
bool isPrivateApiFile(String url) {
  final u = Uri.tryParse(url);
  final api = _apiOrigin();
  if (u == null || api == null || !u.hasScheme || !(u.scheme == 'https' || u.scheme == 'http')) return false;
  if (u.host != api.host || u.port != api.port) return false;
  return _uploads.hasMatch(u.path);
}

/// The stable address of a private upload (no `exp` / `sig`); anything else unchanged.
String canonicalFileUrl(String url) {
  if (!isPrivateApiFile(url)) return url;
  return url.split('#').first.split('?').first;
}

/// How to load an image: the URL, the headers and the cache key.
class FileSource {
  const FileSource(this.url, {this.headers, required this.cacheKey});
  final String url;
  final Map<String, String>? headers;
  final String cacheKey;
}

FileSource fileSource(String url) {
  if (!isPrivateApiFile(url)) return FileSource(url, cacheKey: url);
  final canonical = canonicalFileUrl(url);
  final token = FileAuth.accessToken?.call();
  if (token == null || token.isEmpty) {
    // Not signed in (should not happen for private files): the signed link is the only way.
    return FileSource(url, cacheKey: canonical);
  }
  return FileSource(canonical, headers: {'Authorization': 'Bearer $token'}, cacheKey: canonical);
}

/// A copy of [data] in which every signed private-file link is replaced by its canonical
/// address. Used before an answer goes into the offline cache.
dynamic stripSignedFileUrls(dynamic data) {
  if (data is String) {
    return data.contains('/uploads/') && data.contains('?') ? canonicalFileUrl(data) : data;
  }
  if (data is List) return [for (final e in data) stripSignedFileUrls(e)];
  if (data is Map) return {for (final e in data.entries) e.key: stripSignedFileUrls(e.value)};
  return data;
}
