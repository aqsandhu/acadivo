/// The school cashier's counter (role CASHIER):
///
/// * [TakeFeeScreen] — find the student, see what they owe, take the money, hand over the
///   receipt, next student.
/// * [CashDuesScreen] — families with unpaid fees: remind them or take the fee.
/// * [CashReceiptsScreen] — the day's receipts and the take-back requests.
/// * [CashOtherScreen] — canteen top-ups and library fines.
///
/// A cashier takes and records money; what is owed is never changed here.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/attachments.dart';
import '../common/report_charts.dart' show fmtDayMonth, fmtMonthShort, moneyInText;
import '../common/resource.dart';
import '../common/widgets.dart';
import '../fees/fee_admin.dart' show feeCollectable, feeDaysLate, paymentAmountProblem;
import 'cash_common.dart';

/// Search box that tells its page shortly after the typing stops.
class CashSearchField extends StatefulWidget {
  const CashSearchField({super.key, required this.hint, required this.onChanged, this.autofocus = false, this.ltr = false});
  final String hint;
  final ValueChanged<String> onChanged;
  final bool autofocus;
  final bool ltr;
  @override
  State<CashSearchField> createState() => _CashSearchFieldState();
}

class _CashSearchFieldState extends State<CashSearchField> {
  final _c = TextEditingController();
  Timer? _debounce;

  @override
  void dispose() {
    _debounce?.cancel();
    _c.dispose();
    super.dispose();
  }

  void _changed(String v) {
    setState(() {});
    _debounce?.cancel();
    _debounce = Timer(const Duration(milliseconds: 350), () => widget.onChanged(v.trim()));
  }

  @override
  Widget build(BuildContext context) => TextField(
        key: const Key('cash-search'),
        controller: _c,
        autofocus: widget.autofocus,
        textDirection: widget.ltr ? TextDirection.ltr : null,
        textInputAction: TextInputAction.search,
        decoration: InputDecoration(
          hintText: widget.hint,
          prefixIcon: const Icon(Icons.search_rounded),
          suffixIcon: _c.text.isEmpty
              ? null
              : IconButton(
                  tooltip: context.tr('Clear'),
                  icon: const Icon(Icons.close_rounded),
                  onPressed: () {
                    _c.clear();
                    _changed('');
                  },
                ),
        ),
        onChanged: _changed,
      );
}

String _classLine(BuildContext context, Json s) => context.clsSec(jStr(s, ['className', 'class.name']), jStr(s, ['sectionName', 'section.name']));

/// What a bill is for, short: its month ("Dec 2026") or else the fee's name.
String billName(BuildContext context, Json r) {
  final period = jStr(r, ['period']);
  final name = context.named(jStr(r, ['feeStructure.name', 'name'], context.tr('Fee')));
  if (RegExp(r'^\d{4}-\d{2}$').hasMatch(period)) return '$name · ${fmtMonthShort(period, context.lang)} ${ltr(period.substring(0, 4))}';
  return name;
}

// ── Take a fee ────────────────────────────────────────────────────────────

/// Step 1: find the student at the counter by name, ID or roll number.
class TakeFeeScreen extends ConsumerStatefulWidget {
  const TakeFeeScreen({super.key});
  @override
  ConsumerState<TakeFeeScreen> createState() => _TakeFeeScreenState();
}

class _TakeFeeScreenState extends ConsumerState<TakeFeeScreen> {
  String _search = '';

  Future<void> _pick(Json student) async {
    await push(context, StudentDuesScreen(student: student));
    if (mounted) setState(() {}); // balances may have changed
  }

  @override
  Widget build(BuildContext context) {
    final drawer = ref.watch(cashDrawerProvider);
    final closed = drawer.hasValue && !drawerIsOpen(drawer.value!);
    final notice = Padding(
      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
      child: DrawerClosedNotice(message: context.tr('You can still record a bank or mobile payment. To take cash, open the drawer first.')),
    );
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Take a fee'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
          child: CashSearchField(hint: context.tr('Student name, ID or roll no.'), autofocus: !closed, onChanged: (v) => setState(() => _search = v)),
        ),
        Expanded(
          child: _search.length < 2
              ? SingleChildScrollView(
                  child: Column(children: [
                    if (closed) notice,
                    const SizedBox(height: 24),
                    FriendlyEmpty(
                      area: Area.marigold,
                      title: context.tr('Who is paying?'),
                      message: context.tr('Type at least 2 letters of the student\'s name, or the ID or roll number from their card.'),
                    ),
                  ]),
                )
              : Column(children: [
                  if (closed) AwayWhileTyping(child: notice),
                  Expanded(
                    child: ResourceView(
                      key: ValueKey(_search),
                      path: ApiConstants.cashStudents,
                      refreshOn: AppActions.moneyMoved,
                      query: {'search': _search},
                      builder: (context, d, _) {
                        final rows = d.list(const ['students', 'items']);
                        if (rows.isEmpty) {
                          return SingleChildScrollView(
                            padding: const EdgeInsets.only(top: 24),
                            child: FriendlyEmpty(
                              area: Area.marigold,
                              title: context.tr('No student found'),
                              message: context.tr('Check the spelling, or try the student ID or roll number.'),
                            ),
                          );
                        }
                        return ListView.separated(
                          padding: const EdgeInsets.fromLTRB(16, 2, 16, 24),
                          itemCount: rows.length,
                          separatorBuilder: (_, __) => const SizedBox(height: 10),
                          itemBuilder: (context, i) => StudentDueRow(student: rows[i], onTap: () => _pick(rows[i])),
                        );
                      },
                    ),
                  ),
                ]),
        ),
      ]),
    );
  }
}

