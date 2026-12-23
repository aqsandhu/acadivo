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
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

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

/// The `payment` object of a grant, or null for a free / complimentary grant (no reference).
Json? offlinePayment({String? method, String? reference, num? amount, DateTime? paidAt, String? note}) {
  final ref = (reference ?? '').trim();
  if (ref.isEmpty) return null;
  if (ref.length < 2) throw ApiException(trKey('Enter the payment reference (at least 2 characters).'));
  if (amount == null || amount < 0) throw ApiException(trKey('Enter the amount received.'));
  return {
    'method': (method == null || method.isEmpty) ? 'BANK_TRANSFER' : method,
    'reference': ref,
    'amount': amount,
    if (paidAt != null) 'paidAt': paidAt.toUtc().toIso8601String(),
    if ((note ?? '').trim().isNotEmpty) 'note': note!.trim(),
  };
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
    if (!again) rethrow;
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

/// The payment fields every grant form shares (used with [FormPage]).
const paymentFieldSpecs = [
  FieldSpec('paymentMethod', 'Paid by', type: FieldType.choice, required: false, initial: 'BANK_TRANSFER', options: paymentMethodChoices),
  FieldSpec('paymentReference', 'Reference / transaction ID',
      required: false, hint: 'Bank transaction ID, JazzCash / Easypaisa TID, receipt or cheque number.'),
  FieldSpec('paymentAmount', 'Amount received (Rs)', type: FieldType.number, required: false),
  FieldSpec('paidAt', 'Paid on', type: FieldType.date, required: false),
  FieldSpec('paymentNote', 'Payment note', required: false),
  FieldSpec('note', 'Note (kept in the audit log)', type: FieldType.multiline, required: false),
];

Json? paymentFromForm(Map<String, dynamic> v) => offlinePayment(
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
    final action = await showModalBottomSheet<String>(
      context: context,
      showDragHandle: true,
      builder: (c) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          ListTile(title: Text(_studentLabel(row['student']), style: Theme.of(c).textTheme.titleMedium)),
          ListTile(
            leading: const Icon(Icons.add_task_rounded),
            title: Text(c.tr('Grant or extend')),
            onTap: () => Navigator.pop(c, 'grant'),
          ),
          if (active)
            ListTile(
              key: const Key('student-ai-revoke'),
              leading: const Icon(Icons.block_rounded, color: AppTheme.danger),
              title: Text(c.tr('End plan')),
              onTap: () => Navigator.pop(c, 'revoke'),
            ),
          const SizedBox(height: 8),
        ]),
      ),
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
        appBar: AppBar(title: Text(context.tr('Student AI plans'))),
        floatingActionButton: FloatingActionButton.extended(
          key: const Key('student-ai-grant'),
          onPressed: _grant,
          icon: const Icon(Icons.add_rounded),
          label: Text(context.tr('Grant or extend')),
        ),
        body: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: TextField(
              key: const Key('student-ai-search'),
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: context.tr('Student ID, name or school')),
              onSubmitted: (v) => setState(() => _q = v.trim()),
            ),
          ),
          SizedBox(
            height: 52,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              children: [
                for (final s in const ['', 'ACTIVE', 'EXPIRED', 'CANCELLED'])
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
              key: _list,
              path: ApiConstants.superStudentAi,
              query: {'status': _status, 'q': _q},
              emptyMessage: context.tr('No Student AI plans yet'),
              emptyIcon: Icons.auto_awesome_outlined,
              itemBuilder: (context, r, _) {
                final t = Theme.of(context);
                final active = jBool(r, ['active']);
                final status = active ? 'ACTIVE' : (jStr(r, ['status']) == 'ACTIVE' ? 'EXPIRED' : jStr(r, ['status']));
                return AppCard(
                  onTap: () => _manage(r),
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(child: Text(_studentLabel(r['student']), style: t.textTheme.titleSmall, textDirection: TextDirection.ltr)),
                      StatusChip(status),
                    ]),
                    Text(jStr(r, ['school.name']), style: t.textTheme.bodySmall),
                    const SizedBox(height: 4),
                    Text(
                      '${fmtDate(jDate(r, ['periodStart']), context.lang)} – ${fmtDate(jDate(r, ['periodEnd']), context.lang)} · ${context.tr('{used} of {quota} used', {
                            'used': jInt(r, ['used']),
                            'quota': jInt(r, ['quota'])
                          })}',
                      style: t.textTheme.labelMedium,
                    ),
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
  return '${jName(j)} · ${jStr(j, ['uniqueId'])}';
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
  final _checks = TextEditingController();
  final _reference = TextEditingController();
  final _amount = TextEditingController();
  final _note = TextEditingController();
  String _method = 'BANK_TRANSFER';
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
    for (final c in [_ref, _months, _checks, _reference, _amount, _note]) {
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
      });
    }
  }

  Future<void> _save() async {
    final student = asJson(_info?['student']);
    setState(() => _saving = true);
    Json? result;
    final ok = await guard(context, () async {
      final payment = offlinePayment(
          method: _method, reference: _reference.text, amount: num.tryParse(_amount.text.trim()), note: null);
      result = await withDuplicateCheck(
        context,
        (dup) => ref.read(actionsProvider).grantStudentAi(
              student: jStr(student, ['uniqueId'], _ref.text.trim().toUpperCase()),
              months: int.tryParse(_months.text.trim()) ?? 1,
              verifications: int.tryParse(_checks.text.trim()),
              payment: payment,
              allowDuplicateReference: dup,
              note: _note.text,
            ),
      );
    });
    if (!mounted) return;
    setState(() => _saving = false);
    if (!ok) return;
    showToast(context, context.tr(jBool(result, ['extended']) ? 'Student AI plan extended' : 'Student AI plan switched on'));
    await showGrantWarnings(context, result?['warnings']);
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
      appBar: AppBar(title: Text(context.tr('Grant or extend a Student AI plan'))),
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
                Text([jStr(info, ['school.name']), jStr(student, ['className']), jStr(student, ['sectionName'])].where((e) => e.isNotEmpty).join(' · '),
                    style: t.textTheme.bodySmall),
                if (parents.isNotEmpty)
                  Text('${context.tr('Parents')}: ${parents.map((p) => '${jName(p)} (${jStr(p, ['uniqueId'])})').join(', ')}',
                      style: t.textTheme.bodySmall),
                const SizedBox(height: 6),
                Text(
                  sub.isEmpty
                      ? '${context.tr('Current plan')}: ${context.tr('No plan yet')}'
                      : '${context.tr('Current plan')}: ${context.tr(jBool(sub, ['active']) ? 'Active' : 'Expired')} · ${fmtDate(jDate(sub, ['periodEnd']), context.lang)}',
                  style: t.textTheme.bodyMedium,
                ),
                if (jBool(sub, ['active']))
                  Text(context.tr('The running plan will be extended; unused checks are kept.'), style: t.textTheme.bodySmall),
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
              Row(children: [
                Expanded(
                  child: TextField(
                    controller: _months,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    decoration: InputDecoration(labelText: context.tr('Months')),
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(
                  child: TextField(
                    controller: _checks,
                    keyboardType: TextInputType.number,
                    inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                    decoration: InputDecoration(
                      labelText: context.tr('AI checks'),
                      helperText: jInt(plan, ['monthlyVerifications']) > 0
                          ? context.tr('Leave empty for {n} checks a month.', {'n': jInt(plan, ['monthlyVerifications'])})
                          : null,
                      helperMaxLines: 2,
                    ),
                  ),
                ),
              ]),
              SectionTitle(context.tr('Payment')),
              Text(context.tr('Without a payment it is saved as a free / complimentary grant.'), style: t.textTheme.bodySmall),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                value: _method,
                decoration: InputDecoration(labelText: context.tr('Paid by')),
                items: [for (final c in paymentMethodChoices) DropdownMenuItem(value: c.value, child: Text(context.tr(c.label)))],
                onChanged: (v) => setState(() => _method = v ?? 'BANK_TRANSFER'),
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
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                key: const Key('grant-amount'),
                controller: _amount,
                keyboardType: const TextInputType.numberWithOptions(decimal: true),
                decoration: InputDecoration(labelText: context.tr('Amount received (Rs)')),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _note,
                maxLines: 2,
                maxLength: 500,
                decoration: InputDecoration(labelText: context.tr('Note (kept in the audit log)')),
              ),
              const SizedBox(height: 8),
              BusyButton(
                key: const Key('grant-save'),
                label: context.tr('Grant or extend'),
                icon: Icons.check_rounded,
                busy: _saving,
                onPressed: _save,
              ),
            ],
          ],
        ]),
      ),
    );
  }
}

