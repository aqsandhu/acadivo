/// Super admin, manual grants (permission SUBSCRIPTIONS_MANAGE): until a payment gateway is
/// connected, schools and families pay by bank transfer, JazzCash, Easypaisa, cash or cheque and
/// the plan is switched on by hand. Same API and wording as the website.
/// Contract: docs/AI_AND_BILLING_CONTRACT.md → "Manual grants".
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/report_charts.dart' show FactPill;
import '../common/widgets.dart';
import '../school/admin_parts.dart';
import 'plans_screens.dart';

const paymentMethodChoices = [
  Choice('BANK_TRANSFER', 'Bank transfer'),
  Choice('JAZZCASH', 'JazzCash'),
  Choice('EASYPAISA', 'Easypaisa'),
  Choice('CASH', 'Cash'),
  Choice('CHEQUE', 'Cheque'),
  Choice('OTHER', 'Other'),
];

String paymentMethodLabel(String m) =>
    paymentMethodChoices.firstWhere((c) => c.value == m, orElse: () => Choice(m, statusLabel(m))).label;

/// The `payment` object of a grant. A payment needs its reference and its amount: without them
/// this throws (the form shows the sentence), so "Record payment" can never switch a plan on
/// without the payment being saved. Only an explicit [free] grant returns null (no payment).
Json? offlinePayment({bool free = false, String? method, String? reference, num? amount, DateTime? paidAt, String? note}) {
  if (free) return null;
  final ref = (reference ?? '').trim();
  if (ref.length < 2) throw ApiException(trKey('Enter the payment reference (at least 2 characters).'));
  if (amount == null || amount <= 0) throw ApiException(trKey('Enter the amount received.'));
  return {
    'method': (method == null || method.isEmpty) ? 'BANK_TRANSFER' : method,
    'reference': ref,
    'amount': amount,
    if (paidAt != null) 'paidAt': paidAt.toUtc().toIso8601String(),
    if ((note ?? '').trim().isNotEmpty) 'note': note!.trim(),
  };
}

/// Paid or given free: the first thing a grant form asks, so a free plan is always a choice
/// somebody made and never a payment form left half empty.
const payKindPaid = 'PAID', payKindFree = 'FREE';
const payKindChoices = [Choice(payKindPaid, 'Payment received'), Choice(payKindFree, 'Give free (no payment)')];

/// "CASH-20261226-1405": a reference for money handed over in cash, which has no transaction ID.
String cashReference(DateTime now) {
  String two(int n) => n.toString().padLeft(2, '0');
  return 'CASH-${now.year}${two(now.month)}${two(now.day)}-${two(now.hour)}${two(now.minute)}';
}

/// Runs a grant; on 409 DUPLICATE_PAYMENT_REFERENCE asks whether the same reference really pays
/// for this one too (one transfer for two siblings) and sends it again with allowDuplicateReference.
Future<T> withDuplicateCheck<T>(BuildContext context, Future<T> Function(bool allowDuplicate) send) async {
  try {
    return await send(false);
  } on ApiException catch (e) {
    if (e.code != 'DUPLICATE_PAYMENT_REFERENCE' || !context.mounted) rethrow;
    final again = await confirm(context, context.tr('This reference was already recorded'),
        message: context.tr(
            'A payment with the same method and reference is already saved. Record it again only when one payment covers more than one plan, for example two siblings.'),
        yes: context.tr('Record again'));
    // Their own "Cancel": a plain line, never the server's note for developers.
    if (!again) throw ApiException(trKey('Not saved. This reference is already recorded.'), statusCode: e.statusCode, code: e.code);
    return send(true);
  }
}

Future<void> showGrantWarnings(BuildContext context, dynamic warnings) async {
  final list = warnings is List ? warnings.map((e) => '$e').where((e) => e.isNotEmpty).toList() : const <String>[];
  if (list.isEmpty || !context.mounted) return;
  await showDialog<void>(
    context: context,
    builder: (c) => AlertDialog(
      title: Text(c.tr('Please note')),
      content: Text(list.join('\n')),
      actions: [
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(88, 44)),
          onPressed: () => Navigator.pop(c),
          child: Text(c.tr('Done')),
        ),
      ],
    ),
  );
}