/// A student found at the counter: who, which class, and what they still owe.
class StudentDueRow extends StatelessWidget {
  const StudentDueRow({super.key, required this.student, required this.onTap});
  final Json student;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final s = student;
    final t = Theme.of(context);
    final name = jStr(s, ['name'], jName(s));
    final balance = jNum(s, ['balance', 'amountDue']) ?? 0;
    final overdue = (jNum(s, ['overdue']) ?? 0) > 0 || jBool(s, ['overdue']);
    final cls = _classLine(context, s);
    final uid = jStr(s, ['uniqueId']);
    final roll = jStr(s, ['rollNumber']);
    return AppCard(
      key: Key('cash-student-${jStr(s, ['studentId', 'id'])}'),
      padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 12, 12),
      onTap: onTap,
      child: Row(children: [
        Avatar(name: name, radius: 22),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
            if (cls.isNotEmpty) Text(roll.isEmpty ? cls : context.dot([cls, context.tr('Roll no. {n}', {'n': ltrIsolate(roll)})]), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            if (uid.isNotEmpty) Text(idText(uid), maxLines: 1, style: t.textTheme.bodySmall),
          ]),
        ),
        const SizedBox(width: 8),
        AmountSide(children: [
          if (balance > 0) ...[
            Money(balance, color: overdue ? Tone.bad.color(t.colorScheme) : null),
            StatusChip(overdue ? context.tr('Late') : context.tr('To pay'), tone: overdue ? Tone.bad : Tone.warn),
          ] else
            StatusChip(context.tr('All paid'), tone: Tone.good, icon: Icons.check_rounded),
        ]),
        const SizedBox(width: 4),
        const Chevron(),
      ]),
    );
  }
}

/// Step 2: what this student still owes, oldest first; one tap on a bill to take it.
class StudentDuesScreen extends ConsumerStatefulWidget {
  const StudentDuesScreen({super.key, required this.student});

  /// `{studentId, name, uniqueId, className, sectionName}` from the counter search or the dues list.
  final Json student;
  @override
  ConsumerState<StudentDuesScreen> createState() => _StudentDuesScreenState();
}

class _StudentDuesScreenState extends ConsumerState<StudentDuesScreen> {
  final _view = GlobalKey<ResourceViewState>();
  String get _id => jStr(widget.student, ['studentId', 'id']);

  Future<void> _take(Json record, Json student) async {
    final result = await push<CounterResult>(context, CounterPayScreen(record: record, student: student));
    if (!mounted || result == null) return;
    if (result == CounterResult.nextStudent) {
      Navigator.of(context).pop();
    } else {
      _view.currentState?.reload();
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = jStr(widget.student, ['name'], jName(widget.student));
    return Scaffold(
      appBar: AreaAppBar(title: Text(name.isEmpty ? context.tr('Take a fee') : name)),
      body: ResourceView(
        key: _view,
        path: ApiConstants.feeStudent(_id),
        builder: (context, d, refresh) {
          final data = d.map;
          final t = Theme.of(context);
          final student = {...widget.student, ...asJson(data['student']), 'studentId': _id};
          final records = d.list(const ['records']);
          final open = [for (final r in records) if (feeCollectable(r)) r]
            ..sort((a, b) => (jDate(a, ['dueDate']) ?? DateTime(2100)).compareTo(jDate(b, ['dueDate']) ?? DateTime(2100)));
          final payments = jList(data['payments']).take(5).toList();
          final balance = jNum(data, ['totals.balance']) ?? open.fold<num>(0, (a, r) => a + (jNum(r, ['balance']) ?? 0));
          final cls = _classLine(context, student);
          return RefreshIndicator(
            onRefresh: refresh,
            child: ListView(padding: kPagePadding, children: [
              CashPanel(
                tone: balance > 0 ? null : Tone.good,
                child: Row(children: [
                  Avatar(name: name, radius: 24),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(jStr(student, ['name'], name), style: t.textTheme.titleMedium),
                      Text([cls, idText(jStr(student, ['uniqueId']))].where((e) => e.length > 2).dots(context.isUrdu), style: t.textTheme.bodySmall),
                      const SizedBox(height: 8),
                      if (balance > 0) ...[
                        Money(balance, size: 28, key: const Key('dues-balance')),
                        Text(context.tr('still to pay'), style: t.textTheme.bodyMedium),
                      ] else
                        Row(children: [
                          Icon(Icons.check_circle_rounded, color: Tone.good.color(t.colorScheme)),
                          const SizedBox(width: 8),
                          Expanded(child: Text(context.tr('Nothing to pay. All fees are paid.'), style: t.textTheme.titleSmall)),
                        ]),
                    ]),
                  ),
                ]),
              ),
              if (open.isNotEmpty) ...[
                SectionTitle(open.length == 1 ? context.tr('1 bill to pay') : context.tr('{n} bills to pay', {'n': open.length})),
                for (final (i, r) in open.indexed)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 10),
                    child: _OpenBill(record: r, first: i == 0, onTake: () => _take(r, student)),
                  ),
              ],
              if (payments.isNotEmpty) ...[
                SectionTitle(context.tr('Paid before')),
                RowGroup(children: [
                  for (final p in payments)
                    ListRow(
                      area: Area.marigold,
                      icon: Icons.receipt_long_rounded,
                      title: context.dayWords(jDate(p, ['paidAt', 'createdAt'])),
                      subtitle: context.dot([context.tr(payMethodLabel(jStr(p, ['method']))), idText(jStr(p, ['receiptNumber']))]),
                      trailing: Money(jNum(p, ['amount'])),
                      chevron: false,
                      onTap: () => showReceiptSheet(
                        context,
                        {...p, 'source': 'FEE', 'payer': {'name': jStr(student, ['name'], name), 'uniqueId': jStr(student, ['uniqueId'])}},
                        onChanged: () => _view.currentState?.reload(),
                      ),
                    ),
                ]),
              ],
            ]),
          );
        },
      ),
    );
  }
}

class _OpenBill extends StatelessWidget {
  const _OpenBill({required this.record, required this.first, required this.onTake});
  final Json record;