// ───────────────────────────── Payments ledger ─────────────────────────────

class PaymentsLedgerScreen extends StatefulWidget {
  const PaymentsLedgerScreen({super.key});
  @override
  State<PaymentsLedgerScreen> createState() => _PaymentsLedgerScreenState();
}

class _PaymentsLedgerScreenState extends State<PaymentsLedgerScreen> {
  String _kind = '';
  String _q = '';

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text(context.tr('Payments received'))),
        body: Column(children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 0),
            child: TextField(
              textInputAction: TextInputAction.search,
              decoration: InputDecoration(prefixIcon: const Icon(Icons.search_rounded), hintText: context.tr('Reference or school')),
              onSubmitted: (v) => setState(() => _q = v.trim()),
            ),
          ),
          SizedBox(
            height: 52,
            child: ListView(
              scrollDirection: Axis.horizontal,
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              children: [
                for (final k in const [('', 'All'), ('INSTITUTION', 'School plan'), ('STUDENT_AI', 'Student AI')])
                  Padding(
                    padding: const EdgeInsetsDirectional.only(end: 8),
                    child: ChoiceChip(label: Text(context.tr(k.$2)), selected: _kind == k.$1, onSelected: (_) => setState(() => _kind = k.$1)),
                  ),
              ],
            ),
          ),
          Expanded(
            child: PagedList(
              path: ApiConstants.superPayments,
              query: {'kind': _kind, 'q': _q},
              emptyMessage: context.tr('No payments yet'),
              emptyIcon: Icons.receipt_long_outlined,
              itemBuilder: (context, p, _) {
                final t = Theme.of(context);
                final offline = jStr(p, ['gateway']) == 'OFFLINE';
                final student = asJson(p['student']);
                return AppCard(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Row(children: [
                      Expanded(
                        child: Text(
                          [
                            context.tr(jStr(p, ['kind']) == 'STUDENT_AI' ? 'Student AI' : 'School plan'),
                            if (jStr(p, ['tier']).isNotEmpty) context.tr(statusLabel(jStr(p, ['tier']))),
                          ].join(' · '),
                          style: t.textTheme.titleSmall,
                        ),
                      ),
                      Text(fmtMoney(jNum(p, ['amount'])), style: t.textTheme.titleSmall),
                    ]),
                    Text(
                      [jStr(p, ['school.name']), if (student.isNotEmpty) _studentLabel(student)].where((e) => e.isNotEmpty).join(' · '),
                      style: t.textTheme.bodySmall,
                    ),
                    const SizedBox(height: 4),
                    Row(children: [
                      Expanded(
                        child: Text(
                          [
                            fmtDate(jDate(p, ['paidAt', 'createdAt']), context.lang),
                            offline ? context.tr(paymentMethodLabel(jStr(p, ['method']))) : context.tr('Online'),
                            if (jStr(p, ['reference']).isNotEmpty) jStr(p, ['reference']),
                          ].join(' · '),
                          style: t.textTheme.labelMedium,
                        ),
                      ),
                      StatusChip(jStr(p, ['status'], 'COMPLETED')),
                    ]),
                  ]),
                );
              },
            ),
          ),
        ]),
      );
}
