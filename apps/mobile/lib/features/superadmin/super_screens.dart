import 'dart:async';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../core/api_client.dart';
import '../../services/app_actions.dart';
import '../common/attachments.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

const _roleChoices = [
  Choice('ALL', 'Everyone'),
  Choice(RoleNames.principal, 'Principals'),
  Choice(RoleNames.admin, 'Administration'),
  Choice(RoleNames.teacher, 'Teachers'),
  Choice(RoleNames.student, 'Students'),
  Choice(RoleNames.parent, 'Parents'),
];

List<String> _cities(dynamic v) =>
    (v ?? '').toString().split(',').map((c) => c.trim()).where((c) => c.isNotEmpty).toList();

/// Schools on the platform: search, activate, suspend.
class SchoolsScreen extends ConsumerStatefulWidget {
  const SchoolsScreen({super.key});
  @override
  ConsumerState<SchoolsScreen> createState() => _SchoolsScreenState();
}

class _SchoolsScreenState extends ConsumerState<SchoolsScreen> {
  final _list = GlobalKey<PagedListState>();
  String _search = '';
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    super.dispose();
  }

  Future<void> _setStatus(Json school, String status) async {
    final name = jStr(school, ['name']);
    final suspend = status != 'ACTIVE';
    final reason = TextEditingController();
    final go = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr(suspend ? 'Suspend {name}?' : 'Activate {name}?', {'name': name})),
        content: suspend
            ? TextField(controller: reason, decoration: InputDecoration(labelText: c.tr('Reason')), minLines: 1, maxLines: 3)
            : null,
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(c.tr('Cancel'))),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(88, 44), backgroundColor: suspend ? AppTheme.danger : null),
            onPressed: () => Navigator.pop(c, true),
            child: Text(c.tr(suspend ? 'Suspend' : 'Activate')),
          ),
        ],
      ),
    );
    if (go != true || !mounted) return;
    final ok = await guard(
      context,
      () => ref.read(actionsProvider).setSchoolStatus(jId(school), status, reason: reason.text),
      success: context.tr('School updated'),
    );
    if (ok) _list.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Schools'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: TextField(
            decoration: InputDecoration(hintText: context.tr('Search schools'), prefixIcon: const Icon(Icons.search_rounded)),
            onChanged: (v) {
              _debounce?.cancel();
              _debounce = Timer(const Duration(milliseconds: 450), () {
                if (mounted) setState(() => _search = v.trim());
              });
            },
          ),
        ),
        Expanded(
          child: PagedList(
            key: _list,
            path: ApiConstants.superSchools,
            query: {'search': _search},
            hints: const ['schools', 'tenants'],
            emptyMessage: context.tr('No schools found'),
            emptyIcon: Icons.apartment_rounded,
            itemBuilder: (context, s, _) {
              final t = Theme.of(context);
              final status = jStr(s, ['status'], 'PENDING');
              return AppCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(jStr(s, ['name']), style: t.textTheme.titleSmall)),
                    StatusChip(status),
                  ]),
                  Text(
                      [jStr(s, ['code']), jStr(s, ['city']), context.tr(statusLabel(jStr(s, ['type']))), jStr(s, ['subscriptionPlan'])]
                          .where((e) => e.isNotEmpty)
                          .join(' · '),
                      style: t.textTheme.bodySmall),
                  const SizedBox(height: 6),
                  Row(children: [
                    Expanded(
                      child: Text(
                          jStr(s, ['statusReason'],
                              context.tr('Up to {s} students · {t} teachers', {
                                's': jInt(s, ['maxStudents']),
                                't': jInt(s, ['maxTeachers']),
                              })),
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: t.textTheme.labelMedium),
                    ),
                    if (status == 'ACTIVE')
                      TextButton(onPressed: () => _setStatus(s, 'SUSPENDED'), child: Text(context.tr('Suspend')))
                    else
                      TextButton(onPressed: () => _setStatus(s, 'ACTIVE'), child: Text(context.tr('Activate'))),
                  ]),
                ]),
              );
            },
          ),
        ),
      ]),
    );
  }
}