/// The payment fields every grant form shares (used with [FormPage]); [step] puts them on that
/// step of a multi-step form. First the choice "Payment received" / "Give free": with a payment
/// the amount ([price] fills it in from the other answers) and the reference are required; a
/// free grant shows no payment fields at all. The rare ones wait under "More options".
List<FieldSpec> paymentFields({int step = 0, num? Function(Map<String, dynamic> values, Map<String, Choice> picked)? price, DateTime Function() now = DateTime.now}) {
  bool paid(Map<String, dynamic> v) => v['payKind'] != payKindFree;
  return [
    FieldSpec('payKind', 'Paid or free?',
        type: FieldType.choice,
        initial: payKindPaid,
        options: payKindChoices,
        help: 'Choose "Give free" only for a complimentary plan. No payment is saved then.',
        step: step),
    FieldSpec('paymentMethod', 'Paid by', type: FieldType.choice, initial: 'BANK_TRANSFER', options: paymentMethodChoices, step: step, visibleWhen: paid),
    FieldSpec('paymentAmount', 'Amount received (Rs)', type: FieldType.number, step: step, visibleWhen: paid, autoValue: price ?? (_, __) => null),
    FieldSpec('paymentReference', 'Reference / transaction ID',
        minLength: 2,
        help: 'Bank transaction ID, JazzCash / Easypaisa TID, receipt or cheque number.',
        step: step,
        visibleWhen: paid,
        // Cash has no transaction ID: a dated reference is filled in (it can be changed).
        autoValue: (v, _) => v['paymentMethod'] == 'CASH' ? cashReference(now()) : null),
    FieldSpec('paidAt', 'Paid on', type: FieldType.date, required: false, advanced: true, step: step, visibleWhen: paid),
    FieldSpec('paymentNote', 'Payment note', required: false, advanced: true, step: step, visibleWhen: paid),
    FieldSpec('note', 'Note (kept in the audit log)', type: FieldType.multiline, required: false, advanced: true, step: step),
  ];
}

Json? paymentFromForm(Map<String, dynamic> v) => offlinePayment(
      free: v['payKind'] == payKindFree,
      method: v['paymentMethod'] as String?,
      reference: v['paymentReference'] as String?,
      amount: v['paymentAmount'] as num?,
      paidAt: v['paidAt'] as DateTime?,
      note: v['paymentNote'] as String?,
    );

// ───────────────────────────── Student AI plans ─────────────────────────────

class StudentAiPlansScreen extends ConsumerStatefulWidget {
  const StudentAiPlansScreen({super.key});
  @override
  ConsumerState<StudentAiPlansScreen> createState() => _StudentAiPlansScreenState();
}

class _StudentAiPlansScreenState extends ConsumerState<StudentAiPlansScreen> {
  final _list = GlobalKey<PagedListState>();
  String _status = '';
  String _q = '';

  Future<void> _grant([String student = '']) async {
    if (await push<bool>(context, GrantStudentAiScreen(student: student)) == true) _list.currentState?.reload();
  }

