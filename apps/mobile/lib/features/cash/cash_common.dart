/// The cash office's shared pieces (docs/CASH_OFFICE_CONTRACT.md): what both cashiers and the
/// office use. Words, sums and small widgets: amounts, the "paid by" chips, a receipt row and its
/// sheet, the drawer's state card and the plain-words gate shown while the drawer is closed.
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
import '../../models/user.dart';
import '../../services/app_actions.dart';
import '../auth/auth_controller.dart';
import '../common/attachments.dart';
import '../common/report_charts.dart' show fmtMonthShort, moneyInText;
import '../common/widgets.dart';

// ── Words ─────────────────────────────────────────────────────────────────

/// How money can be paid: (API value, English label, icon). Fees spell EasyPaisa `EASYPAYSA`,
/// plan payments `EASYPAISA` (the contract keeps both spellings).
typedef PayMethod = (String value, String label, IconData icon);

const feePayMethods = <PayMethod>[
  ('CASH', 'Cash', Icons.payments_rounded),
  ('BANK_TRANSFER', 'Bank transfer', Icons.account_balance_rounded),
  ('JAZZCASH', 'JazzCash', Icons.phone_iphone_rounded),
  ('EASYPAYSA', 'EasyPaisa', Icons.phone_android_rounded),
  ('CHEQUE', 'Cheque', Icons.edit_document),
];

const planPayMethods = <PayMethod>[
  ('CASH', 'Cash', Icons.payments_rounded),
  ('BANK_TRANSFER', 'Bank transfer', Icons.account_balance_rounded),
  ('JAZZCASH', 'JazzCash', Icons.phone_iphone_rounded),
  ('EASYPAISA', 'EasyPaisa', Icons.phone_android_rounded),
  ('CHEQUE', 'Cheque', Icons.edit_document),
  ('OTHER', 'Other', Icons.more_horiz_rounded),
];

/// English name of a payment method as the API spells it (translate when shown).
String payMethodLabel(String method) => switch (method.toUpperCase()) {
      'CASH' => trKey('Cash'),
      'BANK_TRANSFER' => trKey('Bank transfer'),
      'JAZZCASH' => trKey('JazzCash'),
      'EASYPAYSA' || 'EASYPAISA' => trKey('EasyPaisa'),
      'CHEQUE' => trKey('Cheque'),
      'CARD' => trKey('Card'),
      'ONLINE' => trKey('Online'),
      'OTHER' || '' => trKey('Other'),
      _ => statusLabel(method),
    };

/// English name of what a drawer entry or a receipt is for.
String cashSourceLabel(String source) => switch (source.toUpperCase()) {
      'FEE' => trKey('Fee'),
      'CANTEEN_TOPUP' => trKey('Canteen top-up'),
      'LIBRARY_FINE' => trKey('Library fine'),
      'PLAN_PAYMENT' => trKey('Plan payment'),
      'OTHER_INCOME' => trKey('Other income'),
      'EXPENSE' => trKey('Expense'),
      'BANK_DEPOSIT' => trKey('Bank deposit'),
      'REFUND' => trKey('Refund'),
      'REVERSAL' => trKey('Receipt taken back'),
      _ => statusLabel(source),
    };

IconData cashSourceIcon(String source) => switch (source.toUpperCase()) {
      'FEE' => Icons.account_balance_wallet_rounded,
      'CANTEEN_TOPUP' => Icons.restaurant_rounded,
      'LIBRARY_FINE' => Icons.local_library_rounded,
      'PLAN_PAYMENT' => Icons.workspace_premium_rounded,
      'OTHER_INCOME' => Icons.add_circle_rounded,
      'EXPENSE' => Icons.shopping_bag_rounded,
      'BANK_DEPOSIT' => Icons.account_balance_rounded,
      'REFUND' => Icons.reply_rounded,
      'REVERSAL' => Icons.undo_rounded,
      _ => Icons.payments_rounded,
    };

/// A drawer's state in words and tone: open (marigold, in use), closed (waits for the office),
/// confirmed (success: the money is with the office).
(String, Tone) drawerStatus(String status) => switch (status.toUpperCase()) {
      'OPEN' => (trKey('Drawer open'), Tone.warn),
      'CLOSED' => (trKey('Waiting for the office'), Tone.info),
      'CONFIRMED' => (trKey('Confirmed by the office'), Tone.good),
      _ => (statusLabel(status), Tone.neutral),
    };

/// A take-back request's state in words and tone.
(String, Tone) reversalStatus(String status) => switch (status.toUpperCase()) {
      'PENDING' => (trKey('Waiting for the office'), Tone.warn),
      'APPROVED' => (trKey('Taken back'), Tone.good),
      'REJECTED' => (trKey('Not taken back'), Tone.bad),
      _ => (statusLabel(status), Tone.neutral),
    };

// ── Sums (pure, unit-tested) ──────────────────────────────────────────────

/// Pakistan's notes and coins, largest first (the keys of a close's `denominations`).
const kDenominations = <int>[5000, 1000, 500, 100, 75, 50, 20, 10, 5, 2, 1];

