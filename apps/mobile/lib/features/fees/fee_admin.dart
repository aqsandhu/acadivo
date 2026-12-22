import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';
import '../auth/auth_controller.dart';
import '../common/form_page.dart';
import '../common/json_report.dart';
import '../common/resource.dart';
import '../common/widgets.dart';
import 'fees_screen.dart';

/// Students with unpaid fees (principal + administration), with reminders.
class FeeDefaultersScreen extends ConsumerStatefulWidget {
  const FeeDefaultersScreen({super.key});
  @override
  ConsumerState<FeeDefaultersScreen> createState() => _FeeDefaultersScreenState();
}

class _FeeDefaultersScreenState extends ConsumerState<FeeDefaultersScreen> {
  Future<void> _remind(Json d) async {
    final role = ref.read(currentUserProvider)?.role;
    final id = jStr(d, ['studentId', 'student.userId', 'userId', 'id']);
    final name = jName(d, jStr(d, ['name']));
    if (!await confirm(context, context.tr('Send a fee reminder to the parents of {name}?', {'name': name}))) return;
    if (!mounted) return;
    final api = ref.read(apiProvider);
    await guard(
      context,
      () => role == UserRole.principal
          ? api.post(ApiConstants.principalDefaultersRemind, body: {
              'studentIds': [id]
            })
          : api.post(ApiConstants.adminFeeNotices, body: {'studentId': id, 'notifyParents': true, 'notifyStudent': true}),
      success: context.tr('Reminder sent'),
    );
  }

  Future<void> _remindAll() async {
    if (!await confirm(context, context.tr('Send a reminder to every family with unpaid fees?'))) return;
    if (!mounted) return;
    await guard(context, () => ref.read(apiProvider).post(ApiConstants.feeRemindersSend, body: const <String, dynamic>{}),
        success: context.tr('Reminders sent'));
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('Fee defaulters')),
        actions: [
          IconButton(
              onPressed: _remindAll,
              icon: const Icon(Icons.notifications_active_outlined),
              tooltip: context.tr('Remind all')),
        ],
      ),
      body: PagedList(
        path: ApiConstants.feeDefaulters,
        hints: const ['defaulters', 'students'],
        emptyMessage: context.tr('No unpaid fees. Well done!'),
        emptyIcon: Icons.verified_outlined,
        itemBuilder: (context, d, _) {
          final t = Theme.of(context);
          final name = jName(d, jStr(d, ['name', 'studentName']));
          final cls = [jStr(d, ['class.name', 'className', 'student.class.name']), jStr(d, ['section.name', 'sectionName', 'student.section.name'])]
              .where((e) => e.isNotEmpty)
              .join(' - ');
          final days = jInt(d, ['daysOverdue', 'maxDaysOverdue']);
          return AppCard(
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(name, style: t.textTheme.titleSmall),
                  Text([cls, jStr(d, ['uniqueId', 'student.user.uniqueId'])].where((e) => e.isNotEmpty).join(' · '),
                      style: t.textTheme.bodySmall),
                  const SizedBox(height: 4),
                  Row(children: [
                    Text(fmtMoney(jNum(d, ['amountDue', 'outstanding', 'totalDue', 'balance'])),
                        textDirection: TextDirection.ltr,
                        style: t.textTheme.titleMedium?.copyWith(color: AppTheme.danger, height: 1.3)),
                    if (days > 0) ...[
                      const SizedBox(width: 8),
                      StatusChip(context.tr('{n} days late', {'n': days}), tone: Tone.bad),
                    ],
                  ]),
                ]),
              ),
              IconButton.filledTonal(
                tooltip: context.tr('Send reminder'),
                onPressed: () => _remind(d),
                icon: const Icon(Icons.notifications_active_outlined),
              ),
            ]),
          );
        },
      ),
    );
  }
}

const _feeStatuses = ['UNPAID', 'PARTIAL', 'OVERDUE', 'PAID'];

/// Administration: fee records with "receive payment". The parent and the
/// student see the payment in their app immediately.
class FeeRecordsScreen extends ConsumerStatefulWidget {
  const FeeRecordsScreen({super.key});
  @override
  ConsumerState<FeeRecordsScreen> createState() => _FeeRecordsScreenState();
}

class _FeeRecordsScreenState extends ConsumerState<FeeRecordsScreen> {
  String _status = 'UNPAID';
  final _list = GlobalKey<PagedListState>();

  @override
  Widget build(BuildContext context) {
    final canCollect = ref.watch(currentUserProvider)?.role == UserRole.admin ||
        ref.watch(currentUserProvider)?.role == UserRole.principal;
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Fee collection'))),
      body: Column(children: [
        SizedBox(
          height: 52,
          child: ListView(
            scrollDirection: Axis.horizontal,
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
            children: [
              for (final s in _feeStatuses)
                Padding(
                  padding: const EdgeInsetsDirectional.only(end: 8),
                  child: ChoiceChip(
                    label: Text(context.tr(statusLabel(s))),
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
            path: ApiConstants.feeRecords,
            query: {'status': _status},
            hints: const ['records', 'feeRecords'],
            emptyMessage: context.tr('No fee records here'),
            emptyIcon: Icons.receipt_long_outlined,
            itemBuilder: (context, r, reload) => FeeRecordCard(
              record: r,
              showStudent: true,
              onTap: canCollect && jStr(r, ['status']) != 'PAID' && jStr(r, ['status']) != 'WAIVED'
                  ? () async {
                      final ok = await push<bool>(context, ReceivePaymentScreen(record: r));
                      if (ok == true) reload();
                    }
                  : null,
            ),
          ),
        ),
      ]),
    );
  }
}

class ReceivePaymentScreen extends ConsumerWidget {
  const ReceivePaymentScreen({super.key, required this.record});
  final Json record;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final balance = jNum(record, ['balance']) ?? 0;
    return FormPage(
      title: context.tr('Receive payment'),
      intro:
          '${jName(record['student'], jStr(record, ['studentName']))} · ${jStr(record, ['feeStructure.name'])}\n${context.tr('Remaining')}: ${fmtMoney(balance)}',
      submitLabel: 'Save payment',
      successMessage: context.tr('Payment saved. The family has been notified.'),
      fields: [
        FieldSpec('amount', 'Amount received (Rs)', type: FieldType.number, initial: balance % 1 == 0 ? balance.toInt() : balance),
        const FieldSpec('method', 'Paid by', type: FieldType.choice, initial: 'CASH', options: [
          Choice('CASH', 'Cash'),
          Choice('BANK_TRANSFER', 'Bank transfer'),
          Choice('JAZZCASH', 'JazzCash'),
          Choice('EASYPAYSA', 'EasyPaisa'),
          Choice('CHEQUE', 'Cheque'),
        ]),
        const FieldSpec('transactionId', 'Receipt / transaction number', required: false),
        const FieldSpec('remarks', 'Note', required: false),
      ],
      onSubmit: (v, _) => ref.read(apiProvider).post(ApiConstants.feeRecordPayments(jId(record)), body: v),
    );
  }
}

class FeeSummaryScreen extends StatelessWidget {
  const FeeSummaryScreen({super.key});
  @override
  Widget build(BuildContext context) => ReportPage(title: context.tr('Fee summary'), path: ApiConstants.feeSummary);
}
