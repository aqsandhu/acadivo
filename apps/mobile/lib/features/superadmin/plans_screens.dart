/// Super admin: subscription plans (Free, Basic, Standard, Premium) and the
/// subscription of every school - the same data as the website's Plans pages.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../l10n/plan_text.dart';
import '../../services/app_actions.dart';
import '../ai/billing_screens.dart' show tierArea;
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/report_charts.dart' show FactPill;
import '../common/widgets.dart';
import '../school/admin_parts.dart';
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
    final action = await showActionSheet<String>(
      context,
      header: SheetHeader(
        leading: const AreaIcon(Area.marigold, Icons.workspace_premium_rounded, size: 52),
        title: name,
        subtitle: context.dot([_planName(context, sub['plan']), jStr(sub, ['tenant.city'])]),
        copyId: jStr(sub, ['tenant.code']),
      ),
      actions: [
        SheetAction('change', context.tr('Change or renew plan'), Icons.swap_vert_rounded,
            area: Area.marigold, subtitle: context.tr('Record a payment and switch the plan on'), key: const Key('sub-change-plan')),
        if (status == 'ACTIVE' || status == 'TRIAL')
          SheetAction('cancel', context.tr('Cancel subscription'), Icons.block_rounded,
              danger: true, subtitle: context.tr('The school goes back to free use.'), key: const Key('sub-cancel')),
      ],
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
        appBar: AreaAppBar(
          title: Text(context.tr('Platform plans & subscriptions')),
          bottom: PreferredSize(
            preferredSize: const Size.fromHeight(52),
            child: Padding(
              padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
              child: TabBar(tabs: [Tab(height: 40, text: context.tr('Plans')), Tab(height: 40, text: context.tr('Subscriptions'))]),
            ),
          ),
        ),
        body: TabBarView(children: [
          ResourceView(
            key: _plans,
            path: ApiConstants.superPlans,
            query: const {'includeInactive': 'true'},
            builder: (context, d, _) {
              final plans = d.list(const ['plans']);
              return ListView(padding: const EdgeInsets.fromLTRB(16, 8, 16, 24), children: [
                if (plans.isEmpty)
                  FriendlyEmpty(compact: true, area: Area.marigold, message: context.tr('No plans yet'))
                else
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: ScreenBanner(
                      key: const Key('plans-banner'),
                      area: Area.marigold,
                      icon: Icons.workspace_premium_rounded,
                      headline: plans.length == 1 ? context.tr('1 plan') : context.tr('{n} plans', {'n': fmtCount(plans.length)}),
                      detail: context.tr('Normal use is free for every school. Plans add AI and premium features.'),
                      facts: [
                        (value: fmtCount(plans.where((p) => jBool(p, ['isActive'], true)).length), label: context.tr('Active')),
                        (value: fmtCount(plans.where((p) => !jBool(p, ['isActive'], true)).length), label: context.tr('Inactive')),
                      ],
                    ),
                  ),
                for (final p in plans)
                  Padding(padding: const EdgeInsets.only(bottom: 12), child: _PlanCard(plan: p, onTap: d.fromCache ? null : () => _editPlan(p))),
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
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: FilterBar<String>(
                options: const [('', 'All'), ('ACTIVE', 'Active'), ('TRIAL', 'Trial'), ('EXPIRED', 'Expired'), ('CANCELLED', 'Cancelled')],
                value: _status,
                onChanged: (v) => setState(() => _status = v),
              ),
            ),
            Expanded(
              child: PagedList(
                key: _subs,
                path: ApiConstants.superSubscriptions,
                query: {'status': _status},
                hints: const ['subscriptions'],
                padding: const EdgeInsets.fromLTRB(16, 6, 16, 24),
                emptyBuilder: (context) => Padding(
                  padding: const EdgeInsets.only(top: 24),
                  child: FriendlyEmpty(area: Area.marigold, message: context.tr('No subscriptions found')),
                ),
                itemBuilder: (context, s, _) {
                  final t = Theme.of(context);
                  final days = jNum(s, ['daysLeft'])?.toInt();
                  final status = jStr(s, ['status'], 'ACTIVE');
                  final ending = days != null && days <= 30 && status == 'ACTIVE';
                  final date = fmtDate(jDate(s, ['endDate']), context.lang);
                  return AppCard(
                    padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 10, 12),
                    onTap: () => _manage(s),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      AreaIcon.soft(tierArea(jStr(s, ['plan.tier'])), Icons.workspace_premium_rounded, size: 44),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(jStr(s, ['tenant.name']), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                          Text(
                              context.dot([_planName(context, s['plan']), ltrIsolate(jStr(s, ['tenant.code'])), jStr(s, ['tenant.city'])]),
                              style: t.textTheme.bodySmall),
                          const SizedBox(height: 6),
                          StatusChip(status),
                          const SizedBox(height: 6),
                          IconWords(
                            Icons.event_rounded,
                            days == null || days < 0 || status != 'ACTIVE'
                                ? context.tr('Until {date}', {'date': date})
                                : context.tr('Until {date} · {n} days left', {'date': date, 'n': days}),
                            color: ending ? Tone.warn.color(t.colorScheme) : null,
                            bold: ending,
                          ),
                        ]),
                      ),
                      const SizedBox(width: 6),
                      if ((jNum(s, ['amountPaid']) ?? 0) > 0)
                        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                          BigNumber(fmtMoney(jNum(s, ['amountPaid'])), size: 15),
                          Text(context.tr('paid'), style: t.textTheme.labelSmall),
                        ])
                      else
                        const Chevron(),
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
    final area = tierArea(jStr(plan, ['tier']));
    final tone = context.area(area);
    final monthly = jNum(plan, ['priceMonthly']) ?? 0;
    final schools = jInt(plan, ['_count.subscriptions', 'subscriptionCount']);
    return Opacity(
      opacity: active ? 1 : 0.7,
      child: AppCard(
        key: Key('plan-card-${jStr(plan, ['tier'])}'),
        onTap: onTap,
        padding: EdgeInsets.zero,
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Container(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 12, 12),
            color: Color.alphaBlend(tone.soft, AppTheme.cardColor(t.colorScheme)),
            child: Row(children: [
              AreaIcon(area, Icons.workspace_premium_rounded, size: 44),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  // A plan still called by its level's English name reads in the app language.
                  Text(_planName(context, plan), style: t.textTheme.titleMedium),
                  Text(schools == 1 ? context.tr('1 school on this plan') : context.tr('{n} schools on this plan', {'n': schools}), style: t.textTheme.bodySmall?.copyWith(color: tone.text)),
                ]),
              ),
              Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                BigNumber(fmtMoney(monthly), size: 20),
                Text(context.tr('/ month'), style: t.textTheme.bodySmall),
              ]),
            ]),
          ),
          Padding(
            padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 14, 12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Wrap(spacing: 8, runSpacing: 6, children: [
                if (!active) const StatusChip('INACTIVE', tone: Tone.neutral),
                FactPill(Icons.calendar_month_rounded, context.tr('{y} per year', {'y': fmtMoney(jNum(plan, ['priceYearly']))}), area: Area.slate),
                FactPill(
                    Icons.groups_rounded,
                    context.tr('Up to {s} students · {t} teachers',
                        {'s': fmtCount(jInt(plan, ['maxStudents'])), 't': fmtCount(jInt(plan, ['maxTeachers']))}),
                    area: Area.slate),
              ]),
              if (features is List && features.isNotEmpty) ...[
                const SizedBox(height: 8),
                for (final f in features.take(6))
                  Padding(
                    padding: const EdgeInsets.only(top: 4),
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Padding(padding: const EdgeInsets.only(top: 2), child: Icon(Icons.check_circle_rounded, size: 16, color: tone.solid)),
                      const SizedBox(width: 8),
                      Expanded(child: Text(planText(f, context.lang), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.bodyMedium, planText(f, context.lang)))),
                    ]),
                  ),
              ],
              if (onTap != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Row(children: [
                    Icon(Icons.edit_rounded, size: 16, color: t.colorScheme.primary),
                    const SizedBox(width: 6),
                    Text(context.tr('Change plan'), style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.primary)),
                  ]),
                ),
            ]),
          ),
        ]),
      ),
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
        FieldSpec('priceMonthly', 'Price per month (Rs)', type: FieldType.number, initial: n('priceMonthly') ?? 0, section: 'Price'),
        FieldSpec('priceYearly', 'Price per year (Rs)', type: FieldType.number, initial: n('priceYearly') ?? 0),
        FieldSpec('maxStudents', 'Maximum students', type: FieldType.number, initial: n('maxStudents') ?? 100, section: 'Limits'),
        FieldSpec('maxTeachers', 'Maximum teachers', type: FieldType.number, initial: n('maxTeachers') ?? 10),
        FieldSpec('maxStorageMb', 'File storage (MB)', type: FieldType.number, initial: n('maxStorageMb') ?? 1024),
        FieldSpec('smsQuotaMonthly', 'SMS per month', type: FieldType.number, initial: n('smsQuotaMonthly') ?? 0),
        FieldSpec('features', 'Features (one per line)',
            type: FieldType.multiline, required: false, initial: features is List ? features.join('\n') : '', section: 'What schools read on the plan card'),
        FieldSpec('isActive', 'Schools can be put on this plan', type: FieldType.toggle, help: 'Switch off to stop offering it. Schools already on it keep it.', initial: p == null || jBool(p, ['isActive'], true)),
      ],
      onSubmit: (v, _) => ref.read(actionsProvider).savePlan({
        'name': v['name'],
        'tier': v['tier'],
        'priceMonthly': v['priceMonthly'],
        'priceYearly': v['priceYearly'],
        'maxStudents': (v['maxStudents'] as num).toInt(),
        'maxTeachers': (v['maxTeachers'] as num).toInt(),
        'maxStorageMb': (v['maxStorageMb'] as num).toInt(),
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

/// Price of [plan] (a plan row) for one [cycle] (`MONTHLY` / `YEARLY`).
num planPrice(Object? plan, Object? cycle) => jNum(plan, [cycle == 'MONTHLY' ? 'priceMonthly' : 'priceYearly']) ?? 0;

/// Put a school on a plan (upgrade, downgrade or renew) and record what was
/// paid, in two steps. Without [schoolId] the school is chosen first
/// ("Record payment" on the payments page).
///
/// Step 2 starts on "Payment received": amount (the plan's price for the chosen period, can be
/// changed) and reference are required, so a payment is always saved with the plan. A plan
/// without payment is the separate choice "Give free".
class AssignPlanScreen extends ConsumerWidget {
  const AssignPlanScreen({super.key, this.schoolId, this.schoolName = ''});
  final String? schoolId;
  final String schoolName;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    String schoolOf(Map<String, Choice> picked) => schoolId == null ? jStr(picked['schoolId']?.extra, ['name']) : schoolName;
    String planOf(Map<String, Choice> picked) => _planName(context, picked['planId']?.extra);
    return FormPage(
      title: context.tr(schoolId == null ? 'Record payment' : 'Change or renew plan'),
      intro: schoolId == null ? context.tr('Recording the payment also switches the plan on.') : schoolName,
      submitLabel: 'Save',
      steps: const ['The plan', 'The payment'],
      stepSummary: (c, step, v, picked) => step == 0
          ? null
          : HintStrip(
              key: const Key('assign-summary'),
              // School · plan on the first line, the price of the chosen period on its own line.
              '${c.dot([schoolOf(picked), '${planOf(picked)} (${c.tr(v['billingCycle'] == 'MONTHLY' ? 'Monthly' : 'Yearly')})'])}\n'
              '${ltrIsolate(fmtMoney(planPrice(picked['planId']?.extra, v['billingCycle'])))}',
              area: Area.marigold),
      fields: [
        if (schoolId == null)
          FieldSpec('schoolId', 'School',
              type: FieldType.choice,
              optionsPath: ApiConstants.superSchools,
              optionsQuery: const {'limit': 100},
              optionsHints: const ['schools', 'tenants'],
              translateOptions: false,
              optionMapper: (s) => Choice(jId(s), context.dot([jStr(s, ['name']), ltrIsolate(jStr(s, ['code'])), jStr(s, ['city'])]), extra: s)),
        const FieldSpec('billingCycle', 'Billing', type: FieldType.choice, initial: 'YEARLY', options: [
          Choice('YEARLY', 'Yearly'),
          Choice('MONTHLY', 'Monthly'),
        ]),
        FieldSpec('planId', 'Plan',
            type: FieldType.choice,
            optionsPath: ApiConstants.superPlans,
            optionsHints: const ['plans'],
            optionMapper: (p) => Choice(jId(p), _planName(context, p), extra: p),
            // The price of the period chosen above, so "Monthly" never shows the yearly price.
            optionLabel: (c, v) => '${c.label} — ${fmtMoney(planPrice(c.extra, v['billingCycle']))}'),
        const FieldSpec('extend', 'Add the new period after the current one',
            type: FieldType.toggle, initial: false, help: 'Use this when the same plan is already running and the school renews early.'),
        ...paymentFields(step: 1, price: (v, picked) => picked['planId'] == null ? null : planPrice(picked['planId']!.extra, v['billingCycle'])),
      ],
      onSubmit: (v, picked) async {
        final payment = paymentFromForm(v);
        final r = await withDuplicateCheck(
          context,
          (dup) => ref.read(actionsProvider).assignSubscription(
                schoolId ?? '${v['schoolId']}',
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
      // Says exactly what was saved: the payment with its amount, or a free plan.
      onSaved: (c, v, picked) {
        final payment = paymentFromForm(v);
        return showSuccessSheet(
          c,
          title: c.tr(payment == null ? 'Plan given free' : 'Payment recorded'),
          message: c.dot([
            schoolOf(picked),
            planOf(picked),
            payment == null ? c.tr('No payment was saved') : ltrIsolate(fmtMoney(payment['amount'] as num)),
          ]),
          area: Area.marigold,
        );
      },
    );
  }
}
