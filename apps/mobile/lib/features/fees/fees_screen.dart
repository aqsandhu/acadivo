import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../attendance/class_life.dart' show Ltr;
import '../common/resource.dart';
import '../common/widgets.dart';

/// Fee status + payment history of one student (student & parent).
/// API: `{summary:{totalBilled,totalPaid,outstanding,overdueCount,nextDue}, records:[], payments:[]}`.
class FeesScreen extends StatelessWidget {
  const FeesScreen({super.key, required this.path, this.title});
  final String path;
  final String? title;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(title ?? context.tr('Fees'))),
      body: ResourceView(
        path: path,
        builder: (context, d, _) {
          final summary = asJson(jAt(d.data, 'summary'));
          final records = [...jList(d.data, const ['records', 'feeRecords'])]..sort((a, b) =>
              (jDate(b, ['dueDate']) ?? DateTime(1970)).compareTo(jDate(a, ['dueDate']) ?? DateTime(1970)));
          final payments = jList(jAt(d.data, 'payments'));
          final ids = {for (final r in records) jId(r)};
          final loose = [for (final p in payments) if (!ids.contains(jStr(p, ['feeRecordId']))) p];
          return ListView(padding: kPagePadding, children: [
            _DueCard(summary: summary, onHowToPay: () => _showHowToPay(context)),
            SectionTitle(context.tr('Fee records')),
            if (records.isEmpty)
              FriendlyEmpty(
                compact: true,
                area: Area.marigold,
                message: context.tr('No fee records yet'),
              ),
            for (var i = 0; i < records.length; i++)
              _FeeStep(
                record: records[i],
                payments: [for (final p in payments) if (jStr(p, ['feeRecordId']) == jId(records[i])) p],
                first: i == 0,
                last: i == records.length - 1,
              ),
            if (loose.isNotEmpty) ...[
              SectionTitle(context.tr('Payments received')),
              AppCard(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 6),
                child: Column(children: [
                  for (var i = 0; i < loose.length; i++) ...[
                    if (i > 0) const Divider(height: 1),
                    _ReceiptRow(payment: loose[i], showName: true),
                  ],
                ]),
              ),
            ],
          ]);
        },
      ),
    );
  }
}

void _showHowToPay(BuildContext context) {
  showModalBottomSheet<void>(
    context: context,
    showDragHandle: true,
    // Three steps and the button need more than half a small screen (and more again in Urdu).
    isScrollControlled: true,
    builder: (c) {
      final t = Theme.of(c);
      Widget step(IconData icon, String text) => Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              AreaIcon.soft(Area.marigold, icon),
              const SizedBox(width: 12),
              Expanded(child: Padding(padding: const EdgeInsets.only(top: 8), child: Text(text, style: t.textTheme.bodyLarge))),
            ]),
          );
      return SafeArea(
        top: false,
        child: SingleChildScrollView(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(c.tr('How to pay'), style: t.textTheme.titleLarge),
            const SizedBox(height: 16),
            step(Icons.storefront_rounded, c.tr('Pay the fee at the school office, or the way your school has told you.')),
            step(Icons.receipt_long_rounded, c.tr('The office records your payment and gives you a receipt.')),
            step(Icons.notifications_active_rounded, c.tr('You get a message here, and the receipt appears on this screen.')),
            FilledButton(onPressed: () => Navigator.pop(c), child: Text(c.tr('OK, got it'))),
          ]),
        ),
      );
    },
  );
}

