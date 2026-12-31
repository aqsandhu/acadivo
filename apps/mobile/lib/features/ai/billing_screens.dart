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
import '../../l10n/plan_text.dart';
import '../../services/app_actions.dart';
import '../common/resource.dart';
import '../common/report_charts.dart' show FactPill;
import '../common/widgets.dart';
import '../school/admin_parts.dart';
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

/// One colour per plan level, the same on every plan screen.
Area tierArea(String tier) => switch (tier) {
      'BASIC' => Area.sky,
      'STANDARD' => Area.pine,
      'PREMIUM' => Area.marigold,
      _ => Area.slate,
    };

/// "Normal use of Acadivo is free" — shown first on every pricing screen.
class FreeBanner extends StatelessWidget {
  const FreeBanner({super.key});
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(Area.leaf);
    return Container(
      key: const Key('free-banner'),
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: Color.alphaBlend(tone.soft, AppTheme.cardColor(t.colorScheme)),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: tone.solid.withValues(alpha: 0.2)),
      ),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const AreaIcon(Area.leaf, Icons.volunteer_activism_rounded, size: 46),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(context.tr('Normal use of Acadivo is free'), style: t.textTheme.titleMedium?.copyWith(color: tone.text)),
            const SizedBox(height: 4),
            Text(
                context.tr(
                    'Attendance, homework, results, fees, messages and notices are free for every school, college and university — with no limit on students or teachers. You pay only for AI and premium features.'),
                style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurface)),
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
      appBar: AreaAppBar(title: Text(context.tr('Our plan & billing'))),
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
          final area = tierArea(tier);
          final tone = context.area(area);
          final percent = limit > 0 ? used * 100 / limit : 0.0;
          return ListView(padding: kPagePadding, children: [
            // Where the school stands now: its plan, what it costs, how much AI is used.
            Container(
              key: const Key('current-plan'),
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                color: Color.alphaBlend(tone.soft, AppTheme.cardColor(t.colorScheme)),
                borderRadius: BorderRadius.circular(AppTheme.cardRadius),
                border: Border.all(color: tone.solid.withValues(alpha: 0.2)),
              ),
              child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Row(children: [
                  AreaIcon(area, Icons.workspace_premium_rounded, size: 52),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(context.tr('Current plan'), style: t.textTheme.labelMedium?.copyWith(color: tone.text)),
                      Text(context.tr(tierName(tier)), key: const Key('current-tier'), style: t.textTheme.headlineSmall),
                      if (plan != null && paid) Text('${fmtMoney(plan.priceMonthly)} ${context.tr('/ month')}', style: t.textTheme.bodyMedium),
                    ]),
                  ),
                  if (paid) StatusChip(jStr(s, ['status'], 'ACTIVE')),
                ]),
                const SizedBox(height: 10),
                IconWords(
                  paid ? Icons.event_repeat_rounded : Icons.all_inclusive_rounded,
                  !paid
                      ? context.tr('Free, for as long as you like')
                      : renews == null
                          ? context.tr(statusLabel(jStr(s, ['status'], 'ACTIVE')))
                          : ending
                              ? context.tr('Ends on {date}, then moves to Free', {'date': fmtDate(renews.toLocal(), context.lang)})
                              : context.tr('Renews on {date}', {'date': fmtDate(renews.toLocal(), context.lang)}),
                  color: t.colorScheme.onSurface,
                ),
                const Divider(height: 24),
                Text(context.tr('AI use this month'), style: t.textTheme.labelLarge),
                const SizedBox(height: 6),
                if (!paid && used == 0)
                  Text(context.tr('AI is not part of the Free plan.'), style: t.textTheme.bodyMedium)
                else ...[
                  Text(context.tr('{used} of {limit} requests', {'used': used, 'limit': limit}),
                      key: const Key('ai-usage-text'), style: t.textTheme.titleMedium),
                  const SizedBox(height: 8),
                  PercentBar(percent: percent, color: percent >= 90 ? Tone.warn.color(t.colorScheme) : tone.solid),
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
            const SizedBox(height: 12),
            const FreeBanner(),
            SectionTitle(context.tr('Compare plans')),
            plans.when(
              loading: () => const SkeletonList(rows: 3, inline: true),
              error: (e, _) => ErrorState(error: e, onRetry: () => ref.invalidate(plansProvider)),
              data: (p) => Column(children: [
                for (final plan in p.institution)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: _PlanCard(
                        plan: plan,
                        current: plan.tier == tier,
                        busy: _going == plan.tier,
                        studentPlanOn: p.studentEnabled,
                        onChoose: _going == null ? () => _choose(plan) : null),
                  ),
              ]),
            ),
            SectionTitle(context.tr('Payments')),
            if (payments.isEmpty)
              Text(context.tr('No payments yet'), style: t.textTheme.bodyMedium)
            else
              RowGroup(children: [
                for (final pay in payments)
                  ListRow(
                    area: Area.marigold,
                    icon: Icons.receipt_long_rounded,
                    title: context.tr(tierName(jStr(pay, ['tier']))),
                    subtitle: fmtDate(jDate(pay, ['paidAt', 'createdAt'])?.toLocal(), context.lang),
                    trailing: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
                      BigNumber(fmtMoney(jNum(pay, ['amount'])), size: 15),
                      const SizedBox(height: 2),
                      StatusChip(jStr(pay, ['status'])),
                    ]),
                  ),
              ]),
            if (paid && !ending)
              CarefulZone(children: [
                ListRow(
                  key: const Key('plan-cancel'),
                  danger: true,
                  icon: Icons.cancel_outlined,
                  title: context.tr('Cancel plan'),
                  subtitle: context.tr('AI features stay on until the end of the paid period. Normal use stays free.'),
                  onTap: _cancel,
                ),
              ]),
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
    final s = t.colorScheme;
    final name = context.tr(tierName(plan.tier));
    final area = tierArea(plan.tier);
    final tone = context.area(area);
    return Container(
      key: Key('plan-${plan.tier}'),
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(
        color: AppTheme.cardColor(s),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: current ? tone.solid : s.outlineVariant, width: current ? 2 : 1),
        boxShadow: AppTheme.cardShadow(s),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Container(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 12, 12),
          color: Color.alphaBlend(tone.soft, AppTheme.cardColor(s)),
          child: Row(children: [
            AreaIcon(area, Icons.workspace_premium_rounded, size: 44),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(name, style: t.textTheme.titleLarge),
                // The Free plan's name already says "Free": show its price as Rs 0, not "Free" twice.
                Text('${fmtMoney(plan.priceMonthly > 0 ? plan.priceMonthly : 0)} ${context.tr('/ month')}',
                    style: t.textTheme.titleSmall?.copyWith(color: tone.text)),
              ]),
            ),
            if (current) StatusChip(context.tr('Your plan'), tone: Tone.good, icon: Icons.check_circle_rounded),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Wrap(spacing: 8, runSpacing: 6, children: [
              FactPill(Icons.auto_awesome_rounded, plan.modelLabel.isEmpty ? context.tr('No AI') : planText(plan.modelLabel, context.lang),
                  area: plan.modelLabel.isEmpty ? Area.slate : Area.violet),
              if (plan.monthlyRequests > 0)
                FactPill(Icons.bolt_rounded, context.tr('{n} AI requests a month', {'n': fmtCount(plan.monthlyRequests)}), area: Area.violet),
            ]),
            const SizedBox(height: 8),
            _Feature(text: context.tr('All school work, free'), on: true),
            // The student AI plan is each student's own purchase: offered on every tier while the platform sells it.
            for (final f in premiumFeatures)
              _Feature(text: context.tr(featureName(f)), on: f == 'AI_STUDENT_VERIFY' ? studentPlanOn : plan.features.contains(f)),
            if (!current && plan.priceMonthly > 0) ...[
              const SizedBox(height: 12),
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
      ]),
    );
  }
}

