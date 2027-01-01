/// The cash drawer of a cashier (school or platform), one per day:
///
/// * [CashDrawerScreen] — closed: open it with the float. Open: the cash in it now, cash in,
///   cash out, today's movements, and (last, apart) close it.
/// * [CashEntryScreen] — money in or out that is not a receipt: an expense, a bank deposit.
/// * [CloseDrawerScreen] — count note by note; the server compares; a difference needs a note.
/// * [DrawerHistoryScreen] / [DrawerDetailScreen] — earlier drawers and their closing slip.
///
/// A cashier never confirms their own drawer: the office does (cash_office.dart).
library;

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/api_client.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/attachments.dart';
import '../common/report_charts.dart' show moneyInText;
import '../common/resource.dart';
import '../common/widgets.dart';
import 'cash_common.dart';

class CashDrawerScreen extends ConsumerStatefulWidget {
  const CashDrawerScreen({super.key});
  @override
  ConsumerState<CashDrawerScreen> createState() => _CashDrawerScreenState();
}

class _CashDrawerScreenState extends ConsumerState<CashDrawerScreen> {
  final _view = GlobalKey<ResourceViewState>();

  void _reload() {
    ref.invalidate(cashDrawerProvider);
    _view.currentState?.reload();
  }

  Future<void> _entry(bool out, Json session) async {
    await push<bool>(context, CashEntryScreen(out: out, inDrawer: jNum(session, ['expected'])));
    if (mounted) _reload(); // also after a failure: the drawer may have changed
  }

  Future<void> _close(Json session) async {
    if (await push<bool>(context, CloseDrawerScreen(session: session)) == true) _reload();
  }

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AreaAppBar(
          title: Text(context.tr('Cash drawer')),
          actions: [
            IconButton(
              key: const Key('drawer-history'),
              tooltip: context.tr('Earlier drawers'),
              icon: const Icon(Icons.history_rounded),
              onPressed: () => push(context, const DrawerHistoryScreen()),
            ),
          ],
        ),
        body: ResourceView(
          key: _view,
          path: ApiConstants.cashSessionCurrent,
          refreshOn: AppActions.moneyMoved,
          builder: (context, d, refresh) {
            final session = asJson(d.map['session']);
            final open = jStr(session, ['status']) == 'OPEN';
            return RefreshIndicator(
              onRefresh: refresh,
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: kPagePadding,
                children: open ? _openDrawer(context, session, jList(d.map['entries'])) : _closedDrawer(context, asJson(d.map['lastClosed'])),
              ),
            );
          },
        ),
      );

  List<Widget> _closedDrawer(BuildContext context, Json last) {
    final t = Theme.of(context);
    return [
      DrawerClosedNotice(onOpened: _reload, message: context.tr('Open it to start taking cash today. First count the cash that is already inside.')),
      if (last.isNotEmpty) ...[
        SectionTitle(context.tr('Your last drawer')),
        DrawerSummaryCard(session: last, onTap: () => push(context, DrawerDetailScreen(sessionId: jId(last)))),
        if (jStr(last, ['status']) == 'CLOSED')
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Text(context.tr('Hand the counted cash to the office. They confirm what they received.'), style: t.textTheme.bodySmall),
          ),
      ],
    ];
  }

  List<Widget> _openDrawer(BuildContext context, Json session, List<Json> entries) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    return [
      CashPanel(
        key: const Key('drawer-now'),
        tone: Tone.good,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(Icons.lock_open_rounded, size: 18, color: Tone.good.color(s)),
            const SizedBox(width: 6),
            Expanded(child: Text(context.tr('The drawer is open'), style: t.textTheme.titleSmall?.copyWith(color: Tone.good.color(s)))),
          ]),
          Text(idText(jStr(session, ['number'])), style: t.textTheme.labelSmall),
          const SizedBox(height: 8),
          Money(jNum(session, ['expected']), size: 34, key: const Key('drawer-expected')),
          Text(context.tr('cash in the drawer now'), style: t.textTheme.bodyMedium),
          const Divider(height: 22),
          SumRow(context.tr('Started with'), jNum(session, ['openingFloat'])),
          SumRow(context.tr('Cash taken in'), jNum(session, ['cashIn']), sign: '+', color: Tone.good.color(s)),
          SumRow(context.tr('Cash paid out'), jNum(session, ['cashOut']), sign: '−', color: Tone.bad.color(s)),
          const SizedBox(height: 4),
          Text(context.tr('Opened {when}', {'when': context.dayTimeWords(jDate(session, ['openedAt']))}), style: t.textTheme.bodySmall),
        ]),
      ),
      const SizedBox(height: 12),
      Row(children: [
        Expanded(
          child: _BigAction(
            key: const Key('drawer-cash-in'),
            icon: Icons.south_west_rounded,
            label: context.tr('Cash in'),
            caption: context.tr('Other income'),
            tone: Tone.good,
            onTap: () => _entry(false, session),
          ),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: _BigAction(
            key: const Key('drawer-cash-out'),
            icon: Icons.north_east_rounded,
            label: context.tr('Cash out'),
            caption: context.tr('Expense, bank deposit'),
            tone: Tone.bad,
            onTap: () => _entry(true, session),
          ),
        ),
      ]),
      SectionTitle(context.tr('Today in this drawer')),
      if (entries.isEmpty)
        FriendlyEmpty(compact: true, area: Area.marigold, message: context.tr('Nothing yet. Every cash payment you take appears here.'))
      else
        RowGroup(children: [for (final e in entries) CashEntryRow(entry: e)]),
      const SizedBox(height: 28),
      // Last and apart: it ends the day.
      OutlinedButton.icon(
        key: const Key('drawer-close'),
        style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(52), foregroundColor: Tone.bad.color(s), iconColor: Tone.bad.color(s), side: BorderSide(color: Tone.bad.color(s).withValues(alpha: 0.5))),
        onPressed: () => _close(session),
        icon: const Icon(Icons.lock_rounded, size: 20),
        label: Text(context.tr('Count and close the drawer')),
      ),
      const SizedBox(height: 6),
      Text(context.tr('Do this at the end of your day, before you hand the cash to the office.'), textAlign: TextAlign.center, style: t.textTheme.bodySmall),
    ];
  }
}