/// The sum of a note-by-note count ({5000: 2, 100: 3} → 10,300).
int countedTotal(Map<int, int> counts) => counts.entries.fold(0, (sum, e) => sum + e.key * (e.value < 0 ? 0 : e.value));

/// The amount typed in a money box, or null when it is not a number above zero.
num? parseAmount(String text) {
  final v = num.tryParse(text.trim().replaceAll(',', ''));
  return v == null || v <= 0 ? null : v;
}

/// A number for a money box: no ".0" on whole rupees.
String plainAmount(num v) => v % 1 == 0 ? v.toInt().toString() : v.toString();

/// Why a payment cannot be saved yet: an English sentence (translate it), or null when it can.
/// Cash needs an open drawer; every other method needs its reference.
String? counterPaymentProblem({required String method, required String reference, required bool drawerOpen}) {
  if (method == 'CASH') return drawerOpen ? null : trKey('The cash drawer is closed. Open the drawer to take cash.');
  if (reference.trim().length < 2) return trKey('Enter the transaction or slip number of this payment.');
  return null;
}

/// What a plan costs: its price for one period × how many periods.
num planAmount(Json plan, {required bool yearly, required int periods}) =>
    (jNum(plan, [yearly ? 'priceYearly' : 'priceMonthly']) ?? 0) * periods;

/// Difference of a count in words: exact, short or over (English sentence + its `{amount}`).
(String, Tone) differenceWords(num difference) => difference == 0
    ? (trKey('The count matches exactly'), Tone.good)
    : difference < 0
        ? (trKey('{amount} short'), Tone.bad)
        : (trKey('{amount} over'), Tone.warn);

/// "ends in 5 days" / "ended 3 days ago" for a school's plan.
(String, Map<String, Object?>, Tone) planEndWords(int? daysLeft) {
  if (daysLeft == null) return (trKey('No end date'), const {}, Tone.neutral);
  if (daysLeft < 0) {
    return (daysLeft == -1 ? trKey('Ended yesterday') : trKey('Ended {n} days ago'), {'n': -daysLeft}, Tone.bad);
  }
  if (daysLeft == 0) return (trKey('Ends today'), const {}, Tone.bad);
  if (daysLeft == 1) return (trKey('Ends tomorrow'), const {}, Tone.warn);
  return (trKey('Ends in {n} days'), {'n': daysLeft}, daysLeft <= 30 ? Tone.warn : Tone.good);
}

/// A plan's name in the app language: the built-in names (Free, Basic, Standard, Premium) are
/// translated, a name the super admin wrote is shown as written.
String planName(BuildContext context, String name) => context.tr(name);

/// A receipt as plain text, for the clipboard (WhatsApp, SMS).
String receiptText(BuildContext context, Json r, {String school = ''}) {
  final payer = jStr(r, ['payer.name', 'student.name', 'school.name']);
  final id = jStr(r, ['payer.uniqueId', 'student.uniqueId', 'school.code']);
  final detail = receiptDetail(context, r);
  final paidAt = jDate(r, ['paidAt']);
  return [
    if (school.isNotEmpty) school,
    '${context.tr('Receipt')} ${jStr(r, ['receiptNumber'])}',
    if (payer.isNotEmpty) [payer, id].where((e) => e.isNotEmpty).join(' · '),
    if (detail.isNotEmpty) detail,
    '${context.tr('Amount')}: Rs ${fmtCount(jNum(r, ['amount']))}',
    '${context.tr('Paid by')}: ${context.tr(payMethodLabel(jStr(r, ['method'])))}',
    if (paidAt != null) fmtDateTime(paidAt, 'en'),
  ].join('\n');
}

// ── Small widgets ─────────────────────────────────────────────────────────

/// An amount as a left-to-right block in the heading font ("Rs 12,500").
class Money extends StatelessWidget {
  const Money(this.value, {super.key, this.size = 16, this.color, this.struck = false});
  final num? value;
  final double size;
  final Color? color;

  /// A reversed receipt: its amount is crossed out.
  final bool struck;
  @override
  Widget build(BuildContext context) => Text(fmtMoney(value),
      textDirection: TextDirection.ltr,
      maxLines: 1,
      style: TextStyle(
          fontFamily: AppTheme.headingFont,
          fontSize: size,
          height: 1.25,
          fontWeight: FontWeight.w600,
          decoration: struck ? TextDecoration.lineThrough : null,
          color: color ?? Theme.of(context).colorScheme.onSurface,
          fontFeatures: const [FontFeature.tabularFigures()]));
}

/// The end side of a row: an amount with its chip under it. Never wider than about a third of
/// the phone, so the name beside it keeps its room; the amount shrinks a little before it clips
/// (large text, small phones).
class AmountSide extends StatelessWidget {
  const AmountSide({super.key, required this.children, this.share = 0.36});
  final List<Widget> children;
  final double share;
  @override
  Widget build(BuildContext context) => ConstrainedBox(
        constraints: BoxConstraints(maxWidth: MediaQuery.sizeOf(context).width * share),
        child: Column(crossAxisAlignment: CrossAxisAlignment.end, mainAxisSize: MainAxisSize.min, children: [
          for (final c in children) c is Money ? FittedBox(fit: BoxFit.scaleDown, alignment: AlignmentDirectional.centerEnd, child: c) : c,
        ]),
      );
}