class _Feature extends StatelessWidget {
  const _Feature({required this.text, required this.on});
  final String text;
  final bool on;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final muted = t.colorScheme.onSurfaceVariant;
    return Padding(
      padding: const EdgeInsets.only(top: 6),
      child: Row(children: [
        Icon(on ? Icons.check_circle_rounded : Icons.remove_circle_outline_rounded, size: 18, color: on ? Tone.good.color(t.colorScheme) : muted.withValues(alpha: 0.6)),
        const SizedBox(width: 8),
        Expanded(child: Text(text, style: t.textTheme.bodyMedium?.copyWith(color: on ? null : muted))),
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
        appBar: AreaAppBar(title: Text(context.tr('AI study helper'))),
        body: ListView(padding: kPagePadding, children: [
          const Center(child: SpotIllustration(Area.violet, size: 112)),
          const SizedBox(height: 8),
          Text(context.tr("An optional AI helper for your child's questions. School use stays free."),
              textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodyLarge),
          const SizedBox(height: 16),
          StudentAiPlanCard(studentId: studentId, childName: childName),
          SectionTitle(context.tr('How it helps at home')),
          RowGroup(children: [
            ListRow(area: Area.violet, icon: Icons.fact_check_rounded, title: context.tr("Checks the teacher's answer and explains it step by step")),
            ListRow(area: Area.pine, icon: Icons.translate_rounded, title: context.tr('Explains in Urdu or English, whichever your child likes')),
            ListRow(area: Area.sky, icon: Icons.nights_stay_rounded, title: context.tr('There in the evening, when homework raises a question')),
          ]),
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
          appBar: AreaAppBar(
            title: Text(context.tr('AI models & pricing')),
            bottom: PreferredSize(
              preferredSize: const Size.fromHeight(52),
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 0, 12, 8),
                child: TabBar(tabs: [Tab(height: 40, text: context.tr('Settings')), Tab(height: 40, text: context.tr('Usage by school'))]),
              ),
            ),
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

  Widget _num_(String key, String label, Object? value, {Key? fieldKey, String? help, String? unit}) => Padding(
        padding: const EdgeInsets.only(bottom: 12),
        child: TextField(
          key: fieldKey,
          controller: _c(key, value),
          keyboardType: TextInputType.number,
          textDirection: TextDirection.ltr,
          textAlign: appStart(context),
          decoration: InputDecoration(labelText: context.tr(label), helperText: help == null ? null : context.tr(help), helperMaxLines: 5, suffixText: unit),
        ),
      );

  /// The AI companies as chips; only the ones switched on can be chosen.
  Widget _providerChips(Key key, List<String> ids, String? value, ValueChanged<String> onPicked, String Function(String) name) =>
      Wrap(key: key, spacing: 8, runSpacing: 8, children: [
        for (final id in ids)
          ChoiceChip(
            key: Key('${(key as ValueKey<String>).value}-$id'),
            showCheckmark: false,
            label: Text(name(id)),
            selected: value == id,
            onSelected: (_) => onPicked(id),
          ),
      ]);

  Widget _tick(String title, bool value, ValueChanged<bool> onChanged, {String? subtitle}) => CheckboxListTile(
        contentPadding: EdgeInsets.zero,
        controlAffinity: ListTileControlAffinity.leading,
        dense: true,
        value: value,
        title: Text(title, style: Theme.of(context).textTheme.bodyLarge),
        subtitle: subtitle == null ? null : Text(subtitle),
        onChanged: (v) => onChanged(v ?? false),
      );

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
    // Brand names stay as they are; the two descriptive entries read in the app language.
    String providerName(String id) => switch (id) {
          'MOCK' => context.tr('Mock (no network)'),
          'CUSTOM' => context.tr('Custom OpenAI-compatible endpoint'),
          _ => jStr(providers.where((p) => jStr(p, ['id']) == id).firstOrNull, ['label'], id),
        };
    final live = jStr(s, ['mode']) == 'live';
    return Column(children: [
      Expanded(
        child: ListView(padding: kPagePadding, children: [
          if (jStr(s, ['mode']).isNotEmpty) ...[
            HintStrip(
              context.tr(live ? 'Live: real AI providers are used.' : 'Test mode: AI answers are simulated, nothing is charged.'),
              icon: live ? Icons.bolt_rounded : Icons.science_rounded,
              tone: live ? Tone.good : Tone.info,
            ),
            const SizedBox(height: 12),
          ],
          const FreeBanner(),
          const SizedBox(height: 14),
          SettingsCard(
            title: context.tr('Premium features'),
            about: context.tr('Ticked features need a paid plan. Everything else is free for every school.'),
            icon: Icons.workspace_premium_rounded,
            area: Area.marigold,
            children: [
              for (final f in premiumFeatures)
                _tick(context.tr(featureName(f)), _list(s['premiumFeatures']).contains(f), (v) => _toggle('premiumFeatures', f, v)),
              const Divider(height: 16),
              PlainSwitch(
                title: context.tr('Teacher AI helper is on'),
                subtitle: context.tr('Switch off to stop AI help for teachers in every school at once.'),
                value: jBool(s, ['teacherAiEnabled'], true),
                onChanged: (v) => setState(() => s['teacherAiEnabled'] = v),
              ),
            ],
          ),
          SettingsCard(
            title: context.tr('AI providers'),
            about: context.tr('The companies whose AI answers the questions. Switch on the ones you have a key for.'),
            icon: Icons.hub_rounded,
            area: Area.violet,
            children: [
              for (final id in providerIds)
                SwitchListTile(
                  key: Key('provider-$id'),
                  contentPadding: EdgeInsets.zero,
                  value: enabled[id] != false,
                  title: Text(providerName(id), style: t.textTheme.titleSmall),
                  subtitle: providers.isEmpty
                      ? null
                      : Builder(builder: (context) {
                          final ready = jBool(providers.firstWhere((p) => jStr(p, ['id']) == id), ['configured']);
                          return Align(
                            alignment: AlignmentDirectional.centerStart,
                            child: Padding(
                              padding: const EdgeInsets.only(top: 2),
                              child: StatusChip(context.tr(ready ? 'Ready' : 'No API key on the server'),
                                  tone: ready ? Tone.good : Tone.warn, icon: ready ? Icons.check_rounded : Icons.key_off_rounded),
                            ),
                          );
                        }),
                  onChanged: (v) => setState(() => enabled[id] = v),
                ),
              const SizedBox(height: 6),
            ],
          ),
          SectionTitle(context.tr('AI model for each plan')),
          for (final tier in _paid)
            SettingsCard(
              key: Key('ai-tier-$tier'),
              title: context.tr(tierName(tier)),
              about: context.tr('Which AI answers for schools on this plan, and how much they may use.'),
              icon: Icons.workspace_premium_rounded,
              area: tierArea(tier),
              children: [
                Text(context.tr('Provider'), style: t.textTheme.labelLarge),
                const SizedBox(height: 8),
                _providerChips(Key('ai-tier-$tier-provider'), providerIds, jStr(s, ['tiers.$tier.provider']),
                    (v) => setState(() => asJson(s['tiers'])[tier]['provider'] = v), providerName),
                const SizedBox(height: 14),
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: TextField(
                      controller: _c('$tier.label', jStr(s, ['tiers.$tier.label'])),
                      decoration: InputDecoration(labelText: context.tr('Name shown to schools'))),
                ),
                _num_('$tier.requests', 'Requests a month', jInt(s, ['tiers.$tier.monthlyRequests']), fieldKey: Key('ai-tier-$tier-requests')),
                Padding(
                  padding: const EdgeInsets.only(bottom: 6),
                  child: TextField(
                      controller: _c('$tier.model', jStr(s, ['tiers.$tier.model'])),
                      textDirection: TextDirection.ltr,
                      textAlign: appStart(context),
                      decoration: InputDecoration(
                          labelText: context.tr('Model'), helperText: context.tr("The model's exact name, as the provider writes it."), helperMaxLines: 2)),
                ),
                const SizedBox(height: 6),
                Text(context.tr('This plan includes'), style: t.textTheme.labelLarge),
                for (final f in _institutionFeatures)
                  _tick(context.tr(featureName(f)), _list(jAt(s, 'tiers.$tier.features')).contains(f), (v) => _toggle('tiers.$tier.features', f, v)),
                const SizedBox(height: 6),
              ],
            ),
          SettingsCard(
            title: context.tr('Student AI plan'),
            about: context.tr("A family buys this for one child: AI checks and explains the teacher's answers."),
            icon: Icons.auto_awesome_rounded,
            area: Area.violet,
            children: [
              PlainSwitch(
                title: context.tr('Student AI plan is on sale'),
                value: jBool(s, ['student.enabled'], true),
                onChanged: (v) => setState(() => asJson(s['student'])['enabled'] = v),
              ),
              const SizedBox(height: 8),
              _num_('student.price', 'Price a month (Rs)', jNum(s, ['student.priceMonthly']), fieldKey: const Key('ai-student-price')),
              _num_('student.daily', 'Checks a day on the main model', jInt(s, ['student.dailySoftLimit']),
                  fieldKey: const Key('ai-student-daily'),
                  help:
                      'No monthly count. After this many checks in a day (Pakistan time, resets at midnight) checks continue on the fallback model — the student is never stopped.'),
              _num_('student.cap', 'Safety cap a day (then paused till midnight)', jInt(s, ['student.dailyHardCap']), fieldKey: const Key('ai-student-cap')),
              Text(context.tr('Fallback model after the daily limit'), style: t.textTheme.labelLarge),
              Text(context.tr('Usually the cheapest model you have (for example DeepSeek).'), style: t.textTheme.bodySmall),
              const SizedBox(height: 8),
              _providerChips(const Key('ai-student-fallback-provider'), providerIds, jStr(s, ['student.fallbackProvider']),
                  (v) => setState(() => asJson(s['student'])['fallbackProvider'] = v), providerName),
              const SizedBox(height: 14),
              Padding(
                padding: const EdgeInsets.only(bottom: 12),
                child: TextField(
                    key: const Key('ai-student-fallback-model'),
                    controller: _c('student.fallbackModel', jStr(s, ['student.fallbackModel'])),
                    textDirection: TextDirection.ltr,
                    textAlign: appStart(context),
                    decoration: InputDecoration(labelText: context.tr('Model'))),
              ),
            ],
          ),
        ]),
      ),
      StickyBar(
        child: BusyButton(key: const Key('ai-settings-save'), label: context.tr('Save'), icon: Icons.save_rounded, busy: _saving, onPressed: _save),
      ),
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
            StatGrid([
              StatTile(
                  label: context.tr('AI requests this month'),
                  value: fmtCount(jInt(d, ['totals.requests'])),
                  icon: Icons.auto_awesome_rounded,
                  area: Area.violet),
              StatTile(
                  label: context.tr('Estimated AI cost this month'),
                  value: fmtMoney(jNum(d, ['totals.costPkr'])),
                  icon: Icons.payments_rounded,
                  area: Area.marigold),
            ]),
            const SizedBox(height: 4),
            if (schools.isEmpty)
              FriendlyEmpty(compact: true, area: Area.violet, message: context.tr('No AI use yet this month'))
            else ...[
              SectionTitle(context.tr('Usage by school')),
              for (final s in schools)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: AppCard(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                      Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Expanded(
                          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Text(jStr(s, ['name']), style: t.textTheme.titleSmall),
                            Text(context.dot([ltrIsolate(jStr(s, ['code'])), context.tr(tierName(jStr(s, ['tier'])))]), style: t.textTheme.bodySmall),
                          ]),
                        ),
                        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                          BigNumber(fmtMoney(jNum(s, ['costPkr'])), size: 16),
                          Text(context.tr('Est. cost'), style: t.textTheme.labelSmall),
                        ]),
                      ]),
                      const SizedBox(height: 10),
                      Row(children: [
                        Expanded(child: Text(context.tr('Teacher AI'), style: t.textTheme.bodySmall)),
                        Text(
                            jInt(s, ['teacher.limit']) > 0
                                ? '${fmtCount(jInt(s, ['teacher.requests']))} / ${fmtCount(jInt(s, ['teacher.limit']))}'
                                : fmtCount(jInt(s, ['teacher.requests'])),
                            textDirection: TextDirection.ltr,
                            style: t.textTheme.labelMedium),
                      ]),
                      if (jInt(s, ['teacher.limit']) > 0) ...[
                        const SizedBox(height: 4),
                        PercentBar(percent: jInt(s, ['teacher.requests']) * 100 / jInt(s, ['teacher.limit']), color: context.area(tierArea(jStr(s, ['tier']))).solid),
                      ],
                      const SizedBox(height: 8),
                      Wrap(spacing: 8, runSpacing: 6, children: [
                        FactPill(Icons.school_rounded, '${context.tr('Student checks')}: ${fmtCount(jInt(s, ['student.requests']))}', area: Area.violet),
                        if (jInt(s, ['student.fallbackChecks']) > 0)
                          FactPill(Icons.swap_horiz_rounded, '${context.tr('On the fallback model')}: ${fmtCount(jInt(s, ['student.fallbackChecks']))}', area: Area.slate),
                      ]),
                    ]),
                  ),
                ),
            ],
          ]);
        },
      );
}