class _BigAction extends StatelessWidget {
  const _BigAction({super.key, required this.icon, required this.label, required this.caption, required this.tone, required this.onTap});
  final IconData icon;
  final String label;
  final String caption;
  final Tone tone;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final c = tone.color(t.colorScheme);
    return AppCard(
      onTap: onTap,
      padding: const EdgeInsets.all(12),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Container(
          width: 40,
          height: 40,
          decoration: BoxDecoration(color: tone.soft(t.colorScheme), borderRadius: BorderRadius.circular(12)),
          child: Icon(icon, color: c),
        ),
        const SizedBox(height: 8),
        Text(label, style: t.textTheme.titleSmall),
        Text(caption, maxLines: 2, overflow: TextOverflow.ellipsis, style: t.textTheme.bodySmall),
      ]),
    );
  }
}

/// One movement of a drawer: green in, red out.
class CashEntryRow extends StatelessWidget {
  const CashEntryRow({super.key, required this.entry});
  final Json entry;
  @override
  Widget build(BuildContext context) {
    final e = entry;
    final s = Theme.of(context).colorScheme;
    final out = jStr(e, ['direction']) == 'OUT';
    final source = jStr(e, ['source']);
    final who = jStr(e, ['partyName']);
    final what = jStr(e, ['description']);
    return ListRow(
      key: Key('entry-${jId(e)}'),
      area: Area.marigold,
      icon: cashSourceIcon(source),
      title: who.isNotEmpty ? who : (what.isNotEmpty ? what : context.tr(cashSourceLabel(source))),
      subtitle: context.dot([
        context.tr(cashSourceLabel(source)),
        if (who.isNotEmpty && what.isNotEmpty) what,
        unbroken(fmtTime(jDate(e, ['createdAt']))),
      ]),
      chevron: false,
      subtitleLines: 3,
      trailing: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * 0.36),
        child: FittedBox(
          fit: BoxFit.scaleDown,
          child: Directionality(
            textDirection: TextDirection.ltr,
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              Text(out ? '− ' : '+ ', style: TextStyle(color: (out ? Tone.bad : Tone.good).color(s), fontWeight: FontWeight.w600)),
              Money(jNum(e, ['amount']), color: (out ? Tone.bad : Tone.good).color(s)),
            ]),
          ),
        ),
      ),
    );
  }
}

