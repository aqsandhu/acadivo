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
import '../common/report_charts.dart' show FactPill;
import '../common/resource.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';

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

  Widget _card(BuildContext context, Json s) {
    final t = Theme.of(context);
    final active = jBool(s, ['isActive'], true);
    final late = jNum(s, ['lateFeePerDay']) ?? 0;
    final type = jStr(s, ['feeType']);
    return Opacity(
      opacity: active ? 1 : 0.65,
      child: AppCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            AreaIcon.soft(
                Area.marigold,
                switch (type) {
                  'ADMISSION' => Icons.how_to_reg_rounded,
                  'EXAM' => Icons.description_rounded,
                  'LAB' => Icons.science_rounded,
                  'SPORTS' => Icons.sports_cricket_rounded,
                  'LIBRARY' => Icons.local_library_rounded,
                  'TRANSPORT' => Icons.directions_bus_rounded,
                  _ => Icons.account_balance_wallet_rounded,
                },
                size: 44),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.named(jStr(s, ['name'])), textAlign: appStart(context), style: writtenStyle(context, t.textTheme.titleSmall, context.named(jStr(s, ['name'])))),
                Text(context.dot([context.tr(_label(feeTypeLabels, type)), context.cls(jStr(s, ['class.name'], context.tr('All classes')))]), style: t.textTheme.bodySmall),
              ]),
            ),
            const SizedBox(width: 8),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              BigNumber(fmtMoney(jNum(s, ['amount'])), size: 18),
              Text(context.tr(_label(frequencyLabels, jStr(s, ['frequency']))), style: t.textTheme.bodySmall),
            ]),
          ]),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 6, children: [
            if (!active) const StatusChip('INACTIVE', tone: Tone.neutral),
            if (jStr(s, ['academicYear']).isNotEmpty) FactPill(Icons.calendar_today_rounded, ltr(jStr(s, ['academicYear'])), area: Area.slate),
            if (late > 0)
              FactPill(Icons.schedule_rounded, context.tr('Late fine {amount} a day', {'amount': fmtMoney(late)}), tone: Tone.warn),
          ]),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Fee structures'))),
      body: ResourceView(
        path: ApiConstants.feeStructures,
        builder: (context, d, _) {
          final rows = d.list(const ['structures', 'feeStructures']);
          if (rows.isEmpty) {
            return ListView(children: [
              const SizedBox(height: 40),
              FriendlyEmpty(
                area: Area.marigold,
                title: context.tr('No fee structures yet'),
                message: context.tr('A fee structure says what a class pays and how often. They are set up on the website.'),
              ),
            ]);
          }
          final on = rows.where((s) => jBool(s, ['isActive'], true)).toList();
          final off = rows.where((s) => !jBool(s, ['isActive'], true)).toList();
          return ListView(padding: kPagePadding, children: [
            ScreenBanner(
              key: const Key('fee-structures-banner'),
              area: Area.marigold,
              icon: Icons.account_balance_wallet_rounded,
              headline: context.tr('What each class pays'),
              detail: context.tr('What each class pays and how often. Bills are made from these.'),
              facts: [
                (value: fmtCount(on.length), label: context.tr('In use')),
                if (off.isNotEmpty) (value: fmtCount(off.length), label: context.tr('Switched off')),
                (value: fmtCount({for (final s in on) jStr(s, ['class.name'], '*')}.length), label: context.tr('Classes')),
              ],
            ),
            const SizedBox(height: 12),
            for (final s in on) Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(context, s)),
            if (off.isNotEmpty) ...[
              SectionTitle(context.tr('No longer used')),
              for (final s in off) Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(context, s)),
            ],
          ]);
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

  Widget _card(Json r) {
    final t = Theme.of(context);
    final active = jBool(r, ['isActive'], true);
    final pct = jStr(r, ['type']) == 'PERCENTAGE';
    final value = jNum(r, ['value']) ?? 0;
    final category = jStr(r, ['category'], 'OTHER');
    final name = jName(r['student'], jStr(r, ['studentName']));
    final reason = jStr(r, ['reason']);
    final good = Tone.good.color(t.colorScheme);
    // "Sibling discount" as the note of a sibling discount says nothing new.
    final categoryLabel = discountCategories.firstWhere((c) => c.value == category, orElse: () => discountCategories.last).label;
    final sameAsCategory = [categoryLabel, '$categoryLabel discount', context.tr(categoryLabel)].any((x) => x.toLowerCase() == reason.toLowerCase());
    return Opacity(
      opacity: active ? 1 : 0.7,
      child: AppCard(
        padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 8, 6),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Avatar(name: name, radius: 20),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(name, style: t.textTheme.titleSmall),
                Text(
                    context.dot([
                      context.tr(discountCategories.firstWhere((c) => c.value == category, orElse: () => discountCategories.last).label),
                      idText(jStr(r, ['student.user.uniqueId'])),
                    ]),
                    style: t.textTheme.bodySmall),
                if (jStr(r, ['feeStructure.name']).isNotEmpty) Text(context.named(jStr(r, ['feeStructure.name'])), style: t.textTheme.bodySmall),
              ]),
            ),
            const SizedBox(width: 8),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
              margin: const EdgeInsetsDirectional.only(end: 6),
              decoration: BoxDecoration(color: Tone.good.soft(t.colorScheme), borderRadius: BorderRadius.circular(12)),
              child: BigNumber(pct ? '${value % 1 == 0 ? value.toInt() : value}%' : fmtMoney(value), size: 17, color: good),
            ),
          ]),
          const SizedBox(height: 4),
          Row(children: [
            Expanded(
              child: reason.isEmpty || sameAsCategory
                  ? (active ? const SizedBox.shrink() : const Align(alignment: AlignmentDirectional.centerStart, child: StatusChip('INACTIVE', tone: Tone.neutral)))
                  : IconWords(Icons.sticky_note_2_outlined, context.named(reason)),
            ),
            TextButton(
              key: Key('discount-toggle-${jId(r)}'),
              style: active ? TextButton.styleFrom(foregroundColor: Tone.bad.color(t.colorScheme)) : null,
              onPressed: () => _toggle(r),
              child: Text(context.tr(active ? 'Stop' : 'Restart')),
            ),
          ]),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Discounts'))),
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
          final on = rows.where((r) => jBool(r, ['isActive'], true)).toList();
          final off = rows.where((r) => !jBool(r, ['isActive'], true)).toList();
          return ListView(padding: kPagePadding.copyWith(bottom: 96), children: [
            ScreenBanner(
              key: const Key('discounts-banner'),
              area: Area.marigold,
              icon: Icons.sell_rounded,
              headline: on.isEmpty ? context.tr('No discount is given right now') : context.tr('{n} students get a discount', {'n': fmtCount(on.length)}),
              detail: context.tr('A discount is taken off every bill of the student.'),
              warning: off.isEmpty ? null : context.tr('{n} switched off', {'n': fmtCount(off.length)}),
            ),
            const SizedBox(height: 12),
            AppCard(
              padding: EdgeInsets.zero,
              onTap: () => _open(const SiblingDiscountScreen()),
              child: ListRow(
                key: const Key('sibling-discount'),
                area: Area.marigold,
                icon: Icons.family_restroom_rounded,
                title: context.tr('Sibling discount'),
                subtitle: context.tr('One discount for every family with more than one child here'),
                chevron: true,
              ),
            ),
            if (rows.isEmpty)
              Padding(
                padding: const EdgeInsets.only(top: 16),
                child: FriendlyEmpty(
                  compact: true,
                  area: Area.marigold,
                  title: context.tr('No discounts yet'),
                  message: context.tr('Give one student a discount, for example a scholarship or a staff child.'),
                  actionLabel: context.tr('Add discount'),
                  actionIcon: Icons.percent_rounded,
                  onAction: () => _open(const AddDiscountScreen()),
                ),
              ),
            if (on.isNotEmpty) SectionTitle(context.tr('{n} discounts running', {'n': on.length})),
            for (final r in on) Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r)),
            if (off.isNotEmpty) SectionTitle(context.tr('Stopped')),
            for (final r in off) Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(r)),
          ]);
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
            [jName(s), idText(jStr(s, ['uniqueId'])), context.cls(jStr(s, ['student.class.name']))].where((e) => e.isNotEmpty).dots(context.isUrdu),
          ),
        ),
        const FieldSpec('type', 'Discount type', type: FieldType.choice, options: _discountTypes, initial: 'PERCENTAGE'),
        const FieldSpec('value', 'Discount (percent or Rs)', type: FieldType.number),
        const FieldSpec('category', 'Reason type', type: FieldType.choice, options: discountCategories, initial: 'OTHER'),
        const FieldSpec('reason', 'Note', required: false, advanced: true),
        const FieldSpec('applyToOpenRecords', 'Also reduce unpaid bills', type: FieldType.toggle, initial: true, help: 'Bills that are not paid yet get the discount too.'),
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