  /// The oldest bill: its button is the solid one.
  final bool first;
  final VoidCallback onTake;
  @override
  Widget build(BuildContext context) {
    final r = record;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final due = jDate(r, ['dueDate']);
    final late = feeDaysLate(due);
    final paid = jNum(r, ['paidAmount']) ?? 0;
    return AppCard(
      key: Key('bill-${jId(r)}'),
      onTap: onTake,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text(billName(context, r), style: t.textTheme.titleSmall)),
          const SizedBox(width: 8),
          Money(jNum(r, ['balance']), size: 18, color: late > 0 ? Tone.bad.color(s) : null),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(
            child: Wrap(spacing: 6, runSpacing: 6, children: [
              late > 0
                  ? StatusChip(late == 1 ? context.tr('1 day late') : context.tr('{n} days late', {'n': late}), tone: Tone.bad)
                  : StatusChip(context.tr('Pay by {date}', {'date': fmtDayMonth(due, context.lang)}), tone: Tone.neutral),
              if (paid > 0) StatusChip(context.tr('{amount} paid', {'amount': moneyInText(paid)}), tone: Tone.good),
            ]),
          ),
          const SizedBox(width: 8),
          first
              ? FilledButton(key: Key('bill-take-${jId(r)}'), style: cashButtonStyle(context, minimumSize: const Size(0, 42)), onPressed: onTake, child: Text(context.tr('Take fee')))
              : OutlinedButton(key: Key('bill-take-${jId(r)}'), style: OutlinedButton.styleFrom(minimumSize: const Size(0, 42)), onPressed: onTake, child: Text(context.tr('Take fee'))),
        ]),
      ]),
    );
  }
}

/// How the pay screen was left after a payment.
enum CounterResult { sameStudent, nextStudent }

/// Step 3: the amount (filled in), how it was paid, its reference, then a clear yes. After
/// saving: the tick, the amount, the receipt number, "Print receipt" and "Next student".
class CounterPayScreen extends ConsumerStatefulWidget {
  const CounterPayScreen({super.key, required this.record, required this.student});
  final Json record;
  final Json student;
  @override
  ConsumerState<CounterPayScreen> createState() => _CounterPayScreenState();
}

class _CounterPayScreenState extends ConsumerState<CounterPayScreen> {
  final _form = GlobalKey<FormState>();
  late final num _balance = jNum(widget.record, ['balance']) ?? 0;
  late final _amount = TextEditingController(text: plainAmount(_balance));
  final _reference = TextEditingController();
  final _note = TextEditingController();
  String _method = 'CASH';
  DateTime? _paidOn;
  bool _busy = false;
  final _guard = WriteGuard();