/// A drawer in one card: its number, state, counted cash and difference.
class DrawerSummaryCard extends StatelessWidget {
  const DrawerSummaryCard({super.key, required this.session, this.onTap, this.showCashier = false, this.action});
  final Json session;
  final VoidCallback? onTap;
  final bool showCashier;

  /// A button under the facts (the office's "Confirm").
  final Widget? action;
  @override
  Widget build(BuildContext context) {
    final x = session;
    final t = Theme.of(context);
    final status = jStr(x, ['status']);
    final (label, tone) = drawerStatus(status);
    final diff = jNum(x, ['difference']);
    final counted = jNum(x, ['counted']);
    final cashier = jStr(x, ['cashier.name']);
    return AppCard(
      key: Key('drawer-${jId(x)}'),
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(showCashier && cashier.isNotEmpty ? cashier : context.dayWords(jDate(x, ['openedAt'])), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.titleMedium),
              Text(
                context.dot([if (showCashier && cashier.isNotEmpty) context.dayWords(jDate(x, ['openedAt'])), ltrIsolate(jStr(x, ['number']))]),
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: t.textTheme.bodySmall,
              ),
            ]),
          ),
          const SizedBox(width: 8),
          AmountSide(children: [
            Money(status == 'CONFIRMED' ? jNum(x, ['receivedAmount']) ?? counted : (counted ?? jNum(x, ['expected']))),
            // Urdu letters rise high: a little air so they do not touch the amount above.
            Padding(
              padding: EdgeInsets.only(top: context.isUrdu ? 4 : 0),
              child: Text(context.tr(status == 'OPEN' ? 'in the drawer' : (status == 'CONFIRMED' ? 'received' : 'counted')), maxLines: 1, overflow: TextOverflow.ellipsis, style: t.textTheme.labelSmall),
            ),
          ]),
        ]),
        const SizedBox(height: 8),
        Wrap(spacing: 6, runSpacing: 6, children: [
          StatusChip(context.tr(label), tone: tone, icon: status == 'CONFIRMED' ? Icons.check_rounded : null),
          if (diff != null && status != 'OPEN') _differenceChip(context, diff),
        ]),
        if (action != null) ...[const SizedBox(height: 10), action!],
      ]),
    );
  }
}

Widget _differenceChip(BuildContext context, num diff) {
  final (words, tone) = differenceWords(diff);
  return StatusChip(context.tr(words, {'amount': moneyInText(diff.abs())}), tone: tone, icon: diff == 0 ? Icons.check_rounded : null);
}

// ── Cash in / cash out ────────────────────────────────────────────────────

const _outKinds = <(String, String, IconData)>[
  ('EXPENSE', 'Expense', Icons.shopping_bag_rounded),
  ('BANK_DEPOSIT', 'Bank deposit', Icons.account_balance_rounded),
  ('REFUND', 'Refund', Icons.reply_rounded),
];

/// Cash that goes into or out of the open drawer and is not a receipt.
class CashEntryScreen extends ConsumerStatefulWidget {
  const CashEntryScreen({super.key, required this.out, this.inDrawer});
  final bool out;

  /// The cash in the drawer when this page opened: more than this cannot be paid out, and
  /// after a broken connection it tells whether the entry was saved.
  final num? inDrawer;
  @override
  ConsumerState<CashEntryScreen> createState() => _CashEntryScreenState();
}