/// The one big answer of the screen: how much is due (or that nothing is).
class _DueCard extends StatelessWidget {
  const _DueCard({required this.summary, required this.onHowToPay});
  final Json summary;
  final VoidCallback onHowToPay;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final s = t.colorScheme;
    final outstanding = jNum(summary, ['outstanding']) ?? 0;
    final billed = jNum(summary, ['totalBilled']) ?? 0;
    final paid = jNum(summary, ['totalPaid']) ?? 0;
    final overdue = jInt(summary, ['overdueCount']);
    final next = asJson(summary['nextDue']);
    final due = outstanding > 0;
    final tone = context.area(due ? Area.marigold : Area.leaf);
    // Dark theme: bright yellow glares at night, so the amount sits on a deep amber instead.
    final dimmed = due && s.brightness == Brightness.dark;
    final on = dimmed ? Colors.white : tone.on;
    final quiet = on.withValues(alpha: 0.86);
    // Nothing charged yet: an empty bar (a full green one would say "paid").
    final share = billed <= 0 ? 0.0 : (paid / billed).clamp(0.0, 1.0).toDouble();
    return Container(
      decoration: BoxDecoration(
        gradient: dimmed
            ? LinearGradient(
                begin: AlignmentDirectional.topStart,
                end: AlignmentDirectional.bottomEnd,
                colors: [Color.lerp(tone.solid, Colors.black, 0.52)!, Color.lerp(tone.solid, Colors.black, 0.68)!])
            : tone.gradient,
        borderRadius: BorderRadius.circular(AppTheme.cardRadius),
        border: dimmed ? Border.all(color: tone.solid.withValues(alpha: 0.35)) : null,
        boxShadow: s.brightness == Brightness.dark
            ? null
            : [BoxShadow(color: tone.solid.withValues(alpha: 0.28), blurRadius: 18, offset: const Offset(0, 8))],
      ),
      padding: const EdgeInsets.all(18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Icon(due || billed <= 0 ? Icons.account_balance_wallet_rounded : Icons.verified_rounded, size: 20, color: quiet),
          const SizedBox(width: 8),
          Expanded(child: Text(context.tr(due ? 'Amount to pay' : (billed <= 0 ? 'No fee has been charged yet' : 'All fees are paid')), style: t.textTheme.titleSmall?.copyWith(color: quiet))),
          if (overdue > 0)
            Container(
              padding: EdgeInsets.symmetric(horizontal: 10, vertical: context.isUrdu ? 0 : 4),
              decoration: BoxDecoration(color: on, borderRadius: BorderRadius.circular(20)),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.error_rounded, size: 14, color: Tone.bad.color(s)),
                const SizedBox(width: 4),
                Text(context.tr('{n} overdue', {'n': overdue}),
                    style: t.textTheme.labelSmall?.copyWith(
                        color: Tone.bad.color(s), fontWeight: FontWeight.w700)),
              ]),
            ),
        ]),
        const SizedBox(height: 6),
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FittedBox(
            fit: BoxFit.scaleDown,
            child: Text(fmtMoney(outstanding),
                key: const Key('fees-due'),
                textDirection: TextDirection.ltr,
                style: TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w700, fontSize: 40, height: 1.2, color: on)),
          ),
        ),
        if (next.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(top: 2),
            child: Text(
                context.tr('Next: {name} due {date}', {'name': context.named(jStr(next, ['name'])), 'date': fmtDate(jDate(next, ['dueDate']), context.lang)}),
                style: t.textTheme.bodyMedium?.copyWith(color: quiet)),
          ),
        const SizedBox(height: 14),
        ClipRRect(
          borderRadius: BorderRadius.circular(6),
          child: LinearProgressIndicator(value: share, minHeight: 8, color: on, backgroundColor: on.withValues(alpha: 0.28)),
        ),
        const SizedBox(height: 8),
        Row(children: [
          Expanded(child: _Money(label: context.tr('Total paid'), value: fmtMoney(paid), color: on, quiet: quiet)),
          Expanded(child: _Money(label: context.tr('Total billed'), value: fmtMoney(billed), color: on, quiet: quiet, end: true)),
        ]),
        if (due) ...[
          const SizedBox(height: 14),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              key: const Key('fees-how-to-pay'),
              style: FilledButton.styleFrom(
                  backgroundColor: dimmed ? tone.solid : on, foregroundColor: dimmed ? tone.on : tone.solid, minimumSize: const Size(0, 50)),
              onPressed: onHowToPay,
              icon: const Icon(Icons.payments_rounded, size: 20),
              label: Text(context.tr('How to pay')),
            ),
          ),
        ],
      ]),
    );
  }
}

class _Money extends StatelessWidget {
  const _Money({required this.label, required this.value, required this.color, required this.quiet, this.end = false});
  final String label;
  final String value;
  final Color color;
  final Color quiet;
  final bool end;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(crossAxisAlignment: end ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
      Text(label, style: t.textTheme.bodySmall?.copyWith(color: quiet)),
      Text(value,
          textDirection: TextDirection.ltr,
          style: TextStyle(fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 15, height: 1.3, color: color)),
    ]);
  }
}

/// One bill on the time line: a dot in the colour of its state, the amount,
/// when it is due or was paid, and its receipts. "Details" unfolds the sums.
class _FeeStep extends StatefulWidget {
  const _FeeStep({required this.record, required this.payments, required this.first, required this.last});
  final Json record;
  final List<Json> payments;
  final bool first;
  final bool last;
  @override
  State<_FeeStep> createState() => _FeeStepState();
}