  /// The saved payment (API answer `{payment, record}`): the page turns into the receipt.
  Json? _saved;

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    _note.dispose();
    super.dispose();
  }

  String get _name => jStr(widget.student, ['name'], jName(widget.record['student']));

  /// After a broken connection: did the server save this payment? The bill itself tells: it
  /// owes [amount] less than when this page opened.
  Future<Json?> _findSaved(num amount) async {
    final studentId = jStr(widget.student, ['studentId', 'id'], jStr(widget.record, ['studentId']));
    final fees = (await ref.read(apiProvider).get(ApiConstants.feeStudent(studentId))).map;
    final bill = jList(fees['records']).where((r) => jId(r) == jId(widget.record)).firstOrNull;
    final left = jNum(bill, ['balance']);
    if (bill == null || left == null) throw const UnclearWrite();
    if (left == _balance) return null;
    final payment = jList(fees['payments']).where((p) => jStr(p, ['feeRecordId']) == jId(bill) && jNum(p, ['amount']) == amount && jStr(p, ['status'], 'COMPLETED') == 'COMPLETED').firstOrNull;
    if (left != _balance - amount || payment == null) throw const UnclearWrite();
    return {'payment': payment, 'record': bill};
  }

  Future<void> _save() async {
    if (_busy) return; // a second tap never pays twice
    FocusScope.of(context).unfocus();
    if (!(_form.currentState?.validate() ?? false)) return;
    final amount = parseAmount(_amount.text)!;
    final yes = await confirm(
      context,
      context.tr('Take {amount} from {name}?', {'amount': moneyInText(amount), 'name': _name}),
      message: context.dot([context.tr(payMethodLabel(_method)), billName(context, widget.record)]),
      yes: context.tr('Yes, received'),
      sticky: true,
    );
    if (!yes || !mounted) return;
    setState(() => _busy = true);
    final saved = await safeWrite(
      context,
      _guard,
      write: () => ref.read(actionsProvider).takeFee(jId(widget.record), amount: amount, method: _method, reference: _reference.text, remarks: _note.text, paidAt: _paidOn),
      findSaved: () => _findSaved(amount),
    );
    final ok = saved != null;
    if (!mounted) return;
    setState(() {
      _busy = false;
      if (ok) _saved = {...saved, 'amount': amount};
    });
    if (ok) {
      Haptics.saved();
      ref.invalidate(cashDrawerProvider);
    } else {
      ref.invalidate(cashDrawerProvider); // the drawer may have been closed meanwhile
    }
  }

  @override
  Widget build(BuildContext context) {
    final saved = _saved;
    if (saved != null) return _receipt(context, saved);
    final r = widget.record;
    final t = Theme.of(context);
    final drawer = ref.watch(cashDrawerProvider);
    // Unknown (still loading, or offline) counts as open: the server has the last word.
    final drawerOpen = !drawer.hasValue || drawerIsOpen(drawer.value!);
    final cash = _method == 'CASH';
    final why = cash && !drawerOpen ? context.tr('The cash drawer is closed. Open the drawer to take cash.') : null;
    final late = feeDaysLate(jDate(r, ['dueDate']));
    final paid = jNum(r, ['paidAmount']) ?? 0;
    final fine = jNum(r, ['fineAmount']) ?? 0;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Take a fee'))),
      bottomNavigationBar: CashActionBar(buttonKey: const Key('counter-save'), label: context.tr('Take payment'), icon: Icons.check_rounded, busy: _busy, why: why, onPressed: _save),
      body: Form(
        key: _form,
        child: FormScroll(padding: kPagePadding, children: [
          CashPanel(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Avatar(name: _name, radius: 22),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(_name, style: t.textTheme.titleMedium),
                    Text([_classLine(context, widget.student), idText(jStr(widget.student, ['uniqueId']))].where((e) => e.length > 2).dots(context.isUrdu), style: t.textTheme.bodySmall),
                  ]),
                ),
              ]),
              const SizedBox(height: 12),
              Text(billName(context, r), style: t.textTheme.bodySmall),
              Wrap(crossAxisAlignment: WrapCrossAlignment.end, spacing: 8, children: [
                Money(_balance, size: 28),
                Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(context.tr('still to pay'), style: t.textTheme.bodyMedium)),
              ]),
              if (late > 0 || paid > 0 || fine > 0) ...[
                const SizedBox(height: 8),
                Wrap(spacing: 6, runSpacing: 6, children: [
                  if (late > 0) StatusChip(late == 1 ? context.tr('1 day late') : context.tr('{n} days late', {'n': late}), tone: Tone.bad),
                  if (paid > 0) StatusChip(context.tr('{amount} paid', {'amount': moneyInText(paid)}), tone: Tone.good),
                  if (fine > 0) StatusChip('${context.tr('Late fine')} ${moneyInText(fine)}', tone: Tone.warn),
                ]),
              ],
            ]),
          ),
          SectionTitle(context.tr('Amount received')),
          AmountField(
            key: const Key('counter-amount'),
            controller: _amount,
            helper: context.tr('Filled in with what is left. Change it for a part payment.'),
            validator: (v) {
              final p = paymentAmountProblem(v ?? '', _balance);
              return p == null ? null : context.tr(p, {'max': fmtMoney(_balance)});
            },
          ),
          SectionTitle(context.tr('Paid by')),
          MethodChips(methods: feePayMethods, value: _method, onChanged: (m) => setState(() => _method = m)),
          const SizedBox(height: 14),
          if (_guard.unsure) const UnsureNotice(),
          if (cash && !drawerOpen) DrawerClosedNotice(onOpened: () => setState(() {})),
          if (!cash) ...[
            TextFormField(
              key: const Key('counter-reference'),
              controller: _reference,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(
                labelText: context.tr('Transaction or slip number'),
                helperText: context.tr('The number on the bank slip, the message or the cheque.'),
                helperMaxLines: 2,
                errorMaxLines: 2,
              ),
              validator: (v) {
                final p = counterPaymentProblem(method: _method, reference: v ?? '', drawerOpen: true);
                return p == null ? null : context.tr(p);
              },
            ),
            const SizedBox(height: 12),
            ListRow(
              key: const Key('counter-date'),
              area: Area.marigold,
              icon: Icons.calendar_today_rounded,
              title: context.tr('Paid on'),
              subtitle: _paidOn == null ? context.tr('Today') : context.fullDateWords(_paidOn),
              onTap: () async {
                final now = DateTime.now();
                final picked = await showDatePicker(context: context, initialDate: _paidOn ?? now, firstDate: now.subtract(const Duration(days: 90)), lastDate: now);
                if (picked != null) setState(() => _paidOn = DateUtils.isSameDay(picked, now) ? null : picked);
              },
            ),
            const SizedBox(height: 4),
          ],
          TextFormField(
            key: const Key('counter-note'),
            controller: _note,
            maxLength: 500,
            decoration: InputDecoration(labelText: '${context.tr('Note')} (${context.tr('optional')})', counterText: ''),
          ),
        ]),
      ),
    );
  }

  Widget _receipt(BuildContext context, Json saved) {
    final t = Theme.of(context);
    final amount = jNum(saved, ['payment.amount', 'amount']) ?? 0;
    final number = jStr(saved, ['payment.receiptNumber', 'receiptNumber']);
    final paymentId = jStr(saved, ['payment.id']);
    final left = jNum(saved, ['record.balance']) ?? (_balance - amount);
    final receipt = {
      ...asJson(saved['payment']),
      'source': 'FEE',
      'amount': amount,
      'receiptNumber': number,
      'method': jStr(saved, ['payment.method'], _method),
      'payer': {'name': _name, 'uniqueId': jStr(widget.student, ['uniqueId'])},
      'detail': jStr(widget.record, ['feeStructure.name']),
      'paidAt': jStr(saved, ['payment.paidAt'], DateTime.now().toIso8601String()),
    };
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(CounterResult.sameStudent);
      },
      child: Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Payment received'))),
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.fromLTRB(24, 20, 24, 20), children: [
            Center(child: DrawnTick(size: 84, color: Tone.good.color(t.colorScheme))),
            const SizedBox(height: 12),
            Center(child: Money(amount, size: 36, key: const Key('counter-done-amount'))),
            const SizedBox(height: 4),
            Semantics(
              liveRegion: true,
              child: Text(context.tr('received from {name}', {'name': _name}), textAlign: TextAlign.center, style: t.textTheme.titleMedium),
            ),
            const SizedBox(height: 14),
            AppCard(
              child: Column(children: [
                if (number.isNotEmpty) CodeRow(context.tr('Receipt number'), number),
                InfoRow(context.tr('Paid by'), context.tr(payMethodLabel(_method))),
                InfoRow(context.tr('For'), billName(context, widget.record)),
                InfoRow(context.tr('Still to pay'), left > 0 ? moneyInText(left) : context.tr('Nothing. This bill is fully paid.')),
              ]),
            ),
            const SizedBox(height: 6),
            Text(context.tr('The family has been told in their app.'), textAlign: TextAlign.center, style: t.textTheme.bodySmall),
            const SizedBox(height: 18),
            if (paymentId.isNotEmpty)
              OutlinedButton.icon(
                key: const Key('counter-print'),
                style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(50)),
                onPressed: () => downloadAndOpenPdf(context, ref, ApiConstants.feePaymentReceiptPdf(paymentId), '${number.isEmpty ? 'receipt' : number}.pdf'),
                icon: const Icon(Icons.print_rounded, size: 20),
                label: Text(context.tr('Print or share receipt')),
              ),
            TextButton.icon(
              key: const Key('counter-copy'),
              onPressed: () async {
                await Clipboard.setData(ClipboardData(text: receiptText(context, receipt, school: ref.read(currentUserProvider)?.schoolName ?? '')));
                if (context.mounted) showToast(context, context.tr('Receipt copied. Paste it in a message.'));
              },
              icon: const Icon(Icons.copy_rounded, size: 18),
              label: Text(context.tr('Copy receipt as text')),
            ),
            const SizedBox(height: 10),
            FilledButton.icon(
              key: const Key('counter-next'),
              style: cashButtonStyle(context, minimumSize: const Size.fromHeight(54)),
              onPressed: () => Navigator.of(context).pop(CounterResult.nextStudent),
              icon: const Icon(Icons.person_search_rounded, size: 22),
              label: Text(context.tr('Next student')),
            ),
            const SizedBox(height: 6),
            TextButton(
              key: const Key('counter-same'),
              onPressed: () => Navigator.of(context).pop(CounterResult.sameStudent),
              child: Text(context.tr('More from {name}', {'name': _name})),
            ),
          ]),
        ),
      ),
    );
  }
}