class _CashEntryScreenState extends ConsumerState<CashEntryScreen> {
  final _form = GlobalKey<FormState>();
  final _amount = TextEditingController();
  final _what = TextEditingController();
  final _who = TextEditingController();
  final _reference = TextEditingController();
  late String _source = widget.out ? 'EXPENSE' : 'OTHER_INCOME';
  bool _busy = false;
  final _guard = WriteGuard();

  /// After a broken connection: the drawer itself tells whether the entry was saved.
  Future<Json?> _findSaved(num amount) async {
    final before = widget.inDrawer;
    final now = (await ref.read(apiProvider).get(ApiConstants.cashSessionCurrent)).map;
    final expected = jNum(now, ['session.expected']);
    if (before == null || expected == null) throw const UnclearWrite();
    if (expected == before) return null;
    final entry = jList(now['entries']).where((e) => jStr(e, ['source']) == _source && jNum(e, ['amount']) == amount && jStr(e, ['description']) == _what.text.trim()).firstOrNull;
    if (expected != (widget.out ? before - amount : before + amount) || entry == null) throw const UnclearWrite();
    return entry;
  }

  @override
  void dispose() {
    for (final c in [_amount, _what, _who, _reference]) {
      c.dispose();
    }
    super.dispose();
  }

  Future<void> _save() async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    if (!(_form.currentState?.validate() ?? false)) return;
    final amount = parseAmount(_amount.text)!;
    setState(() => _busy = true);
    final saved = await safeWrite(
      context,
      _guard,
      write: () => ref.read(actionsProvider).addCashEntry(source: _source, amount: amount, description: _what.text, partyName: _who.text, reference: _reference.text),
      findSaved: () => _findSaved(amount),
    );
    if (!mounted) return;
    setState(() => _busy = false);
    if (saved == null) return;
    final voucher = jStr(saved, ['voucherNumber']);
    await showSuccessSheet(
      context,
      area: Area.marigold,
      title: widget.out ? context.tr('{amount} paid out of the drawer', {'amount': moneyInText(amount)}) : context.tr('{amount} put in the drawer', {'amount': moneyInText(amount)}),
      message: voucher.isEmpty ? null : context.tr('Voucher no. {n}. Write it on the bill or slip.', {'n': ltrIsolate(voucher)}),
    );
    if (mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context) {
    final out = widget.out;
    final deposit = _source == 'BANK_DEPOSIT';
    final s = Theme.of(context).colorScheme;
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr(out ? 'Cash out' : 'Cash in'))),
      bottomNavigationBar: CashActionBar(buttonKey: const Key('entry-save'), label: context.tr(out ? 'Save cash out' : 'Save cash in'), icon: Icons.check_rounded, busy: _busy, onPressed: _save),
      body: Form(
        key: _form,
        child: FormScroll(padding: kPagePadding, children: [
          if (out) ...[
            SectionTitle(context.tr('What is it?')),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final k in _outKinds)
                ChoiceChip(
                  key: Key('entry-kind-${k.$1}'),
                  avatar: Icon(k.$3, size: 18, color: _source == k.$1 ? s.onPrimary : s.onSurfaceVariant),
                  showCheckmark: false,
                  label: Text(context.tr(k.$2)),
                  selected: _source == k.$1,
                  onSelected: (_) => setState(() => _source = k.$1),
                ),
            ]),
          ],
          SectionTitle(context.tr('Amount')),
          AmountField(
            key: const Key('entry-amount'),
            controller: _amount,
            autofocus: true,
            helper: out && widget.inDrawer != null ? context.tr('In the drawer now: {amount}', {'amount': moneyInText(widget.inDrawer)}) : null,
            validator: (v) {
              final amount = parseAmount(v ?? '');
              if (amount == null) return context.tr('Enter an amount above 0');
              // More than the drawer holds cannot leave it (the server refuses it too).
              if (out && widget.inDrawer != null && amount > widget.inDrawer!) {
                return context.tr('There is only {amount} in the drawer. Enter that or less.', {'amount': moneyInText(widget.inDrawer)});
              }
              return null;
            },
          ),
          const SizedBox(height: 14),
          if (_guard.unsure) const UnsureNotice(),
          TextFormField(
            key: const Key('entry-what'),
            controller: _what,
            maxLength: 300,
            decoration: InputDecoration(
              labelText: context.tr('What for?'),
              hintText: context.tr(deposit ? 'For example: deposited in the school account' : (out ? 'For example: chalk and markers' : 'For example: sale of old newspapers')),
              counterText: '',
            ),
            validator: (v) => (v ?? '').trim().length < 3 ? context.tr('Please write a few words.') : null,
          ),
          const SizedBox(height: 12),
          TextFormField(
            key: const Key('entry-who'),
            controller: _who,
            maxLength: 120,
            decoration: InputDecoration(labelText: '${context.tr(out ? 'Paid to' : 'Received from')} (${context.tr('optional')})', counterText: ''),
          ),
          if (deposit || _source == 'EXPENSE') ...[
            const SizedBox(height: 12),
            TextFormField(
              key: const Key('entry-reference'),
              controller: _reference,
              textDirection: TextDirection.ltr,
              decoration: InputDecoration(
                labelText: deposit ? context.tr('Bank slip number') : '${context.tr('Bill number')} (${context.tr('optional')})',
                errorMaxLines: 2,
              ),
              validator: (v) => deposit && (v ?? '').trim().length < 2 ? context.tr('Enter the number on the bank deposit slip.') : null,
            ),
          ],
        ]),
      ),
    );
  }
}