class _FeeStepState extends State<_FeeStep> {
  bool _open = false;
  @override
  Widget build(BuildContext context) {
    final r = widget.record;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final status = jStr(r, ['status'], 'UNPAID');
    final tone = toneForStatus(status);
    final c = tone.color(s);
    final paidUp = status.toUpperCase() == 'PAID';
    final balance = jNum(r, ['balance']) ?? 0;
    final amount = jNum(r, ['finalAmount', 'amount']) ?? 0;
    final installments = jList(r['installments']);
    final discount = jNum(r, ['discountAmount']) ?? 0;
    final fine = jNum(r, ['fineAmount']) ?? 0;
    final remarks = context.named(jStr(r, ['remarks']));
    final line = s.outlineVariant;
    // A paid bill without a separate payment row still shows its own receipt.
    final receipts = widget.payments.isNotEmpty || jDate(r, ['paidDate']) == null
        ? widget.payments
        : [
            <String, dynamic>{
              'paidAmount': r['paidAmount'],
              'paidDate': r['paidDate'],
              'paymentMethod': r['paymentMethod'],
              'receiptNumber': r['receiptNumber'],
            }
          ];
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        SizedBox(
          width: 26,
          child: Stack(alignment: Alignment.topCenter, children: [
            Positioned.fill(
              child: Column(children: [
                Container(width: 2, height: 22, color: widget.first ? Colors.transparent : line),
                Expanded(child: Container(width: 2, color: widget.last ? Colors.transparent : line)),
              ]),
            ),
            Padding(
              padding: const EdgeInsets.only(top: 12),
              child: Container(
                width: 22,
                height: 22,
                decoration: BoxDecoration(color: AppTheme.cardColor(s), shape: BoxShape.circle, border: Border.all(color: c, width: 2)),
                child: Icon(paidUp ? Icons.check_rounded : (tone == Tone.bad ? Icons.priority_high_rounded : Icons.more_horiz_rounded), size: 14, color: c),
              ),
            ),
          ]),
        ),
        const SizedBox(width: 10),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: AppCard(
              onTap: () => setState(() => _open = !_open),
              padding: const EdgeInsets.fromLTRB(14, 12, 14, 10),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(context.named(jStr(r, ['feeStructure.name'], context.tr('Fee'))), style: t.textTheme.titleSmall),
                      if (remarks.isNotEmpty) Text(remarks,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            textDirection: textDirectionOf(remarks),
                            textAlign: appStart(context),
                            style: writtenStyle(context, t.textTheme.bodySmall, remarks)),
                    ]),
                  ),
                  const SizedBox(width: 8),
                  StatusChip(status),
                ]),
                const SizedBox(height: 8),
                Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Ltr(fmtMoney(paidUp ? amount : balance),
                      style: TextStyle(
                          fontFamily: AppTheme.headingFont, fontWeight: FontWeight.w600, fontSize: 22, height: 1.2, color: paidUp ? s.onSurface : c)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Padding(
                      padding: const EdgeInsets.only(bottom: 2),
                      child: Text(
                          paidUp
                              ? context.tr('Paid')
                              : context.tr('Pay by {date}', {'date': fmtDate(jDate(r, ['dueDate']), context.lang)}),
                          style: t.textTheme.bodySmall),
                    ),
                  ),
                ]),
                for (final p in receipts) ...[const SizedBox(height: 8), _ReceiptRow(payment: p, boxed: true)],
                AnimatedSize(
                  duration: const Duration(milliseconds: 180),
                  alignment: Alignment.topCenter,
                  child: !_open
                      ? const SizedBox(width: double.infinity)
                      : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          const Divider(height: 20),
                          InfoRow(context.tr('Fee'), fmtMoney(amount)),
                          if (discount > 0)
                            InfoRow(context.tr('Discount'),
                                '- ${fmtMoney(discount)}${jStr(r, ['discountReason']).isEmpty ? '' : ' (${jStr(r, ['discountReason'])})'}'),
                          if (fine > 0) InfoRow(context.tr('Late fine'), fmtMoney(fine)),
                          InfoRow(context.tr('Paid'), fmtMoney(jNum(r, ['paidAmount']))),
                          InfoRow(context.tr('Remaining'), fmtMoney(balance), bold: true),
                          InfoRow(context.tr('Due date'), fmtDate(jDate(r, ['dueDate']), context.lang)),
                          if (installments.isNotEmpty) ...[
                            const Divider(height: 18),
                            Text(context.tr('Instalments'), style: t.textTheme.labelLarge),
                            for (final i in installments)
                              Padding(
                                padding: const EdgeInsets.only(top: 6),
                                child: Row(children: [
                                  Expanded(
                                    child: Text(
                                        '${jStr(i, ['installmentNumber'], '•')}. ${fmtMoney(jNum(i, ['amount']))} · ${fmtDate(jDate(i, ['dueDate']), context.lang)}',
                                        style: t.textTheme.bodySmall),
                                  ),
                                  StatusChip(jStr(i, ['status'], 'UNPAID')),
                                ]),
                              ),
                          ],
                        ]),
                ),
                const SizedBox(height: 4),
                Row(mainAxisAlignment: MainAxisAlignment.end, children: [
                  Text(context.tr(_open ? 'Hide details' : 'Details'), style: t.textTheme.labelMedium?.copyWith(color: s.primary)),
                  Icon(_open ? Icons.expand_less_rounded : Icons.expand_more_rounded, size: 18, color: s.primary),
                ]),
              ]),
            ),
          ),
        ),
      ]),
    );
  }
}