// ── Unpaid fees ───────────────────────────────────────────────────────────

/// Families whose fee is late: how much, how long, one tap to remind or to take the fee.
class CashDuesScreen extends ConsumerStatefulWidget {
  const CashDuesScreen({super.key});
  @override
  ConsumerState<CashDuesScreen> createState() => _CashDuesScreenState();
}

class _CashDuesScreenState extends ConsumerState<CashDuesScreen> {
  String _search = '';
  final _reminded = <String>{};
  final _list = GlobalKey<PagedListState>();

  Future<void> _remind(Json d) async {
    final id = jStr(d, ['studentId']);
    final record = jStr(d, ['fees.0.feeRecordId']);
    final name = jStr(d, ['name']);
    if (record.isEmpty) return;
    if (!await confirm(context, context.tr('Send a fee reminder to the family of {name}?', {'name': name}), yes: context.tr('Send reminder'))) return;
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).remindFeeRecord(record), success: context.tr('Reminder sent'));
    if (ok && mounted) setState(() => _reminded.add(id));
  }

  Future<void> _remindAll() async {
    if (!await confirm(context, context.tr('Send a reminder to every family with unpaid fees?'),
        message: context.tr('Each family gets one message in their app.'), yes: context.tr('Send to all'))) {
      return;
    }
    if (!mounted) return;
    await guard(context, () => ref.read(actionsProvider).remindAllDefaulters(), success: context.tr('Reminders sent'));
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Unpaid fees'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 4),
          child: CashSearchField(hint: context.tr('Student name, ID or roll no.'), onChanged: (v) => setState(() => _search = v)),
        ),
        Expanded(
          child: PagedList(
            key: _list,
            path: ApiConstants.feeDefaulters,
            refreshOn: AppActions.moneyMoved,
            query: {'search': _search},
            hints: const ['items', 'defaulters'],
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
            emptyBuilder: (context) => FriendlyEmpty(
              area: Area.marigold,
              title: _search.isEmpty ? context.tr('No late fees') : context.tr('No student found'),
              message: _search.isEmpty ? context.tr('Every family has paid what was due. Well done!') : context.tr('Check the spelling, or try the student ID or roll number.'),
            ),
            headerBuilder: (context, total) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, children: [
                Text(total == 1 ? context.tr('1 family is late') : context.tr('{n} families are late', {'n': fmtCount(total)}), style: t.textTheme.titleSmall),
                TextButton.icon(key: const Key('dues-remind-all'), onPressed: _remindAll, icon: const Icon(Icons.campaign_rounded, size: 18), label: Text(context.tr('Remind all'))),
              ]),
            ),
            itemBuilder: (context, d, reload) {
              final id = jStr(d, ['studentId']);
              final days = jInt(d, ['daysOverdue']);
              final reminded = _reminded.contains(id);
              return AppCard(
                key: Key('due-$id'),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Avatar(name: jStr(d, ['name']), radius: 22),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(jStr(d, ['name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
                        Text(_classLine(context, d), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                        Text(idText(jStr(d, ['uniqueId'])), maxLines: 1, style: t.textTheme.bodySmall),
                      ]),
                    ),
                    const SizedBox(width: 8),
                    AmountSide(children: [
                      Money(jNum(d, ['amountDue']), color: Tone.bad.color(t.colorScheme)),
                      StatusChip(days <= 1 ? context.tr('1 day late') : context.tr('{n} days late', {'n': days}), tone: Tone.bad),
                    ]),
                  ]),
                  const SizedBox(height: 10),
                  Row(children: [
                    Expanded(
                      child: OutlinedButton.icon(
                        key: Key('due-remind-$id'),
                        style: OutlinedButton.styleFrom(minimumSize: const Size(0, 42), padding: const EdgeInsets.symmetric(horizontal: 8)),
                        onPressed: reminded ? null : () => _remind(d),
                        icon: Icon(reminded ? Icons.check_rounded : Icons.notifications_active_rounded, size: 18),
                        label: FittedBox(fit: BoxFit.scaleDown, child: Text(reminded ? context.tr('Reminded') : context.tr('Remind'))),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Expanded(
                      child: FilledButton.icon(
                        key: Key('due-take-$id'),
                        style: cashButtonStyle(context, minimumSize: const Size(0, 42)).copyWith(padding: const WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 8))),
                        onPressed: () async {
                          await push(context, StudentDuesScreen(student: {...d, 'className': jStr(d, ['class.name']), 'sectionName': jStr(d, ['section.name'])}));
                          reload();
                        },
                        icon: const Icon(Icons.payments_rounded, size: 18),
                        label: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('Take fee'))),
                      ),
                    ),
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

// ── Receipts and take-back requests ───────────────────────────────────────

/// The cashier's own receipts of a day (from the day book), and the take-back requests.
class CashReceiptsScreen extends StatelessWidget {
  const CashReceiptsScreen({super.key});
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Receipts')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Receipts')), Tab(text: context.tr('Take-back requests'))]),
          ),
          body: const TabBarView(children: [DayReceiptsView(), ReversalsView()]),
        ),
      );
}