// ── Count and close ───────────────────────────────────────────────────────

/// Note-by-note count. The cashier counts first; the server then says whether it matches
/// (a blind count), and a difference needs a note before the drawer closes.
class CloseDrawerScreen extends ConsumerStatefulWidget {
  const CloseDrawerScreen({super.key, required this.session});
  final Json session;
  @override
  ConsumerState<CloseDrawerScreen> createState() => _CloseDrawerScreenState();
}

class _CloseDrawerScreenState extends ConsumerState<CloseDrawerScreen> {
  final _counts = <int, int>{};
  final _fields = {for (final d in kDenominations) d: TextEditingController()};
  bool _busy = false;
  bool _unsure = false;
  Json? _closed;

  @override
  void dispose() {
    for (final c in _fields.values) {
      c.dispose();
    }
    super.dispose();
  }

  void _set(int note, int count) {
    final c = count < 0 ? 0 : (count > 9999 ? 9999 : count);
    setState(() => _counts[note] = c);
    final text = c == 0 ? '' : '$c';
    if (_fields[note]!.text != text) _fields[note]!.text = text;
  }

  Future<void> _submit({String note = ''}) async {
    if (_busy) return;
    FocusScope.of(context).unfocus();
    setState(() => _busy = true);
    try {
      if (_unsure) {
        // The line broke at the last try: the drawer may be closed already.
        final now = (await ref.read(apiProvider).get(ApiConstants.cashSessionCurrent)).map;
        _unsure = false;
        if (jStr(now, ['session.id']).isEmpty && jStr(now, ['lastClosed.id']) == jId(widget.session)) {
          if (!mounted) return;
          ref.invalidate(cashDrawerProvider);
          setState(() {
            _busy = false;
            _closed = asJson(now['lastClosed']);
          });
          return;
        }
      }
      final closed = await ref.read(actionsProvider).closeCashDrawer(denominations: _counts, note: note);
      if (!mounted) return;
      Haptics.saved();
      ref.invalidate(cashDrawerProvider);
      setState(() {
        _busy = false;
        _closed = closed;
      });
    } on ApiException catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      if (e.code == 'DIFFERENCE_NOTE_REQUIRED') {
        final diff = jNum(e.details, ['difference']) ?? 0;
        final (words, _) = differenceWords(diff);
        final why = await askForNote(
          context,
          title: context.tr('Your count is {difference}', {'difference': context.tr(words, {'amount': moneyInText(diff.abs())})}),
          message: context.tr('You counted {counted}. The drawer should hold {expected}. Count again, or write what happened and close.',
              {'counted': moneyInText(jNum(e.details, ['counted'])), 'expected': moneyInText(jNum(e.details, ['expected']))}),
          label: context.tr('What happened?'),
          hint: context.tr('For example: gave Rs 50 too much change'),
          yes: context.tr('Close with this note'),
          required: true,
        );
        if (why != null && mounted) await _submit(note: why);
      } else {
        if (e.isNetwork) _unsure = true;
        showToast(context, e.isNetwork ? context.tr(kUnsureWriteMessage) : errorText(context, e), error: true);
      }
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showToast(context, errorText(context, e), error: true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final closed = _closed;
    if (closed != null) return _slip(context, closed);
    final t = Theme.of(context);
    final total = countedTotal(_counts);
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Count the cash'))),
      bottomNavigationBar: SafeArea(
        child: Padding(
          padding: EdgeInsets.fromLTRB(16, 8, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(children: [
              Expanded(child: Text(context.tr('You counted'), style: t.textTheme.titleSmall)),
              Money(total, size: 24, key: const Key('count-total')),
            ]),
            const SizedBox(height: 8),
            BusyButton(key: const Key('count-save'), label: context.tr('Close the drawer'), icon: Icons.lock_rounded, busy: _busy, onPressed: _submit),
          ]),
        ),
      ),
      body: ListView(padding: kPagePadding, children: [
        Text(context.tr('Take all the cash out. Count each note and write how many you have. The app adds it up.'), style: t.textTheme.bodyMedium),
        const SizedBox(height: 12),
        AppCard(
          padding: const EdgeInsets.symmetric(vertical: 4),
          child: Column(children: [
            for (final (i, note) in kDenominations.indexed) ...[
              if (i > 0) const Divider(height: 1, indent: 14, endIndent: 14),
              _NoteRow(note: note, count: _counts[note] ?? 0, controller: _fields[note]!, onChanged: (c) => _set(note, c)),
            ],
          ]),
        ),
      ]),
    );
  }

  Widget _slip(BuildContext context, Json x) {
    final t = Theme.of(context);
    final diff = jNum(x, ['difference']) ?? 0;
    final (words, _) = differenceWords(diff);
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, _) {
        if (!didPop) Navigator.of(context).pop(true);
      },
      child: Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Drawer closed'))),
        body: SafeArea(
          child: ListView(padding: const EdgeInsets.fromLTRB(24, 20, 24, 20), children: [
            Center(child: DrawnTick(size: 84, color: Tone.good.color(t.colorScheme))),
            const SizedBox(height: 12),
            Text(context.tr('The drawer is closed'), key: const Key('slip-title'), textAlign: TextAlign.center, style: t.textTheme.titleLarge),
            const SizedBox(height: 14),
            AppCard(
              child: Column(children: [
                CodeRow(context.tr('Drawer'), jStr(x, ['number']), bold: false),
                InfoRow(context.tr('You counted'), moneyInText(jNum(x, ['counted'])), bold: true),
                InfoRow(context.tr('Should be'), moneyInText(jNum(x, ['expected']))),
                InfoRow(context.tr('Difference'), context.tr(words, {'amount': moneyInText(diff.abs())})),
              ]),
            ),
            const SizedBox(height: 10),
            CashPanel(
              tone: Tone.info,
              child: Row(children: [
                const Icon(Icons.handshake_rounded),
                const SizedBox(width: 10),
                Expanded(child: Text(context.tr('Now hand the cash and the closing slip to the office. They confirm what they received.'), style: t.textTheme.bodyMedium)),
              ]),
            ),
            const SizedBox(height: 16),
            FilledButton.icon(
              key: const Key('slip-pdf'),
              style: cashButtonStyle(context, minimumSize: const Size.fromHeight(52)),
              onPressed: () => downloadAndOpenPdf(context, ref, ApiConstants.cashSessionReport(jId(x)), '${jStr(x, ['number'], 'closing-slip')}.pdf'),
              icon: const Icon(Icons.print_rounded, size: 20),
              label: Text(context.tr('Print closing slip')),
            ),
            const SizedBox(height: 6),
            TextButton(key: const Key('slip-done'), onPressed: () => Navigator.of(context).pop(true), child: Text(context.tr('Done'))),
          ]),
        ),
      ),
    );
  }
}