/// A payment the school received: amount, date, how, and the receipt number.
class _ReceiptRow extends StatelessWidget {
  const _ReceiptRow({required this.payment, this.showName = false, this.boxed = false});
  final Json payment;
  final bool showName;
  final bool boxed;
  @override
  Widget build(BuildContext context) {
    final p = payment;
    final t = Theme.of(context);
    final s = t.colorScheme;
    final good = Tone.good.color(s);
    final receipt = jStr(p, ['receiptNumber']);
    final row = Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
      if (showName && jStr(p, ['name']).isNotEmpty)
        Padding(padding: const EdgeInsets.only(bottom: 2), child: Text(context.named(jStr(p, ['name'])), style: t.textTheme.titleSmall)),
      Row(children: [
        Icon(Icons.receipt_long_rounded, size: 18, color: good),
        const SizedBox(width: 8),
        Expanded(
          child: Text(
              [
                context.tr('Paid on {date}', {'date': fmtDate(jDate(p, ['paidDate']), context.lang)}),
                if (jStr(p, ['paymentMethod']).isNotEmpty) context.tr(statusLabel(jStr(p, ['paymentMethod']))),
              ].dots(context.isUrdu),
              style: t.textTheme.bodySmall?.copyWith(color: s.onSurface)),
        ),
        const SizedBox(width: 8),
        Ltr(fmtMoney(jNum(p, ['paidAmount'])), style: t.textTheme.titleSmall?.copyWith(fontFamily: AppTheme.headingFont, color: good)),
      ]),
      if (receipt.isNotEmpty)
        Padding(
          padding: const EdgeInsetsDirectional.only(start: 26, top: 2),
          child: Text.rich(
            TextSpan(children: [
              TextSpan(text: '${context.tr('Receipt')} '),
              TextSpan(text: ltrIsolate('#$receipt'), style: const TextStyle(fontFamily: AppTheme.bodyFont)),
            ]),
            style: t.textTheme.bodySmall,
          ),
        ),
    ]);
    if (!boxed) return Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: row);
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(color: Tone.good.soft(s), borderRadius: BorderRadius.circular(12)),
      child: row,
    );
  }
}

class FeeRecordCard extends StatelessWidget {
  const FeeRecordCard({super.key, required this.record, this.onTap, this.showStudent = false});
  final Json record;
  final VoidCallback? onTap;
  final bool showStudent;
  @override
  Widget build(BuildContext context) {
    final r = record;
    final t = Theme.of(context);
    final installments = jList(r['installments']);
    final discount = jNum(r, ['discountAmount']) ?? 0;
    final fine = jNum(r, ['fineAmount']) ?? 0;
    return AppCard(
      onTap: onTap,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (showStudent)
                Text(jName(r['student'], jStr(r, ['studentName'])), style: t.textTheme.titleSmall),
              Text(context.named(jStr(r, ['feeStructure.name'], context.tr('Fee'))),
                  style: showStudent ? t.textTheme.bodySmall : t.textTheme.titleSmall),
            ]),
          ),
          StatusChip(jStr(r, ['status'], 'UNPAID')),
        ]),
        const SizedBox(height: 6),
        InfoRow(context.tr('Fee'), fmtMoney(jNum(r, ['finalAmount', 'amount']))),
        if (discount > 0)
          InfoRow(context.tr('Discount'), '- ${fmtMoney(discount)}${jStr(r, ['discountReason']).isEmpty ? '' : ' (${jStr(r, ['discountReason'])})'}'),
        if (fine > 0) InfoRow(context.tr('Late fine'), fmtMoney(fine)),
        InfoRow(context.tr('Paid'), fmtMoney(jNum(r, ['paidAmount']))),
        InfoRow(context.tr('Remaining'), fmtMoney(jNum(r, ['balance'])), bold: true),
        InfoRow(context.tr('Due date'), fmtDate(jDate(r, ['dueDate']), context.lang)),
        if (installments.isNotEmpty) ...[
          const Divider(height: 18),
          Text(context.tr('Instalments'), style: t.textTheme.labelLarge),
          for (final i in installments)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Row(children: [
                Expanded(
                  child: Text(
                      '${jStr(i, ['installmentNumber'], '•')}. ${fmtMoney(jNum(i, ['amount']))} · ${fmtDate(jDate(i, ['dueDate']), context.lang)}',
                      style: t.textTheme.bodySmall),
                ),
                StatusChip(jStr(i, ['status'], 'UNPAID')),
              ]),
            ),
        ],
      ]),
    );
  }
}