/// The big money box of a counter form: number pad, "Rs" in front, large digits.
class AmountField extends StatelessWidget {
  const AmountField({super.key, required this.controller, this.helper, this.validator, this.onChanged, this.readOnly = false, this.autofocus = false});
  final TextEditingController controller;
  final String? helper;
  final FormFieldValidator<String>? validator;
  final ValueChanged<String>? onChanged;
  final bool readOnly;
  final bool autofocus;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return TextFormField(
      controller: controller,
      readOnly: readOnly,
      autofocus: autofocus,
      textDirection: TextDirection.ltr,
      keyboardType: const TextInputType.numberWithOptions(decimal: true),
      inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9.]'))],
      style: const TextStyle(fontFamily: AppTheme.headingFont, fontSize: 24, fontWeight: FontWeight.w600, height: 1.3),
      onChanged: onChanged,
      decoration: InputDecoration(
        prefixIcon: Padding(
          padding: const EdgeInsetsDirectional.only(start: 16, end: 8),
          child: Text('Rs', style: TextStyle(fontFamily: AppTheme.headingFont, fontSize: 18, fontWeight: FontWeight.w600, color: s.onSurfaceVariant)),
        ),
        prefixIconConstraints: const BoxConstraints(minWidth: 0, minHeight: 0),
        helperText: helper,
        helperMaxLines: 3,
        errorMaxLines: 3,
      ),
      validator: validator,
    );
  }
}

/// "Paid by": one chip per method (never a drop-down).
class MethodChips extends StatelessWidget {
  const MethodChips({super.key, required this.methods, required this.value, required this.onChanged});
  final List<PayMethod> methods;
  final String value;
  final ValueChanged<String> onChanged;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    return Wrap(spacing: 8, runSpacing: 8, children: [
      for (final m in methods)
        ChoiceChip(
          key: Key('pay-method-${m.$1}'),
          avatar: Icon(m.$3, size: 18, color: value == m.$1 ? s.onPrimary : s.onSurfaceVariant),
          showCheckmark: false,
          label: Text(context.tr(m.$2)),
          selected: value == m.$1,
          onSelected: (_) => onChanged(m.$1),
        ),
    ]);
  }
}

/// A soft marigold panel: who pays and what, a drawer's total, a sum worked out.
class CashPanel extends StatelessWidget {
  const CashPanel({super.key, required this.child, this.tone});
  final Widget child;

  /// A state instead of the area colour (success for confirmed money, bad for a closed drawer).
  final Tone? tone;
  @override
  Widget build(BuildContext context) {
    final s = Theme.of(context).colorScheme;
    final area = context.area(Area.marigold);
    final fill = tone?.soft(s) ?? area.soft;
    final line = tone?.color(s) ?? area.solid;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: Color.alphaBlend(fill, AppTheme.cardColor(s)),
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: Border.all(color: line.withValues(alpha: 0.22)),
      ),
      child: child,
    );
  }
}

/// A label and a long number (receipt, drawer, voucher) that stays on one line: it shrinks a
/// little on a small phone instead of breaking in the middle.
class CodeRow extends StatelessWidget {
  const CodeRow(this.label, this.code, {super.key, this.bold = true});
  final String label;
  final String code;
  final bool bold;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 5),
      child: Row(children: [
        Text(label, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant)),
        const SizedBox(width: 12),
        Expanded(
          child: FittedBox(
            fit: BoxFit.scaleDown,
            alignment: AlignmentDirectional.centerEnd,
            child: Text(idText(code), maxLines: 1, textDirection: TextDirection.ltr, style: t.textTheme.bodyMedium?.copyWith(fontWeight: bold ? FontWeight.w700 : FontWeight.w500)),
          ),
        ),
      ]),
    );
  }
}

/// A label on the start side and its amount on the end side.
class SumRow extends StatelessWidget {
  const SumRow(this.label, this.value, {super.key, this.bold = false, this.color, this.sign = ''});
  final String label;
  final num? value;
  final bool bold;
  final Color? color;

  /// "+" or "−" in front of the amount.
  final String sign;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(children: [
        Expanded(child: Text(label, style: bold ? t.textTheme.titleSmall : t.textTheme.bodyMedium)),
        const SizedBox(width: 12),
        // Sign and amount are one left-to-right block: "+ Rs 48,500" in Urdu too.
        Directionality(
          textDirection: TextDirection.ltr,
          child: Row(mainAxisSize: MainAxisSize.min, children: [
            if (sign.isNotEmpty) Text('$sign ', style: t.textTheme.bodyMedium?.copyWith(color: color, fontWeight: FontWeight.w600)),
            Money(value, size: bold ? 17 : 15, color: color),
          ]),
        ),
      ]),
    );
  }
}

