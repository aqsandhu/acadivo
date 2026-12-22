import 'package:flutter/material.dart';

import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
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
      appBar: AppBar(title: Text(title ?? context.tr('Fees'))),
      body: ResourceView(
        path: path,
        builder: (context, d, _) {
          final summary = asJson(jAt(d.data, 'summary'));
          final records = jList(d.data, const ['records', 'feeRecords']);
          final payments = jList(jAt(d.data, 'payments'));
          final outstanding = jNum(summary, ['outstanding']) ?? 0;
          final next = asJson(summary['nextDue']);
          final t = Theme.of(context);
          return ListView(padding: kPagePadding, children: [
            AppCard(
              color: (outstanding > 0 ? AppTheme.warning : AppTheme.success).withValues(alpha: 0.12),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr(outstanding > 0 ? 'Amount to pay' : 'All fees are paid'), style: t.textTheme.bodyMedium),
                Text(fmtMoney(outstanding),
                    textDirection: TextDirection.ltr, style: t.textTheme.headlineMedium?.copyWith(fontWeight: FontWeight.w800, height: 1.3)),
                if (next.isNotEmpty)
                  Text(
                      context.tr('Next: {name} due {date}',
                          {'name': jStr(next, ['name']), 'date': fmtDate(jDate(next, ['dueDate']), context.lang)}),
                      style: t.textTheme.bodySmall),
                if (jInt(summary, ['overdueCount']) > 0)
                  Padding(
                    padding: const EdgeInsets.only(top: 6),
                    child: StatusChip(context.tr('{n} overdue', {'n': jInt(summary, ['overdueCount'])}), tone: Tone.bad),
                  ),
                const Divider(height: 22),
                InfoRow(context.tr('Total billed'), fmtMoney(jNum(summary, ['totalBilled']))),
                InfoRow(context.tr('Total paid'), fmtMoney(jNum(summary, ['totalPaid']))),
              ]),
            ),
            SectionTitle(context.tr('Fee records')),
            if (records.isEmpty) EmptyState(message: context.tr('No fee records yet'), icon: Icons.receipt_long_outlined),
            for (final r in records) Padding(padding: const EdgeInsets.only(bottom: 10), child: FeeRecordCard(record: r)),
            if (payments.isNotEmpty) ...[
              SectionTitle(context.tr('Payments received')),
              for (final p in payments)
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: AppCard(
                    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                    child: Row(children: [
                      const Icon(Icons.check_circle_outline_rounded, color: AppTheme.success),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(jStr(p, ['name']), style: t.textTheme.titleSmall),
                          Text(
                              [
                                fmtDate(jDate(p, ['paidDate']), context.lang),
                                if (jStr(p, ['paymentMethod']).isNotEmpty) context.tr(statusLabel(jStr(p, ['paymentMethod']))),
                                if (jStr(p, ['receiptNumber']).isNotEmpty) '#${jStr(p, ['receiptNumber'])}',
                              ].join(' · '),
                              style: t.textTheme.bodySmall),
                        ]),
                      ),
                      Text(fmtMoney(jNum(p, ['paidAmount'])), textDirection: TextDirection.ltr, style: t.textTheme.titleSmall),
                    ]),
                  ),
                ),
            ],
          ]);
        },
      ),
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
              Text(jStr(r, ['feeStructure.name'], context.tr('Fee')),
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
