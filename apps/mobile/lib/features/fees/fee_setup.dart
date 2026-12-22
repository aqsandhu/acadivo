/// Principal + administration: the school's fee structures and discounts
/// (one student's discount, or the sibling discount for whole families).
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/resource.dart';
import '../common/widgets.dart';

const feeTypeLabels = {
  'TUITION': 'Tuition fee',
  'ADMISSION': 'Admission fee',
  'EXAM': 'Exam fee',
  'LAB': 'Lab fee',
  'SPORTS': 'Sports fee',
  'LIBRARY': 'Library fee',
  'TRANSPORT': 'Transport fee',
  'MISC': 'Other fee',
};

const frequencyLabels = {
  'MONTHLY': 'Every month',
  'QUARTERLY': 'Every 3 months',
  'SEMESTERLY': 'Every 6 months',
  'YEARLY': 'Every year',
  'ONE_TIME': 'One time',
};

const discountCategories = [
  Choice('SIBLING', 'Sibling'),
  Choice('SCHOLARSHIP', 'Scholarship'),
  Choice('STAFF_CHILD', 'Staff child'),
  Choice('MERIT', 'Merit'),
  Choice('NEED_BASED', 'Need based'),
  Choice('OTHER', 'Other'),
];

const _discountTypes = [Choice('PERCENTAGE', 'Percent (%)'), Choice('FIXED', 'Fixed amount (Rs)')];

String _label(Map<String, String> map, String raw) => map[raw] ?? statusLabel(raw);

/// Read-only list of the school's fee structures (what each class pays and how often).
class FeeStructuresScreen extends StatelessWidget {
  const FeeStructuresScreen({super.key});

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: Text(context.tr('Fee structures'))),
      body: ResourceView(
        path: ApiConstants.feeStructures,
        builder: (context, d, _) {
          final rows = d.list(const ['structures', 'feeStructures']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              EmptyState(message: context.tr('No fee structures yet'), icon: Icons.request_quote_outlined),
            ]);
          }
          final t = Theme.of(context);
          return ListView.separated(
            padding: kPagePadding,
            itemCount: rows.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final s = rows[i];
              final active = jBool(s, ['isActive'], true);
              final late = jNum(s, ['lateFeePerDay']) ?? 0;
              return AppCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    Expanded(child: Text(jStr(s, ['name']), style: t.textTheme.titleSmall)),
                    StatusChip(active ? 'ACTIVE' : 'INACTIVE', tone: active ? Tone.good : Tone.bad),
                  ]),
                  const SizedBox(height: 6),
                  InfoRow(context.tr('Type'), context.tr(_label(feeTypeLabels, jStr(s, ['feeType'])))),
                  InfoRow(context.tr('How often'), context.tr(_label(frequencyLabels, jStr(s, ['frequency'])))),
                  InfoRow(context.tr('Amount'), fmtMoney(jNum(s, ['amount'])), bold: true),
                  InfoRow(context.tr('Class'), jStr(s, ['class.name'], context.tr('All classes'))),
                  InfoRow(context.tr('Academic year'), jStr(s, ['academicYear'], '—')),
                  if (late > 0) InfoRow(context.tr('Late fine per day'), fmtMoney(late)),
                ]),
              );
            },
          );
        },
      ),
    );
  }
}

/// Discounts given to students, with "add discount" and "sibling discount".
class FeeDiscountsScreen extends ConsumerStatefulWidget {
  const FeeDiscountsScreen({super.key});
  @override
  ConsumerState<FeeDiscountsScreen> createState() => _FeeDiscountsScreenState();
}

class _FeeDiscountsScreenState extends ConsumerState<FeeDiscountsScreen> {
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _open(Widget page) async {
    if (await push<bool>(context, page) == true) await _view.currentState?.reload();
  }

