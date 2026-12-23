/// Super admin: subscription plans (Free, Basic, Standard, Premium) and the
/// subscription of every school - the same data as the website's Plans pages.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'manual_billing_screens.dart';

String _planName(BuildContext context, Object? plan) {
  final name = jStr(plan, ['name']);
  final tier = _tiers.where((c) => c.value == jStr(plan, ['tier']) && c.label.toLowerCase() == name.trim().toLowerCase());
  return tier.isEmpty ? name : context.tr(tier.first.label);
}

const _tiers = [Choice('FREE', 'Free'), Choice('BASIC', 'Basic'), Choice('STANDARD', 'Standard'), Choice('PREMIUM', 'Premium')];

class PlansScreen extends ConsumerStatefulWidget {
  const PlansScreen({super.key});
  @override
  ConsumerState<PlansScreen> createState() => _PlansScreenState();
}

class _PlansScreenState extends ConsumerState<PlansScreen> {
  final _plans = GlobalKey<ResourceViewState>();
  final _subs = GlobalKey<PagedListState>();
  String _status = '';

  Future<void> _editPlan([Json? plan]) async {
    if (await push<bool>(context, PlanFormScreen(plan: plan)) == true) _plans.currentState?.reload();
  }

  Future<void> _manage(Json sub) async {
    final name = jStr(sub, ['tenant.name']);
    final status = jStr(sub, ['status']);
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(title: Text(name, style: Theme.of(c).textTheme.titleMedium), subtitle: Text(jStr(sub, ['plan.name']))),
          ListTile(
            key: const Key('sub-change-plan'),
            leading: const Icon(Icons.swap_vert_rounded),
            title: Text(c.tr('Change or renew plan')),
            onTap: () => Navigator.pop(c, 'change'),
          ),
          if (status == 'ACTIVE' || status == 'TRIAL')
            ListTile(
              leading: const Icon(Icons.block_rounded, color: AppTheme.danger),
              title: Text(c.tr('Cancel subscription')),
              onTap: () => Navigator.pop(c, 'cancel'),
            ),
          const SizedBox(height: 8),
        ]),
      ),
    );
    if (action == null || !mounted) return;
    if (action == 'change') {
      final ok = await push<bool>(context, AssignPlanScreen(schoolId: jStr(sub, ['tenantId', 'tenant.id']), schoolName: name));
      if (ok == true) _subs.currentState?.reload();
      return;
    }
    if (!await confirm(context, context.tr('Cancel the subscription of {name}?', {'name': name}),
        yes: context.tr('Cancel subscription'), danger: true)) {
      return;
    }
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).setSubscriptionStatus(jId(sub), 'CANCELLED'),
        success: context.tr('Subscription cancelled'));
    if (ok) _subs.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    return DefaultTabController(
      length: 2,
      child: Scaffold(
        appBar: AppBar(
          title: Text(context.tr('Platform plans & subscriptions')),
          bottom: TabBar(tabs: [Tab(text: context.tr('Plans')), Tab(text: context.tr('Subscriptions'))]),
        ),
        body: TabBarView(children: [
          ResourceView(
            key: _plans,
            path: ApiConstants.superPlans,
            query: const {'includeInactive': 'true'},
            builder: (context, d, _) {
              final plans = d.list(const ['plans']);
              return ListView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 24), children: [
                if (plans.isEmpty) EmptyState(message: context.tr('No plans yet'), icon: Icons.workspace_premium_outlined),
                for (final p in plans)
                  Padding(padding: const EdgeInsets.only(bottom: 10), child: _PlanCard(plan: p, onTap: d.fromCache ? null : () => _editPlan(p))),
                const SizedBox(height: 4),
                OutlinedButton.icon(
                  key: const Key('plan-add'),
                  onPressed: d.fromCache ? null : _editPlan,
                  icon: const Icon(Icons.add_rounded),
                  label: Text(context.tr('New plan')),
                ),
              ]);
            },
          ),
          Column(children: [
            SizedBox(
              height: 52,
              child: ListView(
                scrollDirection: Axis.horizontal,
                padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
                children: [
                  for (final s in const ['', 'ACTIVE', 'TRIAL', 'EXPIRED', 'CANCELLED'])
                    Padding(
                      padding: const EdgeInsetsDirectional.only(end: 8),
                      child: ChoiceChip(
                        label: Text(context.tr(s.isEmpty ? 'All' : statusLabel(s))),
                        selected: _status == s,
                        onSelected: (_) => setState(() => _status = s),
                      ),
                    ),
                ],
              ),
            ),
            Expanded(
              child: PagedList(
                key: _subs,
                path: ApiConstants.superSubscriptions,
                query: {'status': _status},
                hints: const ['subscriptions'],
                emptyMessage: context.tr('No subscriptions found'),
                emptyIcon: Icons.receipt_long_outlined,
                itemBuilder: (context, s, _) {
                  final t = Theme.of(context);
                  final days = jNum(s, ['daysLeft'])?.toInt();
                  final ending = days != null && days <= 30 && jStr(s, ['status']) == 'ACTIVE';
                  return AppCard(
                    onTap: () => _manage(s),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Expanded(child: Text(jStr(s, ['tenant.name']), style: t.textTheme.titleSmall)),
                        StatusChip(jStr(s, ['status'], 'ACTIVE')),
                      ]),
                      const SizedBox(height: 2),
                      Text(
                          [jStr(s, ['tenant.code']), jStr(s, ['tenant.city']), context.tr(statusLabel(jStr(s, ['plan.tier'])))]
                              .where((e) => e.isNotEmpty)
                              .join(' · '),
                          style: t.textTheme.bodySmall),
                      const SizedBox(height: 6),
                      Row(children: [
                        Icon(Icons.event_outlined, size: 16, color: ending ? AppTheme.warning : t.colorScheme.onSurfaceVariant),
                        const SizedBox(width: 4),
                        Expanded(
                          child: Text(
                              days == null
                                  ? context.tr('Until {date}', {'date': fmtDate(jDate(s, ['endDate']), context.lang)})
                                  : context.tr('Until {date} · {n} days left',
                                      {'date': fmtDate(jDate(s, ['endDate']), context.lang), 'n': days < 0 ? 0 : days}),
                              style: t.textTheme.labelMedium?.copyWith(color: ending ? AppTheme.warning : null)),
                        ),
                        Text(fmtMoney(jNum(s, ['amountPaid'])), style: t.textTheme.labelLarge),
                      ]),
                    ]),
                  );
                },
              ),
            ),
          ]),
        ]),
      ),
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({required this.plan, this.onTap});
  final Json plan;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final features = jAt(plan, 'features');
    final active = jBool(plan, ['isActive'], true);
    return AppCard(
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(Icons.workspace_premium_outlined, color: t.colorScheme.primary),
          const SizedBox(width: 8),
          // A plan still called by its level's English name reads in the app language.
          Expanded(child: Text(_planName(context, plan), style: t.textTheme.titleMedium)),
          if (!active) StatusChip('INACTIVE'),
          if (onTap != null) ...[const SizedBox(width: 6), Icon(Icons.edit_outlined, size: 18, color: t.colorScheme.onSurfaceVariant)],
        ]),
        const SizedBox(height: 6),
        Text(
            context.tr('{m} per month · {y} per year',
                {'m': fmtMoney(jNum(plan, ['priceMonthly'])), 'y': fmtMoney(jNum(plan, ['priceYearly']))}),
            style: t.textTheme.titleSmall?.copyWith(color: t.colorScheme.primary)),
        const SizedBox(height: 4),
        Text(
            context.tr('Up to {s} students · {t} teachers', {'s': fmtCount(jInt(plan, ['maxStudents'])), 't': fmtCount(jInt(plan, ['maxTeachers']))}),
            style: t.textTheme.bodySmall),
        Text(context.tr('{n} schools on this plan', {'n': jInt(plan, ['_count.subscriptions', 'subscriptionCount'])}),
            style: t.textTheme.bodySmall),
        if (features is List && features.isNotEmpty) ...[
          const SizedBox(height: 8),
          Wrap(spacing: 6, runSpacing: 6, children: [for (final f in features.take(8)) StatusChip('$f', tone: null)]),
        ],
      ]),
    );
  }
}