/// System-wide announcement to all (or filtered) schools.
class SystemAnnouncementScreen extends ConsumerWidget {
  const SystemAnnouncementScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('System announcement'),
        intro: context.tr('Sent as a notification to users of every school (or only the cities you list).'),
        submitLabel: 'Send announcement',
        submitIcon: Icons.campaign_outlined,
        successMessage: context.tr('Announcement sent'),
        fields: const [
          FieldSpec('title', 'Title', minLength: 2),
          FieldSpec('body', 'Message', type: FieldType.multiline, minLength: 2),
          FieldSpec('role', 'Send to', type: FieldType.choice, options: _roleChoices, initial: 'ALL'),
          FieldSpec('cities', 'Only these cities', required: false, hint: 'Lahore, Karachi'),
          FieldSpec('urgent', 'Mark as urgent', type: FieldType.toggle),
          FieldSpec('postToNoticeboard', 'Also show on school noticeboards', type: FieldType.toggle),
        ],
        onSubmit: (v, _) => ref.read(actionsProvider).sendSystemAnnouncement(
              title: '${v['title']}',
              body: '${v['body']}',
              urgent: v['urgent'] == true,
              postToNoticeboard: v['postToNoticeboard'] == true,
              role: v['role'] as String?,
              cities: _cities(v['cities']),
            ),
      );
}

/// Advertisements: targeted by role and area. Users get a notification and
/// see the ad only on their Offers page — never inside daily work screens.
class AdsAdminScreen extends ConsumerStatefulWidget {
  const AdsAdminScreen({super.key});
  @override
  ConsumerState<AdsAdminScreen> createState() => _AdsAdminScreenState();
}

class _AdsAdminScreenState extends ConsumerState<AdsAdminScreen> {
  final _list = GlobalKey<PagedListState>();

  Future<void> _act(Json ad, String action) async {
    final actions = ref.read(actionsProvider);
    final id = jId(ad);
    final ok = await guard(
      context,
      () => action == 'publish' ? actions.publishAd(id) : actions.setAdStatus(id, action),
      success: context.tr('Advertisement updated'),
    );
    if (ok) _list.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Advertisements'))),
      floatingActionButton: FloatingActionButton.extended(
        onPressed: () async {
          final ok = await push<bool>(context, const CreateAdScreen());
          if (ok == true) _list.currentState?.reload();
        },
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('New ad')),
      ),
      body: PagedList(
        key: _list,
        path: ApiConstants.superAds,
        hints: const ['ads', 'advertisements'],
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 96),
        emptyMessage: context.tr('No advertisements yet'),
        emptyIcon: Icons.local_offer_outlined,
        itemBuilder: (context, ad, _) {
          final t = Theme.of(context);
          final status = jStr(ad, ['status'], 'DRAFT');
          final roles = jAt(ad, 'targetRoles');
          final cities = jAt(ad, 'targetCities');
          return AppCard(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Expanded(child: Text(jStr(ad, ['title']), style: t.textTheme.titleSmall)),
                StatusChip(status),
              ]),
              Text(jStr(ad, ['description']), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
              const SizedBox(height: 6),
              Text(
                  [
                    roles is List && roles.isNotEmpty ? roles.map((r) => context.tr(statusLabel('$r'))).join(', ') : context.tr('Everyone'),
                    cities is List && cities.isNotEmpty ? cities.join(', ') : context.tr('All cities'),
                    '${fmtDate(jDate(ad, ['startDate']), context.lang)} → ${fmtDate(jDate(ad, ['endDate']), context.lang)}',
                  ].join(' · '),
                  style: t.textTheme.labelSmall),
              const SizedBox(height: 6),
              Row(children: [
                Icon(Icons.visibility_outlined, size: 16, color: t.colorScheme.onSurfaceVariant),
                Text(' ${jInt(ad, ['impressionCount'])}   ', style: t.textTheme.labelMedium),
                Icon(Icons.touch_app_outlined, size: 16, color: t.colorScheme.onSurfaceVariant),
                Text(' ${jInt(ad, ['clickCount'])}', style: t.textTheme.labelMedium),
                const Spacer(),
                if (status == 'ACTIVE')
                  TextButton(onPressed: () => _act(ad, 'PAUSED'), child: Text(context.tr('Pause')))
                else if (status == 'PAUSED')
                  TextButton(onPressed: () => _act(ad, 'ACTIVE'), child: Text(context.tr('Resume')))
                else if (status != 'ARCHIVED' && status != 'EXPIRED')
                  TextButton(onPressed: () => _act(ad, 'publish'), child: Text(context.tr('Publish'))),
              ]),
            ]),
          );
        },
      ),
    );
  }
}

