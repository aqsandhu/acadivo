import 'dart:async';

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
import '../common/app_image.dart';
import '../ai/billing_screens.dart';
import '../common/report_charts.dart' show FactPill;
import '../school/admin_parts.dart';
import 'plans_screens.dart';
import 'school_detail_screen.dart';

const _roleChoices = [
  Choice('ALL', 'Everyone'),
  Choice(RoleNames.principal, 'Principals'),
  Choice(RoleNames.admin, 'Administration'),
  Choice(RoleNames.teacher, 'Teachers'),
  Choice(RoleNames.student, 'Students'),
  Choice(RoleNames.parent, 'Parents'),
  Choice(RoleNames.cashier, 'Cashiers'),
];

List<String> _cities(dynamic v) =>
    (v ?? '').toString().split(',').map((c) => c.trim()).where((c) => c.isNotEmpty).toList();

const _schoolTypes = [
  Choice('SCHOOL', 'School'),
  Choice('COLLEGE', 'College'),
  Choice('UNIVERSITY', 'University'),
  Choice('INSTITUTE', 'Institute'),
  Choice('ACADEMY', 'Academy'),
];
const _provinces = [
  Choice('Punjab', 'Punjab'),
  Choice('Sindh', 'Sindh'),
  Choice('Khyber Pakhtunkhwa', 'Khyber Pakhtunkhwa'),
  Choice('Balochistan', 'Balochistan'),
  Choice('Islamabad Capital Territory', 'Islamabad Capital Territory'),
  Choice('Gilgit-Baltistan', 'Gilgit-Baltistan'),
  Choice('Azad Jammu and Kashmir', 'Azad Jammu and Kashmir'),
];
const _tiers = [Choice('FREE', 'Free'), Choice('BASIC', 'Basic'), Choice('STANDARD', 'Standard'), Choice('PREMIUM', 'Premium')];

/// Registers a new school with its principal's account (POST /super-admin/schools)
/// in three short steps, then shows the sign-in details to hand over.
/// Returns the API's answer: `{school, subscription, account{uniqueId, temporaryPassword}}`.
Future<Json?> addSchool(BuildContext context, WidgetRef ref) async {
  Json? created;
  final ok = await push<bool>(
    context,
    FormPage(
      title: context.tr('Add school'),
      submitLabel: 'Add school',
      submitIcon: Icons.add_business_rounded,
      steps: const ['The school', 'Address and contact', 'The principal'],
      fields: const [
        FieldSpec('name', 'School name', minLength: 2),
        FieldSpec('type', 'Type', type: FieldType.choice, options: _schoolTypes, initial: 'SCHOOL'),
        FieldSpec('plan', 'Plan', type: FieldType.choice, options: _tiers, initial: 'FREE', help: 'Normal use is free. A paid plan adds AI and premium features.'),
        FieldSpec('code', 'School code', required: false, advanced: true, help: 'Leave empty and a code is made from the city, like LHR001.'),
        FieldSpec('city', 'City', minLength: 2, step: 1),
        FieldSpec('province', 'Province', type: FieldType.choice, options: _provinces, initial: 'Punjab', step: 1),
        FieldSpec('address', 'Address', minLength: 5, step: 1),
        FieldSpec('phone', 'School phone', type: FieldType.phone, hint: '04235870001', step: 1),
        FieldSpec('email', 'School email', step: 1),
        FieldSpec('firstName', 'Principal first name', step: 2),
        FieldSpec('lastName', 'Principal last name', step: 2),
        FieldSpec('adminEmail', 'Principal email', step: 2),
        FieldSpec('adminPhone', 'Principal mobile number', type: FieldType.phone, hint: '03001234567', step: 2),
      ],
      onSubmit: (v, _) async {
        final r = await ref.read(apiProvider).post(ApiConstants.superSchools, body: {
          'name': v['name'],
          'type': v['type'],
          if ((v['code'] ?? '').toString().isNotEmpty) 'code': v['code'],
          'city': v['city'],
          'province': v['province'],
          'address': v['address'],
          'phone': v['phone'],
          'email': v['email'],
          'plan': v['plan'],
          'admin': {
            'role': RoleNames.principal,
            'firstName': v['firstName'],
            'lastName': v['lastName'],
            'email': v['adminEmail'],
            'phone': v['adminPhone'],
          },
        });
        created = r.map;
      },
    ),
  );
  if (ok != true || created == null || !context.mounted) return null;
  final pw = jStr(created, ['account.temporaryPassword']);
  await showHandOver(
    context,
    title: context.tr('School added'),
    message: context.dot([jStr(created, ['school.name']), context.tr('Give these sign-in details to the principal. The password is shown only once.')]),
    lines: [
      (label: context.tr('School code'), value: jStr(created, ['school.code'])),
      (label: context.tr('Principal ID'), value: jStr(created, ['account.uniqueId'])),
      (label: context.tr('Temporary password'), value: pw),
    ],
    warning: pw.isEmpty ? null : context.tr('Copy the password now. It cannot be shown again.'),
    area: Area.pine,
  );
  return created;
}