/// The receipts of one day with the day's total on top. For a cashier the API returns only
/// their own; for the office, everybody's.
class DayReceiptsView extends StatefulWidget {
  const DayReceiptsView({super.key});
  @override
  State<DayReceiptsView> createState() => _DayReceiptsViewState();
}

class _DayReceiptsViewState extends State<DayReceiptsView> with AutomaticKeepAliveClientMixin {
  DateTime _day = DateUtils.dateOnly(DateTime.now());
  final _view = GlobalKey<ResourceViewState>();

  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final t = Theme.of(context);
    return Column(children: [
      DayPicker(day: _day, onChanged: (d) => setState(() => _day = d)),
      Expanded(
        child: ResourceView(
          key: _view,
          path: ApiConstants.cashDaybook,
          refreshOn: AppActions.moneyMoved,
          query: {'date': fmtApiDate(_day)},
          builder: (context, d, refresh) {
            final receipts = jList(d.map['receipts']);
            final totals = asJson(d.map['totals']);
            if (receipts.isEmpty) {
              return SingleChildScrollView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.only(top: 24),
                child: FriendlyEmpty(
                  area: Area.marigold,
                  title: context.tr('No receipts on this day'),
                  message: context.tr('Every payment you take appears here with its receipt.'),
                ),
              );
            }
            return RefreshIndicator(
              onRefresh: refresh,
              child: ListView(padding: const EdgeInsets.fromLTRB(16, 0, 16, 24), children: [
                CashPanel(
                  child: Row(children: [
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(context.tr('Received'), style: t.textTheme.labelLarge),
                        Money(jNum(totals, ['received']), size: 24, key: const Key('receipts-total')),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      Text(receipts.length == 1 ? context.tr('1 receipt') : context.tr('{n} receipts', {'n': receipts.length}), style: t.textTheme.bodySmall),
                      Text(context.tr('Cash {amount}', {'amount': moneyInText(jNum(totals, ['cash']))}), style: t.textTheme.bodySmall),
                    ]),
                  ]),
                ),
                const SizedBox(height: 12),
                RowGroup(children: [
                  for (final r in receipts) ReceiptRow(receipt: r, onTap: () => showReceiptSheet(context, r, onChanged: () => _view.currentState?.reload())),
                ]),
              ]),
            );
          },
        ),
      ),
    ]);
  }
}

/// Take-back requests: a cashier sees their own and how the office decided; the office sees
/// all and decides ([onDecide] set).
class ReversalsView extends StatefulWidget {
  const ReversalsView({super.key, this.onDecide});

  /// Office only: approve (`true`) or reject a waiting request. Returns true when it was done.
  final Future<bool> Function(BuildContext context, Json reversal, bool approve)? onDecide;
  @override
  State<ReversalsView> createState() => _ReversalsViewState();
}

class _ReversalsViewState extends State<ReversalsView> with AutomaticKeepAliveClientMixin {
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final office = widget.onDecide != null;
    return PagedList(
      path: ApiConstants.cashReversals,
      refreshOn: AppActions.moneyMoved,
      hints: const ['reversals', 'items'],
      // Waiting ones first, then the newest.
      sort: (a, b) {
        final pa = jStr(a, ['status']) == 'PENDING' ? 0 : 1, pb = jStr(b, ['status']) == 'PENDING' ? 0 : 1;
        return pa != pb ? pa - pb : (jStr(b, ['createdAt'])).compareTo(jStr(a, ['createdAt']));
      },
      emptyBuilder: (context) => FriendlyEmpty(
        area: Area.marigold,
        title: context.tr('No take-back requests'),
        message: office
            ? context.tr('When a cashier asks to take a wrong receipt back, it appears here for your decision.')
            : context.tr('Gave a wrong receipt? Open it under Receipts and tap "Ask to take back".'),
      ),
      itemBuilder: (context, r, reload) => ReversalCard(
        reversal: r,
        onDecide: office && jStr(r, ['status']) == 'PENDING'
            ? (approve) async {
                if (await widget.onDecide!(context, r, approve)) reload();
              }
            : null,
      ),
    );
  }
}