class CreateAdScreen extends ConsumerStatefulWidget {
  const CreateAdScreen({super.key});
  @override
  ConsumerState<CreateAdScreen> createState() => _CreateAdScreenState();
}

class _CreateAdScreenState extends ConsumerState<CreateAdScreen> {
  /// The uploaded picture: `{url, name, …}`.
  Json? _image;
  bool _uploading = false;

  Future<void> _pickImage() async {
    final picked = await pickAttachment(context, imagesOnly: true);
    if (picked == null || !mounted) return;
    setState(() => _uploading = true);
    await guard(context, () async {
      final a = await uploadAttachment(ref.read(apiProvider), picked.path, picked.name, endpoint: ApiConstants.uploadImage);
      if (mounted) setState(() => _image = a);
    });
    if (mounted) setState(() => _uploading = false);
  }

  Widget _imagePicker(BuildContext context) {
    final t = Theme.of(context);
    final url = jStr(_image, ['url']);
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(context.tr('Ad picture'), style: t.textTheme.labelLarge),
      const SizedBox(height: 8),
      if (url.isNotEmpty)
        Stack(children: [
          ClipRRect(
            borderRadius: BorderRadius.circular(14),
            child: AspectRatio(
              aspectRatio: 16 / 9,
              child: CachedNetworkImage(
                key: const Key('ad-image-preview'),
                imageUrl: absoluteUrl(url),
                fit: BoxFit.cover,
                memCacheWidth: 900,
                placeholder: (_, __) => const Center(child: CircularProgressIndicator(strokeWidth: 2)),
                errorWidget: (_, __, ___) => const Center(child: Icon(Icons.broken_image_outlined, size: 36)),
              ),
            ),
          ),
          PositionedDirectional(
            top: 6,
            end: 6,
            child: IconButton.filledTonal(
              tooltip: context.tr('Remove'),
              onPressed: () => setState(() => _image = null),
              icon: const Icon(Icons.close_rounded),
            ),
          ),
        ])
      else if (_uploading)
        const Padding(padding: EdgeInsets.symmetric(vertical: 14), child: LinearProgressIndicator(minHeight: 3))
      else
        OutlinedButton.icon(
          key: const Key('ad-image-pick'),
          onPressed: _pickImage,
          icon: const Icon(Icons.add_photo_alternate_outlined),
          label: Text(context.tr('Add a picture')),
        ),
      const SizedBox(height: 4),
      Text(context.tr('A wide picture (16:9) looks best. Without a picture the ad shows as text.'), style: t.textTheme.bodySmall),
    ]);
  }

  @override
  Widget build(BuildContext context) {
    final today = DateUtils.dateOnly(DateTime.now());
    return FormPage(
      title: context.tr('New ad'),
      submitLabel: 'Save ad',
      successMessage: context.tr('Advertisement saved'),
      extra: _imagePicker(context),
      fields: [
        const FieldSpec('title', 'Title', minLength: 2),
        const FieldSpec('description', 'Description', type: FieldType.multiline, minLength: 2),
        const FieldSpec('linkUrl', 'Link to open (https)', required: false, hint: 'https://…'),
        const FieldSpec('ctaLabel', 'Button text', required: false),
        const FieldSpec('advertiserName', 'Advertiser', required: false),
        const FieldSpec('role', 'Show to', type: FieldType.choice, options: _roleChoices, initial: 'ALL'),
        const FieldSpec('cities', 'Only these cities', required: false, hint: 'Lahore, Karachi'),
        FieldSpec('startDate', 'Start date', type: FieldType.date, initial: today),
        FieldSpec('endDate', 'End date', type: FieldType.date, initial: today.add(const Duration(days: 30))),
        const FieldSpec('publish', 'Publish now and notify users', type: FieldType.toggle, initial: true),
      ],
      onSubmit: (v, _) {
        if (_uploading) throw ApiException('Please wait until the picture has been uploaded.');
        return ref.read(actionsProvider).createAd(
              title: '${v['title']}',
              description: '${v['description']}',
              imageUrl: absoluteUrl(jStr(_image, ['url'])),
              linkUrl: v['linkUrl'] as String?,
              ctaLabel: v['ctaLabel'] as String?,
              advertiserName: v['advertiserName'] as String?,
              startDate: v['startDate'] as DateTime,
              endDate: v['endDate'] as DateTime,
              role: v['role'] as String?,
              cities: _cities(v['cities']),
              publish: v['publish'] == true,
            );
      },
    );
  }
}