IconData _schoolIcon(String type) => switch (type) {
      'COLLEGE' || 'UNIVERSITY' => Icons.account_balance_rounded,
      'ACADEMY' || 'INSTITUTE' => Icons.menu_book_rounded,
      _ => Icons.school_rounded,
    };

/// Filter value for schools that were deleted (not a status of the server).
const _deletedFilter = 'DELETED';

enum _SchoolAction { details, plan, activate, switchOff, suspend, restore }

/// Schools on the platform: search, add, change plan, activate, suspend.
class SchoolsScreen extends ConsumerStatefulWidget {
  const SchoolsScreen({super.key});
  @override
  ConsumerState<SchoolsScreen> createState() => _SchoolsScreenState();
}

class _SchoolsScreenState extends ConsumerState<SchoolsScreen> {
  final _list = GlobalKey<PagedListState>();
  String _search = '';
  String _status = '';

  Future<void> _add() async {
    if (await addSchool(context, ref) != null) _list.currentState?.reload();
  }

  Future<void> _open(Json school) async {
    final t = Theme.of(context);
    final status = jStr(school, ['status'], 'PENDING');
    final name = jStr(school, ['name']);
    final plan = jStr(school, ['subscriptionPlan']);
    final deleted = jBool(school, ['isDeleted']);
    final action = await showActionSheet<_SchoolAction>(
      context,
      header: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SheetHeader(
          leading: AreaIcon(Area.pine, _schoolIcon(jStr(school, ['type'])), size: 56),
          title: name,
          subtitle: context.dot([jStr(school, ['city']), context.tr(statusLabel(jStr(school, ['type'])))]),
          copyId: jStr(school, ['code']),
        ),
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 6, children: [
          deleted ? const StatusChip('Deleted', tone: Tone.bad) : StatusChip(status),
          if (plan.isNotEmpty) FactPill(Icons.workspace_premium_rounded, context.tr(tierName(plan)), area: Area.marigold),
          FactPill(
              Icons.groups_rounded,
              context.tr('Up to {s} students · {t} teachers', {'s': fmtCount(jInt(school, ['maxStudents'])), 't': fmtCount(jInt(school, ['maxTeachers']))}),
              area: Area.slate),
        ]),
        if (jStr(school, ['statusReason']).isNotEmpty) ...[
          const SizedBox(height: 8),
          Text('${context.tr('Reason')}: ${bidiIsolate(jStr(school, ['statusReason']))}', style: t.textTheme.bodySmall),
        ],
      ]),
      actions: [
        SheetAction(_SchoolAction.details, context.tr('Details and accounts'), Icons.badge_rounded,
            area: Area.pine, subtitle: context.tr('Contact, usage, principal and office accounts'), key: const Key('school-details')),
        if (deleted)
          SheetAction(_SchoolAction.restore, context.tr('Bring this school back'), Icons.restore_rounded,
              area: Area.leaf, subtitle: context.tr('It becomes active again; nothing was lost'), key: const Key('school-restore')),
        if (!deleted) ...[
          SheetAction(_SchoolAction.plan, context.tr('Change or renew plan'), Icons.workspace_premium_rounded,
              area: Area.marigold, subtitle: context.tr('Record a payment and switch the plan on'), key: const Key('school-plan')),
          if (status != 'ACTIVE')
            SheetAction(_SchoolAction.activate, context.tr('Activate'), Icons.play_circle_rounded,
                area: Area.leaf, subtitle: context.tr('Everyone at this school can sign in again'), key: const Key('school-activate')),
          if (status == 'ACTIVE')
            SheetAction(_SchoolAction.switchOff, context.tr('Switch off for now'), Icons.power_settings_new_rounded,
                area: Area.slate, subtitle: context.tr('Nobody can sign in; nothing is deleted'), key: const Key('school-switch-off')),
          if (status != 'SUSPENDED')
            SheetAction(_SchoolAction.suspend, context.tr('Suspend'), Icons.block_rounded,
                danger: true, subtitle: context.tr('Nobody at this school can sign in until you activate it again'), key: const Key('school-suspend')),
        ],
      ],
    );
    if (action == null || !mounted) return;
    switch (action) {
      case _SchoolAction.details:
        if (await push<bool>(context, SchoolDetailScreen(schoolId: jId(school), name: name)) == true) _list.currentState?.reload();
      case _SchoolAction.plan:
        if (await push<bool>(context, AssignPlanScreen(schoolId: jId(school), schoolName: name)) == true) _list.currentState?.reload();
      case _SchoolAction.activate:
        await _setStatus(school, 'ACTIVE');
      case _SchoolAction.switchOff:
        await _setStatus(school, 'INACTIVE');
      case _SchoolAction.suspend:
        await _setStatus(school, 'SUSPENDED');
      case _SchoolAction.restore:
        if (await restoreSchool(context, ref, schoolId: jId(school), name: name)) _list.currentState?.reload();
    }
  }

  Future<void> _setStatus(Json school, String status) async {
    if (await changeSchoolStatus(context, ref, schoolId: jId(school), name: jStr(school, ['name']), status: status)) _list.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Schools'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('add-school'),
        onPressed: _add,
        icon: const Icon(Icons.add_business_rounded),
        label: Text(context.tr('Add school')),
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: SearchBox(hint: context.tr('Search schools'), onChanged: (v) => setState(() => _search = v)),
        ),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FilterBar<String>(
            options: const [('', 'All'), ('ACTIVE', 'Active'), ('PENDING', 'Pending'), ('INACTIVE', 'Switched off'), ('SUSPENDED', 'Suspended'), (_deletedFilter, 'Deleted schools')],
            value: _status,
            onChanged: (v) => setState(() => _status = v),
          ),
        ),
        Expanded(
          child: PagedList(
            key: _list,
            path: ApiConstants.superSchools,
            // Deleted schools are asked for only on the "Deleted" filter (as the website's "Show deleted").
            query: {'search': _search, if (_status == _deletedFilter) 'includeDeleted': true},
            hints: const ['schools', 'tenants'],
            padding: underFab(context, const EdgeInsets.fromLTRB(16, 6, 16, 0)),
            filter: _status.isEmpty
                ? null
                : _status == _deletedFilter
                    ? (s) => jBool(s, ['isDeleted'])
                    : (s) => jStr(s, ['status'], 'PENDING') == _status,
            headerBuilder: _search.isNotEmpty || _status.isNotEmpty
                ? null
                : (context, total) => ScreenBanner(
                      key: const Key('schools-banner'),
                      area: Area.pine,
                      icon: Icons.account_balance_rounded,
                      headline: total == 1 ? context.tr('1 school on Acadivo') : context.tr('{n} schools on Acadivo', {'n': fmtCount(total)}),
                      detail: context.tr('Tap a school for its details, accounts, plan and status.'),
                    ),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 24),
              child: _search.isNotEmpty || _status.isNotEmpty
                  ? FriendlyEmpty(area: Area.pine, message: context.tr(_status == _deletedFilter && _search.isEmpty ? 'No deleted school' : 'No schools found'))
                  : FriendlyEmpty(
                      area: Area.pine,
                      title: context.tr('No schools yet'),
                      message: context.tr('Add the first school with its principal: three short steps.'),
                    ),
            ),
            itemBuilder: (context, s, _) {
              final t = Theme.of(context);
              final status = jStr(s, ['status'], 'PENDING');
              final plan = jStr(s, ['subscriptionPlan']);
              return AppCard(
                padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 10, 12),
                onTap: () => _open(s),
                child: Row(children: [
                  AreaIcon.soft(Area.pine, _schoolIcon(jStr(s, ['type'])), size: 46),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(jStr(s, ['name']), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
                      Text(context.dot([ltrIsolate(jStr(s, ['code'])), jStr(s, ['city']), context.tr(statusLabel(jStr(s, ['type'])))]),
                          maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                      const SizedBox(height: 6),
                      Wrap(spacing: 6, runSpacing: 4, children: [
                        jBool(s, ['isDeleted']) ? const StatusChip('Deleted', tone: Tone.bad) : StatusChip(status),
                        if (plan.isNotEmpty)
                          FactPill(Icons.workspace_premium_rounded, context.tr(tierName(plan)), area: plan == 'FREE' ? Area.slate : Area.marigold),
                      ]),
                      if (jStr(s, ['statusReason']).isNotEmpty)
                        Padding(
                          padding: const EdgeInsets.only(top: 4),
                          child: Text(jStr(s, ['statusReason']), textDirection: textDirectionOf(jStr(s, ['statusReason'])), textAlign: appStart(context), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                        ),
                    ]),
                  ),
                  const Chevron(),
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
          // One heading only (it used to say "Who gets it?" and "Send to" one under the other).
          FieldSpec('role', 'Who gets it?', type: FieldType.choice, options: _roleChoices, initial: 'ALL'),
          FieldSpec('cities', 'Only these cities', required: false, hint: 'Lahore, Karachi', help: 'Leave empty to reach every city.'),
          FieldSpec('urgent', 'Mark as urgent', type: FieldType.toggle, help: 'Shown in red on top. Use it only for things that cannot wait.'),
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

  Future<void> _new() async {
    final ok = await push<bool>(context, const CreateAdScreen());
    if (ok == true) _list.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Advertisements'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('ad-new'),
        onPressed: _new,
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('New ad')),
      ),
      body: PagedList(
        key: _list,
        path: ApiConstants.superAds,
        hints: const ['ads', 'advertisements'],
        padding: underFab(context, const EdgeInsets.fromLTRB(16, 12, 16, 0)),
        headerBuilder: (context, total) => Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: ScreenBanner(
            key: const Key('ads-banner'),
            area: Area.rose,
            icon: Icons.campaign_rounded,
            headline: total == 1 ? context.tr('1 ad') : context.tr('{n} ads', {'n': fmtCount(total)}),
            detail: context.tr('People see ads only on their Offers page, never inside daily work.'),
          ),
        ),
        emptyBuilder: (context) => Padding(
          padding: const EdgeInsets.only(top: 16),
          child: FriendlyEmpty(
            area: Area.rose,
            title: context.tr('No advertisements yet'),
            message: context.tr('Make the first ad and choose who sees it.'),
          ),
        ),
        itemBuilder: (context, ad, _) {
          final t = Theme.of(context);
          final s = t.colorScheme;
          final status = jStr(ad, ['status'], 'DRAFT');
          final roles = jAt(ad, 'targetRoles');
          final cities = jAt(ad, 'targetCities');
          final title = jStr(ad, ['title']);
          final text = jStr(ad, ['description']);
          final image = jStr(ad, ['imageUrl', 'image']);
          final who = roles is List && roles.isNotEmpty ? roles.map((r) => context.tr(statusLabel('$r'))).join(', ') : context.tr('Everyone');
          final where = cities is List && cities.isNotEmpty ? cities.join(', ') : context.tr('All cities');
          final (String?, String?) next = switch (status) {
            'ACTIVE' => ('PAUSED', 'Pause'),
            'PAUSED' => ('ACTIVE', 'Resume'),
            'ARCHIVED' || 'EXPIRED' => (null, null),
            _ => ('publish', 'Publish'),
          };
          return AppCard(
            padding: EdgeInsets.zero,
            child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              // How the ad looks on the Offers page.
              Container(
                key: Key('ad-preview-${jId(ad)}'),
                margin: const EdgeInsets.all(10),
                clipBehavior: Clip.antiAlias,
                decoration: BoxDecoration(
                  color: Color.alphaBlend(context.area(Area.rose).soft, AppTheme.cardColor(s)),
                  borderRadius: BorderRadius.circular(14),
                ),
                child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                  if (image.isNotEmpty)
                    AspectRatio(
                      aspectRatio: 16 / 9,
                      child: AppNetworkImage(
                        url: absoluteUrl(image),
                        fit: BoxFit.cover,
                        memCacheWidth: 900,
                        placeholder: (_, __) => const SizedBox.shrink(),
                        errorWidget: (_, __, ___) => Center(child: Icon(Icons.broken_image_outlined, size: 32, color: s.onSurfaceVariant)),
                      ),
                    ),
                  Padding(
                    padding: const EdgeInsets.all(12),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      if (image.isEmpty) ...[const AreaIcon(Area.rose, Icons.local_offer_rounded, size: 40), const SizedBox(width: 12)],
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          if (jStr(ad, ['advertiserName']).isNotEmpty)
                            Text(jStr(ad, ['advertiserName']),
                                textDirection: textDirectionOf(jStr(ad, ['advertiserName'])), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.labelSmall, jStr(ad, ['advertiserName']))),
                          Text(title, textDirection: textDirectionOf(title), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.titleSmall, title)),
                          Text(text,
                              maxLines: 2,
                              overflow: TextOverflow.ellipsis,
                              textDirection: textDirectionOf(text),
                              textAlign: appStart(context),
                              style: writtenStyle(context, t.textTheme.bodySmall, text)),
                          if (jStr(ad, ['ctaLabel']).isNotEmpty)
                            Padding(
                              padding: const EdgeInsets.only(top: 8),
                              child: Container(
                                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 5),
                                decoration: BoxDecoration(color: context.area(Area.rose).solid, borderRadius: BorderRadius.circular(20)),
                                child: Text(jStr(ad, ['ctaLabel']),
                                    textDirection: textDirectionOf(jStr(ad, ['ctaLabel'])),
                                    style: t.textTheme.labelMedium?.copyWith(color: context.area(Area.rose).on, fontWeight: FontWeight.w600)),
                              ),
                            ),
                        ]),
                      ),
                    ]),
                  ),
                ]),
              ),
              Padding(
                padding: const EdgeInsetsDirectional.fromSTEB(14, 0, 14, 4),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
                    StatusChip(status),
                    FactPill(Icons.visibility_rounded, context.tr('{n} seen', {'n': fmtCount(jInt(ad, ['impressionCount']))}), area: Area.slate),
                    FactPill(Icons.touch_app_rounded, context.tr('{n} taps', {'n': fmtCount(jInt(ad, ['clickCount']))}), area: Area.slate),
                  ]),
                  const SizedBox(height: 8),
                  IconWords(Icons.groups_rounded, context.tr('Shown to: {who} · {where}', {'who': who, 'where': where})),
                  const SizedBox(height: 4),
                  IconWords(Icons.date_range_rounded, '${fmtDate(jDate(ad, ['startDate']), context.lang)} – ${fmtDate(jDate(ad, ['endDate']), context.lang)}'),
                ]),
              ),
              if (next.$1 != null)
                Padding(
                  padding: const EdgeInsets.fromLTRB(14, 6, 14, 12),
                  child: next.$1 == 'publish'
                      ? FilledButton.icon(
                          onPressed: () => _act(ad, 'publish'),
                          icon: const Icon(Icons.campaign_rounded, size: 20),
                          label: Text(context.tr(next.$2!)),
                        )
                      : OutlinedButton.icon(
                          onPressed: () => _act(ad, next.$1!),
                          icon: Icon(next.$1 == 'PAUSED' ? Icons.pause_rounded : Icons.play_arrow_rounded, size: 20),
                          label: Text(context.tr(next.$2!)),
                        ),
                )
              else
                const SizedBox(height: 10),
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
              child: AppNetworkImage(
                key: const Key('ad-image-preview'),
                url: absoluteUrl(url),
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
        const FieldSpec('ctaLabel', 'Button text', required: false, hint: 'See the offer'),
        const FieldSpec('linkUrl', 'Link to open (https)', required: false, hint: 'https://…'),
        const FieldSpec('role', 'Show to', type: FieldType.choice, options: _roleChoices, initial: 'ALL', section: 'Who sees it?'),
        const FieldSpec('cities', 'Only these cities', required: false, hint: 'Lahore, Karachi', help: 'Leave empty to reach every city.'),
        FieldSpec('startDate', 'Start date', type: FieldType.date, initial: today, section: 'When?'),
        FieldSpec('endDate', 'End date', type: FieldType.date, initial: today.add(const Duration(days: 30))),
        const FieldSpec('publish', 'Publish now and notify users', type: FieldType.toggle, initial: true, help: 'Switch off to save it as a draft first.'),
        const FieldSpec('advertiserName', 'Advertiser', required: false, advanced: true),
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
