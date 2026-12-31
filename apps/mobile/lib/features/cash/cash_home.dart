/// What a cashier's home shows under the sky header: the drawer first, then the takings of
/// today and of the month, then the latest receipts. (The tiles come from the role's features.)
library;

import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../l10n/l10n.dart';
import '../common/report_charts.dart' show moneyInText;
import '../common/widgets.dart';
import 'cash_common.dart';

/// Today's and this month's takings as two-per-row tiles.
class TakingsTiles extends StatelessWidget {
  const TakingsTiles({super.key, required this.data, this.onReceipts});

  /// The answer of `/cash/dashboard`.
  final Json data;
  final VoidCallback? onReceipts;
  @override
  Widget build(BuildContext context) {
    final today = asJson(data['today']);
    final month = asJson(data['month']);
    final n = jInt(today, ['count']);
    final m = jInt(month, ['count']);
    return StatGrid([
      StatTile(
        key: const Key('takings-today'),
        label: context.tr('Received today'),
        value: fmtMoney(jNum(today, ['received'])),
        icon: Icons.today_rounded,
        area: Area.marigold,
        caption: n == 1 ? context.tr('1 receipt') : context.tr('{n} receipts', {'n': fmtCount(n)}),
        onTap: onReceipts,
      ),
      StatTile(
        key: const Key('takings-month'),
        label: context.tr('This month'),
        value: fmtMoney(jNum(month, ['received'])),
        icon: Icons.calendar_month_rounded,
        area: Area.marigold,
        caption: m == 1 ? context.tr('1 receipt') : context.tr('{n} receipts', {'n': fmtCount(m)}),
        onTap: onReceipts,
      ),
      StatTile(
        key: const Key('takings-cash'),
        label: context.tr('In cash today'),
        value: fmtMoney(jNum(today, ['cash'])),
        icon: Icons.payments_rounded,
        area: Area.leaf,
      ),
      StatTile(
        key: const Key('takings-noncash'),
        label: context.tr('Bank and mobile today'),
        value: fmtMoney(jNum(today, ['nonCash'])),
        icon: Icons.account_balance_rounded,
        area: Area.sky,
      ),
    ]);
  }
}

/// The latest receipts of the signed-in cashier (up to 8); tap one for its sheet.
class LatestReceipts extends StatelessWidget {
  const LatestReceipts({super.key, required this.receipts, this.onSeeAll, this.onChanged, this.emptyMessage});
  final List<Json> receipts;
  final VoidCallback? onSeeAll;
  final VoidCallback? onChanged;
  final String? emptyMessage;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SectionTitle(
          context.tr('Latest receipts'),
          trailing: receipts.isEmpty || onSeeAll == null ? null : TextButton(key: const Key('receipts-see-all'), onPressed: onSeeAll, child: Text(context.tr('See all'))),
        ),
        if (receipts.isEmpty)
          FriendlyEmpty(compact: true, area: Area.marigold, message: emptyMessage ?? context.tr('No receipt yet today. The first payment you take appears here.'))
        else
          RowGroup(children: [
            for (final r in receipts.take(8)) ReceiptRow(receipt: r, onTap: () => showReceiptSheet(context, r, onChanged: onChanged)),
          ]),
      ]);
}

/// "Rs 12,500 to collect from 14 students" (school cashier) as one tappable line.
class DuesLine extends StatelessWidget {
  const DuesLine({super.key, required this.students, required this.amount, this.onTap});
  final int students;
  final num amount;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final tone = context.area(Area.marigold);
    return Material(
      color: tone.soft,
      borderRadius: BorderRadius.circular(14),
      child: InkWell(
        key: const Key('dues-line'),
        borderRadius: BorderRadius.circular(14),
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(14, 10, 8, 10),
          child: Row(children: [
            Icon(Icons.money_off_csred_rounded, size: 20, color: tone.solid),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                students == 1
                    ? context.tr('{amount} unpaid by 1 student', {'amount': moneyInText(amount)})
                    : context.tr('{amount} unpaid by {n} students', {'amount': moneyInText(amount), 'n': fmtCount(students)}),
                style: t.textTheme.titleSmall?.copyWith(color: tone.text),
              ),
            ),
            if (onTap != null) Chevron(color: tone.text),
          ]),
        ),
      ),
    );
  }
}