class PlanFormScreen extends ConsumerWidget {
  const PlanFormScreen({super.key, this.plan});
  final Json? plan;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final p = plan;
    num? n(String k) => p == null ? null : jNum(p, [k]);
    final features = jAt(p, 'features');
    return FormPage(
      title: context.tr(p == null ? 'New plan' : 'Change plan'),
      submitLabel: 'Save',
      successMessage: context.tr('Plan saved'),
      fields: [
        FieldSpec('name', 'Plan name', minLength: 2, initial: jStr(p, ['name'])),
        FieldSpec('tier', 'Level', type: FieldType.choice, options: _tiers, initial: jStr(p, ['tier'], 'BASIC')),
        FieldSpec('priceMonthly', 'Price per month (Rs)', type: FieldType.number, initial: n('priceMonthly') ?? 0),
        FieldSpec('priceYearly', 'Price per year (Rs)', type: FieldType.number, initial: n('priceYearly') ?? 0),
        FieldSpec('maxStudents', 'Maximum students', type: FieldType.number, initial: n('maxStudents') ?? 100),
        FieldSpec('maxTeachers', 'Maximum teachers', type: FieldType.number, initial: n('maxTeachers') ?? 10),
        FieldSpec('smsQuotaMonthly', 'SMS per month', type: FieldType.number, initial: n('smsQuotaMonthly') ?? 0),
        FieldSpec('features', 'Features (one per line)',
            type: FieldType.multiline, required: false, initial: features is List ? features.join('\n') : ''),
        FieldSpec('isActive', 'Schools can be put on this plan', type: FieldType.toggle, initial: p == null || jBool(p, ['isActive'], true)),
      ],
      onSubmit: (v, _) => ref.read(actionsProvider).savePlan({
        'name': v['name'],
        'tier': v['tier'],
        'priceMonthly': v['priceMonthly'],
        'priceYearly': v['priceYearly'],
        'maxStudents': (v['maxStudents'] as num).toInt(),
        'maxTeachers': (v['maxTeachers'] as num).toInt(),
        'smsQuotaMonthly': (v['smsQuotaMonthly'] as num).toInt(),
        'features': [
          for (final f in '${v['features'] ?? ''}'.split(RegExp(r'[\n,]')))
            if (f.trim().isNotEmpty) f.trim(),
        ],
        'isActive': v['isActive'] == true,
      }, id: p == null ? null : jId(p)),
    );
  }
}

