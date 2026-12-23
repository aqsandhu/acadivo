/// Plan & billing (principal / administration), the parent's "AI study helper" page and the
/// super admin's "AI & pricing" settings + usage. Prices and quotas come from the API.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'ai_models.dart';
import 'ai_widgets.dart';

String tierName(String tier) => switch (tier) {
      'BASIC' => trKey('Basic'),
      'STANDARD' => trKey('Standard'),
      'PREMIUM' => trKey('Premium'),
      _ => trKey('Free'),
    };

String featureName(String f) => switch (f) {
      'AI_TEACHER' => trKey("AI help for teachers' answers"),
      'AI_STUDENT_VERIFY' => trKey('Students can add AI checks'),
      'SMS' => trKey('SMS alerts'),
      _ => trKey('Online classes'),
    };

/// "Normal use of Acadivo is free" — shown first on every pricing screen.
class FreeBanner extends StatelessWidget {
  const FreeBanner({super.key});
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Container(
      key: const Key('free-banner'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: AppTheme.success.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(18),
        border: Border.all(color: AppTheme.success.withValues(alpha: 0.3)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const Icon(Icons.volunteer_activism_rounded, color: AppTheme.success, size: 30),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(context.tr('Normal use of Acadivo is free'),
                style: t.textTheme.titleMedium?.copyWith(color: AppTheme.success, fontWeight: FontWeight.w800)),
            const SizedBox(height: 4),
            Text(context.tr(
                'Attendance, homework, results, fees, messages and notices are free for every school, college and university — with no limit on students or teachers. You pay only for AI and premium features.')),
          ]),
        ),
      ]),
    );
  }
}

/// Principal / administration: current plan, AI use this month, compare plans, upgrade, cancel.
class PlanBillingScreen extends ConsumerStatefulWidget {
  const PlanBillingScreen({super.key});
  @override
  ConsumerState<PlanBillingScreen> createState() => _PlanBillingScreenState();
}

class _PlanBillingScreenState extends ConsumerState<PlanBillingScreen> {
  final _view = GlobalKey<ResourceViewState>();
  String? _going;

  Future<void> _choose(InstitutionPlan p) async {
    final name = context.tr(tierName(p.tier));
    final ok = await confirm(
      context,
      context.tr('Move to {plan} for {price} a month?', {'plan': name, 'price': fmtMoney(p.priceMonthly)}),
      message: context.tr('You will be taken to the payment page. The plan starts as soon as the payment is done.'),
      yes: context.tr('Go to payment'),
    );
    if (!ok || !mounted) return;
    setState(() => _going = p.tier);
    try {
      final actions = ref.read(actionsProvider);
      final c = await actions.startPlanCheckout(p.tier);
      if (!mounted) return;
      if (await runCheckout(context, ref, c, restart: () => actions.startPlanCheckout(p.tier))) {
        ref.invalidate(entitlementsProvider);
        await _view.currentState?.reload();
      }
    } catch (e) {
      if (mounted) showToast(context, errorText(context, e), error: true);
    } finally {
      if (mounted) setState(() => _going = null);
    }
  }

