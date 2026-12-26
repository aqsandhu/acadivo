/// Principal + administration: the school's fee desk.
///
/// * [FeeRecordsScreen] — "Fee collection": find a student, see what is still
///   to come and receive a payment in three taps.
/// * [ReceivePaymentScreen] — amount (filled in), how it was paid, save.
/// * [FeeDefaultersScreen] — families with late fees: remind or call.
/// * [FeeSummaryScreen] — the money report of the school.
library;

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../common/json_report.dart';
import '../common/report_charts.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'fees_screen.dart';

// ── Shared pieces ─────────────────────────────────────────────────────────

String _classOf(Json r) => [
      jStr(r, ['student.class.name', 'class.name', 'className']),
      jStr(r, ['student.section.name', 'section.name', 'sectionName']),
    ].where((e) => e.isNotEmpty).join(' - ');

/// What a bill is for, short: its month ("Dec 2026") or else the fee's name.
String _billName(BuildContext context, Json r) {
  final period = jStr(r, ['period']);
  if (RegExp(r'^\d{4}-\d{2}$').hasMatch(period)) return '${fmtMonthShort(period, context.lang)} ${ltr(period.substring(0, 4))}';
  return jStr(r, ['feeStructure.name'], context.tr('Fee'));
}

/// An amount as a left-to-right block in the heading font.
class _Amount extends StatelessWidget {
  const _Amount(this.value, {this.size = 16, this.color});
  final num? value;
  final double size;
  final Color? color;
  @override
  Widget build(BuildContext context) => Text(fmtMoney(value),
      textDirection: TextDirection.ltr,
      style: TextStyle(
          fontFamily: AppTheme.headingFont,
          fontSize: size,
          height: 1.25,
          fontWeight: FontWeight.w600,
          color: color ?? Theme.of(context).colorScheme.onSurface,
          fontFeatures: const [FontFeature.tabularFigures()]));
}

/// Search box of a list page ("Search by name or ID"); calls [onChanged]
/// shortly after the user stops typing.
class _SearchField extends StatefulWidget {
  const _SearchField({required this.hint, required this.onChanged});
  final String hint;
  final ValueChanged<String> onChanged;
  @override
  State<_SearchField> createState() => _SearchFieldState();
}

class _SearchFieldState extends State<_SearchField> {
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
    _debounce = Timer(const Duration(milliseconds: 400), () => widget.onChanged(v.trim()));
  }

  @override
  Widget build(BuildContext context) => TextField(
        key: const Key('fee-search'),
        controller: _c,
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

// ── Fee collection ────────────────────────────────────────────────────────

/// What the fee collection list shows. [unpaid] (the default) is every bill
/// with money still to come, the late ones first.
enum FeeFilter {
  unpaid('Unpaid'),
  overdue('Overdue'),
  partial('Part paid'),
  paid('Paid'),
  all('All');

  const FeeFilter(this.label);

  /// English label (translated when shown).
  final String label;
}

/// The API statuses a [filter] asks for, in the order they are listed
/// (`''` = no status filter). The API takes one status per request, so
/// "Unpaid" is read as late bills, then part-paid ones, then those not yet due.
List<String> feeStatusesFor(FeeFilter filter) => switch (filter) {
      FeeFilter.unpaid => const ['OVERDUE', 'PARTIAL', 'UNPAID'],
      FeeFilter.overdue => const ['OVERDUE'],
      FeeFilter.partial => const ['PARTIAL'],
      FeeFilter.paid => const ['PAID'],
      FeeFilter.all => const [''],
    };

/// True when a payment can still be received for [record].
bool feeCollectable(Json record) {
  final status = jStr(record, ['status']);
  return status != 'PAID' && status != 'WAIVED' && (jNum(record, ['balance']) ?? 0) > 0;
}

/// Whole days [due] lies before [today] (0 when it is not late).
int feeDaysLate(DateTime? due, [DateTime? today]) {
  if (due == null) return 0;
  final now = DateUtils.dateOnly(today ?? DateTime.now());
  final d = now.difference(DateUtils.dateOnly(due)).inDays;
  return d > 0 ? d : 0;
}

/// Administration: fee bills with search and "receive payment". The parent
/// and the student see the payment in their app immediately.
class FeeRecordsScreen extends ConsumerStatefulWidget {
  const FeeRecordsScreen({super.key});
  @override
  ConsumerState<FeeRecordsScreen> createState() => _FeeRecordsScreenState();
}

class _FeeRecordsScreenState extends ConsumerState<FeeRecordsScreen> {
  FeeFilter _filter = FeeFilter.unpaid;
  String _search = '';
  final _list = GlobalKey<_FeeBillListState>();

  Future<void> _receive(Json record) async {
    final again = await push<bool>(context, ReceivePaymentScreen(record: record));
    if (again != null) _list.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final role = ref.watch(currentUserProvider)?.role;
    final canCollect = role == UserRole.admin || role == UserRole.principal;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Fee collection'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 0),
          child: _SearchField(hint: context.tr('Search by student name, ID or roll no.'), onChanged: (v) => setState(() => _search = v)),
        ),
        SizedBox(
          height: 56,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
            children: [
              for (final f in FeeFilter.values)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: ChoiceChip(
                    key: Key('fee-filter-${f.name}'),
                    label: Text(context.tr(f.label)),
                    selected: _filter == f,
                    onSelected: (_) => setState(() => _filter = f),
                  ),
                ),
            ],
          ),
        ),
        Expanded(
          child: _FeeBillList(
            key: _list,
            filter: _filter,
            search: _search,
            onReceive: canCollect ? _receive : null,
          ),
        ),
      ]),
    );
  }
}