/// Put a school on a plan (upgrade, downgrade or renew).
class AssignPlanScreen extends ConsumerWidget {
  const AssignPlanScreen({super.key, required this.schoolId, required this.schoolName});
  final String schoolId;
  final String schoolName;
  @override
  Widget build(BuildContext context, WidgetRef ref) => FormPage(
        title: context.tr('Change or renew plan'),
        intro: schoolName,
        submitLabel: 'Save',
        successMessage: context.tr('Subscription updated'),
        fields: [
          FieldSpec('planId', 'Plan',
              type: FieldType.choice,
              optionsPath: ApiConstants.superPlans,
              optionsHints: const ['plans'],
              optionMapper: (p) => Choice(jId(p), '${_planName(context, p)} — ${fmtMoney(jNum(p, ['priceYearly']))}')),
          const FieldSpec('billingCycle', 'Billing', type: FieldType.choice, initial: 'YEARLY', options: [
            Choice('YEARLY', 'Yearly'),
            Choice('MONTHLY', 'Monthly'),
          ]),
          const FieldSpec('extend', 'Same plan already running: add the new period after the current one', type: FieldType.toggle, initial: false),
          ...paymentFieldSpecs,
        ],
        onSubmit: (v, _) async {
          final payment = paymentFromForm(v);
          final r = await withDuplicateCheck(
            context,
            (dup) => ref.read(actionsProvider).assignSubscription(
                  schoolId,
                  planId: '${v['planId']}',
                  billingCycle: '${v['billingCycle'] ?? 'YEARLY'}',
                  extend: v['extend'] == true,
                  payment: payment,
                  allowDuplicateReference: dup,
                  note: v['note'] as String?,
                ),
          );
          if (context.mounted) await showGrantWarnings(context, r['warnings']);
        },
      );
}