  Future<void> _cancel() async {
    final ok = await confirm(context, context.tr('Move back to the Free plan?'),
        message: context.tr('AI features stay on until the end of the paid period. Normal use stays free.'),
        yes: context.tr('Cancel plan'),
        danger: true);
    if (!ok || !mounted) return;
    final done = await guard(context, () => ref.read(actionsProvider).cancelPlan(),
        success: context.tr('Your plan will move to Free at the end of this period.'));
    if (done) await _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final plans = ref.watch(plansProvider);
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Our plan & billing'))),
      body: ResourceView(
        key: _view,
        path: ApiConstants.billingSubscription,
        builder: (context, data, refresh) {
          final s = data.map;
          final t = Theme.of(context);
          final tier = jStr(s, ['tier'], 'FREE');
          final paid = tier != 'FREE';
          final used = jInt(s, ['aiUsage.requests', 'usage.requests']);
          final limit = jInt(s, ['aiUsage.limit', 'usage.limit']);
          final renews = jDate(s, ['renewsAt']);
          final ending = jBool(s, ['cancelAtPeriodEnd']);
          final payments = jList(s['payments']);
          final plan = plans.valueOrNull?.institution.where((p) => p.tier == tier).firstOrNull;
          return ListView(padding: kPagePadding, children: [
            const FreeBanner(),
            const SizedBox(height: 14),
            AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr('Current plan'), style: t.textTheme.labelLarge),
                const SizedBox(height: 4),
                Row(children: [
                  Expanded(
                      child: Text(context.tr(tierName(tier)),
                          key: const Key('current-tier'), style: t.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800))),
                  if (paid) StatusChip(jStr(s, ['status'], 'ACTIVE')),
                ]),
                if (plan != null && paid) Text('${fmtMoney(plan.priceMonthly)} ${context.tr('/ month')}'),
                const SizedBox(height: 4),
                Text(
                  !paid
                      ? context.tr('Free, for as long as you like')
                      : renews == null
                          ? ''
                          : ending
                              ? context.tr('Ends on {date}, then moves to Free', {'date': fmtDate(renews.toLocal(), context.lang)})
                              : context.tr('Renews on {date}', {'date': fmtDate(renews.toLocal(), context.lang)}),
                  style: t.textTheme.bodySmall,
                ),
                if (paid && !ending)
                  Align(
                    alignment: AlignmentDirectional.centerEnd,
                    child: TextButton(
                      key: const Key('plan-cancel'),
                      style: TextButton.styleFrom(foregroundColor: AppTheme.danger),
                      onPressed: _cancel,
                      child: Text(context.tr('Cancel plan')),
                    ),
                  ),
              ]),
            ),
            AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr('AI use this month'), style: t.textTheme.labelLarge),
                const SizedBox(height: 6),
                if (!paid && used == 0)
                  Text(context.tr('AI is not part of the Free plan.'))
                else ...[
                  Text(context.tr('{used} of {limit} requests', {'used': used, 'limit': limit}),
                      key: const Key('ai-usage-text'), style: t.textTheme.titleMedium),
                  const SizedBox(height: 8),
                  PercentBar(percent: limit > 0 ? used * 100 / limit : 0, color: t.colorScheme.primary),
                  if (jDate(s, ['aiUsage.resetsAt']) != null) ...[
                    const SizedBox(height: 6),
                    Text(
                        context.tr('Resets on {date}', {
                          'date': fmtDate(jDate(s, ['aiUsage.resetsAt'])!.toLocal(), context.lang)
                        }),
                        style: t.textTheme.bodySmall),
                  ],
                ],
              ]),
            ),
            SectionTitle(context.tr('Compare plans')),
            plans.when(
              loading: () => const SkeletonList(rows: 3),
              error: (e, _) => ErrorState(error: e, onRetry: () => ref.invalidate(plansProvider)),
              data: (p) => Column(children: [
                for (final plan in p.institution)
                  _PlanCard(
                      plan: plan,
                      current: plan.tier == tier,
                      busy: _going == plan.tier,
                      studentPlanOn: p.studentEnabled,
                      onChoose: _going == null ? () => _choose(plan) : null),
              ]),
            ),
            SectionTitle(context.tr('Payments')),
            if (payments.isEmpty)
              Text(context.tr('No payments yet'), style: t.textTheme.bodyMedium)
            else
              for (final pay in payments)
                AppCard(
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(context.tr(tierName(jStr(pay, ['tier'])))),
                        Text(fmtDate(jDate(pay, ['paidAt', 'createdAt'])?.toLocal(), context.lang), style: t.textTheme.bodySmall),
                      ]),
                    ),
                    Text(fmtMoney(jNum(pay, ['amount']))),
                    const SizedBox(width: 8),
                    StatusChip(jStr(pay, ['status'])),
                  ]),
                ),
          ]);
        },
      ),
    );
  }
}

