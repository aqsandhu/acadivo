/// AI building blocks: "AI-assisted" badge, problem notices (plan / limit / busy / blocked),
/// the teacher's AI helper, the student's "Check & explain with AI", the student AI plan card
/// and the checkout hand-off.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/widgets.dart';
import 'ai_models.dart';
import 'billing_screens.dart';

/// Small label on answers the teacher wrote with AI help.
class AiAssistedBadge extends StatelessWidget {
  const AiAssistedBadge({super.key});
  @override
  Widget build(BuildContext context) {
    final tone = context.area(Area.violet);
    final c = tone.text;
    return Tooltip(
      message: context.tr('The teacher used AI to help write this answer and checked it.'),
      child: Container(
        key: const Key('ai-assisted-badge'),
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(20)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          Icon(Icons.auto_awesome_rounded, size: 13, color: c),
          const SizedBox(width: 4),
          Text(context.tr('AI-assisted'), style: Theme.of(context).textTheme.labelSmall?.copyWith(color: c, fontWeight: FontWeight.w700)),
        ]),
      ),
    );
  }
}

/// Plain-words explanation of an AI problem, with the right next step.
class AiNotice extends ConsumerWidget {
  const AiNotice({super.key, required this.problem, this.onRetry});
  final AiProblem problem;
  final VoidCallback? onRetry;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    final role = ref.watch(currentUserProvider)?.role;
    final manager = role == UserRole.principal || role == UserRole.admin;
    if (problem.kind == AiProblemKind.notInPlan) {
      final body = manager
          ? context.tr('Choose a plan with AI for your teachers. Everything else in Acadivo stays free.')
          : role == UserRole.student || role == UserRole.parent
              ? context.tr("Your school's plan does not include AI checks yet.")
              : context.tr(
                  'Your school is on the free plan. Ask your principal or administration to choose a plan with AI. Everything else in Acadivo stays free.');
      return Container(
        key: const Key('ai-upsell'),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: t.colorScheme.primaryContainer.withValues(alpha: 0.45),
          borderRadius: BorderRadius.circular(16),
          border: Border.all(color: t.colorScheme.primary.withValues(alpha: 0.25)),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.lock_outline_rounded, color: t.colorScheme.primary),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.tr('AI help needs a paid plan'), style: t.textTheme.titleSmall),
              const SizedBox(height: 4),
              Text(body, style: t.textTheme.bodyMedium),
              if (manager) ...[
                const SizedBox(height: 10),
                FilledButton.icon(
                  onPressed: () => push(context, const PlanBillingScreen()),
                  icon: const Icon(Icons.auto_awesome_rounded, size: 18),
                  label: Text(context.tr('See plans')),
                ),
              ],
            ]),
          ),
        ]),
      );
    }
    final (IconData icon, Color color, String text) = switch (problem.kind) {
      AiProblemKind.dailyCap => (
          Icons.schedule_rounded,
          AppTheme.warning,
          context.tr("You have used today's AI checks. You can check again after midnight.")
        ),
      AiProblemKind.quota => (
          Icons.schedule_rounded,
          AppTheme.warning,
          problem.resetsAt != null
              ? context.tr(
                  "This month's AI limit is used up. It resets on {date}.", {'date': fmtDate(problem.resetsAt!.toLocal(), context.lang)})
              : context.tr("This month's AI limit is used up. It resets at the start of next month.")
        ),
      AiProblemKind.tooFast => (
          Icons.schedule_rounded,
          AppTheme.warning,
          context.tr('Too many AI requests at once. Please wait a minute and try again.')
        ),
      AiProblemKind.unavailable => (
          Icons.cloud_off_rounded,
          AppTheme.info,
          context.tr('AI is busy right now. Please try again in a minute.')
        ),
      AiProblemKind.blocked => (
          Icons.shield_outlined,
          AppTheme.danger,
          context.tr('AI could not help with this text. Please rephrase it, or write the answer yourself.')
        ),
      _ => (
          Icons.error_outline_rounded,
          AppTheme.danger,
          problem.message.isNotEmpty ? context.tr(problem.message) : context.tr('Something went wrong.')
        ),
    };
    final retry = onRetry != null &&
        (problem.kind == AiProblemKind.unavailable || problem.kind == AiProblemKind.tooFast || problem.kind == AiProblemKind.other);
    return Container(
      key: Key('ai-problem-${problem.kind.name}'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: color.withValues(alpha: 0.3)),
      ),
      child: Row(children: [
        Icon(icon, color: color),
        const SizedBox(width: 10),
        Expanded(child: Text(text, style: t.textTheme.bodyMedium)),
        if (retry) TextButton(onPressed: onRetry, child: Text(context.tr('Try again'))),
      ]),
    );
  }
}

