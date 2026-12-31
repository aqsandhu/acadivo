/// The platform cashier's desk (role SUPER_CASHIER; a super admin with SUBSCRIPTIONS_MANAGE
/// may use the same pages): ONLY the money for plans bought from Acadivo.
///
/// * [PlanReceiveScreen] — a school's plan or a student's AI plan; the amount is worked out
///   from the plan, never typed.
/// * [PlanPaymentsScreen] — every plan payment with its receipt, and the take-back requests.
/// * [SchoolPlansScreen] — schools and their plans: all, ending soon, ended, paid, free.
///
/// Never a school's own student fees or drawers.
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/attachments.dart';
import '../common/report_charts.dart' show moneyInText;
import '../common/resource.dart';
import '../common/widgets.dart';
import 'cash_common.dart';
import 'cash_desk.dart' show CashSearchField, ReversalsView;

/// The plans Acadivo sells and the price of the student AI plan.
final planCatalogProvider = FutureProvider.autoDispose<Json>((ref) async => (await ref.watch(repoProvider).fetch(ApiConstants.cashPlanCatalog)).map);

// ── Receive a payment ─────────────────────────────────────────────────────

/// First question: who is paying, a school or a student?
class PlanReceiveScreen extends StatelessWidget {
  const PlanReceiveScreen({super.key});
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Receive payment'))),
      body: ListView(padding: kPagePadding, children: [
        Text(context.tr('Who is paying?'), style: t.textTheme.titleLarge),
        const SizedBox(height: 12),
        _WhoCard(
          key: const Key('plan-who-school'),
          icon: Icons.school_rounded,
          area: Area.marigold,
          title: context.tr('A school'),
          text: context.tr('For its Acadivo plan: Basic, Standard or Premium.'),
          onTap: () => push(context, const SchoolPickScreen()),
        ),
        const SizedBox(height: 12),
        _WhoCard(
          key: const Key('plan-who-student'),
          icon: Icons.auto_awesome_rounded,
          area: Area.violet,
          title: context.tr('A student'),
          text: context.tr('For the Student AI plan of one student.'),
          onTap: () => push(context, const StudentPlanPayScreen()),
        ),
        const SizedBox(height: 20),
        Text(context.tr('Only money for plans bought from Acadivo is recorded here. A school\'s own student fees are kept by that school\'s cashier.'), style: t.textTheme.bodySmall),
      ]),
    );
  }
}

class _WhoCard extends StatelessWidget {
  const _WhoCard({super.key, required this.icon, required this.area, required this.title, required this.text, required this.onTap});
  final IconData icon;
  final Area area;
  final String title;
  final String text;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(16),
      child: Row(children: [
        AreaIcon(area, icon, size: 52),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(title, style: t.textTheme.titleMedium),
            Text(text, style: t.textTheme.bodySmall),
          ]),
        ),
        const Chevron(),
      ]),
    );
  }
}

/// Which school is paying: search by name, code or city.
class SchoolPickScreen extends StatefulWidget {
  const SchoolPickScreen({super.key});
  @override
  State<SchoolPickScreen> createState() => _SchoolPickScreenState();
}

class _SchoolPickScreenState extends State<SchoolPickScreen> {
  String _q = '';
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Which school?'))),
        body: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
            child: CashSearchField(hint: context.tr('School name, code or city'), autofocus: true, onChanged: (v) => setState(() => _q = v)),
          ),
          Expanded(
            child: PagedList(
              path: ApiConstants.cashPlanSchools,
              refreshOn: AppActions.moneyMoved,
              query: {'q': _q, 'filter': 'all'},
              hints: const ['schools', 'items'],
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
              emptyBuilder: (context) => FriendlyEmpty(area: Area.marigold, title: context.tr('No school found'), message: context.tr('Check the spelling, or try the school code.')),
              itemBuilder: (context, s, reload) => SchoolPlanRow(
                school: s,
                onTap: () async {
                  final again = await push<bool>(context, SchoolPlanPayScreen(school: s));
                  if (!context.mounted) return;
                  if (again == false) {
                    Navigator.of(context).pop();
                  } else if (again == true) {
                    reload();
                  }
                },
              ),
            ),
          ),
        ]),
      );
}

