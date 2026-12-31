/// Super admin: one school in full. Its contact details, how much of the plan it uses,
/// the principal and office accounts (and adding one), editing the details and deleting the school.
/// The website shows the same on the school page.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../constants/shared_contract.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../ai/billing_screens.dart' show tierName;
import '../common/form_page.dart';
import '../common/report_charts.dart' show FactPill;
import '../common/resource.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';
import 'oversight_screens.dart' show roleWord;
import 'plans_screens.dart';

const kSchoolTypes = [
  Choice('SCHOOL', 'School'),
  Choice('COLLEGE', 'College'),
  Choice('UNIVERSITY', 'University'),
  Choice('INSTITUTE', 'Institute'),
  Choice('ACADEMY', 'Academy'),
];
const kProvinces = [
  Choice('Punjab', 'Punjab'),
  Choice('Sindh', 'Sindh'),
  Choice('Khyber Pakhtunkhwa', 'Khyber Pakhtunkhwa'),
  Choice('Balochistan', 'Balochistan'),
  Choice('Islamabad Capital Territory', 'Islamabad Capital Territory'),
  Choice('Gilgit-Baltistan', 'Gilgit-Baltistan'),
  Choice('Azad Jammu and Kashmir', 'Azad Jammu and Kashmir'),
];

class SchoolDetailScreen extends ConsumerStatefulWidget {
  const SchoolDetailScreen({super.key, required this.schoolId, this.name = ''});
  final String schoolId;
  final String name;
  @override
  ConsumerState<SchoolDetailScreen> createState() => _SchoolDetailScreenState();
}

class _SchoolDetailScreenState extends ConsumerState<SchoolDetailScreen> {
  final _view = GlobalKey<ResourceViewState>();

  /// Something was changed here: the list behind reloads when this page closes.
  bool _changed = false;

  void _reload() {
    _changed = true;
    _view.currentState?.reload();
  }

  Future<void> _edit(Json s) async {
    final ok = await push<bool>(
      context,
      FormPage(
        title: context.tr('Edit school details'),
        successMessage: context.tr('School details saved'),
        fields: [
          FieldSpec('name', 'School name', minLength: 2, initial: jStr(s, ['name'])),
          FieldSpec('type', 'Type', type: FieldType.choice, options: kSchoolTypes, initial: jStr(s, ['type'], 'SCHOOL')),
          FieldSpec('city', 'City', minLength: 2, initial: jStr(s, ['city'])),
          FieldSpec('province', 'Province', type: FieldType.choice, options: kProvinces, initial: jStr(s, ['province'], 'Punjab')),
          FieldSpec('address', 'Address', minLength: 5, initial: jStr(s, ['address'])),
          FieldSpec('phone', 'School phone', type: FieldType.phone, hint: '04235870001', initial: jStr(s, ['phone'])),
          FieldSpec('email', 'School email', initial: jStr(s, ['email'])),
          FieldSpec('contactPerson', 'Contact person', required: false, initial: jStr(s, ['contactPerson'])),
        ],
        onSubmit: (v, _) async {
          final contact = '${v['contactPerson'] ?? ''}'.trim();
          await ref.read(apiProvider).patch(ApiConstants.superSchool(widget.schoolId), body: {
            for (final k in const ['name', 'type', 'city', 'province', 'address', 'phone', 'email']) k: v[k],
            'contactPerson': contact.length < 2 ? null : contact,
          });
        },
      ),
    );
    if (ok == true) _reload();
  }