class ReversalCard extends StatelessWidget {
  const ReversalCard({super.key, required this.reversal, this.onDecide});
  final Json reversal;
  final ValueChanged<bool>? onDecide;
  @override
  Widget build(BuildContext context) {
    final r = reversal;
    final t = Theme.of(context);
    final (label, tone) = reversalStatus(jStr(r, ['status']));
    final note = jStr(r, ['decisionNote']);
    final decided = jStr(r, ['decidedBy.name']);
    return AppCard(
      key: Key('reversal-${jId(r)}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(jStr(r, ['payer.name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
              Text(context.dot([idText(jStr(r, ['receiptNumber'])), context.tr(payMethodLabel(jStr(r, ['method'])))]), style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 8),
          AmountSide(share: 0.42, children: [
            Money(jNum(r, ['amount']), struck: jStr(r, ['status']) == 'APPROVED'),
            StatusChip(context.tr(label), tone: tone),
          ]),
        ]),
        const SizedBox(height: 8),
        // The label on its own line: a reason typed in English never tangles with an Urdu label.
        Text(context.tr('Reason'), style: t.textTheme.labelSmall),
        // Written by a person: its own script decides the direction (a full stop stays at its end).
        SizedBox(width: double.infinity, child: Text(jStr(r, ['reason']), textAlign: appStart(context), textDirection: textDirectionOf(jStr(r, ['reason'])), style: writtenStyle(context, t.textTheme.bodyMedium, jStr(r, ['reason'])))),
        const SizedBox(height: 2),
        Text(
          context.dot([context.tr('Asked by {name}', {'name': jStr(r, ['requestedBy.name'])}), context.dayTimeWords(jDate(r, ['createdAt']))]),
          style: t.textTheme.bodySmall,
        ),
        if (decided.isNotEmpty)
          Text(context.dot([context.tr('Decided by {name}', {'name': decided}), if (note.isNotEmpty) note]), style: t.textTheme.bodySmall),
        if (onDecide != null) ...[
          const SizedBox(height: 10),
          Row(children: [
            Expanded(
              child: OutlinedButton(
                key: Key('reversal-reject-${jId(r)}'),
                style: OutlinedButton.styleFrom(minimumSize: const Size(0, 44), padding: const EdgeInsets.symmetric(horizontal: 6)),
                onPressed: () => onDecide!(false),
                child: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('Keep the receipt'))),
              ),
            ),
            const SizedBox(width: 10),
            Expanded(
              child: FilledButton(
                key: Key('reversal-approve-${jId(r)}'),
                style: cashButtonStyle(context, minimumSize: const Size(0, 44)).copyWith(padding: const WidgetStatePropertyAll(EdgeInsets.symmetric(horizontal: 6))),
                onPressed: () => onDecide!(true),
                child: FittedBox(fit: BoxFit.scaleDown, child: Text(context.tr('Take it back'))),
              ),
            ),
          ]),
        ],
      ]),
    );
  }
}

// ── Canteen top-ups and library fines ─────────────────────────────────────

class CashOtherScreen extends StatelessWidget {
  const CashOtherScreen({super.key});
  @override
  Widget build(BuildContext context) => DefaultTabController(
        length: 2,
        child: Scaffold(
          appBar: AreaAppBar(
            title: Text(context.tr('Canteen and library')),
            bottom: TabBar(tabs: [Tab(text: context.tr('Canteen top-up')), Tab(text: context.tr('Library fines'))]),
          ),
          body: const TabBarView(children: [_WalletsView(), _FinesView()]),
        ),
      );
}

class _WalletsView extends ConsumerStatefulWidget {
  const _WalletsView();
  @override
  ConsumerState<_WalletsView> createState() => _WalletsViewState();
}

class _WalletsViewState extends ConsumerState<_WalletsView> with AutomaticKeepAliveClientMixin {
  String _search = '';
  @override
  bool get wantKeepAlive => true;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final t = Theme.of(context);
    return Column(children: [
      Padding(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
        child: CashSearchField(hint: context.tr('Student name, ID or roll no.'), onChanged: (v) => setState(() => _search = v)),
      ),
      Expanded(
        child: PagedList(
          path: ApiConstants.cashWallets,
          refreshOn: AppActions.moneyMoved,
          query: {'search': _search},
          hints: const ['wallets', 'items'],
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
          emptyBuilder: (context) => FriendlyEmpty(
            area: Area.clay,
            title: context.tr('No student found'),
            message: context.tr('Search for the student whose canteen money you are taking.'),
          ),
          itemBuilder: (context, w, reload) {
            final id = jStr(w, ['studentId']);
            return AppCard(
              key: Key('wallet-$id'),
              padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 12, 10),
              onTap: () async {
                final done = await showModalBottomSheet<bool>(context: context, isScrollControlled: true, showDragHandle: true, builder: (_) => _TopUpSheet(wallet: w));
                if (done == true) reload();
              },
              child: Row(children: [
                Avatar(name: jStr(w, ['name']), radius: 20),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(jStr(w, ['name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                    Text(_classLine(context, w), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                  ]),
                ),
                const SizedBox(width: 8),
                AmountSide(children: [
                  Money(jNum(w, ['balance'])),
                  Text(context.tr('in the wallet'), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall),
                ]),
                const SizedBox(width: 4),
                const Chevron(),
              ]),
            );
          },
        ),
      ),
    ]);
  }
}

class _TopUpSheet extends ConsumerStatefulWidget {
  const _TopUpSheet({required this.wallet});
  final Json wallet;
  @override
  ConsumerState<_TopUpSheet> createState() => _TopUpSheetState();
}