/// A school and where its plan stands.
class SchoolPlanRow extends StatelessWidget {
  const SchoolPlanRow({super.key, required this.school, this.onTap, this.action});
  final Json school;
  final VoidCallback? onTap;
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final s = school;
    final t = Theme.of(context);
    final tier = jStr(s, ['plan.tier'], 'FREE');
    final free = tier == 'FREE';
    final (words, args, tone) = planEndWords(s['daysLeft'] == null ? null : jInt(s, ['daysLeft']));
    final last = jNum(s, ['lastPayment.amount']);
    return AppCard(
      key: Key('school-${jStr(s, ['schoolId', 'id'])}'),
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          const AreaIcon.soft(Area.pine, Icons.school_rounded),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(s, ['name']), maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
              Text([ltrIsolate(jStr(s, ['code'])), jStr(s, ['city'])].where((e) => e.isNotEmpty).dots(context.isUrdu), style: t.textTheme.bodySmall),
            ]),
          ),
          if (onTap != null) const Chevron(),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 6, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
          StatusChip(planName(context, jStr(s, ['plan.name'], tier)), tone: free ? Tone.neutral : Tone.info),
          if (!free) StatusChip(context.tr(words, args), tone: tone),
          if (last != null)
            Text(context.tr('Last paid {amount}, {when}', {'amount': moneyInText(last), 'when': context.dayWords(jDate(s, ['lastPayment.paidAt']))}), style: t.textTheme.labelSmall),
        ]),
        if (action != null) ...[const SizedBox(height: 10), action!],
      ]),
    );
  }
}

/// A school's plan payment: plan, monthly or yearly, how many; the amount is the plan's
/// price × that number. Pops `true` (take another payment) or `false` (done) after saving.
class SchoolPlanPayScreen extends ConsumerStatefulWidget {
  const SchoolPlanPayScreen({super.key, required this.school});
  final Json school;
  @override
  ConsumerState<SchoolPlanPayScreen> createState() => _SchoolPlanPayScreenState();
}

class _SchoolPlanPayScreenState extends ConsumerState<SchoolPlanPayScreen> {
  String? _planId;
  bool _yearly = false;
  int _periods = 1;
  final _pay = _PaymentPart();
  bool _busy = false;
  final _guard = WriteGuard();
  Json? _saved;

  @override
  void dispose() {
    _pay.dispose();
    super.dispose();
  }