class _NoteRow extends StatelessWidget {
  const _NoteRow({required this.note, required this.count, required this.controller, required this.onChanged});
  final int note;
  final int count;
  final TextEditingController controller;
  final ValueChanged<int> onChanged;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final tone = context.area(Area.marigold);
    return Padding(
      padding: const EdgeInsetsDirectional.fromSTEB(12, 6, 6, 6),
      // Numbers read left to right in both languages: note × count = sum.
      child: Directionality(
        textDirection: TextDirection.ltr,
        child: Row(children: [
          Container(
            width: 64,
            padding: const EdgeInsets.symmetric(vertical: 8),
            alignment: Alignment.center,
            decoration: BoxDecoration(color: tone.soft, borderRadius: BorderRadius.circular(10)),
            child: Text(fmtCount(note), style: TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 15, color: tone.text)),
          ),
          const SizedBox(width: 4),
          IconButton(
            key: Key('note-minus-$note'),
            tooltip: context.tr('One less'),
            onPressed: count > 0 ? () => onChanged(count - 1) : null,
            icon: const Icon(Icons.remove_circle_outline_rounded),
          ),
          SizedBox(
            width: 56,
            child: TextField(
              key: Key('note-count-$note'),
              controller: controller,
              textAlign: TextAlign.center,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(4)],
              style: const TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 17),
              decoration: const InputDecoration(hintText: '0', isDense: true, contentPadding: EdgeInsets.symmetric(vertical: 10, horizontal: 4)),
              onChanged: (v) => onChanged(int.tryParse(v) ?? 0),
            ),
          ),
          IconButton(
            key: Key('note-plus-$note'),
            tooltip: context.tr('One more'),
            onPressed: () => onChanged(count + 1),
            icon: Icon(Icons.add_circle_rounded, color: tone.solid),
          ),
          Expanded(
            child: Align(
              alignment: Alignment.centerRight,
              child: FittedBox(
                fit: BoxFit.scaleDown,
                child: Text(count == 0 ? '—' : fmtCount(note * count),
                    style: TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 15, color: count == 0 ? s.onSurfaceVariant : s.onSurface)),
              ),
            ),
          ),
          const SizedBox(width: 6),
        ]),
      ),
    );
  }
}