  Future<void> _manage(Json row) async {
    final active = jBool(row, ['active']);
    final student = asJson(row['student']);
    final action = await showActionSheet<String>(
      context,
      header: SheetHeader(
        leading: Avatar(name: jName(student), radius: 26),
        title: jName(student, '—'),
        subtitle: jStr(row, ['school.name']),
        copyId: jStr(student, ['uniqueId']),
      ),
      actions: [
        SheetAction('grant', context.tr('Grant or extend'), Icons.add_task_rounded,
            area: Area.violet, subtitle: context.tr('Record a payment and add months to the plan')),
        if (active)
          SheetAction('revoke', context.tr('End plan'), Icons.block_rounded,
              danger: true, subtitle: context.tr('The student loses AI checks at once.'), key: const Key('student-ai-revoke')),
      ],
    );
    if (!mounted || action == null) return;
    if (action == 'grant') return _grant(jStr(row, ['student.uniqueId', 'studentId']));
    final reason = await _askReason();
    if (reason == null || !mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).revokeStudentAi(jStr(row, ['studentId', 'student.id']), reason),
        success: context.tr('Plan ended'));
    if (ok) _list.currentState?.reload();
  }

  Future<String?> _askReason() {
    final ctrl = TextEditingController();
    return showDialog<String>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(c.tr('End this Student AI plan now?')),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(c.tr('The student loses AI checks at once. Any refund is handled outside Acadivo.')),
          const SizedBox(height: 12),
          TextField(key: const Key('revoke-reason'), controller: ctrl, maxLength: 500, decoration: InputDecoration(labelText: c.tr('Reason'))),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c), child: Text(c.tr('Cancel'))),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(88, 44), backgroundColor: AppTheme.danger),
            onPressed: () => ctrl.text.trim().length >= 3 ? Navigator.pop(c, ctrl.text.trim()) : null,
            child: Text(c.tr('End plan')),
          ),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Student AI plans'))),
        floatingActionButton: FloatingActionButton.extended(
          key: const Key('student-ai-grant'),
          onPressed: _grant,
          icon: const Icon(Icons.add_rounded),
          label: Text(context.tr('Grant or extend')),
        ),
        body: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
            child: SearchBox(
              fieldKey: const Key('student-ai-search'),
              hint: context.tr('Student ID, name or school'),
              onChanged: (v) => setState(() => _q = v),
            ),
          ),
          Align(
            alignment: AlignmentDirectional.centerStart,
            child: FilterBar<String>(
              options: const [('', 'All'), ('ACTIVE', 'Active'), ('EXPIRED', 'Expired'), ('CANCELLED', 'Cancelled')],
              value: _status,
              onChanged: (v) => setState(() => _status = v),
            ),
          ),
          Expanded(
            child: PagedList(
              key: _list,
              path: ApiConstants.superStudentAi,
              query: {'status': _status, 'q': _q},
              padding: underFab(context, const EdgeInsets.fromLTRB(16, 6, 16, 0)),
              emptyBuilder: (context) => Padding(
                padding: const EdgeInsets.only(top: 24),
                child: FriendlyEmpty(
                  area: Area.violet,
                  title: context.tr('No Student AI plans yet'),
                  message: context.tr('When a family pays for the AI study helper, switch it on here with the student ID.'),
                  actionLabel: _q.isEmpty && _status.isEmpty ? context.tr('Grant or extend') : null,
                  onAction: _grant,
                ),
              ),
              itemBuilder: (context, r, _) {
                final t = Theme.of(context);
                final active = jBool(r, ['active']);
                final status = active ? 'ACTIVE' : (jStr(r, ['status']) == 'ACTIVE' ? 'EXPIRED' : jStr(r, ['status']));
                final student = asJson(r['student']);
                final used = jInt(r, ['usedToday']);
                final limit = jInt(r, ['dailyLimit']);
                return AppCard(
                  padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 10, 12),
                  onTap: () => _manage(r),
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Avatar(name: jName(student), radius: 20),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jName(student, '—'), style: t.textTheme.titleSmall),
                        Text(context.dotThenId([jStr(r, ['school.name'])], jStr(student, ['uniqueId'])), style: t.textTheme.bodySmall),
                        const SizedBox(height: 6),
                        IconWords(Icons.date_range_rounded,
                            '${fmtDate(jDate(r, ['periodStart']), context.lang)} – ${fmtDate(jDate(r, ['periodEnd']), context.lang)}'),
                        const SizedBox(height: 4),
                        // Today's checks only mean something while the plan runs.
                        if (active) ...[
                          Text(context.tr('{used} of {limit} today', {'used': used, 'limit': limit}),
                              key: const Key('student-ai-row-usage'), style: t.textTheme.labelMedium),
                          const SizedBox(height: 4),
                          PercentBar(percent: limit > 0 ? used * 100 / limit : 0, color: context.area(Area.violet).solid),
                        ] else
                          Text(context.tr(status == 'CANCELLED' ? 'Plan cancelled' : 'Plan ended'),
                              key: const Key('student-ai-row-usage'), style: t.textTheme.labelMedium),
                      ]),
                    ),
                    const SizedBox(width: 8),
                    StatusChip(status),
                  ]),
                );
              },
            ),
          ),
        ]),
      );
}

String _studentLabel(dynamic s) {
  final j = asJson(s);
  if (j.isEmpty) return '—';
  return nameWithId(j);
}

class GrantStudentAiScreen extends ConsumerStatefulWidget {
  const GrantStudentAiScreen({super.key, this.student = ''});
  final String student;
  @override
  ConsumerState<GrantStudentAiScreen> createState() => _GrantStudentAiScreenState();
}