  Future<void> _save(Json plan, num amount) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    final problem = counterPaymentProblem(method: _pay.method, reference: _pay.reference.text, drawerOpen: true);
    if (problem != null) return showToast(context, context.tr(problem), error: true);
    final school = jStr(widget.school, ['name']);
    final yes = await confirm(
      context,
      context.tr('Take {amount} from {name}?', {'amount': moneyInText(amount), 'name': school}),
      message: context.dot([context.tr(payMethodLabel(_pay.method)), planName(context, jStr(plan, ['name'])), _periodWords(context, _yearly, _periods)]),
      yes: context.tr('Yes, received'),
      sticky: true,
    );
    if (!yes || !mounted) return;
    setState(() => _busy = true);
    final schoolId = jStr(widget.school, ['schoolId', 'id']);
    final saved = await safeWrite(
      context,
      _guard,
      write: () => ref.read(actionsProvider).receiveSchoolPlanPayment(
            schoolId: schoolId,
            planId: jId(plan),
            billingCycle: _yearly ? 'YEARLY' : 'MONTHLY',
            periods: _periods,
            method: _pay.method,
            amount: amount,
            reference: _pay.reference.text,
            note: _pay.note.text,
          ),
      // After a broken connection: a payment of this school, by me, of this amount, newer than
      // the last one this page knew of, is this payment.
      findSaved: () async {
        final rows = (await ref.read(apiProvider).get(ApiConstants.cashPlanPayments, query: {'schoolId': schoolId, 'kind': 'INSTITUTION', 'limit': 5})).list();
        final known = jDate(widget.school, ['lastPayment.paidAt']);
        final me = ref.read(currentUserProvider)?.id;
        final mine = rows.where((p) =>
            jStr(p, ['recordedBy.id']) == me && jNum(p, ['amount']) == amount && jStr(p, ['method']) == _pay.method && jStr(p, ['status']) == 'COMPLETED' && (known == null || (jDate(p, ['paidAt'])?.isAfter(known) ?? false)));
        if (mine.isEmpty) return null;
        return {
          'payment': mine.first,
          'subscription': {'planName': jStr(mine.first, ['planName'])},
        };
      },
    );
    final ok = saved != null;
    if (!mounted) return;
    ref.invalidate(cashDrawerProvider);
    setState(() {
      _busy = false;
      if (ok) _saved = saved;
    });
    if (ok) Haptics.saved();
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved;
    final school = widget.school;
    if (saved != null) {
      final until = jDate(saved, ['subscription.endDate']);
      return PlanPaidPage(
        payment: asJson(saved['payment']),
        payer: jStr(school, ['name']),
        lines: [
          (context.tr('Plan'), planName(context, jStr(saved, ['subscription.planName', 'payment.planName']))),
          if (until != null) (context.tr('Runs until'), context.fullDateWords(until)),
        ],
        note: jBool(saved, ['extended']) ? context.tr('The running plan was extended from its end date.') : null,
      );
    }
    final t = Theme.of(context);
    final catalog = ref.watch(planCatalogProvider);
    final drawer = ref.watch(cashDrawerProvider);
    final drawerOpen = !drawer.hasValue || drawerIsOpen(drawer.value!);
    final plans = jList(catalog.valueOrNull?['plans']);
    // The plan the school already has is the likely one; otherwise the first on the list.
    final current = jStr(school, ['plan.id']);
    final planId = _planId ?? (plans.any((p) => jId(p) == current) ? current : (plans.isEmpty ? null : jId(plans.first)));
    final plan = plans.where((p) => jId(p) == planId).firstOrNull;
    final amount = plan == null ? 0 : planAmount(plan, yearly: _yearly, periods: _periods);
    final maxPeriods = _yearly ? 3 : 12;
    final why = plan == null
        ? context.tr('Choose the plan first.')
        : amount <= 0
            ? context.tr('This plan has no price for this period. Choose another.')
            : (_pay.method == 'CASH' && !drawerOpen ? context.tr('The cash drawer is closed. Open the drawer to take cash.') : null);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('School plan payment'))),
      bottomNavigationBar: CashActionBar(
        buttonKey: const Key('plan-save'),
        label: amount > 0 ? context.tr('Take {amount}', {'amount': moneyInText(amount)}) : context.tr('Take payment'),
        icon: Icons.check_rounded,
        busy: _busy,
        why: why,
        onPressed: plan == null ? null : () => _save(plan, amount),
      ),
      body: ListView(padding: kPagePadding, children: [
        SchoolPlanRow(school: school),
        SectionTitle(context.tr('Which plan?')),
        if (catalog.isLoading)
          const LinearProgressIndicator(minHeight: 3)
        else if (plans.isEmpty)
          Text(context.tr('No paid plan is on sale. A super admin adds plans under Platform plans.'), style: t.textTheme.bodyMedium)
        else
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final p in plans)
              ChoiceChip(
                key: Key('plan-${jId(p)}'),
                label: Text(planName(context, jStr(p, ['name']))),
                selected: jId(p) == planId,
                onSelected: (_) => setState(() => _planId = jId(p)),
              ),
          ]),
        SectionTitle(context.tr('For how long?')),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (yearly, label) in [(false, 'Monthly'), (true, 'Yearly')])
            ChoiceChip(
              key: Key('plan-cycle-${yearly ? 'yearly' : 'monthly'}'),
              label: Text(context.tr(label)),
              selected: _yearly == yearly,
              onSelected: (_) => setState(() {
                _yearly = yearly;
                if (_periods > (yearly ? 3 : 12)) _periods = yearly ? 3 : 12;
              }),
            ),
        ]),
        const SizedBox(height: 10),
        AppCard(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 6, 6),
          child: Row(children: [
            Expanded(child: Text(_periodWords(context, _yearly, _periods), key: const Key('plan-periods'), style: t.textTheme.titleSmall)),
            IconButton(key: const Key('plan-periods-minus'), tooltip: context.tr('One less'), onPressed: _periods > 1 ? () => setState(() => _periods--) : null, icon: const Icon(Icons.remove_circle_outline_rounded)),
            IconButton(
              key: const Key('plan-periods-plus'),
              tooltip: context.tr('One more'),
              onPressed: _periods < maxPeriods ? () => setState(() => _periods++) : null,
              icon: Icon(Icons.add_circle_rounded, color: _periods < maxPeriods ? context.area(Area.marigold).solid : null),
            ),
          ]),
        ),
        const SizedBox(height: 12),
        if (plan != null) _AmountDue(amount: amount, each: jNum(plan, [_yearly ? 'priceYearly' : 'priceMonthly']) ?? 0, times: _periods),
        ..._pay.build(context, drawerOpen: drawerOpen, onChanged: () => setState(() {})),
        if (_guard.unsure) const Padding(padding: EdgeInsets.only(top: 12), child: UnsureNotice()),
      ]),
    );
  }
}