/// The primary button of a cash page: solid marigold (pine is for the rest of the app).
ButtonStyle cashButtonStyle(BuildContext context, {Size minimumSize = const Size(0, 48)}) => FilledButton.styleFrom(
      minimumSize: minimumSize,
      backgroundColor: context.area(Area.marigold).solid,
      foregroundColor: context.area(Area.marigold).on,
    );

/// A sticky bottom bar with the page's one main action and, when it cannot be pressed, why.
class CashActionBar extends StatelessWidget {
  const CashActionBar({super.key, required this.label, required this.onPressed, this.icon, this.busy = false, this.why, this.buttonKey});
  final String label;
  final VoidCallback? onPressed;
  final IconData? icon;
  final bool busy;

  /// Shown above the button while it is disabled: what is missing.
  final String? why;
  final Key? buttonKey;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 8, 16, 12 + MediaQuery.viewInsetsOf(context).bottom),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          if (why != null)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(children: [
                Icon(Icons.info_outline_rounded, size: 18, color: Tone.warn.color(t.colorScheme)),
                const SizedBox(width: 8),
                Expanded(child: Text(why!, key: const Key('cash-why'), style: t.textTheme.bodySmall?.copyWith(color: Tone.warn.color(t.colorScheme)))),
              ]),
            ),
          BusyButton(key: buttonKey, label: label, icon: icon, busy: busy, onPressed: why != null ? null : onPressed),
        ]),
      ),
    );
  }
}

// ── The drawer's state ────────────────────────────────────────────────────

/// The signed-in cashier's drawer right now (`null` session = closed). Read once per screen
/// that takes cash; [ref.invalidate] after opening or closing.
final cashDrawerProvider = FutureProvider.autoDispose<Json>((ref) async => (await ref.watch(repoProvider).fetch(ApiConstants.cashSessionCurrent)).map);

/// True when the answer of `/cash/session/current` (or of the dashboard) holds an open drawer.
bool drawerIsOpen(Json data) => jStr(data, ['session.status']) == 'OPEN';

/// Asks for the opening float and opens the drawer. Returns true when it is open now.
Future<bool> openDrawerFlow(BuildContext context, WidgetRef ref) async {
  final opened = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (_) => const _OpenDrawerSheet(),
  );
  if (opened == true) ref.invalidate(cashDrawerProvider);
  return opened == true;
}

class _OpenDrawerSheet extends ConsumerStatefulWidget {
  const _OpenDrawerSheet();
  @override
  ConsumerState<_OpenDrawerSheet> createState() => _OpenDrawerSheetState();
}

class _OpenDrawerSheetState extends ConsumerState<_OpenDrawerSheet> {
  final _float = TextEditingController(text: '0');
  final _note = TextEditingController();
  bool _busy = false;

  @override
  void dispose() {
    _float.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _open() async {
    final amount = num.tryParse(_float.text.trim()) ?? 0;
    setState(() => _busy = true);
    var ok = await guardCash(context, () => ref.read(actionsProvider).openCashDrawer(amount, note: _note.text));
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok) {
      Haptics.saved();
      Navigator.pop(context, true);
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(20, 0, 20, 16 + MediaQuery.viewInsetsOf(context).bottom),
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(context.tr('Open the drawer'), style: t.textTheme.titleLarge),
            const SizedBox(height: 4),
            Text(context.tr('Count the cash that is already in the drawer for change and write it here. Write 0 when it is empty.'), style: t.textTheme.bodyMedium),
            const SizedBox(height: 16),
            Text(context.tr('Cash in the drawer now'), style: t.textTheme.labelLarge),
            const SizedBox(height: 6),
            AmountField(key: const Key('drawer-float'), controller: _float),
            const SizedBox(height: 12),
            TextField(
              key: const Key('drawer-open-note'),
              controller: _note,
              maxLength: 300,
              decoration: InputDecoration(labelText: '${context.tr('Note')} (${context.tr('optional')})', counterText: ''),
            ),
            const SizedBox(height: 16),
            FilledButton.icon(
              key: const Key('drawer-open-save'),
              style: cashButtonStyle(context, minimumSize: const Size.fromHeight(52)),
              onPressed: _busy ? null : _open,
              icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2.2)) : const Icon(Icons.lock_open_rounded, size: 20),
              label: Text(context.tr('Open the drawer')),
            ),
          ]),
        ),
      ),
    );
  }
}

/// Like `guard`, but a drawer that is already open counts as done (somebody tapped twice).
Future<bool> guardCash(BuildContext context, Future<void> Function() action) async {
  try {
    await action();
    return true;
  } on ApiException catch (e) {
    if (e.code == 'CASH_DRAWER_ALREADY_OPEN') return true;
    if (context.mounted) showToast(context, errorText(context, e), error: true);
    return false;
  } catch (e) {
    if (context.mounted) showToast(context, errorText(context, e), error: true);
    return false;
  }
}

// ── Never recorded twice ──────────────────────────────────────────────────

/// Remembers that a money write may or may not have reached the server (the internet broke in
/// the middle). One per form.
class WriteGuard {
  bool unsure = false;
}