/// Teacher: write the whole answer with AI, or improve own words. The AI text goes into
/// [controller] (the answer box) — nothing is sent until the teacher presses Send.
class TeacherAiPanel extends ConsumerStatefulWidget {
  const TeacherAiPanel({super.key, required this.questionId, required this.controller, required this.onAiUsed});
  final String questionId;
  final TextEditingController controller;
  final ValueChanged<bool> onAiUsed;

  @override
  ConsumerState<TeacherAiPanel> createState() => _TeacherAiPanelState();
}

class _TeacherAiPanelState extends ConsumerState<TeacherAiPanel> {
  static const minRefineChars = 3;
  String? _busy; // 'generate' | 'refine'
  String? _last;
  AiProblem? _problem;
  String? _before;
  String _usage = '';

  @override
  void initState() {
    super.initState();
    widget.controller.addListener(_changed);
  }

  @override
  void dispose() {
    widget.controller.removeListener(_changed);
    super.dispose();
  }

  void _changed() {
    if (mounted) setState(() {});
  }

  Future<void> _run(String mode) async {
    final text = widget.controller.text;
    if (mode == 'generate' && text.trim().isNotEmpty) {
      final ok = await confirm(context, context.tr('Replace what you wrote with an AI answer?'),
          message: context.tr('You can undo this afterwards.'), yes: context.tr('Replace'));
      if (!ok) return;
    }
    setState(() {
      _busy = mode;
      _last = mode;
      _problem = null;
    });
    try {
      final r = await ref.read(actionsProvider).aiDraft(widget.questionId, mode: mode, draft: text);
      final out = jStr(r, ['text']).trim();
      if (out.isEmpty) throw ApiException('AI is busy right now. Please try again in a minute.', code: 'AI_PROVIDER_UNAVAILABLE');
      if (!mounted) return;
      final used = jInt(r, ['usage.requestsUsed']);
      final limit = jInt(r, ['usage.limit']);
      setState(() {
        _before = text;
        _usage = limit > 0 ? context.tr('{used} of {limit} AI requests used this month', {'used': used, 'limit': limit}) : '';
      });
      widget.controller.text = out;
      widget.onAiUsed(true);
    } catch (e) {
      if (mounted) setState(() => _problem = AiProblem.from(e));
    } finally {
      if (mounted) setState(() => _busy = null);
    }
  }

  void _undo() {
    final b = _before;
    if (b == null) return;
    widget.controller.text = b;
    setState(() => _before = null);
    widget.onAiUsed(false);
  }

  @override
  Widget build(BuildContext context) {
    final ent = ref.watch(entitlementsProvider).valueOrNull;
    if (ent != null && !ent.has('AI_TEACHER')) return const AiNotice(problem: AiProblem(AiProblemKind.notInPlan));
    final t = Theme.of(context);
    final canRefine = widget.controller.text.trim().length >= minRefineChars;
    final busy = _busy != null;
    final tone = context.area(Area.violet);
    return Container(
      key: const Key('teacher-ai-panel'),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: tone.solid.withValues(alpha: 0.28)),
        color: tone.soft.withValues(alpha: 0.07),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(children: [
          AreaIcon(Area.violet, Icons.auto_awesome_rounded, size: 32),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.tr('Get help from AI'), style: t.textTheme.titleSmall?.copyWith(color: tone.text)),
              Text(context.tr('AI writes into the answer box. Nothing is sent until you press Send.'), style: t.textTheme.bodySmall),
            ]),
          ),
        ]),
        const SizedBox(height: 10),
        FilledButton.tonalIcon(
          key: const Key('ai-generate'),
          style: FilledButton.styleFrom(backgroundColor: tone.soft, foregroundColor: tone.text, minimumSize: const Size.fromHeight(48)),
          onPressed: busy ? null : () => _run('generate'),
          icon: _busy == 'generate'
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.auto_awesome_rounded),
          label: Text(context.tr('Write full answer with AI')),
        ),
        const SizedBox(height: 8),
        OutlinedButton.icon(
          key: const Key('ai-refine'),
          style: OutlinedButton.styleFrom(foregroundColor: tone.text, minimumSize: const Size.fromHeight(48)),
          onPressed: busy || !canRefine ? null : () => _run('refine'),
          icon: _busy == 'refine'
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.auto_fix_high_rounded),
          label: Text(context.tr('Improve my answer with AI')),
        ),
        if (!canRefine && !busy) ...[
          const SizedBox(height: 6),
          Text(context.tr('Write a few lines first — then AI can improve them.'), style: t.textTheme.bodySmall),
        ],
        if (busy) ...[
          const SizedBox(height: 8),
          Text(
            context.tr(_busy == 'generate' ? 'AI is writing an answer…' : 'AI is improving your answer…'),
            style: t.textTheme.bodyMedium?.copyWith(color: tone.text),
          ),
        ],
        if (_problem != null) ...[
          const SizedBox(height: 8),
          AiNotice(problem: _problem!, onRetry: _last == null ? null : () => _run(_last!)),
        ],
        if (_before != null && !busy) ...[
          const SizedBox(height: 8),
          Text(context.tr("AI's text is in the answer box. Read it and change anything before you send."), key: const Key('ai-inserted')),
          Row(children: [
            Expanded(child: Text(_usage, style: t.textTheme.bodySmall)),
            TextButton.icon(
              key: const Key('ai-undo'),
              onPressed: _undo,
              icon: const Icon(Icons.undo_rounded, size: 18),
              label: Text(context.tr('Undo AI text')),
            ),
          ]),
        ],
        const SizedBox(height: 6),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.info_outline_rounded, size: 15, color: t.colorScheme.onSurfaceVariant),
          const SizedBox(width: 6),
          Expanded(child: Text(context.tr('AI can make mistakes — please check before sending.'), style: t.textTheme.bodySmall)),
        ]),
      ]),
    );
  }
}