  Future<void> _addAccount(Json s) async {
    Json? created;
    final ok = await push<bool>(
      context,
      FormPage(
        title: context.tr('Add account'),
        intro: context.tr('A principal or office account for {school}. A password for the first sign-in is shown after saving.', {'school': jStr(s, ['name'])}),
        submitLabel: 'Create account',
        submitIcon: Icons.person_add_alt_1_rounded,
        fields: const [
          FieldSpec('role', 'This account is for', type: FieldType.choice, options: [Choice(RoleNames.admin, 'Administration'), Choice(RoleNames.principal, 'Principal')], initial: RoleNames.admin),
          FieldSpec('firstName', 'First name'),
          FieldSpec('lastName', 'Last name'),
          FieldSpec('email', 'Email'),
          FieldSpec('phone', 'Mobile number', type: FieldType.phone, hint: '03001234567'),
        ],
        onSubmit: (v, _) async {
          final r = await ref.read(apiProvider).post(ApiConstants.superSchoolAccounts(widget.schoolId), body: {
            'role': v['role'],
            'firstName': v['firstName'],
            'lastName': v['lastName'],
            'email': v['email'],
            'phone': v['phone'],
          });
          created = r.map;
        },
      ),
    );
    if (ok != true || !mounted) return;
    _reload();
    final c = created;
    if (c == null) return;
    final pw = jStr(c, ['temporaryPassword', 'account.temporaryPassword']);
    await showHandOver(
      context,
      title: context.tr('Account created'),
      message: context.tr('Give these sign-in details to {name}. The password is shown only once.', {'name': jName(c, jName(c['account']))}),
      lines: [
        (label: context.tr('Login ID'), value: jStr(c, ['uniqueId', 'account.uniqueId'])),
        if (pw.isNotEmpty) (label: context.tr('Temporary password'), value: pw),
      ],
      warning: pw.isEmpty ? null : context.tr('Copy the password now. It cannot be shown again.'),
      area: Area.pine,
    );
  }