String _periodWords(BuildContext context, bool yearly, int n) => yearly
    ? (n == 1 ? context.tr('1 year') : context.tr('{n} years', {'n': n}))
    : (n == 1 ? context.tr('1 month') : context.tr('{n} months', {'n': n}));

/// "Rs 6,999 × 3 = Rs 20,997": the amount the cashier must receive, never typed.
class _AmountDue extends StatelessWidget {
  const _AmountDue({required this.amount, required this.each, required this.times});
  final num amount;
  final num each;
  final int times;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return CashPanel(
      key: const Key('plan-amount'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(context.tr('Amount to receive'), style: t.textTheme.labelLarge),
        Money(amount, size: 30, key: const Key('plan-amount-value')),
        if (times > 1) Text(ltr('${fmtMoney(each)} × $times'), style: t.textTheme.bodySmall),
        const SizedBox(height: 2),
        Text(context.tr('Worked out from the plan. It cannot be changed here.'), style: t.textTheme.bodySmall),
      ]),
    );
  }
}

/// "Paid by", the reference and a note: the same on both plan forms.
class _PaymentPart {
  String method = 'CASH';
  final reference = TextEditingController();
  final note = TextEditingController();

  void dispose() {
    reference.dispose();
    note.dispose();
  }

  List<Widget> build(BuildContext context, {required bool drawerOpen, required VoidCallback onChanged}) => [
        SectionTitle(context.tr('Paid by')),
        MethodChips(
            methods: planPayMethods,
            value: method,
            onChanged: (m) {
              method = m;
              onChanged();
            }),
        const SizedBox(height: 14),
        if (method == 'CASH' && !drawerOpen) Padding(padding: const EdgeInsets.only(bottom: 12), child: DrawerClosedNotice(onOpened: onChanged)),
        if (method != 'CASH') ...[
          TextField(
            key: const Key('plan-reference'),
            controller: reference,
            textDirection: TextDirection.ltr,
            inputFormatters: [LengthLimitingTextInputFormatter(100)],
            decoration: InputDecoration(labelText: context.tr('Transaction or slip number'), helperText: context.tr('The number on the bank slip, the message or the cheque.'), helperMaxLines: 2),
          ),
          const SizedBox(height: 12),
        ],
        TextField(
          key: const Key('plan-note'),
          controller: note,
          maxLength: 300,
          decoration: InputDecoration(labelText: '${context.tr('Note')} (${context.tr('optional')})', counterText: ''),
        ),
      ];
}