  Future<void> _toggle(Json d) async {
    final active = jBool(d, ['isActive'], true);
    if (active &&
        !await confirm(context, context.tr('Stop this discount?'),
            message: context.tr('Bills already made keep their discount.'), yes: context.tr('Stop'), danger: true)) {
      return;
    }
    if (!mounted) return;
    final ok = await guard(context, () => ref.read(actionsProvider).setDiscountActive(jId(d), !active),
        success: context.tr(active ? 'Discount stopped' : 'Discount restarted'));
    if (ok) await _view.currentState?.reload();
  }

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Scaffold(
      appBar: AppBar(
        title: Text(context.tr('Discounts')),
        actions: [
          IconButton(
            key: const Key('sibling-discount'),
            tooltip: context.tr('Sibling discount'),
            icon: const Icon(Icons.family_restroom_rounded),
            onPressed: () => _open(const SiblingDiscountScreen()),
          ),
        ],
      ),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('add-discount'),
        onPressed: () => _open(const AddDiscountScreen()),
        icon: const Icon(Icons.percent_rounded),
        label: Text(context.tr('Add discount')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.feeDiscounts,
        builder: (context, d, _) {
          final rows = d.list(const ['discounts']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 80),
              EmptyState(message: context.tr('No discounts yet'), icon: Icons.percent_rounded),
            ]);
          }
          return ListView.separated(
            padding: kPagePadding.copyWith(bottom: 96),
            itemCount: rows.length,
            separatorBuilder: (_, __) => const SizedBox(height: 10),
            itemBuilder: (context, i) {
              final r = rows[i];
              final active = jBool(r, ['isActive'], true);
              final pct = jStr(r, ['type']) == 'PERCENTAGE';
              final value = jNum(r, ['value']) ?? 0;
              final category = jStr(r, ['category'], 'OTHER');
              return AppCard(
                child: Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(jName(r['student'], jStr(r, ['studentName'])), style: t.textTheme.titleSmall),
                      Text(
                          [
                            jStr(r, ['student.user.uniqueId']),
                            context.tr(discountCategories.firstWhere((c) => c.value == category, orElse: () => discountCategories.last).label),
                            if (jStr(r, ['feeStructure.name']).isNotEmpty) jStr(r, ['feeStructure.name']),
                          ].where((e) => e.isNotEmpty).join(' · '),
                          style: t.textTheme.bodySmall),
                      if (jStr(r, ['reason']).isNotEmpty) Text(jStr(r, ['reason']), style: t.textTheme.bodySmall),
                      const SizedBox(height: 4),
                      Text(pct ? '${value % 1 == 0 ? value.toInt() : value}%' : fmtMoney(value),
                          textDirection: TextDirection.ltr,
                          style: t.textTheme.titleMedium?.copyWith(color: AppTheme.success, height: 1.3)),
                    ]),
                  ),
                  Column(children: [
                    StatusChip(active ? 'ACTIVE' : 'INACTIVE', tone: active ? Tone.good : Tone.bad),
                    TextButton(
                      onPressed: () => _toggle(r),
                      child: Text(context.tr(active ? 'Stop' : 'Restart')),
                    ),
                  ]),
                ]),
              );
            },
          );
        },
      ),
    );
  }
}

class AddDiscountScreen extends ConsumerWidget {
  const AddDiscountScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FormPage(
      title: context.tr('Add discount'),
      intro: context.tr('The discount is taken off this student\'s fee bills.'),
      submitLabel: 'Save discount',
      successMessage: context.tr('Discount saved'),
      fields: [
        FieldSpec(
          'studentId',
          'Student',
          type: FieldType.choice,
          optionsPath: ApiConstants.adminStudents,
          optionsQuery: const {'limit': 100, 'sortBy': 'name', 'sortOrder': 'asc'},
          optionsHints: const ['students'],
          translateOptions: false,
          optionMapper: (s) => Choice(
            jId(s),
            [jName(s), jStr(s, ['uniqueId']), jStr(s, ['student.class.name'])].where((e) => e.isNotEmpty).join(' · '),
          ),
        ),
        const FieldSpec('type', 'Discount type', type: FieldType.choice, options: _discountTypes, initial: 'PERCENTAGE'),
        const FieldSpec('value', 'Discount (percent or Rs)', type: FieldType.number),
        const FieldSpec('category', 'Reason type', type: FieldType.choice, options: discountCategories, initial: 'OTHER'),
        const FieldSpec('reason', 'Note', required: false),
        const FieldSpec('applyToOpenRecords', 'Also reduce unpaid bills', type: FieldType.toggle, initial: true),
      ],
      onSubmit: (v, _) => ref.read(actionsProvider).addDiscount(v),
    );
  }
}

class SiblingDiscountScreen extends ConsumerWidget {
  const SiblingDiscountScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return FormPage(
      title: context.tr('Sibling discount'),
      intro: context.tr('Every family with more than one child here gets this discount for the younger children.'),
      submitLabel: 'Apply sibling discount',
      successMessage: context.tr('Sibling discount applied'),
      fields: const [
        FieldSpec('type', 'Discount type', type: FieldType.choice, options: _discountTypes, initial: 'PERCENTAGE'),
        FieldSpec('value', 'Discount (percent or Rs)', type: FieldType.number),
        FieldSpec('applyToOpenRecords', 'Also reduce unpaid bills', type: FieldType.toggle, initial: true),
      ],
      onSubmit: (v, _) => ref.read(actionsProvider).addSiblingDiscount(v),
    );
  }
}