/// The bills of one [filter] + [search], loaded page by page through the
/// filter's statuses in turn. Shows what is still to come on top.
class _FeeBillList extends ConsumerStatefulWidget {
  const _FeeBillList({super.key, required this.filter, required this.search, this.onReceive});
  final FeeFilter filter;
  final String search;
  final ValueChanged<Json>? onReceive;
  @override
  ConsumerState<_FeeBillList> createState() => _FeeBillListState();
}

class _FeeBillListState extends ConsumerState<_FeeBillList> {
  static const _pageSize = 30;
  final _scroll = ScrollController();
  final _rows = <Json>[];
  List<String> _statuses = const [];

  /// Which status is being read, and the next page of it.
  int _statusAt = 0;
  int _page = 1;
  int _bills = 0;
  num _balance = 0;
  bool _loading = false;
  bool _done = false;
  bool _fromCache = false;
  Object? _error;
  int _seq = 0;

  @override
  void initState() {
    super.initState();
    _scroll.addListener(() {
      if (!_done && !_loading && _scroll.position.extentAfter < 500) _more();
    });
    reload();
  }

  @override
  void didUpdateWidget(_FeeBillList old) {
    super.didUpdateWidget(old);
    if (old.filter != widget.filter || old.search != widget.search) reload();
  }

  @override
  void dispose() {
    _scroll.dispose();
    super.dispose();
  }

  Map<String, dynamic> _query(String status, int page) => {'status': status, 'search': widget.search, 'page': page, 'limit': _pageSize};