/// A student's AI plan: type the student ID, check who it is, choose the months.
class StudentPlanPayScreen extends ConsumerStatefulWidget {
  const StudentPlanPayScreen({super.key});
  @override
  ConsumerState<StudentPlanPayScreen> createState() => _StudentPlanPayScreenState();
}

class _StudentPlanPayScreenState extends ConsumerState<StudentPlanPayScreen> {
  final _id = TextEditingController();
  final _pay = _PaymentPart();
  Json? _found;
  String? _lookupError;
  bool _looking = false;
  int _months = 1;
  bool _busy = false;
  final _guard = WriteGuard();
  Json? _saved;

  @override
  void dispose() {
    _id.dispose();
    _pay.dispose();
    super.dispose();
  }

  Future<void> _lookup() async {
    final id = _id.text.trim();
    if (id.length < 5) return setState(() => _lookupError = context.tr('Type the student ID from the student\'s card, like STD-LHR001-0001.'));
    FocusScope.of(context).unfocus();
    setState(() {
      _looking = true;
      _lookupError = null;
      _found = null;
    });
    try {
      final found = await ref.read(actionsProvider).lookupPlanStudent(id);
      if (mounted) setState(() => _found = found);
    } catch (e) {
      if (mounted) setState(() => _lookupError = e is ApiException && e.statusCode == 404 ? context.tr('No student has this ID. Check it and try again.') : errorText(context, e));
    } finally {
      if (mounted) setState(() => _looking = false);
    }
  }