/// Thrown by a `findSaved` that cannot tell whether the first try was saved.
class UnclearWrite implements Exception {
  const UnclearWrite();
}

final kUnsureWriteMessage =
    trKey('No internet. The app could not see whether this was saved. When the internet is back, tap the button again: the app checks first, so nothing is recorded twice.');

/// Sends a money write so that a broken connection never records it twice.
///
/// When [write] fails because the line broke, the phone cannot know whether the server saved it.
/// The next tap therefore first asks the server ([findSaved]: the saved record, or null when
/// it surely was not saved; throws [UnclearWrite] when it cannot tell) and only writes again
/// when nothing was saved. Returns the saved record, or null (the reason is on screen).
Future<Json?> safeWrite(BuildContext context, WriteGuard guard, {required Future<Json> Function() write, required Future<Json?> Function() findSaved}) async {
  if (guard.unsure) {
    try {
      final found = await findSaved();
      guard.unsure = false;
      if (found != null) {
        if (context.mounted) showToast(context, context.tr('This was already saved at the first try. Nothing is recorded twice.'));
        return found;
      }
    } on UnclearWrite {
      guard.unsure = false;
      if (context.mounted) {
        await showDialog<void>(
          context: context,
          builder: (d) => AlertDialog(
            key: const Key('unclear-write'),
            title: Text(d.tr('Please check before saving again')),
            content: Text(d.tr('The app cannot tell whether the first try was saved. Look in today\'s receipts. Save again only when it is not there.')),
            actions: [FilledButton(onPressed: () => Navigator.pop(d), child: Text(d.tr('OK')))],
          ),
        );
      }
      return null;
    } catch (e) {
      if (context.mounted) showToast(context, e is ApiException && e.isNetwork ? context.tr('Still no internet. Nothing new was saved. Connect and try again.') : errorText(context, e), error: true);
      return null;
    }
  }
  try {
    return await write();
  } catch (e) {
    final network = e is ApiException && e.isNetwork;
    if (network) guard.unsure = true;
    if (context.mounted) showToast(context, network ? context.tr(kUnsureWriteMessage) : errorText(context, e), error: true);
    return null;
  }
}

/// Stays on the form after a broken connection, so the cashier knows what the next tap does.
class UnsureNotice extends StatelessWidget {
  const UnsureNotice({super.key});
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: CashPanel(
        key: const Key('unsure-notice'),
        tone: Tone.warn,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.wifi_off_rounded, color: Tone.warn.color(t.colorScheme)),
          const SizedBox(width: 10),
          Expanded(child: Text(context.tr(kUnsureWriteMessage), style: t.textTheme.bodyMedium)),
        ]),
      ),
    );
  }
}

/// Plain words while the drawer is closed, with the one button that fixes it.
class DrawerClosedNotice extends ConsumerWidget {
  const DrawerClosedNotice({super.key, this.onOpened, this.message});
  final VoidCallback? onOpened;
  final String? message;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    return CashPanel(
      key: const Key('drawer-closed-notice'),
      tone: Tone.warn,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(Icons.lock_rounded, color: Tone.warn.color(t.colorScheme)),
          const SizedBox(width: 10),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.tr('The cash drawer is closed'), style: t.textTheme.titleMedium),
              const SizedBox(height: 2),
              Text(message ?? context.tr('Cash can only be taken while your drawer is open. Open it first: it takes a moment.'), style: t.textTheme.bodyMedium),
            ]),
          ),
        ]),
        const SizedBox(height: 12),
        FilledButton.icon(
          key: const Key('drawer-open'),
          style: cashButtonStyle(context),
          onPressed: () async {
            if (await openDrawerFlow(context, ref)) onOpened?.call();
          },
          icon: const Icon(Icons.lock_open_rounded, size: 20),
          label: Text(context.tr('Open the drawer')),
        ),
      ]),
    );
  }
}

/// The first thing on a cashier's home: is the drawer open, and how much cash is in it.
class DrawerStateCard extends ConsumerWidget {
  const DrawerStateCard({super.key, required this.session, this.onSee, this.onChanged});

  /// The open drawer, or null / empty when it is closed.
  final Json? session;
  final VoidCallback? onSee;
  final VoidCallback? onChanged;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = Theme.of(context);
    final open = jStr(session, ['status']) == 'OPEN';
    if (!open) return DrawerClosedNotice(onOpened: onChanged, message: context.tr('Open it to start taking cash today.'));
    final good = Tone.good.color(t.colorScheme);
    return CashPanel(
      key: const Key('drawer-open-card'),
      tone: Tone.good,
      child: InkWell(
        onTap: onSee,
        borderRadius: BorderRadius.circular(12),
        child: Row(children: [
          Container(
            width: 48,
            height: 48,
            decoration: BoxDecoration(color: good.withValues(alpha: 0.16), borderRadius: BorderRadius.circular(14)),
            child: Icon(Icons.point_of_sale_rounded, color: good),
          ),
          const SizedBox(width: 12),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.tr('The drawer is open'), style: t.textTheme.titleSmall?.copyWith(color: good)),
              Money(jNum(session, ['expected']), size: 24),
              Text(context.tr('cash in the drawer now'), style: t.textTheme.bodySmall),
            ]),
          ),
          if (onSee != null) const Chevron(),
        ]),
      ),
    );
  }
}