  /// Starts again: the first page of every status at once (that also gives
  /// the totals for the line on top).
  Future<void> reload() async {
    final seq = ++_seq;
    _statuses = feeStatusesFor(widget.filter);
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final repo = ref.read(repoProvider);
      final first = await Future.wait([for (final s in _statuses) repo.fetch(ApiConstants.feeRecords, query: _query(s, 1))]);
      if (!mounted || seq != _seq) return;
      setState(() {
        _rows.clear();
        _bills = 0;
        _balance = 0;
        _fromCache = first.any((c) => c.fromCache);
        var more = -1;
        for (var i = 0; i < first.length; i++) {
          final c = first[i];
          final rows = c.list(const ['records', 'feeRecords']);
          _bills += jInt(c.meta, ['total'], rows.length);
          _balance += jNum(c.meta, ['totals.balance']) ?? rows.fold<num>(0, (a, r) => a + (jNum(r, ['balance']) ?? 0));
          // Rows are shown status by status: stop at the first status that has more pages.
          if (more < 0) {
            _rows.addAll(rows);
            if (c.totalPages > 1 && !c.fromCache) more = i;
          }
        }
        _statusAt = more < 0 ? _statuses.length : more;
        _page = 2;
        _done = more < 0;
        _loading = false;
      });
    } catch (e) {
      if (!mounted || seq != _seq) return;
      setState(() {
        _error = e;
        _loading = false;
      });
    }
  }

  Future<void> _more() async {
    if (_statusAt >= _statuses.length) return;
    final seq = _seq;
    setState(() => _loading = true);
    try {
      final c = await ref.read(repoProvider).fetch(ApiConstants.feeRecords, query: _query(_statuses[_statusAt], _page), cache: false);
      if (!mounted || seq != _seq) return;
      final known = _rows.map(jId).toSet();
      setState(() {
        _rows.addAll(c.list(const ['records', 'feeRecords']).where((r) => !known.contains(jId(r))));
        if (_page < c.totalPages) {
          _page++;
        } else {
          // This status is finished: the first page of the next one was read in [reload];
          // read it again from page 1 (duplicates are dropped) so no bill is skipped.
          _statusAt++;
          _page = 1;
          _done = _statusAt >= _statuses.length;
        }
        _loading = false;
      });
    } catch (_) {
      if (mounted && seq == _seq) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_rows.isEmpty && _loading) return const SkeletonList();
    if (_rows.isEmpty && _error != null) return ErrorState(error: _error!, onRetry: reload);
    final open = widget.filter == FeeFilter.unpaid || widget.filter == FeeFilter.overdue || widget.filter == FeeFilter.partial;
    final searching = widget.search.isNotEmpty;
    return Column(children: [
      if (_fromCache) const SavedDataStrip(),
      Expanded(
        child: RefreshIndicator(
          onRefresh: reload,
          child: ListView.separated(
            controller: _scroll,
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 2, 16, 24),
            itemCount: _rows.isEmpty ? 1 : _rows.length + 1 + (_done ? 0 : 1),
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              if (_rows.isEmpty) {
                return Padding(
                  padding: const EdgeInsets.only(top: 40),
                  child: FriendlyEmpty(
                    area: Area.marigold,
                    title: searching
                        ? context.tr('No bill found')
                        : open
                            ? context.tr('Nothing to collect')
                            : context.tr('No fee records here'),
                    message: searching
                        ? context.tr('Check the spelling, or try the student ID or roll number.')
                        : open
                            ? context.tr('Every bill in this list is paid. Well done!')
                            : context.tr('Bills appear here when the school makes them.'),
                  ),
                );
              }
              if (i == 0) return _TotalsLine(bills: _bills, balance: _balance, open: open);
              if (i > _rows.length) {
                return const Padding(
                  padding: EdgeInsets.all(16),
                  child: Center(child: SizedBox(width: 24, height: 24, child: CircularProgressIndicator(strokeWidth: 2.4))),
                );
              }
              final r = _rows[i - 1];
              return FeeBillRow(
                record: r,
                onReceive: widget.onReceive != null && feeCollectable(r) ? () => widget.onReceive!(r) : null,
              );
            },
          ),
        ),
      ),
    ]);
  }
}

/// "Rs 47,300 to collect · 12 bills" above the list.
class _TotalsLine extends StatelessWidget {
  const _TotalsLine({required this.bills, required this.balance, required this.open});
  final int bills;
  final num balance;
  final bool open;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(Area.marigold);
    final count = bills == 1 ? context.tr('1 bill') : context.tr('{n} bills', {'n': fmtCount(bills)});
    if (!open || balance <= 0) {
      return Padding(padding: const EdgeInsets.only(top: 2, bottom: 2), child: Text(count, style: t.textTheme.bodySmall));
    }
    return Container(
      key: const Key('fee-totals'),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
      decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(14)),
      child: Row(children: [
        Icon(Icons.account_balance_wallet_rounded, size: 20, color: tone.solid),
        const SizedBox(width: 10),
        Expanded(
          child: Text(context.tr('{amount} to collect', {'amount': moneyInText(balance)}),
              style: t.textTheme.titleSmall?.copyWith(color: tone.text)),
        ),
        Text(count, style: t.textTheme.labelMedium?.copyWith(color: tone.text)),
      ]),
    );
  }
}