  Future<void> _save(num amount) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    final problem = counterPaymentProblem(method: _pay.method, reference: _pay.reference.text, drawerOpen: true);
    if (problem != null) return showToast(context, context.tr(problem), error: true);
    final name = jStr(_found, ['student.name']);
    final yes = await confirm(
      context,
      context.tr('Take {amount} from {name}?', {'amount': moneyInText(amount), 'name': name}),
      message: context.dot([context.tr(payMethodLabel(_pay.method)), context.tr('Student AI plan'), _periodWords(context, false, _months)]),
      yes: context.tr('Yes, received'),
      sticky: true,
    );
    if (!yes || !mounted) return;
    setState(() => _busy = true);
    final student = jStr(_found, ['student.uniqueId'], _id.text);
    final saved = await safeWrite(
      context,
      _guard,
      write: () => ref.read(actionsProvider).receiveStudentPlanPayment(student: student, months: _months, method: _pay.method, amount: amount, reference: _pay.reference.text, note: _pay.note.text),
      // After a broken connection: the student's plan itself tells, it runs longer than before.
      findSaved: () async {
        final now = await ref.read(actionsProvider).lookupPlanStudent(student);
        if (jStr(now, ['plan.periodEnd']) == jStr(_found, ['plan.periodEnd'])) return null;
        final rows = (await ref.read(apiProvider).get(ApiConstants.cashPlanPayments, query: {'q': student, 'kind': 'STUDENT_AI', 'limit': 5})).list();
        final mine = rows.where((p) => jStr(p, ['student.uniqueId']) == student && jNum(p, ['amount']) == amount && jStr(p, ['status']) == 'COMPLETED');
        if (mine.isEmpty) throw const UnclearWrite();
        return {'payment': mine.first, 'periodEnd': jStr(now, ['plan.periodEnd'])};
      },
    );
    final ok = saved != null;
    if (!mounted) return;
    ref.invalidate(cashDrawerProvider);
    setState(() {
      _busy = false;
      if (ok) _saved = saved;
    });
    if (ok) Haptics.saved();
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved;
    final found = _found;
    if (saved != null) {
      final until = jDate(saved, ['periodEnd']);
      return PlanPaidPage(
        payment: asJson(saved['payment']),
        payer: jStr(found, ['student.name']),
        lines: [
          (context.tr('Plan'), context.tr('Student AI plan')),
          if (until != null) (context.tr('Runs until'), context.fullDateWords(until)),
        ],
        note: jBool(saved, ['extended']) ? context.tr('The running plan was extended from its end date.') : null,
      );
    }
    final t = Theme.of(context);
    final drawer = ref.watch(cashDrawerProvider);
    final drawerOpen = !drawer.hasValue || drawerIsOpen(drawer.value!);
    final price = jNum(found, ['priceMonthly']) ?? 0;
    final enabled = found == null || jBool(found, ['enabled'], true);
    final current = found == null || jBool(found, ['student.isCurrent'], true);
    final amount = price * _months;
    final runs = jDate(found, ['plan.periodEnd']);
    final why = found == null
        ? context.tr('Find the student first.')
        : !enabled
            ? context.tr('The Student AI plan is switched off for now.')
            : !current
                ? context.tr('The Student AI plan is only for current students.')
                : (_pay.method == 'CASH' && !drawerOpen ? context.tr('The cash drawer is closed. Open the drawer to take cash.') : null);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Student AI plan payment'))),
      bottomNavigationBar: CashActionBar(
        buttonKey: const Key('plan-save'),
        label: found != null && amount > 0 ? context.tr('Take {amount}', {'amount': moneyInText(amount)}) : context.tr('Take payment'),
        icon: Icons.check_rounded,
        busy: _busy,
        why: why,
        onPressed: () => _save(amount),
      ),
      body: ListView(padding: kPagePadding, children: [
        Text(context.tr('Student ID'), style: t.textTheme.labelLarge),
        const SizedBox(height: 6),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: TextField(
              key: const Key('plan-student-id'),
              controller: _id,
              autofocus: true,
              textDirection: TextDirection.ltr,
              textCapitalization: TextCapitalization.characters,
              textInputAction: TextInputAction.search,
              onSubmitted: (_) => _lookup(),
              decoration: InputDecoration(hintText: 'STD-LHR001-0001', errorText: _lookupError, errorMaxLines: 3),
            ),
          ),
          const SizedBox(width: 8),
          FilledButton(
            key: const Key('plan-student-find'),
            style: cashButtonStyle(context, minimumSize: const Size(0, 52)),
            onPressed: _looking ? null : _lookup,
            child: _looking ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.2)) : Text(context.tr('Find')),
          ),
        ]),
        if (found != null) ...[
          const SizedBox(height: 12),
          AppCard(
            key: const Key('plan-student-card'),
            child: Row(children: [
              Avatar(name: jStr(found, ['student.name']), radius: 22),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(jStr(found, ['student.name']), style: t.textTheme.titleMedium),
                  Text(context.dot([context.clsSec(jStr(found, ['student.className']), jStr(found, ['student.sectionName'])), idText(jStr(found, ['student.uniqueId']))]), style: t.textTheme.bodySmall),
                  Text(jStr(found, ['school.name']), style: t.textTheme.bodySmall),
                  const SizedBox(height: 6),
                  jBool(found, ['plan.active'])
                      ? StatusChip(context.tr('Plan runs until {date}', {'date': fmtDate(runs, context.lang)}), tone: Tone.good)
                      : StatusChip(context.tr('No plan yet'), tone: Tone.neutral),
                ]),
              ),
            ]),
          ),
          if (enabled && current) ...[
            SectionTitle(context.tr('For how long?')),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final m in const [1, 3, 6, 12])
                ChoiceChip(key: Key('plan-months-$m'), label: Text(_periodWords(context, false, m)), selected: _months == m, onSelected: (_) => setState(() => _months = m)),
            ]),
            const SizedBox(height: 12),
            _AmountDue(amount: amount, each: price, times: _months),
            ..._pay.build(context, drawerOpen: drawerOpen, onChanged: () => setState(() {})),
            if (_guard.unsure) const Padding(padding: EdgeInsets.only(top: 12), child: UnsureNotice()),
          ],
        ],
      ]),
    );
  }
}