class _GrantStudentAiScreenState extends ConsumerState<GrantStudentAiScreen> {
  late final _ref = TextEditingController(text: widget.student);
  final _months = TextEditingController(text: '1');
  final _reference = TextEditingController();
  final _amount = TextEditingController();
  final _note = TextEditingController();
  String _method = 'BANK_TRANSFER';

  /// false: a payment was received (reference and amount are required);
  /// true: the plan is given free, no payment is saved.
  bool _free = false;
  bool _amountTyped = false;
  bool _referenceTyped = false;
  String? _referenceError;
  String? _amountError;
  Json? _info;
  bool _finding = false;
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    if (widget.student.isNotEmpty) WidgetsBinding.instance.addPostFrameCallback((_) => _find());
  }

  @override
  void dispose() {
    for (final c in [_ref, _months, _reference, _amount, _note]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _find() async {
    if (_ref.text.trim().length < 3) return;
    FocusScope.of(context).unfocus();
    setState(() => _finding = true);
    Json? info;
    await guard(context, () async => info = await ref.read(actionsProvider).lookupStudentAi(_ref.text));
    if (mounted) {
      setState(() {
        _finding = false;
        _info = info;
        _autofill();
      });
    }
  }

  int get _monthCount => int.tryParse(_months.text.trim()) ?? 1;

  /// Amount and cash reference fill themselves (price × months, "CASH-date") until typed over.
  void _autofill() {
    final price = jNum(_info, ['plan.priceMonthly']);
    if (!_amountTyped && price != null) {
      final total = price * _monthCount;
      _amount.text = total == total.roundToDouble() ? '${total.round()}' : '$total';
    }
    if (!_referenceTyped) _reference.text = _method == 'CASH' ? cashReference(DateTime.now()) : '';
  }

  /// A payment needs its reference and amount: says so under the field instead of saving a
  /// free plan by accident.
  bool _paymentOk() {
    if (_free) return true;
    final amount = num.tryParse(_amount.text.trim());
    setState(() {
      _referenceError = _reference.text.trim().length < 2 ? context.tr('Enter the payment reference (at least 2 characters).') : null;
      _amountError = amount == null || amount <= 0 ? context.tr('Enter the amount received.') : null;
    });
    return _referenceError == null && _amountError == null;
  }

  Future<void> _save() async {
    final student = asJson(_info?['student']);
    if (!_paymentOk()) return;
    setState(() => _saving = true);
    Json? result;
    Json? payment;
    final ok = await guard(context, () async {
      payment = offlinePayment(
          free: _free, method: _method, reference: _reference.text, amount: num.tryParse(_amount.text.trim()), note: null);
      result = await withDuplicateCheck(
        context,
        (dup) => ref.read(actionsProvider).grantStudentAi(
              student: jStr(student, ['uniqueId'], _ref.text.trim().toUpperCase()),
              months: _monthCount,
              payment: payment,
              allowDuplicateReference: dup,
              note: _note.text,
            ),
      );
    });
    if (!mounted) return;
    setState(() => _saving = false);
    if (!ok) return;
    await showGrantWarnings(context, result?['warnings']);
    if (!mounted) return;
    await showSuccessSheet(
      context,
      title: context.tr(jBool(result, ['extended']) ? 'Student AI plan extended' : 'Student AI plan switched on'),
      message: context.dot([
        jName(student),
        context.tr('{n} months', {'n': _monthCount}),
        payment == null ? context.tr('No payment was saved') : ltrIsolate(fmtMoney(payment!['amount'] as num)),
      ]),
      area: Area.violet,
    );
    if (mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final info = _info;
    final student = asJson(info?['student']);
    final sub = asJson(info?['subscription']);
    final plan = asJson(info?['plan']);
    final notCurrent = student.isNotEmpty && jAt(student, 'isCurrent') == false;
    final parents = jList(info?['parents']);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Grant or extend a Student AI plan'))),
      bottomNavigationBar: student.isNotEmpty && !notCurrent
          ? StickyBar(
              child: BusyButton(key: const Key('grant-save'), label: context.tr('Grant or extend'), icon: Icons.check_rounded, busy: _saving, onPressed: _save),
            )
          : null,
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.all(16), children: [
          Row(children: [
            Expanded(
              child: TextField(
                key: const Key('grant-student-ref'),
                controller: _ref,
                textCapitalization: TextCapitalization.characters,
                textDirection: TextDirection.ltr,
                autocorrect: false,
                decoration: InputDecoration(labelText: context.tr('Student ID'), hintText: 'STD-LHR001-0001'),
                onSubmitted: (_) => _find(),
              ),
            ),
            const SizedBox(width: 8),
            FilledButton.tonal(
              key: const Key('grant-find'),
              style: FilledButton.styleFrom(minimumSize: const Size(88, 52)),
              onPressed: _finding ? null : _find,
              child: Text(context.tr('Find')),
            ),
          ]),
          if (student.isNotEmpty) ...[
            const SizedBox(height: 12),
            AppCard(
              key: const Key('grant-student'),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(_studentLabel(student), style: t.textTheme.titleSmall, textDirection: TextDirection.ltr),
                Text([jStr(info, ['school.name']), context.clsSec(jStr(student, ['className']), jStr(student, ['sectionName']))].where((e) => e.isNotEmpty).dots(context.isUrdu),
                    style: t.textTheme.bodySmall),
                if (parents.isNotEmpty)
                  Text('${context.tr('Parents')}: ${parents.map((p) => '${jName(p)} (${idText(jStr(p, ['uniqueId']))})').join(', ')}',
                      style: t.textTheme.bodySmall),
                const SizedBox(height: 6),
                Text(
                  sub.isEmpty
                      ? '${context.tr('Current plan')}: ${context.tr('No plan yet')}'
                      : '${context.tr('Current plan')}: ${context.tr(jBool(sub, ['active']) ? 'Active' : 'Expired')} · ${fmtDate(jDate(sub, ['periodEnd']), context.lang)}',
                  style: t.textTheme.bodyMedium,
                ),
                if (jBool(sub, ['active']))
                  Text(context.tr('The running plan will be extended from its current end date.'), style: t.textTheme.bodySmall),
                if (notCurrent)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(context.tr('This student is no longer enrolled — the plan is only for current students.'),
                        key: const Key('grant-not-current'), style: TextStyle(color: t.colorScheme.error)),
                  ),
                if (jAt(plan, 'enabled') == false)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: Text(context.tr('The Student AI plan is switched off in AI settings. A grant is still saved.'),
                        style: const TextStyle(color: AppTheme.warning)),
                  ),
              ]),
            ),
            if (!notCurrent) ...[
              const SizedBox(height: 12),
              Text(context.tr('Months'), style: t.textTheme.labelLarge),
              const SizedBox(height: 8),
              Wrap(spacing: 8, runSpacing: 8, crossAxisAlignment: WrapCrossAlignment.center, children: [
                for (final m in const [1, 3, 6, 12])
                  ChoiceChip(
                    key: Key('grant-months-$m'),
                    showCheckmark: false,
                    label: Text('$m', textDirection: TextDirection.ltr),
                    selected: _months.text.trim() == '$m',
                    onSelected: (_) => setState(() {
                      _months.text = '$m';
                      _autofill();
                    }),
                  ),
                SizedBox(
                  width: 96,
                  child: TextField(
                    controller: _months,
                    keyboardType: TextInputType.number,
                    textDirection: TextDirection.ltr,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    decoration: InputDecoration(hintText: context.tr('Other'), isDense: true),
                    onChanged: (_) => setState(_autofill),
                  ),
                ),
              ]),
              if (jInt(plan, ['dailyLimit']) > 0) ...[
                const SizedBox(height: 8),
                Text(
                  key: const Key('grant-daily-limit'),
                  context.tr('{n} AI checks a day — after that answers continue with a simpler AI model. Change the limit in AI settings.',
                      {'n': jInt(plan, ['dailyLimit'])}),
                  style: t.textTheme.bodySmall,
                ),
              ],
              SectionTitle(context.tr('Payment')),
              Wrap(spacing: 8, runSpacing: 8, children: [
                for (final c in payKindChoices)
                  ChoiceChip(
                    key: Key('grant-kind-${c.value}'),
                    showCheckmark: false,
                    label: Text(context.tr(c.label)),
                    selected: _free == (c.value == payKindFree),
                    onSelected: (_) => setState(() {
                      _free = c.value == payKindFree;
                      _referenceError = _amountError = null;
                    }),
                  ),
              ]),
              const SizedBox(height: 12),
              if (_free)
                HintStrip(context.tr('The plan is given free. No payment is saved.'), key: const Key('grant-free-hint'), area: Area.marigold)
              else ...[
                Text(context.tr('Paid by'), style: t.textTheme.labelLarge),
                const SizedBox(height: 8),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final c in paymentMethodChoices)
                    ChoiceChip(
                      key: Key('grant-method-${c.value}'),
                      showCheckmark: false,
                      label: Text(context.tr(c.label)),
                      selected: _method == c.value,
                      onSelected: (_) => setState(() {
                        _method = c.value;
                        _autofill();
                        if (_reference.text.trim().length >= 2) _referenceError = null;
                      }),
                    ),
                ]),
                const SizedBox(height: 12),
                TextField(
                  key: const Key('grant-amount'),
                  controller: _amount,
                  textDirection: TextDirection.ltr,
                  keyboardType: const TextInputType.numberWithOptions(decimal: true),
                  inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
                  decoration: InputDecoration(labelText: context.tr('Amount received (Rs)'), errorText: _amountError, errorMaxLines: 2),
                  onChanged: (_) => setState(() {
                    _amountTyped = true;
                    _amountError = null;
                  }),
                ),
                const SizedBox(height: 12),
                TextField(
                  key: const Key('grant-reference'),
                  controller: _reference,
                  textDirection: TextDirection.ltr,
                  decoration: InputDecoration(
                    labelText: context.tr('Reference / transaction ID'),
                    helperText: context.tr('Bank transaction ID, JazzCash / Easypaisa TID, receipt or cheque number.'),
                    helperMaxLines: 2,
                    errorText: _referenceError,
                    errorMaxLines: 2,
                  ),
                  onChanged: (_) => setState(() {
                    _referenceTyped = true;
                    _referenceError = null;
                  }),
                ),
              ],
              const SizedBox(height: 12),
              TextField(
                controller: _note,
                maxLines: 2,
                maxLength: 500,
                decoration: InputDecoration(labelText: context.tr('Note (kept in the audit log)')),
              ),
            ],
          ],
        ]),
      ),
    );
  }
}