/// One fee bill in two lines: who and how much, then how late and the
/// Receive button. Tapping the row shows the whole bill.
class FeeBillRow extends StatelessWidget {
  const FeeBillRow({super.key, required this.record, this.onReceive});
  final Json record;

  /// Null for a paid or waived bill.
  final VoidCallback? onReceive;

  void _details(BuildContext context) => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        showDragHandle: true,
        builder: (c) => SafeArea(
          child: SingleChildScrollView(
            padding: const EdgeInsets.fromLTRB(16, 0, 16, 16),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              FeeRecordCard(record: record, showStudent: true),
              if (onReceive != null) ...[
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: () {
                    Navigator.pop(c);
                    onReceive!();
                  },
                  icon: const Icon(Icons.payments_rounded, size: 20),
                  label: Text(c.tr('Receive payment')),
                ),
              ],
            ]),
          ),
        ),
      );

  @override
  Widget build(BuildContext context) {
    final r = record;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final name = jName(r['student'], jStr(r, ['studentName']));
    final status = jStr(r, ['status'], 'UNPAID');
    final balance = jNum(r, ['balance']) ?? 0;
    final paid = jNum(r, ['paidAmount']) ?? 0;
    final due = jDate(r, ['dueDate']);
    final late = feeCollectable(r) ? feeDaysLate(due) : 0;
    final (chip, tone) = switch (status) {
      'PAID' => (context.tr('Paid'), Tone.good),
      'WAIVED' => (context.tr('Waived'), Tone.info),
      _ when late > 0 => (late == 1 ? context.tr('1 day late') : context.tr('{n} days late', {'n': late}), Tone.bad),
      _ => (context.tr('Due {date}', {'date': fmtDayMonth(due, context.lang)}), Tone.neutral),
    };
    final cls = displayClass(_classOf(r), context.lang);
    final uid = jStr(r, ['student.user.uniqueId', 'uniqueId']);
    return AppCard(
      padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 12, 10),
      onTap: () => _details(context),
      child: Column(children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Avatar(name: name, radius: 22),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
              // The class and the ID each on a line of their own: beside a long amount a dotted line broke after the dot.
              if (cls.length > 2) Text(cls, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall?.copyWith(fontSize: 14, color: s.onSurface.withValues(alpha: 0.78))),
              if (uid.isNotEmpty) Text(idText(uid), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 8),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            _Amount(feeCollectable(r) ? balance : jNum(r, ['finalAmount', 'amount']), color: late > 0 ? Tone.bad.color(s) : null),
            if (feeCollectable(r) && paid > 0)
              // Part paid: "Rs 2,750" (what is left) over "left of Rs 5,500" (the whole bill).
              Text(context.tr('left of {amount}', {'amount': moneyInText(balance + paid)}), key: Key('fee-left-of-${jId(r)}'), style: t.textTheme.labelSmall),
          ]),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          const SizedBox(width: 56),
          StatusChip(chip, tone: tone, icon: status == 'PAID' ? Icons.check_rounded : null),
          const SizedBox(width: 8),
          Expanded(child: Text(_billName(context, r), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall)),
          if (onReceive != null) ...[
            const SizedBox(width: 8),
            // Solid marigold: the one thing to press on this row (a pale button read as switched off).
            FilledButton(
              key: Key('fee-receive-${jId(r)}'),
              style: FilledButton.styleFrom(
                minimumSize: const Size(0, 40),
                padding: const EdgeInsets.symmetric(horizontal: 18),
                tapTargetSize: MaterialTapTargetSize.padded,
                backgroundColor: context.area(Area.marigold).solid,
                foregroundColor: context.area(Area.marigold).on,
              ),
              onPressed: onReceive,
              child: Text(context.tr('Receive')),
            ),
          ],
        ]),
      ]),
    );
  }
}

// ── Receive a payment ─────────────────────────────────────────────────────

const _payMethods = <(String, String, IconData)>[
  ('CASH', 'Cash', Icons.payments_rounded),
  ('BANK_TRANSFER', 'Bank transfer', Icons.account_balance_rounded),
  ('JAZZCASH', 'JazzCash', Icons.phone_iphone_rounded),
  ('EASYPAYSA', 'EasyPaisa', Icons.phone_android_rounded),
  ('CHEQUE', 'Cheque', Icons.edit_document),
];