/// After a plan payment: the tick, the amount, the receipt number, print, next payment.
/// Leaving pops `true` for "next payment" and `false` for "done".
class PlanPaidPage extends ConsumerWidget {
  const PlanPaidPage({super.key, required this.payment, required this.payer, this.lines = const [], this.note});
  final Json payment;
  final String payer;
  final List<(String, String)> lines;
  final String? note;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    final number = jStr(payment, ['receiptNumber']);
    final id = jId(payment);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(false);
      },
      child: Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Payment received'))),
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.fromLTRB(24, 20, 24, 20), children: [
            Center(child: DrawnTick(size: 84, color: Tone.good.color(t.colorScheme))),
            const SizedBox(height: 12),
            Center(child: Money(jNum(payment, ['amount']), size: 36, key: const Key('plan-done-amount'))),
            const SizedBox(height: 4),
            Semantics(liveRegion: true, child: Text(context.tr('received from {name}', {'name': payer}), textAlign: TextAlign.center, style: t.textTheme.titleMedium)),
            const SizedBox(height: 14),
            AppCard(
              child: Column(children: [
                if (number.isNotEmpty) CodeRow(context.tr('Receipt number'), number),
                InfoRow(context.tr('Paid by'), context.tr(payMethodLabel(jStr(payment, ['method'])))),
                for (final (label, value) in lines) InfoRow(label, value),
                if (soldWords(context, payment).isNotEmpty) InfoRow(context.tr('Paid for'), soldWords(context, payment)),
              ]),
            ),
            if (note != null) Padding(padding: const EdgeInsets.only(top: 6), child: Text(note!, textAlign: TextAlign.center, style: t.textTheme.bodySmall)),
            const SizedBox(height: 18),
            if (id.isNotEmpty)
              OutlinedButton.icon(
                key: const Key('plan-print'),
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(50)),
                onPressed: () => downloadAndOpenPdf(context, ref, ApiConstants.cashPlanReceiptPdf(id), '${number.isEmpty ? 'receipt' : number}.pdf'),
                icon: const Icon(Icons.print_rounded, size: 20),
                label: Text(context.tr('Print or share receipt')),
              ),
            const SizedBox(height: 10),
            FilledButton.icon(
              key: const Key('plan-next'),
              style: cashButtonStyle(context, minimumSize: const Size.fromHeight(54)),
              onPressed: () => Navigator.of(context).pop(true),
              icon: const Icon(Icons.payments_rounded, size: 22),
              label: Text(context.tr('Next payment')),
            ),
            const SizedBox(height: 6),
            TextButton(key: const Key('plan-done'), onPressed: () => Navigator.of(context).pop(false), child: Text(context.tr('Done'))),
          ]),
        ),
      ),
    );
  }
}

// ── Payments ledger ───────────────────────────────────────────────────────

const _kinds = <(String, String)>[('', 'All'), ('INSTITUTION', 'Schools'), ('STUDENT_AI', 'Students')];

class PlanPaymentsScreen extends StatelessWidget {
  const PlanPaymentsScreen({super.key});
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Plan payments')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Payments')), Tab(text: context.tr('Take-back requests'))]),
          ),
          body: const TabBarView(children: [_PlanLedger(), ReversalsView()]),
        ),
      );
}

class _PlanLedger extends StatefulWidget {
  const _PlanLedger();
  @override
  State<_PlanLedger> createState() => _PlanLedgerState();
}