// ── Receipts ──────────────────────────────────────────────────────────────

/// Where the PDF of a receipt lives (null: this kind has no printed receipt).
String? receiptPdfPath(Json r) {
  final id = jStr(r, ['id', 'paymentId']);
  if (id.isEmpty) return null;
  return switch (jStr(r, ['source'], jStr(r, ['kind']).isEmpty ? '' : 'PLAN_PAYMENT')) {
    'FEE' => ApiConstants.feePaymentReceiptPdf(id),
    'PLAN_PAYMENT' => ApiConstants.cashPlanReceiptPdf(id),
    _ => null,
  };
}

/// True when the signed-in cashier may ask to take this receipt back: a completed fee or plan
/// receipt that has no request yet and was not paid online.
bool canAskReversal(Json r) {
  final source = jStr(r, ['source'], jStr(r, ['kind']).isEmpty ? '' : 'PLAN_PAYMENT');
  if (source != 'FEE' && source != 'PLAN_PAYMENT') return false;
  if (jStr(r, ['status'], 'COMPLETED') != 'COMPLETED') return false;
  if (jStr(r, ['reversal.id']).isNotEmpty || jStr(r, ['reversal.status']).isNotEmpty) return false;
  if (paidOnline(r)) return false;
  return true;
}

/// True for a payment that came through a payment gateway (refunded there, never at the counter).
/// The API marks a counter payment with no gateway (fees) or with `OFFLINE` (plan payments).
bool paidOnline(Json r) {
  final gateway = jStr(r, ['gateway']).toUpperCase();
  return gateway.isNotEmpty && gateway != 'OFFLINE' && gateway != 'MANUAL';
}

/// How long a plan payment bought: `sold: {unit: MONTH|YEAR, count}` (null on payments from
/// before the cash office and on online ones) as "3 months" / "1 year" in the app language.
String soldWords(BuildContext context, Json payment) {
  final n = jInt(payment, ['sold.count']);
  if (n <= 0) return '';
  return jStr(payment, ['sold.unit']).toUpperCase() == 'YEAR'
      ? (n == 1 ? context.tr('1 year') : context.tr('{n} years', {'n': n}))
      : (n == 1 ? context.tr('1 month') : context.tr('{n} months', {'n': n}));
}

/// What a receipt was for, in the app language. The day book describes a fee as
/// "Monthly tuition — First Year · 2026-12" and a plan payment by its tier ("BASIC") or as
/// "Student AI"; a plan payment from the ledger carries `kind`, `planName` and `sold`.
/// `detailText` is a line the caller already wrote.
String receiptDetail(BuildContext context, Json r) {
  final ready = jStr(r, ['detailText']);
  if (ready.isNotEmpty) return ready;
  if (jStr(r, ['kind']).isNotEmpty) return planPaymentDetail(context, r);
  final d = jStr(r, ['detail', 'feeName', 'planName']);
  if (d.isEmpty) return '';
  if (jStr(r, ['source']) == 'PLAN_PAYMENT') {
    if (d.toLowerCase().startsWith('student ai')) return context.tr('Student AI plan');
    return planName(context, statusLabel(d));
  }
  final m = RegExp(r'^(.*) · (\d{4})-(\d{2})$').firstMatch(d);
  if (m != null) return '${context.named(m[1]!)} · ${fmtMonthShort('${m[2]}-${m[3]}', context.lang)} ${ltr(m[2]!)}';
  return context.named(d);
}

/// What a plan payment was for: "Standard · 1 year", "Student AI plan · 3 months".
String planPaymentDetail(BuildContext context, Json p) => context.dot([
      jStr(p, ['kind']) == 'STUDENT_AI' ? context.tr('Student AI plan') : planName(context, jStr(p, ['planName'], jStr(p, ['tier']))),
      soldWords(context, p),
    ].where((e) => e.isNotEmpty).toList());

/// One receipt in a list: who paid, what for, how much, how. A reversed one is crossed out.
class ReceiptRow extends StatelessWidget {
  const ReceiptRow({super.key, required this.receipt, this.onTap});
  final Json receipt;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final r = receipt;
    final t = Theme.of(context);
    final source = jStr(r, ['source'], 'PLAN_PAYMENT');
    final payer = jStr(r, ['payer.name', 'student.name', 'school.name'], context.tr(cashSourceLabel(source)));
    final reversal = jStr(r, ['reversal.status']);
    final reversed = jStr(r, ['status']) == 'REVERSED' || reversal == 'APPROVED';
    final detail = receiptDetail(context, r);
    return ListRow(
      key: Key('receipt-${jId(r)}'),
      area: source == 'CANTEEN_TOPUP' || source == 'LIBRARY_FINE' ? Area.clay : Area.marigold,
      icon: cashSourceIcon(source),
      title: payer,
      subtitle: context.dot([
        context.tr(payMethodLabel(jStr(r, ['method']))),
        if (detail.isNotEmpty) detail,
        unbroken(fmtTime(jDate(r, ['paidAt']))), // "12:56 PM" never breaks before PM
      ]),
      chevron: false,
      subtitleLines: 3,
      onTap: onTap,
      trailing: AmountSide(children: [
        Money(jNum(r, ['amount']), struck: reversed, color: reversed ? t.colorScheme.onSurfaceVariant : null),
        if (reversed)
          StatusChip(context.tr('Taken back'), tone: Tone.neutral)
        else if (reversal == 'PENDING')
          StatusChip(context.tr('Take-back asked'), tone: Tone.warn),
      ]),
    );
  }
}