class _PlanCard extends StatelessWidget {
  const _PlanCard({required this.plan, required this.current, required this.busy, required this.onChoose, this.studentPlanOn = true});
  final InstitutionPlan plan;
  final bool studentPlanOn;
  final bool current;
  final bool busy;
  final VoidCallback? onChoose;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final name = context.tr(tierName(plan.tier));
    return Card(
      key: Key('plan-${plan.tier}'),
      shape: current
          ? RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: t.colorScheme.primary, width: 2))
          : null,
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(name, style: t.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800))),
            if (current) StatusChip(context.tr('Your plan'), tone: Tone.good),
          ]),
          const SizedBox(height: 4),
          Text(
            // The Free plan's name already says "Free": show its price as Rs 0, not "Free" twice.
            plan.priceMonthly > 0 ? '${fmtMoney(plan.priceMonthly)} ${context.tr('/ month')}' : '${fmtMoney(0)} ${context.tr('/ month')}',
            style: t.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800),
          ),
          const SizedBox(height: 8),
          InfoRow(context.tr('AI quality'), plan.modelLabel.isEmpty ? context.tr('No AI') : plan.modelLabel),
          InfoRow(context.tr('AI requests a month'), plan.monthlyRequests > 0 ? '${plan.monthlyRequests}' : '—'),
          const SizedBox(height: 6),
          _Feature(text: context.tr('All school work, free'), on: true),
          // The student AI plan is each student's own purchase: offered on every tier while the platform sells it.
          for (final f in premiumFeatures)
            _Feature(text: context.tr(featureName(f)), on: f == 'AI_STUDENT_VERIFY' ? studentPlanOn : plan.features.contains(f)),
          if (!current && plan.priceMonthly > 0) ...[
            const SizedBox(height: 10),
            SizedBox(
              width: double.infinity,
              child: BusyButton(
                key: Key('choose-${plan.tier}'),
                label: context.tr('Choose {plan}', {'plan': name}),
                icon: Icons.auto_awesome_rounded,
                busy: busy,
                onPressed: onChoose,
              ),
            ),
          ],
        ]),
      ),
    );
  }
}

class _Feature extends StatelessWidget {
  const _Feature({required this.text, required this.on});
  final String text;
  final bool on;
  @override
  Widget build(BuildContext context) {
    final muted = Theme.of(context).colorScheme.onSurfaceVariant;
    return Padding(
      padding: const EdgeInsets.only(top: 4),
      child: Row(children: [
        Icon(on ? Icons.check_rounded : Icons.remove_rounded, size: 18, color: on ? AppTheme.success : muted),
        const SizedBox(width: 6),
        Expanded(child: Text(text, style: TextStyle(color: on ? null : muted))),
      ]),
    );
  }
}

/// Parent: the optional AI study helper for the selected child.
class ParentAiScreen extends StatelessWidget {
  const ParentAiScreen({super.key, required this.studentId, required this.childName});
  final String studentId;
  final String childName;
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(context.tr('AI study helper'))),
        body: ListView(padding: kPagePadding, children: [
          Text(context.tr("An optional AI helper for your child's questions. School use stays free.")),
          const SizedBox(height: 14),
          StudentAiPlanCard(studentId: studentId, childName: childName),
        ]),
      );
}

// ───────────────────────────── Super admin ─────────────────────────────

/// Super admin: which AI model each plan uses, monthly limits, the student plan and premium features.
class SuperAiSettingsScreen extends StatelessWidget {
  const SuperAiSettingsScreen({super.key});
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AppBar(
            title: Text(context.tr('AI models & pricing')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Settings')), Tab(text: context.tr('Usage by school'))]),
          ),
          body: const TabBarView(children: [_AiSettingsForm(), _AiUsage()]),
        ),
      );
}

class _AiSettingsForm extends ConsumerStatefulWidget {
  const _AiSettingsForm();
  @override
  ConsumerState<_AiSettingsForm> createState() => _AiSettingsFormState();
}

class _AiSettingsFormState extends ConsumerState<_AiSettingsForm> {
  static const _paid = ['BASIC', 'STANDARD', 'PREMIUM'];
  static const _institutionFeatures = ['AI_TEACHER', 'SMS', 'ONLINE_CLASSES'];
  Json? _s;
  Object? _error;
  bool _saving = false;
  final _ctrl = <String, TextEditingController>{};

  TextEditingController _c(String key, Object? value) =>
      _ctrl.putIfAbsent(key, () => TextEditingController(text: value == null ? '' : '$value'));

  @override
  void initState() {
    super.initState();
    _load();
  }

