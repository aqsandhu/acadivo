import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../../core/files.dart';

/// A network image that keeps working after a private file's signed link expired: private
/// uploads load from their stable address with the bearer token and are cached under that
/// address (see core/files.dart). Other images load exactly as given.
class AppNetworkImage extends StatelessWidget {
  const AppNetworkImage({
    super.key,
    required this.url,
    this.width,
    this.height,
    this.fit,
    this.memCacheWidth,
    this.placeholder,
    this.errorWidget,
    this.fadeInDuration = const Duration(milliseconds: 300),
  });

  final String url;
  final double? width;
  final double? height;
  final BoxFit? fit;
  final int? memCacheWidth;
  final Widget Function(BuildContext context, String url)? placeholder;
  final Widget Function(BuildContext context, String url, Object error)? errorWidget;
  final Duration fadeInDuration;

  @override
  Widget build(BuildContext context) {
    final src = fileSource(url);
    return CachedNetworkImage(
      imageUrl: src.url,
      httpHeaders: src.headers,
      cacheKey: src.cacheKey,
      width: width,
      height: height,
      fit: fit,
      memCacheWidth: memCacheWidth,
      fadeInDuration: fadeInDuration,
      placeholder: placeholder,
      errorWidget: errorWidget,
    );
  }
}