/// A receipt in full, with what can be done with it: the PDF, copy as text, ask to take it back.
Future<void> showReceiptSheet(BuildContext context, Json receipt, {VoidCallback? onChanged}) => showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (_) => _ReceiptSheet(receipt: receipt, onChanged: onChanged),
    );

class _ReceiptSheet extends ConsumerWidget {
  const _ReceiptSheet({required this.receipt, this.onChanged});
  final Json receipt;
  final VoidCallback? onChanged;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final r = receipt;
    final t = Theme.of(context);
    final user = ref.watch(currentUserProvider);
    final number = jStr(r, ['receiptNumber']);
    final payer = jStr(r, ['payer.name', 'student.name', 'school.name']);
    final uid = jStr(r, ['payer.uniqueId', 'student.uniqueId', 'school.code']);
    final detail = receiptDetail(context, r);
    final pdf = receiptPdfPath(r);
    final reversal = jStr(r, ['reversal.status']);
    final reversed = jStr(r, ['status']) == 'REVERSED' || reversal == 'APPROVED';
    final receiver = jStr(r, ['receivedBy.name', 'recordedBy.name']);
    final office = user != null && !user.role.isCashier;
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
        child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          CashPanel(
            tone: reversed ? Tone.neutral : null,
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(context.tr(cashSourceLabel(jStr(r, ['source'], 'PLAN_PAYMENT'))), style: t.textTheme.labelLarge),
              Money(jNum(r, ['amount']), size: 30, struck: reversed),
              if (number.isNotEmpty) Text(context.tr('Receipt no. {n}', {'n': idText(number)}), key: const Key('receipt-number'), style: t.textTheme.bodyMedium),
              if (reversed) ...[const SizedBox(height: 6), StatusChip(context.tr('Taken back'), tone: Tone.neutral)],
              if (reversal == 'PENDING') ...[const SizedBox(height: 6), StatusChip(context.tr('Take-back asked'), tone: Tone.warn)],
              if (reversal == 'REJECTED') ...[const SizedBox(height: 6), StatusChip(context.tr('Not taken back'), tone: Tone.bad)],
            ]),
          ),
          const SizedBox(height: 8),
          if (payer.isNotEmpty) InfoRow(context.tr('From'), uid.isEmpty ? payer : '$payer\n${idText(uid)}'),
          if (jStr(r, ['student.name']).isNotEmpty && jStr(r, ['school.name']).isNotEmpty) InfoRow(context.tr('School'), jStr(r, ['school.name'])),
          if (detail.isNotEmpty) InfoRow(context.tr('For'), detail),
          InfoRow(context.tr('Paid by'), context.tr(payMethodLabel(jStr(r, ['method'])))),
          if (jStr(r, ['reference', 'transactionId']).isNotEmpty) InfoRow(context.tr('Reference'), ltrIsolate(jStr(r, ['reference', 'transactionId']))),
          InfoRow(context.tr('When'), context.dayTimeWords(jDate(r, ['paidAt']))),
          if (receiver.isNotEmpty) InfoRow(context.tr('Received by'), receiver),
          const SizedBox(height: 12),
          if (pdf != null && !reversed)
            FilledButton.icon(
              key: const Key('receipt-pdf'),
              style: cashButtonStyle(context),
              onPressed: () => downloadAndOpenPdf(context, ref, pdf, '${number.isEmpty ? 'receipt' : number}.pdf'),
              icon: const Icon(Icons.print_rounded, size: 20),
              label: Text(context.tr('Print or share receipt')),
            ),
          const SizedBox(height: 4),
          TextButton.icon(
            key: const Key('receipt-copy'),
            onPressed: () async {
              await Clipboard.setData(ClipboardData(text: receiptText(context, r, school: user?.schoolName ?? '')));
              if (context.mounted) showToast(context, context.tr('Receipt copied. Paste it in a message.'));
            },
            icon: const Icon(Icons.copy_rounded, size: 18),
            label: Text(context.tr('Copy receipt as text')),
          ),
          if (canAskReversal(r)) ...[
            const Divider(height: 24),
            Text(
              office ? context.tr('A wrong receipt is never deleted. Taking it back puts the amount back on what is owed.') : context.tr('Wrong receipt? Ask the office to take it back. It is never deleted.'),
              style: t.textTheme.bodySmall,
            ),
            const SizedBox(height: 6),
            OutlinedButton.icon(
              key: const Key('receipt-reverse'),
              style: OutlinedButton.styleFrom(foregroundColor: Tone.bad.color(t.colorScheme), minimumSize: const Size(0, 46)),
              onPressed: () async {
                final done = await askReversal(context, ref, r, immediate: office);
                if (done && context.mounted) {
                  Navigator.pop(context);
                  onChanged?.call();
                }
              },
              icon: const Icon(Icons.undo_rounded, size: 20),
              label: Text(office ? context.tr('Take this receipt back') : context.tr('Ask to take back')),
            ),
          ],
        ]),
      ),
    );
  }
}

