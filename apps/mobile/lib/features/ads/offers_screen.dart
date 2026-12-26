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
      appBar: AreaAppBar(title: Text(context.tr('Offers'))),
      body: PagedList(
        path: ApiConstants.adFeed,
        hints: const ['ads', 'advertisements'],
        emptyBuilder: (context) => Padding(
          padding: const EdgeInsets.only(top: 40),
          child: FriendlyEmpty(
            area: Area.rose,
            title: context.tr('No offers right now'),
            message: context.tr('Offers for families of the school appear only on this page.'),
          ),
        ),
        itemBuilder: (context, ad, _) {
          _trackView(jId(ad));
          final image = absoluteUrl(jStr(ad, ['imageUrl', 'image']));
          final link = jStr(ad, ['linkUrl', 'link', 'url']);
          final advertiser = jStr(ad, ['advertiserName']);
          final title = jStr(ad, ['title']);
          final text = jStr(ad, ['description', 'content']);
          final t = Theme.of(context);
          final tone = context.area(Area.rose);
          // Without a picture the card still gets a face: a soft rose band with the offer tag.
          final band = Container(
            height: 84,
            decoration: BoxDecoration(gradient: tone.gradient),
            alignment: AlignmentDirectional.centerEnd,
            padding: const EdgeInsetsDirectional.only(end: 20),
            child: Icon(Icons.local_offer_rounded, size: 44, color: tone.on.withValues(alpha: 0.85)),
          );
          return AppCard(
            padding: EdgeInsets.zero,
            onTap: link.isEmpty ? null : () => _open(ad),
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              if (image.startsWith('http'))
                AspectRatio(
                  aspectRatio: 16 / 9,
                  child: AppNetworkImage(
                    url: image,
                    fit: BoxFit.cover,
                    memCacheWidth: 720,
                    placeholder: (_, __) => ColoredBox(color: t.colorScheme.surfaceContainerHighest),
                    errorWidget: (_, __, ___) => band,
                  ),
                )
              else
                band,
              Padding(
                padding: const EdgeInsets.fromLTRB(16, 12, 16, 16),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Container(
                      padding: EdgeInsets.symmetric(horizontal: 8, vertical: context.isUrdu ? 0 : 2),
                      decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(999)),
                      child: Text(context.tr('Ad'), style: t.textTheme.labelSmall?.copyWith(color: tone.text, fontWeight: FontWeight.w700)),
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
                  Text(title, textDirection: textDirectionOf(title), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.titleMedium, title)),
                  if (text.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text(text,
                        textDirection: textDirectionOf(text), textAlign: appStart(context),
                        style: writtenStyle(context, t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant), text)),
                  ],
                  if (link.isNotEmpty) ...[
                    const SizedBox(height: 14),
                    SizedBox(
                      width: double.infinity,
                      child: FilledButton.tonalIcon(
                        onPressed: () => _open(ad),
                        icon: const Icon(Icons.open_in_new_rounded, size: 18),
                        label: Text(jStr(ad, ['ctaLabel'], context.tr('See details'))),
                      ),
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