// ───────────────────────────── Payments ledger ─────────────────────────────

/// Sum of the completed payments in [rows] (unit-tested).
num completedTotal(List<Json> rows) =>
    rows.where((p) => jStr(p, ['status'], 'COMPLETED') == 'COMPLETED').fold<num>(0, (sum, p) => sum + (jNum(p, ['amount']) ?? 0));

class PaymentsLedgerScreen extends ConsumerStatefulWidget {
  const PaymentsLedgerScreen({super.key});
  @override
  ConsumerState<PaymentsLedgerScreen> createState() => _PaymentsLedgerScreenState();
}

class _PaymentsLedgerScreenState extends ConsumerState<PaymentsLedgerScreen> {
  final _list = GlobalKey<PagedListState>();
  String _kind = '';
  String _q = '';

  /// The total on top: completed payments of the current filter (up to the latest 100).
  ({num sum, int count, bool all})? _total;
  int _totalSeq = 0;

  @override
  void initState() {
    super.initState();
    _loadTotal();
  }

  Future<void> _loadTotal() async {
    final seq = ++_totalSeq;
    try {
      final d = await ref.read(repoProvider).fetch(ApiConstants.superPayments, query: {'kind': _kind, 'q': _q, 'page': 1, 'limit': 100}, cache: false);
      if (!mounted || seq != _totalSeq) return;
      final rows = d.list(const []);
      final total = jInt(d.meta, ['total'], rows.length);
      final done = rows.where((p) => jStr(p, ['status'], 'COMPLETED') == 'COMPLETED').length;
      setState(() => _total = (sum: completedTotal(rows), count: done, all: total <= rows.length));
    } catch (_) {
      if (mounted && seq == _totalSeq) setState(() => _total = null);
    }
  }