/// Why [text] cannot be saved as the amount received for a bill with
/// [balance] left: an English sentence to translate, or null when it is fine.
/// (`{max}` in the last one is the balance.)
String? paymentAmountProblem(String text, num balance) {
  final t = text.trim().replaceAll(',', '');
  if (t.isEmpty) return 'Enter the amount you received';
  final v = num.tryParse(t);
  if (v == null || v <= 0) return 'Enter an amount above 0';
  if (v > balance) return 'This is more than what is left ({max})';
  return null;
}

/// Receive a payment for one bill: the amount is filled in with what is
/// left, the method is a row of chips, the rest sits under "More options".
/// Pops `true` when the user wants to receive the next payment, `false`
/// when a payment was saved and they are done.
class ReceivePaymentScreen extends ConsumerStatefulWidget {
  const ReceivePaymentScreen({super.key, required this.record});
  final Json record;
  @override
  ConsumerState<ReceivePaymentScreen> createState() => _ReceivePaymentScreenState();
}

class _ReceivePaymentScreenState extends ConsumerState<ReceivePaymentScreen> {
  final _form = GlobalKey<FormState>();
  late final num _balance = jNum(widget.record, ['balance']) ?? 0;
  late final _amount = TextEditingController(text: _plain(_balance));
  final _reference = TextEditingController();
  final _note = TextEditingController();
  String _method = 'CASH';
  bool _more = false;
  bool _busy = false;

  static String _plain(num v) => v % 1 == 0 ? v.toInt().toString() : v.toString();

