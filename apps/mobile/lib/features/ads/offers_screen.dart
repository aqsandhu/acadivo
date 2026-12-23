import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/attachments.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import '../common/app_image.dart';

/// The ONLY place advertisements appear. Daily-work screens never show ads;
/// an ad notification brings the user here.
class OffersScreen extends ConsumerStatefulWidget {
  const OffersScreen({super.key});
  @override
  ConsumerState<OffersScreen> createState() => _OffersScreenState();
}

class _OffersScreenState extends ConsumerState<OffersScreen> {
  final _viewed = <String>{};

  void _trackView(String id) {
    if (id.isEmpty || !_viewed.add(id)) return;
    ref.read(actionsProvider).adViewed(id).ignore();
  }

  Future<void> _open(Json ad) async {
    final id = jId(ad);
    if (id.isNotEmpty) ref.read(actionsProvider).adClicked(id).ignore();
    final link = jStr(ad, ['linkUrl', 'link', 'url']);
    final uri = Uri.tryParse(link);
    if (uri == null || !(uri.isScheme('https') || uri.isScheme('http'))) return;
    final ok = await launchUrl(uri, mode: LaunchMode.externalApplication);
    if (!ok && mounted) showToast(context, context.tr('Could not open the link'), error: true);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Offers'))),
      body: PagedList(
        path: ApiConstants.adFeed,
        hints: const ['ads', 'advertisements'],
        emptyMessage: context.tr('No offers right now'),
        emptyIcon: Icons.local_offer_outlined,
        itemBuilder: (context, ad, _) {
          _trackView(jId(ad));
          final image = absoluteUrl(jStr(ad, ['imageUrl', 'image']));
          final link = jStr(ad, ['linkUrl', 'link', 'url']);
          final advertiser = jStr(ad, ['advertiserName']);
          final t = Theme.of(context);
          return AppCard(
            padding: EdgeInsets.zero,
            onTap: link.isEmpty ? null : () => _open(ad),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (image.startsWith('http'))
                AspectRatio(
                  aspectRatio: 16 / 9,
                  child: AppNetworkImage(
                    url: image,
                    fit: BoxFit.cover,
                    memCacheWidth: 720,
                    placeholder: (_, __) => ColoredBox(color: t.colorScheme.surfaceContainerHighest),
                    errorWidget: (_, __, ___) => ColoredBox(
                      color: t.colorScheme.surfaceContainerHighest,
                      child: const Center(child: Icon(Icons.image_not_supported_outlined)),
                    ),
                  ),
                ),
              Padding(
                padding: const EdgeInsets.all(14),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(
                      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                      decoration: BoxDecoration(
                        border: Border.all(color: t.colorScheme.outlineVariant),
                        borderRadius: BorderRadius.circular(6),
                      ),
                      child: Text(context.tr('Ad'), style: t.textTheme.labelSmall),
                    ),
                    if (advertiser.isNotEmpty) ...[
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(advertiser,
                            overflow: TextOverflow.ellipsis,
                            style: t.textTheme.labelMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                      ),
                    ],
                  ]),
                  const SizedBox(height: 8),
                  Text(jStr(ad, ['title']), textDirection: textDirectionOf(jStr(ad, ['title'])), style: t.textTheme.titleMedium),
                  const SizedBox(height: 4),
                  Text(jStr(ad, ['description', 'content']), textDirection: textDirectionOf(jStr(ad, ['description', 'content'])), style: t.textTheme.bodyMedium),
                  if (link.isNotEmpty) ...[
                    const SizedBox(height: 12),
                    FilledButton.tonalIcon(
                      onPressed: () => _open(ad),
                      icon: const Icon(Icons.open_in_new_rounded, size: 18),
                      label: Text(jStr(ad, ['ctaLabel'], context.tr('See details'))),
                    ),
                  ],
                ]),
              ),
            ]),
          );
        },
      ),
    );
  }
}