  @override
  void dispose() {
    for (final c in _ctrl.values) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _load() async {
    try {
      final c = await ref.read(repoProvider).fetch(ApiConstants.superAiSettings, cache: false);
      if (!mounted) return;
      for (final c in _ctrl.values) {
        c.dispose();
      }
      _ctrl.clear();
      setState(() {
        _s = _editable(c.data);
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  /// A private, writable copy of the settings answer (edited in place by the form).
  Json _editable(dynamic data) {
    final s = Json.of(asJson(data));
    s['providersEnabled'] = Json.of(asJson(s['providersEnabled']));
    s['tiers'] = <String, dynamic>{for (final tier in _paid) tier: Json.of(asJson(jAt(s, 'tiers.$tier')))};
    s['student'] = Json.of(asJson(s['student']));
    s['premiumFeatures'] = _list(s['premiumFeatures']);
    return s;
  }

  List<String> _list(dynamic v) => [for (final x in (v is List ? v : const [])) '$x'];

  num? _num(String key) => num.tryParse(_ctrl[key]?.text.trim() ?? '');

  Future<void> _save() async {
    final s = _s!;
    Json tier(String t) {
      final cur = asJson(jAt(s, 'tiers.$t'));
      return {
        'provider': jStr(cur, ['provider']),
        if (_ctrl['$t.model']!.text.trim().isNotEmpty) 'model': _ctrl['$t.model']!.text.trim(),
        if (_ctrl['$t.label']!.text.trim().isNotEmpty) 'label': _ctrl['$t.label']!.text.trim(),
        if (_num('$t.requests') != null) 'monthlyRequests': _num('$t.requests')!.toInt(),
        'features': _list(cur['features']),
      };
    }

    final patch = <String, dynamic>{
      'premiumFeatures': _list(s['premiumFeatures']),
      'teacherAiEnabled': jBool(s, ['teacherAiEnabled'], true),
      'providersEnabled': asJson(s['providersEnabled']),
      'tiers': {for (final t in _paid) t: tier(t)},
      'student': {
        'enabled': jBool(s, ['student.enabled'], true),
        'provider': jStr(s, ['student.provider']),
        if (_num('student.price') != null) 'priceMonthly': _num('student.price'),
        // No monthly count: a daily soft limit (then the fallback model) and a daily safety cap.
        if (_num('student.daily') != null) 'dailySoftLimit': _num('student.daily')!.toInt(),
        if (_num('student.cap') != null) 'dailyHardCap': _num('student.cap')!.toInt(),
        if (jStr(s, ['student.fallbackProvider']).isNotEmpty) 'fallbackProvider': jStr(s, ['student.fallbackProvider']),
        if ((_ctrl['student.fallbackModel']?.text.trim() ?? '').isNotEmpty) 'fallbackModel': _ctrl['student.fallbackModel']!.text.trim(),
      },
    };
    final daily = _num('student.daily');
    final cap = _num('student.cap');
    if (daily != null && cap != null && cap < daily) {
      showToast(context, context.tr('The safety cap must be at least the daily limit.'), error: true);
      return;
    }
    setState(() => _saving = true);
    final ok = await guard(context, () async {
      final r = await ref.read(actionsProvider).saveAiSettings(patch);
      if (r.isNotEmpty && mounted) setState(() => _s = _editable(r));
    }, success: context.tr('AI settings saved'));
    if (mounted) setState(() => _saving = false);
    if (ok) ref.invalidate(plansProvider);
  }

  void _toggle(String path, String item, bool on) {
    final s = _s!;
    final parts = path.split('.');
    Json target = s;
    for (final p in parts.take(parts.length - 1)) {
      target = asJson(target[p]);
    }
    final list = _list(target[parts.last]);
    on ? (list.contains(item) ? null : list.add(item)) : list.remove(item);
    setState(() => target[parts.last] = list);
  }

  @override
  Widget build(BuildContext context) {
    final s = _s;
    if (s == null) return _error != null ? ErrorState(error: _error!, onRetry: _load) : const SkeletonList();
    final t = Theme.of(context);
    final providers = jList(s['providers']);
    final providerIds = providers.isNotEmpty
        ? [
            for (final p in providers) jStr(p, ['id'])
          ]
        : asJson(s['providersEnabled']).keys.toList();
    final enabled = asJson(s['providersEnabled']);
    return ListView(padding: kPagePadding, children: [
      const FreeBanner(),
      if (jStr(s, ['mode']).isNotEmpty) ...[
        const SizedBox(height: 10),
        StatusChip(
          context.tr(jStr(s, ['mode']) == 'live'
              ? 'Live: real AI providers are used.'
              : 'Test mode: AI answers are simulated, nothing is charged.'),
          tone: jStr(s, ['mode']) == 'live' ? Tone.good : Tone.info,
        ),
      ],
      SectionTitle(context.tr('Premium features')),
      Text(context.tr('Ticked features need a paid plan. Everything else is free for every school.'), style: t.textTheme.bodySmall),
      for (final f in premiumFeatures)
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: _list(s['premiumFeatures']).contains(f),
          title: Text(context.tr(featureName(f))),
          onChanged: (v) => _toggle('premiumFeatures', f, v ?? false),
        ),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: jBool(s, ['teacherAiEnabled'], true),
        title: Text(context.tr('Teacher AI helper is on')),
        onChanged: (v) => setState(() => s['teacherAiEnabled'] = v),
      ),
      SectionTitle(context.tr('AI providers')),
      for (final id in providerIds)
        SwitchListTile(
          key: Key('provider-$id'),
          contentPadding: EdgeInsets.zero,
          value: enabled[id] != false,
          // Brand names stay as they are; the two descriptive entries read in the app language.
          title: Text(switch (id) {
            'MOCK' => context.tr('Mock (no network)'),
            'CUSTOM' => context.tr('Custom OpenAI-compatible endpoint'),
            _ => jStr(providers.where((p) => jStr(p, ['id']) == id).firstOrNull, ['label'], id),
          }),
          subtitle: providers.isEmpty
              ? null
              : Text(context
                  .tr(jBool(providers.firstWhere((p) => jStr(p, ['id']) == id), ['configured']) ? 'Ready' : 'No API key on the server')),
          onChanged: (v) => setState(() => enabled[id] = v),
        ),
      SectionTitle(context.tr('AI model for each plan')),
      for (final tier in _paid) ...[
        AppCard(
          key: Key('ai-tier-$tier'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(context.tr(tierName(tier)), style: t.textTheme.titleMedium),
            const SizedBox(height: 8),
            AppDropdown<String>(
              value: providerIds.contains(jStr(s, ['tiers.$tier.provider'])) ? jStr(s, ['tiers.$tier.provider']) : null,
              decoration: InputDecoration(labelText: context.tr('Provider')),
              items: [for (final id in providerIds) DropdownMenuItem(value: id, child: Text(id))],
              onChanged: (v) => setState(() => asJson(s['tiers'])[tier]['provider'] = v),
            ),
            const SizedBox(height: 10),
            TextField(
                controller: _c('$tier.model', jStr(s, ['tiers.$tier.model'])),
                textDirection: TextDirection.ltr,
                decoration: InputDecoration(labelText: context.tr('Model'))),
            const SizedBox(height: 10),
            TextField(
                controller: _c('$tier.label', jStr(s, ['tiers.$tier.label'])),
                decoration: InputDecoration(labelText: context.tr('Name shown to schools'))),
            const SizedBox(height: 10),
            TextField(
                key: Key('ai-tier-$tier-requests'),
                controller: _c('$tier.requests', jInt(s, ['tiers.$tier.monthlyRequests'])),
                keyboardType: TextInputType.number,
                decoration: InputDecoration(labelText: context.tr('Requests a month'))),
            const SizedBox(height: 6),
            for (final f in _institutionFeatures)
              CheckboxListTile(
                dense: true,
                contentPadding: EdgeInsets.zero,
                value: _list(jAt(s, 'tiers.$tier.features')).contains(f),
                title: Text(context.tr(featureName(f))),
                onChanged: (v) => _toggle('tiers.$tier.features', f, v ?? false),
              ),
          ]),
        ),
      ],
      SectionTitle(context.tr('Student AI plan')),
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        value: jBool(s, ['student.enabled'], true),
        title: Text(context.tr('Student AI plan is on sale')),
        onChanged: (v) => setState(() => asJson(s['student'])['enabled'] = v),
      ),
      TextField(
          key: const Key('ai-student-price'),
          controller: _c('student.price', jNum(s, ['student.priceMonthly'])),
          keyboardType: TextInputType.number,
          decoration: InputDecoration(labelText: context.tr('Price a month (Rs)'))),
      const SizedBox(height: 10),
      TextField(
          key: const Key('ai-student-daily'),
          controller: _c('student.daily', jInt(s, ['student.dailySoftLimit'])),
          keyboardType: TextInputType.number,
          decoration: InputDecoration(
              labelText: context.tr('Checks a day on the main model'),
              helperMaxLines: 4,
              helperText: context.tr(
                  'No monthly count. After this many checks in a day (Pakistan time, resets at midnight) checks continue on the fallback model — the student is never stopped.'))),
      const SizedBox(height: 10),
      TextField(
          key: const Key('ai-student-cap'),
          controller: _c('student.cap', jInt(s, ['student.dailyHardCap'])),
          keyboardType: TextInputType.number,
          decoration: InputDecoration(labelText: context.tr('Safety cap a day (then paused till midnight)'))),
      const SizedBox(height: 10),
      AppDropdown<String>(
        key: const Key('ai-student-fallback-provider'),
        value: providerIds.contains(jStr(s, ['student.fallbackProvider'])) ? jStr(s, ['student.fallbackProvider']) : null,
        decoration: InputDecoration(
            labelText: context.tr('Fallback model after the daily limit'),
            helperText: context.tr('Usually the cheapest model you have (for example DeepSeek).')),
        items: [for (final id in providerIds) DropdownMenuItem(value: id, child: Text(id))],
        onChanged: (v) => setState(() => asJson(s['student'])['fallbackProvider'] = v),
      ),
      const SizedBox(height: 10),
      TextField(
          key: const Key('ai-student-fallback-model'),
          controller: _c('student.fallbackModel', jStr(s, ['student.fallbackModel'])),
          textDirection: TextDirection.ltr,
          decoration: InputDecoration(labelText: context.tr('Model'))),
      const SizedBox(height: 20),
      BusyButton(key: const Key('ai-settings-save'), label: context.tr('Save'), icon: Icons.save_rounded, busy: _saving, onPressed: _save),
      const SizedBox(height: 24),
    ]);
  }
}

class _AiUsage extends StatelessWidget {
  const _AiUsage();
  @override
  Widget build(BuildContext context) => ResourceView(
        path: ApiConstants.superAiUsage,
        builder: (context, data, refresh) {
          final d = data.map;
          final t = Theme.of(context);
          final schools = jList(d['schools']);
          return ListView(padding: kPagePadding, children: [
            Row(children: [
              Expanded(
                  child: StatTile(
                      label: context.tr('AI requests this month'),
                      value: '${jInt(d, ['totals.requests'])}',
                      icon: Icons.smart_toy_outlined)),
              const SizedBox(width: 10),
              Expanded(
                  child: StatTile(
                      label: context.tr('Estimated AI cost this month'),
                      value: fmtMoney(jNum(d, ['totals.costPkr'])),
                      icon: Icons.payments_outlined)),
            ]),
            const SizedBox(height: 10),
            if (schools.isEmpty)
              EmptyState(message: context.tr('No AI use yet this month'), icon: Icons.smart_toy_outlined)
            else
              for (final s in schools)
                AppCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(child: Text('${jStr(s, ['name'])} · ${jStr(s, ['code'])}', style: t.textTheme.titleSmall)),
                      StatusChip(context.tr(tierName(jStr(s, ['tier']))), tone: Tone.info),
                    ]),
                    const SizedBox(height: 6),
                    InfoRow(
                        context.tr('Teacher AI'),
                        jInt(s, ['teacher.limit']) > 0
                            ? '${jInt(s, ['teacher.requests'])} / ${jInt(s, ['teacher.limit'])}'
                            : '${jInt(s, ['teacher.requests'])}'),
                    InfoRow(context.tr('Student checks'), '${jInt(s, ['student.requests'])}'),
                    if (jInt(s, ['student.fallbackChecks']) > 0)
                      InfoRow(context.tr('On the fallback model'), '${jInt(s, ['student.fallbackChecks'])}'),
                    InfoRow(context.tr('Est. cost'), fmtMoney(jNum(s, ['costPkr']))),
                  ]),
                ),
          ]);
        },
      );
}