class _PlanLedgerState extends State<_PlanLedger> with AutomaticKeepAliveClientMixin {
  String _q = '';
  String _kind = '';
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final t = Theme.of(context);
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
        child: CashSearchField(hint: context.tr('School, student or receipt number'), onChanged: (v) => setState(() => _q = v)),
      ),
      SizedBox(
        height: 56,
        child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10), children: [
          for (final (value, label) in _kinds)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: 8),
              child: ChoiceChip(key: Key('ledger-kind-$value'), label: Text(context.tr(label)), selected: _kind == value, onSelected: (_) => setState(() => _kind = value)),
            ),
        ]),
      ),
      Expanded(
        child: PagedList(
          path: ApiConstants.cashPlanPayments,
          refreshOn: AppActions.moneyMoved,
          query: {'q': _q, 'kind': _kind},
          hints: const ['payments', 'items'],
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
          emptyBuilder: (context) => FriendlyEmpty(
            area: Area.marigold,
            title: context.tr('No payments here'),
            message: context.tr('Every plan payment you receive appears here with its receipt.'),
          ),
          headerBuilder: (context, total) => Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Text(total == 1 ? context.tr('1 payment') : context.tr('{n} payments', {'n': fmtCount(total)}), style: t.textTheme.bodySmall),
          ),
          itemBuilder: (context, p, reload) {
            final student = jStr(p, ['student.name']);
            // The line under the name reads "Standard · 1 year" from `sold`, in the app language
            // (never the API's English `period`).
            final row = {
              ...p,
              'source': 'PLAN_PAYMENT',
              'payer': {'name': student.isNotEmpty ? student : jStr(p, ['school.name']), 'uniqueId': student.isNotEmpty ? jStr(p, ['student.uniqueId']) : jStr(p, ['school.code'])},
            };
            return AppCard(
              padding: EdgeInsets.zero,
              child: ReceiptRow(
                receipt: {...row, 'paidAt': null, 'detailText': context.dot([planPaymentDetail(context, p), context.dayWords(jDate(p, ['paidAt']))])},
                onTap: () => showReceiptSheet(context, row, onChanged: reload)),
            );
          },
        ),
      ),
    ]);
  }
}

// ── Schools' plans ────────────────────────────────────────────────────────

const _planFilters = <(String, String)>[('all', 'All'), ('expiring', 'Ending soon'), ('expired', 'Ended'), ('paid', 'Paid'), ('free', 'Free')];

class SchoolPlansScreen extends StatefulWidget {
  const SchoolPlansScreen({super.key, this.initialFilter = 'all'});
  final String initialFilter;
  @override
  State<SchoolPlansScreen> createState() => _SchoolPlansScreenState();
}

class _SchoolPlansScreenState extends State<SchoolPlansScreen> {
  late String _filter = widget.initialFilter;
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Schools\' plans'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 0),
          child: CashSearchField(hint: context.tr('School name, code or city'), onChanged: (v) => setState(() => _q = v)),
        ),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
          child: Row(children: [
            for (final (value, label) in _planFilters)
              Padding(
                padding: const EdgeInsetsDirectional.only(end: 8),
                child: ChoiceChip(key: Key('plans-filter-$value'), label: Text(context.tr(label)), selected: _filter == value, onSelected: (_) => setState(() => _filter = value)),
              ),
          ]),
        ),
        Expanded(
          child: PagedList(
            path: ApiConstants.cashPlanSchools,
            refreshOn: AppActions.moneyMoved,
            query: {'q': _q, 'filter': _filter},
            hints: const ['schools', 'items'],
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.marigold,
              title: context.tr('No school in this list'),
              message: _filter == 'expiring' ? context.tr('No plan ends in the next 30 days.') : context.tr('Try another list or another search.'),
            ),
            headerBuilder: (context, total) => Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Text(total == 1 ? context.tr('1 school') : context.tr('{n} schools', {'n': fmtCount(total)}), style: t.textTheme.bodySmall),
            ),
            itemBuilder: (context, s, reload) {
              Future<void> pay() async {
                if (await push<bool>(context, SchoolPlanPayScreen(school: s)) != null) reload();
              }

              return SchoolPlanRow(
                school: s,
                onTap: pay,
                action: Align(
                  alignment: AlignmentDirectional.centerEnd,
                  child: FilledButton.icon(
                    key: Key('school-pay-${jStr(s, ['schoolId', 'id'])}'),
                    style: cashButtonStyle(context, minimumSize: const Size(0, 42)),
                    onPressed: pay,
                    icon: const Icon(Icons.payments_rounded, size: 18),
                    label: Text(context.tr('Receive payment')),
                  ),
                ),
              );
            },
          ),
        ),
      ]),
    );
  }
}