  @override
  void dispose() {
    _amount.dispose();
    _reference.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    FocusScope.of(context).unfocus();
    if (!(_form.currentState?.validate() ?? false)) return;
    final amount = num.parse(_amount.text.trim().replaceAll(',', ''));
    final name = jName(widget.record['student'], jStr(widget.record, ['studentName']));
    setState(() => _busy = true);
    Json? saved;
    final ok = await guard(context, () async {
      saved = await ref.read(actionsProvider).receivePayment(jId(widget.record), {
        'amount': amount,
        'method': _method,
        if (_reference.text.trim().isNotEmpty) 'transactionId': _reference.text.trim(),
        if (_note.text.trim().isNotEmpty) 'remarks': _note.text.trim(),
      });
    });
    if (!mounted) return;
    setState(() => _busy = false);
    if (!ok) return;
    final receipt = jStr(saved, ['payment.receiptNumber', 'record.receiptNumber', 'receiptNumber']);
    final left = jNum(saved, ['record.balance']) ?? (_balance - amount);
    final next = await showSuccessSheet(
      context,
      area: Area.marigold,
      title: context.tr('{amount} received from {name}', {'amount': moneyInText(amount), 'name': name}),
      message: [
        if (receipt.isNotEmpty) context.tr('Receipt no. {n}', {'n': ltrIsolate(receipt)}),
        left > 0 ? context.tr('{amount} is still to pay.', {'amount': moneyInText(left)}) : context.tr('This bill is now fully paid.'),
        context.tr('The family has been told in their app.'),
      ].join('\n'),
      nextLabel: context.tr('Receive next payment'),
      nextIcon: Icons.payments_rounded,
    );
    if (mounted) Navigator.of(context).pop(next);
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.record;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(Area.marigold);
    final name = jName(r['student'], jStr(r, ['studentName']));
    final paid = jNum(r, ['paidAmount']) ?? 0;
    final fine = jNum(r, ['fineAmount']) ?? 0;
    final discount = jNum(r, ['discountAmount']) ?? 0;
    final late = feeDaysLate(jDate(r, ['dueDate']));
    final needsReference = _method != 'CASH';
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Receive payment'))),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 8, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
          child: BusyButton(key: const Key('payment-save'), label: context.tr('Save payment'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
        ),
      ),
      body: Form(
        key: _form,
        child: ListView(padding: kPagePadding, children: [
          // Who pays, and for what.
          Container(
            padding: const EdgeInsets.all(16),
            decoration: BoxDecoration(
              color: Color.alphaBlend(tone.soft, AppTheme.cardColor(s)),
              borderRadius: BorderRadius.circular(AppTheme.cardRadius),
              border: Border.all(color: tone.solid.withValues(alpha: 0.18)),
            ),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Avatar(name: name, radius: 22),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(name, style: t.textTheme.titleMedium),
                    Text([context.cls(_classOf(r)), idText(jStr(r, ['student.user.uniqueId']))].where((e) => e.length > 2).dots(context.isUrdu), style: t.textTheme.bodySmall),
                  ]),
                ),
              ]),
              const SizedBox(height: 14),
              Text(jStr(r, ['feeStructure.name'], context.tr('Fee')), style: t.textTheme.bodySmall),
              const SizedBox(height: 2),
              Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                _Amount(_balance, size: 28),
                const SizedBox(width: 8),
                Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(context.tr('still to pay'), style: t.textTheme.bodyMedium)),
              ]),
              const SizedBox(height: 8),
              Wrap(spacing: 6, runSpacing: 6, children: [
                if (late > 0) StatusChip(late == 1 ? context.tr('1 day late') : context.tr('{n} days late', {'n': late}), tone: Tone.bad),
                if (paid > 0) StatusChip(context.tr('{amount} paid', {'amount': moneyInText(paid)}), tone: Tone.good),
                if (fine > 0) StatusChip('${context.tr('Late fine')} ${moneyInText(fine)}', tone: Tone.warn),
                if (discount > 0) StatusChip('${context.tr('Discount')} ${moneyInText(discount)}', tone: Tone.info),
              ]),
            ]),
          ),
          SectionTitle(context.tr('Amount received')),
          TextFormField(
            key: const Key('payment-amount'),
            controller: _amount,
            textDirection: TextDirection.ltr,
            keyboardType: const TextInputType.numberWithOptions(decimal: true),
            inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
            style: const TextStyle(fontFamily: AppTheme.headingFont, fontSize: 24, fontWeight: FontWeight.w600, height: 1.3),
            decoration: InputDecoration(
              prefixIcon: Padding(
                padding: const EdgeInsetsDirectional.only(start: 16, end: 8),
                child: Text('Rs', style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 18, fontWeight: FontWeight.w600, color: s.onSurfaceVariant)),
              ),
              prefixIconConstraints: const BoxConstraints(minWidth: 0, minHeight: 0),
              helperText: context.tr('Filled in with what is left. Change it for a part payment.'),
              helperMaxLines: 2,
              errorMaxLines: 2,
            ),
            validator: (v) {
              final p = paymentAmountProblem(v ?? '', _balance);
              return p == null ? null : context.tr(p, {'max': fmtMoney(_balance)});
            },
          ),
          SectionTitle(context.tr('Paid by')),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final m in _payMethods)
              ChoiceChip(
                key: Key('payment-method-${m.$1}'),
                avatar: Icon(m.$3, size: 18, color: _method == m.$1 ? s.onPrimary : s.onSurfaceVariant),
                showCheckmark: false,
                label: Text(context.tr(m.$2)),
                selected: _method == m.$1,
                onSelected: (_) => setState(() => _method = m.$1),
              ),
          ]),
          const SizedBox(height: 16),
          if (needsReference || _more)
            TextFormField(
              key: const Key('payment-reference'),
              controller: _reference,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(labelText: '${context.tr('Receipt / transaction number')} (${context.tr('optional')})'),
            ),
          if (_more) ...[
            const SizedBox(height: 12),
            TextFormField(
              key: const Key('payment-note'),
              controller: _note,
              maxLength: 500,
              decoration: InputDecoration(labelText: '${context.tr('Note')} (${context.tr('optional')})', counterText: ''),
            ),
          ] else
            Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                key: const Key('payment-more'),
                onPressed: () => setState(() => _more = true),
                icon: const Icon(Icons.expand_more_rounded, size: 20),
                label: Text(context.tr('More options')),
              ),
            ),
        ]),
      ),
    );
  }
}

// ── Fee defaulters ────────────────────────────────────────────────────────

/// Students with late fees (principal + administration): the amount on top,
/// then one row per family with Remind and Call.
class FeeDefaultersScreen extends ConsumerStatefulWidget {
  const FeeDefaultersScreen({super.key});
  @override
  ConsumerState<FeeDefaultersScreen> createState() => _FeeDefaultersScreenState();
}