/// Asks why, then sends the take-back request (the office's own request is done at once).
Future<bool> askReversal(BuildContext context, WidgetRef ref, Json receipt, {bool immediate = false}) async {
  final reason = await askForNote(
    context,
    title: immediate ? context.tr('Take this receipt back?') : context.tr('Ask to take this receipt back?'),
    message: context.tr('{amount} · receipt {n}', {'amount': moneyInText(jNum(receipt, ['amount'])), 'n': ltrIsolate(jStr(receipt, ['receiptNumber']))}),
    label: context.tr('What went wrong?'),
    hint: context.tr('For example: wrong amount, wrong student'),
    yes: immediate ? context.tr('Take it back') : context.tr('Send to the office'),
    required: true,
    danger: true,
  );
  if (reason == null || !context.mounted) return false;
  return guard(
    context,
    () => ref.read(actionsProvider).requestReversal(jStr(receipt, ['id', 'paymentId']), reason),
    success: immediate ? context.tr('The receipt was taken back') : context.tr('Sent. The office will decide.'),
  );
}

/// A small dialog that asks for a note. Returns the note ('' when optional and left empty), or
/// null when cancelled.
Future<String?> askForNote(
  BuildContext context, {
  required String title,
  String? message,
  required String label,
  String? hint,
  required String yes,
  bool required = false,
  bool danger = false,
}) {
  final c = TextEditingController();
  String? error;
  return showDialog<String>(
    context: context,
    builder: (d) => StatefulBuilder(
      builder: (d, set) => AlertDialog(
        title: Text(title),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (message != null) Padding(padding: const EdgeInsets.only(bottom: 12), child: Text(message)),
            TextField(
              key: const Key('note-field'),
              controller: c,
              autofocus: true,
              minLines: 2,
              maxLines: 4,
              maxLength: 500,
              decoration: InputDecoration(labelText: required ? label : '$label (${d.tr('optional')})', hintText: hint, errorText: error, errorMaxLines: 2, counterText: ''),
            ),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d), child: Text(d.tr('Cancel'))),
          FilledButton(
            key: const Key('note-save'),
            style: FilledButton.styleFrom(minimumSize: const Size(88, 44), backgroundColor: danger ? AppTheme.danger : null),
            onPressed: () {
              final text = c.text.trim();
              if (required && text.length < 3) {
                set(() => error = d.tr('Please write a few words.'));
                return;
              }
              Navigator.pop(d, text);
            },
            child: Text(yes),
          ),
        ],
      ),
    ),
  );
}

/// The day a list is about: Today, Yesterday, or a picked date. `YYYY-MM-DD` for the API.
class DayPicker extends StatelessWidget {
  const DayPicker({super.key, required this.day, required this.onChanged});
  final DateTime day;
  final ValueChanged<DateTime> onChanged;
  @override
  Widget build(BuildContext context) {
    final today = DateUtils.dateOnly(DateTime.now());
    final yesterday = today.subtract(const Duration(days: 1));
    final d = DateUtils.dateOnly(day);
    final other = d != today && d != yesterday;
    return SizedBox(
      height: 56,
      child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10), children: [
        for (final (key, label, value) in [('today', context.tr('Today'), today), ('yesterday', context.tr('Yesterday'), yesterday)])
          Padding(
            padding: const EdgeInsetsDirectional.only(end: 8),
            child: ChoiceChip(key: Key('day-$key'), label: Text(label), selected: d == value, onSelected: (_) => onChanged(value)),
          ),
        ChoiceChip(
          key: const Key('day-pick'),
          avatar: Icon(Icons.calendar_today_rounded, size: 16, color: other ? Theme.of(context).colorScheme.onPrimary : null),
          showCheckmark: false,
          label: Text(other ? fmtDate(d, context.lang) : context.tr('Another day')),
          selected: other,
          onSelected: (_) async {
            final picked = await showDatePicker(context: context, initialDate: d, firstDate: DateTime(today.year - 3), lastDate: today);
            if (picked != null) onChanged(picked);
          },
        ),
      ]),
    );
  }
}

/// Who is signed in decides whose cash this is.
extension CashRole on UserRole {
  /// The platform's side (super cashier, super admin): plan payments, never school fees.
  bool get isPlatformCash => this == UserRole.superCashier || this == UserRole.superAdmin;
}