  Future<void> _delete(Json s) async {
    final name = jStr(s, ['name']);
    final go = await confirm(
      context,
      context.tr('Delete {name}?', {'name': name}),
      message: context.tr('Nobody at this school can sign in any more. Its data is kept, and the school can be brought back from the website.'),
      yes: context.tr('Delete school'),
      danger: true,
    );
    if (!go || !mounted) return;
    final ok = await guard(context, () => ref.read(apiProvider).delete(ApiConstants.superSchool(widget.schoolId), body: const <String, dynamic>{}), success: context.tr('School deleted'));
    if (ok && mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    return PopScope(
      canPop: !_changed,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(true);
      },
      child: Scaffold(
        appBar: AreaAppBar(title: Text(widget.name.isEmpty ? context.tr('School') : widget.name)),
        body: ResourceView(
          key: _view,
          path: ApiConstants.superSchool(widget.schoolId),
          builder: (context, d, _) {
            final s = asJson(jAny(d.data, ['school']) ?? d.data);
            final t = Theme.of(context);
            final lang = context.lang;
            final status = jStr(s, ['status'], 'PENDING');
            final plan = jStr(s, ['subscriptionPlan', 'limits.plan']);
            final expiry = jDate(s, ['subscriptionExpiry', 'limits.expiresAt']);
            final accounts = jList(s['accounts']);
            final offline = d.fromCache;
            String outOf(String used, String limit) => context.tr('{n} of {total}', {'n': fmtCount(jInt(s, [used])), 'total': fmtCount(jInt(s, [limit]))});
            return ListView(padding: kPagePadding, children: [
              ScreenBanner(
                key: const Key('school-banner'),
                area: Area.pine,
                icon: Icons.account_balance_rounded,
                headline: jStr(s, ['name'], widget.name),
                detail: context.dot([ltrIsolate(jStr(s, ['code'])), jStr(s, ['city']), context.tr(statusLabel(jStr(s, ['type'])))]),
                facts: [
                  (value: fmtCount(jInt(s, ['_count.students'])), label: context.tr('Students')),
                  (value: fmtCount(jInt(s, ['_count.teachers'])), label: context.tr('Teachers')),
                  (value: fmtCount(jInt(s, ['_count.classes'])), label: context.tr('Classes')),
                ],
                warning: jStr(s, ['statusReason']).isEmpty ? null : '${context.tr('Reason')}: ${bidiIsolate(jStr(s, ['statusReason']))}',
              ),
              const SizedBox(height: 10),
              Wrap(spacing: 8, runSpacing: 6, children: [
                StatusChip(status),
                if (plan.isNotEmpty) FactPill(Icons.workspace_premium_rounded, context.tr(tierName(plan)), area: plan == 'FREE' ? Area.slate : Area.marigold),
                if (expiry != null && plan != 'FREE') FactPill(Icons.event_rounded, context.tr('Until {date}', {'date': fmtDate(expiry, lang)}), area: Area.slate),
              ]),
              SectionTitle(context.tr('Principal and office accounts')),
              if (accounts.isEmpty)
                AppCard(child: Text(context.tr('No account yet. Add the principal so the school can start.'), style: t.textTheme.bodyMedium))
              else
                RowGroup(children: [
                  for (final a in accounts)
                    PersonRow(
                      key: Key('school-account-${jId(a)}'),
                      name: jName(a, jStr(a, ['uniqueId'])),
                      subtitle: roleWord(context, jStr(a, ['role'])),
                      uniqueId: jStr(a, ['uniqueId']),
                      avatar: Avatar(name: jName(a), radius: 20),
                      trailing: !jBool(a, ['isActive'], true)
                          ? const StatusChip('Switched off', tone: Tone.bad)
                          : jDate(a, ['lastLoginAt']) == null
                              ? const StatusChip('Not signed in yet', tone: Tone.warn)
                              : null,
                    ),
                ]),
              const SizedBox(height: 10),
              RowGroup(children: [
                ListRow(
                  key: const Key('school-add-account'),
                  area: Area.slate,
                  icon: Icons.person_add_alt_1_rounded,
                  title: context.tr('Add account'),
                  subtitle: context.tr('A principal or an office person'),
                  onTap: offline ? null : () => _addAccount(s),
                ),
                ListRow(
                  key: const Key('school-change-plan'),
                  area: Area.marigold,
                  icon: Icons.workspace_premium_rounded,
                  title: context.tr('Change or renew plan'),
                  subtitle: context.tr('Record a payment and switch the plan on'),
                  onTap: offline
                      ? null
                      : () async {
                          if (await push<bool>(context, AssignPlanScreen(schoolId: widget.schoolId, schoolName: jStr(s, ['name']))) == true) _reload();
                        },
                ),
                ListRow(
                  key: const Key('school-edit'),
                  area: Area.pine,
                  icon: Icons.edit_rounded,
                  title: context.tr('Edit school details'),
                  subtitle: context.tr('Name, address, phone and email'),
                  onTap: offline ? null : () => _edit(s),
                ),
              ]),
              SectionTitle(context.tr('How much of the plan is used')),
              AppCard(
                padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 14, 6),
                child: Column(children: [
                  InfoRow(context.tr('Students'), outOf('limits.usage.students', 'limits.limits.students')),
                  InfoRow(context.tr('Teachers'), outOf('limits.usage.teachers', 'limits.limits.teachers')),
                  InfoRow(context.tr('File space'), context.tr('{n} of {total} MB', {'n': fmtCount(jInt(s, ['limits.usage.storageMb'])), 'total': fmtCount(jInt(s, ['limits.limits.storageMb']))})),
                  InfoRow(context.tr('SMS this month'), outOf('limits.usage.smsThisMonth', 'limits.limits.smsPerMonth')),
                  InfoRow(context.tr('People who signed in (30 days)'), fmtCount(jInt(s, ['activeUsers30d']))),
                ]),
              ),
              SectionTitle(context.tr('Contact')),
              AppCard(
                padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 14, 6),
                child: Column(children: [
                  InfoRow(context.tr('Address'), jStr(s, ['address'])),
                  InfoRow(context.tr('Province'), context.tr(jStr(s, ['province']))),
                  InfoRow(context.tr('School phone'), ltrIsolate(jStr(s, ['phone']))),
                  InfoRow(context.tr('School email'), ltrIsolate(jStr(s, ['email']))),
                  if (jStr(s, ['contactPerson']).isNotEmpty) InfoRow(context.tr('Contact person'), jStr(s, ['contactPerson'])),
                  InfoRow(context.tr('Joined'), fmtDate(jDate(s, ['createdAt']), lang)),
                ]),
              ),
              if (!offline)
                CarefulZone(children: [
                  ListRow(
                    key: const Key('school-delete'),
                    icon: Icons.delete_rounded,
                    danger: true,
                    title: context.tr('Delete school'),
                    subtitle: context.tr('Nobody at this school can sign in any more'),
                    onTap: () => _delete(s),
                  ),
                ]),
            ]);
          },
        ),
      ),
    );
  }
}