class _FeeDefaultersScreenState extends ConsumerState<FeeDefaultersScreen> {
  String _search = '';

  /// Students reminded in this visit (their button turns into a tick).
  final _reminded = <String>{};

  Future<void> _remind(Json d) async {
    final role = ref.read(currentUserProvider)?.role;
    final id = jStr(d, ['studentId', 'student.userId', 'userId', 'id']);
    final name = jName(d, jStr(d, ['name']));
    if (!await confirm(context, context.tr('Send a fee reminder to the parents of {name}?', {'name': name}), yes: context.tr('Send reminder'))) return;
    if (!mounted) return;
    final ok = await guard(
      context,
      () => ref.read(actionsProvider).remindDefaulter(id, principal: role == UserRole.principal),
      success: context.tr('Reminder sent'),
    );
    if (ok && mounted) setState(() => _reminded.add(id));
  }

  Future<void> _remindAll() async {
    if (!await confirm(context, context.tr('Send a reminder to every family with unpaid fees?'),
        message: context.tr('Each family gets one notification in their app.'), yes: context.tr('Remind all'))) {
      return;
    }
    if (!mounted) return;
    await guard(context, () => ref.read(actionsProvider).remindAllDefaulters(), success: context.tr('Reminders sent'));
  }

  Future<void> _call(String phone) async {
    final ok = await launchUrl(Uri(scheme: 'tel', path: phone));
    if (!ok && mounted) showToast(context, context.tr('This phone cannot make calls. The number is {n}.', {'n': ltrIsolate(phone)}), error: true);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Fee defaulters'))),
      body: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 8),
          child: _SearchField(hint: context.tr('Search by student name, ID or roll no.'), onChanged: (v) => setState(() => _search = v)),
        ),
        Expanded(
          child: ResourceView(
            path: ApiConstants.feeDefaulters,
            query: {'search': _search, 'limit': 200},
            builder: (context, d, _) {
              final rows = d.list(const ['defaulters', 'students']);
              if (rows.isEmpty) {
                return ListView(padding: const EdgeInsets.only(top: 40), children: [
                  FriendlyEmpty(
                    area: Area.leaf,
                    title: context.tr(_search.isEmpty ? 'No unpaid fees. Well done!' : 'No one found'),
                    message: context.tr(_search.isEmpty ? 'Every family has paid what was due.' : 'Check the spelling, or try the student ID or roll number.'),
                  ),
                ]);
              }
              final more = jInt(d.meta, ['total'], rows.length) - rows.length;
              final total = jNum(d.meta, ['totalOutstanding']) ?? rows.fold<num>(0, (a, r) => a + (jNum(r, ['amountDue', 'outstanding', 'totalDue', 'balance']) ?? 0));
              final count = jInt(d.meta, ['total'], rows.length);
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(16, 0, 16, 24),
                itemCount: rows.length + 1 + (more > 0 ? 1 : 0),
                separatorBuilder: (_, __) => const SizedBox(height: 10),
                itemBuilder: (context, i) => i == 0
                    ? _DefaultersHead(total: total, count: count, onRemindAll: _search.isEmpty ? _remindAll : null)
                    : i > rows.length
                        ? Padding(
                            padding: const EdgeInsets.all(8),
                            child: Text(context.tr('{n} more families. Search by name to find one.', {'n': more}),
                                textAlign: TextAlign.center, style: Theme.of(context).textTheme.bodySmall),
                          )
                        : _DefaulterRow(
                        row: rows[i - 1],
                        reminded: _reminded.contains(jStr(rows[i - 1], ['studentId', 'student.userId', 'userId', 'id'])),
                        onRemind: () => _remind(rows[i - 1]),
                        onCall: _call,
                      ),
              );
            },
          ),
        ),
      ]),
    );
  }
}