  void _filter({String? kind, String? q}) {
    setState(() {
      _kind = kind ?? _kind;
      _q = q ?? _q;
      _total = null;
    });
    _loadTotal();
  }

  /// A payment belongs to a plan: choose what was paid for, then the form
  /// records the payment and switches the plan on.
  Future<void> _record() async {
    final what = await showActionSheet<String>(
      context,
      header: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(context.tr('What was paid for?'), style: Theme.of(context).textTheme.titleLarge),
        Text(context.tr('Recording the payment also switches the plan on.'), style: Theme.of(context).textTheme.bodySmall),
      ]),
      actions: [
        SheetAction('school', context.tr('A school plan'), Icons.school_rounded,
            area: Area.pine, subtitle: context.tr('A school paid for Basic, Standard or Premium'), key: const Key('record-school')),
        SheetAction('student', context.tr('A Student AI plan'), Icons.auto_awesome_rounded,
            area: Area.violet, subtitle: context.tr("A family paid for their child's AI study helper"), key: const Key('record-student')),
      ],
    );
    if (what == null || !mounted) return;
    final ok = await push<bool>(context, what == 'school' ? const AssignPlanScreen() : const GrantStudentAiScreen());
    if (ok == true && mounted) {
      _list.currentState?.reload();
      _loadTotal();
    }
  }

  @override
  Widget build(BuildContext context) {
    final total = _total;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Payments received'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('record-payment'),
        onPressed: _record,
        icon: const Icon(Icons.add_card_rounded),
        label: Text(context.tr('Record payment')),
      ),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: SearchBox(hint: context.tr('Reference or school'), onChanged: (v) => _filter(q: v)),
        ),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FilterBar<String>(
            options: const [('', 'All'), ('INSTITUTION', 'School plan'), ('STUDENT_AI', 'Student AI')],
            value: _kind,
            onChanged: (v) => _filter(kind: v),
          ),
        ),
        Expanded(
          child: PagedList(
            key: _list,
            path: ApiConstants.superPayments,
            query: {'kind': _kind, 'q': _q},
            padding: underFab(context, const EdgeInsets.fromLTRB(16, 6, 16, 0)),
            header: total == null
                ? const SizedBox.shrink()
                : TotalBand(
                    key: const Key('payments-total'),
                    area: Area.marigold,
                    icon: Icons.account_balance_wallet_rounded,
                    value: fmtMoney(total.sum),
                    label: context.tr(total.all ? 'received in {n} payments' : 'received in the latest {n} payments', {'n': total.count}),
                  ),
            emptyBuilder: (context) => Padding(
              padding: const EdgeInsets.only(top: 16),
              child: FriendlyEmpty(
                area: Area.marigold,
                title: context.tr('No payments yet'),
                message: context.tr('When a school or a family pays, record it here. The plan is switched on at the same time.'),
                actionLabel: _q.isEmpty && _kind.isEmpty ? context.tr('Record payment') : null,
                actionIcon: Icons.add_card_rounded,
                onAction: _record,
              ),
            ),
            itemBuilder: (context, p, _) {
              final t = Theme.of(context);
              final offline = jStr(p, ['gateway']) == 'OFFLINE';
              final student = asJson(p['student']);
              final ai = jStr(p, ['kind']) == 'STUDENT_AI';
              final status = jStr(p, ['status'], 'COMPLETED');
              return AppCard(
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  AreaIcon.soft(ai ? Area.violet : Area.pine, ai ? Icons.auto_awesome_rounded : Icons.school_rounded, size: 44),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(
                        context.dot([context.tr(ai ? 'Student AI' : 'School plan'), if (jStr(p, ['tier']).isNotEmpty) context.tr(statusLabel(jStr(p, ['tier'])))]),
                        style: t.textTheme.titleSmall,
                      ),
                      // Urdu: school and student on their own lines (two Latin names never share a wrapped line).
                      Text(context.isUrdu ? [jStr(p, ['school.name']), if (student.isNotEmpty) jName(student)].where((e) => e.isNotEmpty).join('\n') : context.dot([jStr(p, ['school.name']), if (student.isNotEmpty) jName(student)]),
                          style: t.textTheme.bodySmall),
                      const SizedBox(height: 6),
                      IconWords(
                          Icons.event_rounded,
                          context.dot([
                            fmtDate(jDate(p, ['paidAt', 'createdAt']), context.lang),
                            offline ? context.tr(paymentMethodLabel(jStr(p, ['method']))) : context.tr('Online'),
                          ])),
                      if (jStr(p, ['reference']).isNotEmpty) ...[
                        const SizedBox(height: 2),
                        IconWords(Icons.tag_rounded, ltrIsolate(jStr(p, ['reference']))),
                      ],
                    ]),
                  ),
                  const SizedBox(width: 8),
                  Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                    BigNumber(fmtMoney(jNum(p, ['amount'])), size: 16),
                    const SizedBox(height: 4),
                    if (status != 'COMPLETED') StatusChip(status) else FactPill(Icons.check_circle_rounded, context.tr('Received'), tone: Tone.good),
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