/// Verdict chip: Correct / Partly correct / Teacher will review (never "wrong").
class VerdictChip extends StatelessWidget {
  const VerdictChip(this.verdict, {super.key});
  final String verdict;
  @override
  Widget build(BuildContext context) {
    final (String label, Tone tone, IconData icon) = switch (verdict) {
      'CORRECT' => (trKey('Correct'), Tone.good, Icons.check_circle_rounded),
      'PARTIALLY_CORRECT' => (trKey('Partly correct'), Tone.warn, Icons.timelapse_rounded),
      _ => (trKey('Teacher will review'), Tone.info, Icons.person_search_rounded),
    };
    final c = tone.color(Theme.of(context).colorScheme);
    return Container(
      key: Key('verdict-$verdict'),
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
      decoration: BoxDecoration(color: c.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(20)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 15, color: c),
        const SizedBox(width: 4),
        Text(context.tr(label), style: Theme.of(context).textTheme.labelMedium?.copyWith(color: c, fontWeight: FontWeight.w700)),
      ]),
    );
  }
}

class VerifyCard extends StatelessWidget {
  const VerifyCard({super.key, required this.result, this.showRemaining = true});
  final VerifyResult result;
  final bool showRemaining;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final r = result;
    return AppCard(
      key: const Key('ai-verify-card'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
          Icon(Icons.auto_awesome_rounded, size: 18, color: context.area(Area.violet).solid),
          Text(context.tr('AI check'), style: t.textTheme.titleSmall),
          VerdictChip(r.verdict),
        ]),
        if (showRemaining && r.today.dailyLimit > 0) ...[
          const SizedBox(height: 4),
          if (r.today.onFallbackModel)
            Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Container(
                key: const Key('ai-fallback-badge'),
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(color: t.colorScheme.surfaceContainerHighest, borderRadius: BorderRadius.circular(20)),
                child: Text(context.tr('Simpler AI model'), style: t.textTheme.labelSmall),
              ),
            ),
          Text(
            key: const Key('ai-daily-usage'),
            r.today.usedToday > r.today.dailyLimit
                ? context.tr("{used} checks today — today's {limit} are used, so answers now come from a simpler AI model until midnight",
                    {'used': r.today.usedToday, 'limit': r.today.dailyLimit})
                : context.tr('{used} of {limit} today — after that answers continue with a simpler AI model',
                    {'used': r.today.usedToday, 'limit': r.today.dailyLimit}),
            style: t.textTheme.bodySmall,
          ),
        ],
        if (r.verdict == 'NEEDS_REVIEW') ...[
          const SizedBox(height: 8),
          Text(context.tr('We have asked your teacher to have another look. Meanwhile, here is an explanation.'),
              style: t.textTheme.bodyMedium?.copyWith(color: AppTheme.info)),
        ],
        if (r.explanation.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(context.tr('Explanation'), style: t.textTheme.labelLarge),
          const SizedBox(height: 2),
          Text(r.explanation, textDirection: textDirectionOf(r.explanation), textAlign: appStart(context)),
        ],
        if (r.keyPoints.isNotEmpty) ...[
          const SizedBox(height: 10),
          Text(context.tr('Key points'), style: t.textTheme.labelLarge),
          for (final k in r.keyPoints)
            Padding(
              padding: const EdgeInsets.only(top: 4),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                const Icon(Icons.check_rounded, size: 18, color: AppTheme.success),
                const SizedBox(width: 6),
                Expanded(child: Text(k, textDirection: textDirectionOf(k), textAlign: appStart(context))),
              ]),
            ),
        ],
        const Divider(height: 22),
        Text(r.disclaimer.isNotEmpty ? r.disclaimer : context.tr("AI can make mistakes. Your teacher's answer is your main guide."),
            style: t.textTheme.bodySmall),
      ]),
    );
  }
}