// ── History ───────────────────────────────────────────────────────────────

class DrawerHistoryScreen extends StatelessWidget {
  const DrawerHistoryScreen({super.key});
  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Earlier drawers'))),
        body: PagedList(
          path: ApiConstants.cashSessions,
          refreshOn: AppActions.moneyMoved,
          hints: const ['sessions', 'items'],
          emptyBuilder: (context) => FriendlyEmpty(area: Area.marigold, message: context.tr('Each day\'s drawer appears here after you open it.')),
          itemBuilder: (context, x, _) => DrawerSummaryCard(session: x, onTap: () => push(context, DrawerDetailScreen(sessionId: jId(x)))),
        ),
      );
}

/// One drawer in full: the sums, the count, who confirmed, every movement, the closing slip.
class DrawerDetailScreen extends ConsumerWidget {
  const DrawerDetailScreen({super.key, required this.sessionId, this.action});
  final String sessionId;

  /// Office: the confirm button, given the loaded drawer.
  final Widget? Function(BuildContext context, Json session, Future<void> Function() reload)? action;

  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
        appBar: AreaAppBar(title: Text(context.tr('Cash drawer'))),
        body: ResourceView(
          path: ApiConstants.cashSession(sessionId),
          builder: (context, d, refresh) {
            final x = d.map;
            final t = Theme.of(context);
            final s = t.colorScheme;
            final status = jStr(x, ['status']);
            final (label, tone) = drawerStatus(status);
            final diff = jNum(x, ['difference']);
            final notes = asJson(x['denominations']);
            final entries = jList(x['entries']);
            final bySource = jList(x['bySource']);
            final act = action?.call(context, x, refresh);
            return ListView(padding: kPagePadding, children: [
              CashPanel(
                tone: status == 'CONFIRMED' ? Tone.good : null,
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, spacing: 8, runSpacing: 4, children: [
                    Text(jStr(x, ['cashier.name']), style: t.textTheme.titleMedium),
                    StatusChip(context.tr(label), tone: tone, icon: status == 'CONFIRMED' ? Icons.check_rounded : null),
                  ]),
                  Text(context.dot([ltrIsolate(jStr(x, ['number'])), context.dayWords(jDate(x, ['openedAt']))]), style: t.textTheme.bodySmall),
                  const Divider(height: 22),
                  SumRow(context.tr('Started with'), jNum(x, ['openingFloat'])),
                  SumRow(context.tr('Cash taken in'), jNum(x, ['cashIn']), sign: '+', color: Tone.good.color(s)),
                  SumRow(context.tr('Cash paid out'), jNum(x, ['cashOut']), sign: '−', color: Tone.bad.color(s)),
                  SumRow(context.tr('Should be'), jNum(x, ['expected']), bold: true),
                  if (jNum(x, ['counted']) != null) SumRow(context.tr('Counted'), jNum(x, ['counted']), bold: true),
                  if (diff != null && status != 'OPEN') Padding(padding: const EdgeInsets.only(top: 6), child: _differenceChip(context, diff)),
                  if (jStr(x, ['closingNote']).isNotEmpty) Padding(padding: const EdgeInsets.only(top: 6), child: Text('${context.tr('Note')}: ${jStr(x, ['closingNote'])}', style: t.textTheme.bodySmall)),
                  if (status == 'CONFIRMED') ...[
                    const Divider(height: 22),
                    SumRow(context.tr('Received by the office'), jNum(x, ['receivedAmount']), bold: true, color: Tone.good.color(s)),
                    Text(context.dot([jStr(x, ['confirmedBy.name']), context.dayTimeWords(jDate(x, ['confirmedAt'])), jStr(x, ['confirmNote'])]), style: t.textTheme.bodySmall),
                  ],
                ]),
              ),
              if (act != null) ...[const SizedBox(height: 12), act],
              if (status != 'OPEN') ...[
                const SizedBox(height: 12),
                OutlinedButton.icon(
                  key: const Key('drawer-slip'),
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(48)),
                  onPressed: () => downloadAndOpenPdf(context, ref, ApiConstants.cashSessionReport(sessionId), '${jStr(x, ['number'], 'closing-slip')}.pdf'),
                  icon: const Icon(Icons.print_rounded, size: 20),
                  label: Text(context.tr('Print closing slip')),
                ),
              ],
              if (bySource.isNotEmpty) ...[
                SectionTitle(context.tr('What the cash was for')),
                AppCard(
                  child: Column(children: [
                    for (final b in bySource)
                      SumRow(
                        '${context.tr(cashSourceLabel(jStr(b, ['source'])))} (${jInt(b, ['count'])})',
                        jNum(b, ['amount']),
                        sign: jStr(b, ['direction']) == 'OUT' ? '−' : '+',
                        color: (jStr(b, ['direction']) == 'OUT' ? Tone.bad : Tone.good).color(s),
                      ),
                  ]),
                ),
              ],
              if (notes.isNotEmpty) ...[
                SectionTitle(context.tr('Notes counted')),
                AppCard(
                  child: Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final d in kDenominations)
                      if (jInt(notes, ['$d']) > 0) Chip(label: Text(ltr('${fmtCount(d)} × ${jInt(notes, ['$d'])}'))),
                  ]),
                ),
              ],
              if (entries.isNotEmpty) ...[
                SectionTitle(context.tr('Every movement')),
                RowGroup(children: [for (final e in entries) CashEntryRow(entry: e)]),
              ],
            ]);
          },
        ),
      );
}