class _DefaultersHead extends StatelessWidget {
  const _DefaultersHead({required this.total, required this.count, this.onRemindAll});
  final num total;
  final int count;
  final VoidCallback? onRemindAll;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(Area.marigold);
    return Container(
      key: const Key('defaulters-head'),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Color.alphaBlend(tone.soft, AppTheme.cardColor(s)),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: tone.solid.withValues(alpha: 0.18)),
      ),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          count == 1 ? context.tr('1 family has not paid on time') : context.tr('{n} families have not paid on time', {'n': fmtCount(count)}),
          style: t.textTheme.bodyMedium,
        ),
        const SizedBox(height: 2),
        _Amount(total, size: 28),
        if (onRemindAll != null) ...[
          const SizedBox(height: 12),
          FilledButton.icon(
            key: const Key('defaulters-remind-all'),
            onPressed: onRemindAll,
            icon: const Icon(Icons.notifications_active_rounded, size: 20),
            label: Text(context.tr('Remind all families')),
          ),
        ],
      ]),
    );
  }
}

class _DefaulterRow extends StatelessWidget {
  const _DefaulterRow({required this.row, required this.reminded, required this.onRemind, required this.onCall});
  final Json row;
  final bool reminded;
  final VoidCallback onRemind;
  final ValueChanged<String> onCall;
  @override
  Widget build(BuildContext context) {
    final d = row;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final name = jName(d, jStr(d, ['name', 'studentName']));
    final days = jInt(d, ['daysOverdue', 'maxDaysOverdue']);
    final parents = jList(d['parents']);
    final parent = parents.isEmpty ? null : parents.firstWhere((p) => jBool(p, ['isPrimary']), orElse: () => parents.first);
    final phone = jStr(parent, ['phone']);
    final bills = jInt(d, ['records']);
    return AppCard(
      padding: const EdgeInsetsDirectional.fromSTEB(12, 12, 12, 10),
      child: Column(children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Avatar(name: name, radius: 22),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
              if (_classOf(d).length > 2)
                Text(displayClass(_classOf(d), context.lang), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall?.copyWith(fontSize: 14, color: s.onSurface.withValues(alpha: 0.78))),
              if (jStr(d, ['uniqueId', 'student.user.uniqueId']).isNotEmpty)
                Text(idText(jStr(d, ['uniqueId', 'student.user.uniqueId'])), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
            ]),
          ),
          const SizedBox(width: 8),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            _Amount(jNum(d, ['amountDue', 'outstanding', 'totalDue', 'balance']), color: Tone.bad.color(s)),
            if (bills > 1) Text(context.tr('{n} bills', {'n': bills}), style: t.textTheme.labelSmall),
          ]),
        ]),
        const SizedBox(height: 8),
        Row(children: [
          const SizedBox(width: 56),
          if (days > 0) StatusChip(days == 1 ? context.tr('1 day late') : context.tr('{n} days late', {'n': days}), tone: Tone.bad),
          const Spacer(),
          if (phone.isNotEmpty)
            IconButton.filledTonal(
              tooltip: context.tr('Call {name}', {'name': jStr(parent, ['name'])}),
              onPressed: () => onCall(phone),
              icon: const Icon(Icons.call_rounded, size: 20),
            ),
          const SizedBox(width: 4),
          reminded
              ? Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 8),
                  child: StatusChip(context.tr('Reminded'), tone: Tone.good, icon: Icons.check_rounded),
                )
              : FilledButton.tonal(
                  style: FilledButton.styleFrom(minimumSize: const Size(0, 40), padding: const EdgeInsets.symmetric(horizontal: 14)),
                  onPressed: onRemind,
                  child: Text(context.tr('Remind')),
                ),
        ]),
      ]),
    );
  }
}

// ── Fee summary ───────────────────────────────────────────────────────────

class FeeSummaryScreen extends StatelessWidget {
  const FeeSummaryScreen({super.key});
  @override
  Widget build(BuildContext context) => ReportPage(
        title: context.tr('Fee summary'),
        path: ApiConstants.feeSummary,
        footer: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          SectionTitle(context.tr('Next steps')),
          RowGroup(children: [
            ListRow(
              title: context.tr('Receive a payment'),
              area: Area.marigold,
              icon: Icons.point_of_sale_rounded,
              onTap: () => push(context, const FeeRecordsScreen()),
            ),
            ListRow(
              title: context.tr('See who has not paid'),
              area: Area.marigold,
              icon: Icons.money_off_csred_rounded,
              onTap: () => push(context, const FeeDefaultersScreen()),
            ),
          ]),
        ]),
      );
}