/// Student, on an answered question of their own: "Check & explain with AI".
/// Hidden when the school's plan has no student AI.
class StudentAiCheck extends ConsumerStatefulWidget {
  const StudentAiCheck({super.key, required this.questionId});
  final String questionId;
  @override
  ConsumerState<StudentAiCheck> createState() => _StudentAiCheckState();
}

class _StudentAiCheckState extends ConsumerState<StudentAiCheck> {
  bool _busy = false;
  VerifyResult? _result;
  AiProblem? _problem;

  Future<void> _check(Entitlements? ent) async {
    setState(() => _problem = null);
    if (ent?.studentAiActive == false) {
      setState(() => _problem = const AiProblem(AiProblemKind.studentNotSubscribed));
      return;
    }
    setState(() => _busy = true);
    try {
      final r = VerifyResult.fromJson(await ref.read(actionsProvider).aiVerify(widget.questionId));
      if (!mounted) return;
      setState(() => _result = r);
      ref.invalidate(entitlementsProvider);
    } catch (e) {
      if (mounted) setState(() => _problem = AiProblem.from(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final ent = ref.watch(entitlementsProvider).valueOrNull;
    if (ent != null && !ent.has('AI_STUDENT_VERIFY')) return const SizedBox.shrink();
    final p = _problem;
    return Column(key: const Key('student-ai-check'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Align(
        alignment: AlignmentDirectional.centerStart,
        child: FilledButton.tonalIcon(
          key: const Key('ai-check'),
          style: FilledButton.styleFrom(
              backgroundColor: context.area(Area.violet).soft,
              foregroundColor: context.area(Area.violet).text,
              minimumSize: const Size(0, 44),
              padding: const EdgeInsets.symmetric(horizontal: 14)),
          onPressed: _busy ? null : () => _check(ent),
          icon: _busy
              ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.auto_awesome_rounded),
          label: Text(context.tr(_result == null ? 'Check & explain with AI' : 'Check again')),
        ),
      ),
      if (_busy) ...[
        const SizedBox(height: 6),
        Text(context.tr('AI is reading the answer…'), style: TextStyle(color: context.area(Area.violet).text)),
      ],
      if (p != null) ...[
        const SizedBox(height: 8),
        p.kind == AiProblemKind.studentNotSubscribed ? const StudentAiPlanCard() : AiNotice(problem: p, onRetry: () => _check(ent)),
      ],
      if (_result != null) ...[const SizedBox(height: 8), VerifyCard(result: _result!)],
    ]);
  }
}

/// The optional student AI plan: price and what you get, or "Active · N checks left".
/// A parent passes [studentId] + [childName] to buy it for a child.
class StudentAiPlanCard extends ConsumerStatefulWidget {
  const StudentAiPlanCard({super.key, this.studentId, this.childName});
  final String? studentId;
  final String? childName;
  @override
  ConsumerState<StudentAiPlanCard> createState() => _StudentAiPlanCardState();
}

class _StudentAiPlanCardState extends ConsumerState<StudentAiPlanCard> {
  Json? _status;
  Object? _error;
  bool _busy = false;

  /// 400 STUDENT_NOT_ACTIVE: the student has left / graduated — nothing to buy; the reason is shown instead.
  String? _notCurrent;

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _load() async {
    try {
      final c = await ref
          .read(repoProvider)
          .fetch(ApiConstants.studentAi, query: {if (widget.studentId != null) 'studentId': widget.studentId}, cache: false);
      if (!mounted) return;
      setState(() {
        _status = asJson(c.data);
        _error = null;
      });
    } catch (e) {
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _buy() async {
    setState(() => _busy = true);
    try {
      final actions = ref.read(actionsProvider);
      final c = await actions.startStudentAiCheckout(studentId: widget.studentId);
      if (!mounted) return;
      final done = await runCheckout(context, ref, c,
          studentPlan: true, restart: () => actions.startStudentAiCheckout(studentId: widget.studentId));
      if (done) {
        ref.invalidate(entitlementsProvider);
        await _load();
      }
    } on ApiException catch (e) {
      if (!mounted) return;
      if (e.code == 'STUDENT_NOT_ACTIVE') {
        setState(() => _notCurrent = errorText(context, e));
      } else {
        showToast(context, errorText(context, e), error: true);
      }
    } catch (e) {
      if (mounted) showToast(context, errorText(context, e), error: true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = _status;
    if (s == null) {
      if (_error != null) {
        final p = AiProblem.from(_error!);
        return p.kind == AiProblemKind.notInPlan ? AiNotice(problem: p) : ErrorState(error: _error!, onRetry: _load);
      }
      return const SizedBox(height: 120, child: Center(child: CircularProgressIndicator()));
    }
    if (jBool(s, ['active'])) {
      return Container(
        key: const Key('student-ai-active'),
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(
          color: context.area(Area.violet).soft,
          borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        ),
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const AreaIcon(Area.violet, Icons.auto_awesome_rounded, size: 44),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Wrap(spacing: 8, runSpacing: 4, crossAxisAlignment: WrapCrossAlignment.center, children: [
                Text(context.tr('AI study helper'), style: t.textTheme.titleSmall),
                const StatusChip('Active', tone: Tone.good, icon: Icons.check_circle_rounded),
              ]),
              const SizedBox(height: 2),
              Builder(builder: (context) {
                final d = StudentAiDaily.fromJson(s);
                final date = fmtDate(jDate(s, ['renewsAt'])?.toLocal(), context.lang);
                return Text(
                  key: const Key('student-ai-today'),
                  d.onFallbackModel
                      ? context.tr('{used} checks today — answers now come from a simpler AI model until midnight · renews {date}',
                          {'used': d.usedToday, 'date': date})
                      : context.tr('{used} of {limit} today — after that answers continue with a simpler AI model · renews {date}',
                          {'used': d.usedToday, 'limit': d.dailyLimit, 'date': date}),
                  style: t.textTheme.bodySmall,
                );
              }),
            ]),
          ),
        ]),
      );
    }
    if (jAt(s, 'enabled') == false) return const SizedBox.shrink();
    final price = jNum(s, ['priceMonthly']) ?? 0;
    final daily = jInt(s, ['dailyLimit']);
    final name = widget.childName;
    return Container(
      key: const Key('student-ai-plan'),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: context.area(Area.violet).solid.withValues(alpha: 0.3)),
        gradient: LinearGradient(
          colors: [context.area(Area.violet).soft, AppTheme.cardColor(t.colorScheme)],
          begin: AlignmentDirectional.topStart,
          end: AlignmentDirectional.bottomEnd,
        ),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          AreaIcon(Area.violet, name == null ? Icons.auto_awesome_rounded : Icons.school_rounded, size: 44),
          const SizedBox(width: 12),
          Expanded(child: Text(context.tr('AI study helper'), style: t.textTheme.titleLarge)),
        ]),
        const SizedBox(height: 10),
        Text(name == null
            ? context.tr("AI checks your teacher's answer and explains it step by step, in English or Urdu.")
            : context.tr("AI checks the teacher's answers to {name}'s questions and explains them step by step, in English or Urdu.",
                {'name': name})),
        const SizedBox(height: 10),
        for (final line in [
          if (daily > 0) context.tr('{n} AI checks a day — after that answers continue with a simpler AI model', {'n': daily}),
          context.tr('Simple explanations and key points'),
          context.tr('Your teacher always stays in charge'),
        ])
          Padding(
            padding: const EdgeInsets.only(bottom: 4),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Padding(
                padding: const EdgeInsets.only(top: 2),
                child: Icon(Icons.check_circle_rounded, size: 18, color: Tone.good.color(t.colorScheme)),
              ),
              const SizedBox(width: 8),
              Expanded(child: Text(line)),
            ]),
          ),
        const SizedBox(height: 8),
        if (price > 0)
          Text(context.tr('{price} / month', {'price': fmtMoney(price)}),
              key: const Key('student-ai-price'),
              style: t.textTheme.headlineSmall?.copyWith(fontFamily: context.isUrdu ? null : AppTheme.headingFont, color: context.area(Area.violet).text)),
        const SizedBox(height: 10),
        if (_notCurrent != null)
          Text(_notCurrent!, key: const Key('student-ai-not-current'), style: TextStyle(color: t.colorScheme.error))
        else
        SizedBox(
          width: double.infinity,
          child: BusyButton(
            key: const Key('student-ai-subscribe'),
            label: name == null ? context.tr('Subscribe') : context.tr('Get it for {name}', {'name': name}),
            icon: Icons.auto_awesome_rounded,
            busy: _busy,
            onPressed: _buy,
          ),
        ),
      ]),
    );
  }
}