class _TopUpSheetState extends ConsumerState<_TopUpSheet> {
  final _amount = TextEditingController();
  final _reference = TextEditingController();
  String _method = 'CASH';
  bool _busy = false;
  String? _error;
  final _guard = WriteGuard();

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_busy) return;
    final amount = parseAmount(_amount.text);
    if (amount == null) return setState(() => _error = context.tr('Enter the amount you received'));
    final problem = counterPaymentProblem(method: _method, reference: _reference.text, drawerOpen: true);
    if (problem != null) return setState(() => _error = context.tr(problem));
    setState(() {
      _busy = true;
      _error = null;
    });
    final name = jStr(widget.wallet, ['name']);
    final before = jNum(widget.wallet, ['balance']) ?? 0;
    final saved = await safeWrite(
      context,
      _guard,
      write: () => ref.read(actionsProvider).cashTopUpWallet(jStr(widget.wallet, ['studentId']), amount: amount, method: _method, reference: _reference.text),
      // The wallet itself tells: it holds [amount] more than when this sheet opened.
      findSaved: () async {
        final rows = (await ref.read(apiProvider).get(ApiConstants.cashWallets, query: {'search': jStr(widget.wallet, ['uniqueId'])})).list();
        final now = jNum(rows.where((w) => jStr(w, ['studentId']) == jStr(widget.wallet, ['studentId'])).firstOrNull, ['balance']);
        if (now == null) throw const UnclearWrite();
        if (now == before) return null;
        if (now != before + amount) throw const UnclearWrite();
        return {'balance': now};
      },
    );
    if (!mounted) return;
    setState(() => _busy = false);
    ref.invalidate(cashDrawerProvider);
    if (saved == null) return;
    Navigator.pop(context, true);
    await showSuccessSheet(
      context,
      area: Area.clay,
      title: context.tr('{amount} added for {name}', {'amount': moneyInText(amount), 'name': name}),
      message: context.tr('Canteen wallet now: {amount}', {'amount': moneyInText(jNum(saved, ['balance']))}),
    );
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final drawer = ref.watch(cashDrawerProvider);
    final closed = _method == 'CASH' && drawer.hasValue && !drawerIsOpen(drawer.value!);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(context.tr('Canteen money for {name}', {'name': jStr(widget.wallet, ['name'])}), style: t.textTheme.titleLarge),
            Text(context.tr('In the wallet now: {amount}', {'amount': moneyInText(jNum(widget.wallet, ['balance']))}), style: t.textTheme.bodyMedium),
            const SizedBox(height: 14),
            AmountField(key: const Key('topup-amount'), controller: _amount, autofocus: true),
            const SizedBox(height: 10),
            Wrap(spacing: 8, children: [
              for (final v in const [100, 200, 500, 1000])
                ActionChip(key: Key('topup-quick-$v'), label: Text(ltr('+$v')), onPressed: () => setState(() => _amount.text = plainAmount((parseAmount(_amount.text) ?? 0) + v))),
            ]),
            const SizedBox(height: 12),
            MethodChips(methods: feePayMethods.take(4).toList(), value: _method, onChanged: (m) => setState(() => _method = m)),
            if (_method != 'CASH') ...[
              const SizedBox(height: 12),
              TextField(key: const Key('topup-reference'), controller: _reference, textDirection: TextDirection.ltr, decoration: InputDecoration(labelText: context.tr('Transaction or slip number'))),
            ],
            if (closed) ...[const SizedBox(height: 12), DrawerClosedNotice(onOpened: () => setState(() {}))],
            if (_guard.unsure) const Padding(padding: EdgeInsets.only(top: 12), child: UnsureNotice()),
            if (_error != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_error!, style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.error))),
            const SizedBox(height: 16),
            FilledButton.icon(
              key: const Key('topup-save'),
              style: cashButtonStyle(context, minimumSize: const Size.fromHeight(52)),
              onPressed: _busy || closed ? null : _save,
              icon: const Icon(Icons.check_rounded, size: 20),
              label: Text(context.tr('Add to wallet')),
            ),
          ]),
        ),
      ),
    );
  }
}

class _FinesView extends ConsumerStatefulWidget {
  const _FinesView();
  @override
  ConsumerState<_FinesView> createState() => _FinesViewState();
}

class _FinesViewState extends ConsumerState<_FinesView> with AutomaticKeepAliveClientMixin {
  String _search = '';
  final _busy = <String>{};
  @override
  bool get wantKeepAlive => true;

  Future<void> _take(Json fine, VoidCallback reload) async {
    final id = jStr(fine, ['loanId']);
    final name = jStr(fine, ['borrower.name']);
    final amount = jNum(fine, ['fine']) ?? 0;
    if (_busy.contains(id)) return;
    if (!await confirm(context, context.tr('Take {amount} from {name}?', {'amount': moneyInText(amount), 'name': name}),
        message: context.tr('Library fine, in cash.'), yes: context.tr('Yes, received'), sticky: true)) {
      return;
    }
    if (!mounted) return;
    setState(() => _busy.add(id));
    final ok = await guard(context, () => ref.read(actionsProvider).payLibraryFine(id));
    if (!mounted) return;
    setState(() => _busy.remove(id));
    ref.invalidate(cashDrawerProvider);
    reload(); // also after a failure: when the answer was lost, a paid fine leaves the list
    if (!ok) return;
    await showSuccessSheet(context, area: Area.clay, title: context.tr('{amount} received from {name}', {'amount': moneyInText(amount), 'name': name}), message: context.tr('The library fine is paid.'));
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final t = Theme.of(context);
    final drawer = ref.watch(cashDrawerProvider);
    final closed = drawer.hasValue && !drawerIsOpen(drawer.value!);
    return Column(children: [
      if (closed) const AwayWhileTyping(child: Padding(padding: EdgeInsets.fromLTRB(16, 12, 16, 0), child: DrawerClosedNotice())),
      Padding(
        key: const ValueKey('search-row'),
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 4),
        child: CashSearchField(hint: context.tr('Name or book'), onChanged: (v) => setState(() => _search = v)),
      ),
      Expanded(
        child: PagedList(
          path: ApiConstants.cashFines,
          refreshOn: AppActions.moneyMoved,
          query: {'search': _search},
          hints: const ['fines', 'items'],
          padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
          emptyBuilder: (context) => FriendlyEmpty(
            area: Area.clay,
            title: context.tr('No unpaid library fines'),
            message: context.tr('Fines for late or damaged books appear here until they are paid.'),
          ),
          itemBuilder: (context, f, reload) {
            final id = jStr(f, ['loanId']);
            return AppCard(
              key: Key('fine-$id'),
              padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 12, 10),
              child: Row(children: [
                const AreaIcon.soft(Area.clay, Icons.local_library_rounded),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(jStr(f, ['borrower.name']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleSmall),
                    Text(jStr(f, ['book', 'book.title']), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
                    Money(jNum(f, ['fine'])),
                  ]),
                ),
                const SizedBox(width: 8),
                FilledButton(
                  key: Key('fine-take-$id'),
                  style: cashButtonStyle(context, minimumSize: const Size(0, 42)),
                  onPressed: closed || _busy.contains(id) ? null : () => _take(f, reload),
                  child: Text(context.tr('Take fine')),
                ),
              ]),
            );
          },
        ),
      ),
    ]);
  }
}