/// Opens the payment for a `{paymentId, checkoutUrl}` checkout. With the built-in test gateway the
/// payment is confirmed in the app; a real gateway opens in the browser and the user comes back.
/// Returns true when the payment went through (or the user says it did).
///
/// [restart] starts a fresh checkout: used when the API answers 409 PAYMENT_EXPIRED (a checkout
/// older than 30 minutes cannot be confirmed any more).
Future<bool> runCheckout(BuildContext context, WidgetRef ref, Json checkout,
    {bool studentPlan = false, Future<Json> Function()? restart}) async {
  final paymentId = jStr(checkout, ['paymentId']);
  final url = jStr(checkout, ['checkoutUrl']);
  final uri = Uri.tryParse(url);
  if (paymentId.isEmpty || uri == null || !(uri.scheme == 'https' || uri.scheme == 'http')) {
    showToast(context, context.tr('Could not open the payment page. Please try again.'), error: true);
    return false;
  }
  final okText = context.tr(studentPlan ? 'Payment received — the AI study helper is active.' : 'Payment received — your plan is active.');
  if (url.contains('/payments/mock/')) {
    final success = await showModalBottomSheet<bool>(
      context: context,
      builder: (c) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            const Icon(Icons.science_outlined, size: 40, color: AppTheme.info),
            const SizedBox(height: 8),
            Text(c.tr('Test payment'), textAlign: TextAlign.center, style: Theme.of(c).textTheme.titleLarge),
            const SizedBox(height: 6),
            Text(c.tr('This is the test payment page. No real money moves.'), textAlign: TextAlign.center),
            const SizedBox(height: 16),
            FilledButton(key: const Key('mock-pay'), onPressed: () => Navigator.pop(c, true), child: Text(c.tr('Pay now (test)'))),
            const SizedBox(height: 8),
            OutlinedButton(
                key: const Key('mock-fail'), onPressed: () => Navigator.pop(c, false), child: Text(c.tr('Make the payment fail (test)'))),
          ]),
        ),
      ),
    );
    if (success == null || !context.mounted) return false;
    try {
      await ref.read(actionsProvider).confirmBillingPayment(paymentId, success: success);
    } on ApiException catch (e) {
      if (!context.mounted) return false;
      if (isExpiredCheckout(e) && restart != null) {
        final again = await confirm(context, errorText(context, e), yes: context.tr('Start the payment again'));
        if (!again || !context.mounted) return false;
        try {
          final fresh = await restart();
          if (!context.mounted) return false;
          return runCheckout(context, ref, fresh, studentPlan: studentPlan, restart: restart);
        } catch (e2) {
          if (context.mounted) showToast(context, errorText(context, e2), error: true);
          return false;
        }
      }
      showToast(context, errorText(context, e), error: true);
      return false;
    } catch (e) {
      if (context.mounted) showToast(context, errorText(context, e), error: true);
      return false;
    }
    if (context.mounted) {
      showToast(context, success ? okText : context.tr('The payment did not go through. Nothing was charged.'), error: !success);
    }
    return success;
  }
  final opened = await launchUrl(uri, mode: LaunchMode.externalApplication);
  if (!context.mounted) return false;
  if (!opened) {
    showToast(context, context.tr('Could not open the payment page. Please try again.'), error: true);
    return false;
  }
  return confirm(context, context.tr('Finish paying in your browser, then come back.'), yes: context.tr('I have paid'));
}

/// 409 PAYMENT_EXPIRED / PAYMENT_NOT_PENDING: this checkout is finished; only a new one can pay.
bool isExpiredCheckout(Object e) => e is ApiException && (e.code == 'PAYMENT_EXPIRED' || e.code == 'PAYMENT_NOT_PENDING');
