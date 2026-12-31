/// Principal + administration: the school's fee structures and discounts
/// (one student's discount, or the sibling discount for whole families).
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/providers.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../services/app_actions.dart';
import '../common/form_page.dart';
import '../common/report_charts.dart' show FactPill;
import '../common/resource.dart';
import '../common/widgets.dart';
import '../results/results_admin.dart' show currentAcademicYear;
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

/// "2026-2027" or "2026": the form the server accepts for a school year.
final academicYearPattern = RegExp(r'^\d{4}(-\d{4})?$');

/// The school's fee structures (what each class pays and how often): add, change, switch off, delete.
/// The website's Fees → Fee structures tab does the same with the same rules.
class FeeStructuresScreen extends ConsumerStatefulWidget {
  const FeeStructuresScreen({super.key});
  @override
  ConsumerState<FeeStructuresScreen> createState() => _FeeStructuresScreenState();
}

class _FeeStructuresScreenState extends ConsumerState<FeeStructuresScreen> {
  final _view = GlobalKey<ResourceViewState>();

  Future<void> _open([Json? structure]) async {
    if (await push<bool>(context, FeeStructureFormScreen(structure: structure)) == true) await _view.currentState?.reload();
  }

  Widget _card(BuildContext context, Json s, {required bool offline}) {
    final t = Theme.of(context);
    final active = jBool(s, ['isActive'], true);
    final late = jNum(s, ['lateFeePerDay']) ?? 0;
    final type = jStr(s, ['feeType']);
    final dueDay = jInt(s, ['dueDay']);
    return Opacity(
      opacity: active ? 1 : 0.65,
      child: AppCard(
        key: Key('fee-structure-${jId(s)}'),
        onTap: offline ? null : () => _open(s),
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
          Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Expanded(
              child: Wrap(spacing: 8, runSpacing: 6, children: [
                if (!active) const StatusChip('INACTIVE', tone: Tone.neutral),
                if (jStr(s, ['academicYear']).isNotEmpty) FactPill(Icons.calendar_today_rounded, ltr(jStr(s, ['academicYear'])), area: Area.slate),
                if (dueDay > 0) FactPill(Icons.event_rounded, context.tr('Due on day {n}', {'n': fmtCount(dueDay)}), area: Area.slate),
                if (late > 0) FactPill(Icons.schedule_rounded, context.tr('Late fine {amount} a day', {'amount': fmtMoney(late)}), tone: Tone.warn),
              ]),
            ),
            if (!offline) Padding(padding: const EdgeInsetsDirectional.only(start: 8, bottom: 2), child: Icon(Icons.edit_rounded, size: 18, color: t.colorScheme.onSurfaceVariant)),
          ]),
        ]),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AreaAppBar(title: Text(context.tr('Fee structures'))),
      floatingActionButton: FloatingActionButton.extended(
        key: const Key('add-fee-structure'),
        onPressed: () => _open(),
        icon: const Icon(Icons.add_rounded),
        label: Text(context.tr('New fee structure')),
      ),
      body: ResourceView(
        key: _view,
        path: ApiConstants.feeStructures,
        builder: (context, d, _) {
          final rows = d.list(const ['structures', 'feeStructures']);
          if (rows.isEmpty) {
            return ListView(padding: underFab(context), children: [
              const SizedBox(height: 28),
              FriendlyEmpty(
                area: Area.marigold,
                title: context.tr('No fee structures yet'),
                message: context.tr('A fee structure says what a class pays and how often. Add the first one, for example the monthly tuition fee.'),
              ),
            ]);
          }
          final on = rows.where((s) => jBool(s, ['isActive'], true)).toList();
          final off = rows.where((s) => !jBool(s, ['isActive'], true)).toList();
          return ListView(padding: underFab(context), children: [
            ScreenBanner(
              key: const Key('fee-structures-banner'),
              area: Area.marigold,
              icon: Icons.account_balance_wallet_rounded,
              headline: context.tr('What each class pays'),
              detail: context.tr('Bills are made from these. Tap one to change it.'),
              facts: [
                (value: fmtCount(on.length), label: context.tr('In use')),
                if (off.isNotEmpty) (value: fmtCount(off.length), label: context.tr('Switched off')),
                (value: fmtCount({for (final s in on) jStr(s, ['class.name'], '*')}.length), label: context.tr('Classes')),
              ],
            ),
            const SizedBox(height: 12),
            for (final s in on) Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(context, s, offline: d.fromCache)),
            if (off.isNotEmpty) ...[
              SectionTitle(context.tr('No longer used')),
              for (final s in off) Padding(padding: const EdgeInsets.only(bottom: 10), child: _card(context, s, offline: d.fromCache)),
            ],
          ]);
        },
      ),
    );
  }
}

/// Value of the "every class" choice in the fee structure form (sent as no class).
const _allClasses = '*';

/// What the server gets for a fee structure from the form's answers. Empty optional numbers are
/// sent as null so that an edit can clear them (the website does the same).
Json feeStructureBody(Map<String, dynamic> v, {bool editing = false}) => {
      'name': v['name'],
      'feeType': v['feeType'],
      'classId': v['classId'] == null || v['classId'] == _allClasses ? null : v['classId'],
      'amount': v['amount'],
      'frequency': v['frequency'],
      'dueDay': v['dueDay'] == null ? null : (v['dueDay'] as num).round(),
      'lateFeePerDay': v['lateFeePerDay'],
      'academicYear': v['academicYear'],
      'description': v['description'],
      if (editing) 'isActive': v['isActive'] == true,
    };

/// New fee structure, or change one: fee head, class, amount, how often, due day and late fine.
class FeeStructureFormScreen extends ConsumerWidget {
  const FeeStructureFormScreen({super.key, this.structure});

  /// Null = a new one.
  final Json? structure;

  Future<void> _delete(BuildContext context, WidgetRef ref) async {
    final s = structure!;
    if (!await confirm(context, context.tr('Delete "{name}"?', {'name': context.named(jStr(s, ['name']))}),
        message: context.tr('No new bills are made from it. Bills already made stay as they are.'), yes: context.tr('Delete'), danger: true)) {
      return;
    }
    if (!context.mounted) return;
    final ok = await guard(context, () => ref.read(apiProvider).delete(ApiConstants.feeStructure(jId(s))), success: context.tr('Fee structure deleted'));
    if (ok && context.mounted) Navigator.of(context).pop(true);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = structure;
    final editing = s != null;
    String? num0(List<String> keys) {
      final n = s == null ? null : jNum(s, keys);
      return n == null ? null : (n == n.roundToDouble() ? '${n.round()}' : '$n');
    }

    final allClasses = context.tr('All classes');
    return FormPage(
      title: context.tr(editing ? 'Edit fee structure' : 'New fee structure'),
      intro: context.tr('Say what is paid, by which class and how often. Bills are made from this.'),
      submitLabel: editing ? 'Save changes' : 'Save fee structure',
      successMessage: editing ? context.tr('Fee structure saved') : null,
      fields: [
        FieldSpec('name', 'Fee name', minLength: 2, hint: 'e.g. Monthly tuition fee', initial: s == null ? null : jStr(s, ['name']),
            problem: (t) => t.length > 120 ? 'Use a shorter name' : null),
        FieldSpec('feeType', 'Kind of fee', type: FieldType.choice, options: [for (final e in feeTypeLabels.entries) Choice(e.key, e.value)], initial: s == null ? 'TUITION' : jStr(s, ['feeType'], 'TUITION')),
        FieldSpec(
          'classId',
          'Who pays it',
          type: FieldType.choice,
          optionsPath: ApiConstants.adminClasses,
          optionsQuery: const {'limit': 100},
          optionsHints: const ['classes'],
          translateOptions: false,
          optionsBuilder: (rows) => [Choice(_allClasses, allClasses), for (final c in rows) Choice(jId(c), jStr(c, ['name']))],
          initial: s == null ? _allClasses : jStr(s, ['classId', 'class.id'], _allClasses),
          help: 'One class, or every class of the school.',
        ),
        FieldSpec('amount', 'Amount (Rs)', type: FieldType.number, initial: num0(['amount']), problem: (t) => (num.tryParse(t) ?? 0) <= 0 ? 'The amount must be more than 0' : null),
        FieldSpec('frequency', 'How often', type: FieldType.choice, options: [for (final e in frequencyLabels.entries) Choice(e.key, e.value)], initial: s == null ? 'MONTHLY' : jStr(s, ['frequency'], 'MONTHLY')),
        FieldSpec('dueDay', 'Due day of the month', type: FieldType.number, required: false, initial: s == null ? '10' : num0(['dueDay']),
            help: 'The day by which the fee should be paid, from 1 to 28.',
            problem: (t) {
              final n = num.tryParse(t);
              return n == null || n != n.roundToDouble() || n < 1 || n > 28 ? 'Use a day from 1 to 28' : null;
            }),
        FieldSpec('lateFeePerDay', 'Late fine per day (Rs)', type: FieldType.number, required: false, initial: num0(['lateFeePerDay']),
            help: 'Added for every day after the due day. Leave empty for no fine.'),
        if (editing)
          FieldSpec('isActive', 'In use', type: FieldType.toggle, initial: jBool(s, ['isActive'], true), help: 'Switch off to stop making new bills from it.'),
        FieldSpec('academicYear', 'Academic year', advanced: true, initial: s == null ? currentAcademicYear() : jStr(s, ['academicYear'], currentAcademicYear()),
            hint: '2026-2027', problem: (t) => academicYearPattern.hasMatch(t) ? null : 'Write the year like 2026-2027'),
        FieldSpec('description', 'Note', required: false, advanced: true, initial: s == null ? null : jStr(s, ['description'])),
      ],
      extra: !editing
          ? null
          : Align(
              alignment: AlignmentDirectional.centerStart,
              child: TextButton.icon(
                key: const Key('fee-structure-delete'),
                style: TextButton.styleFrom(foregroundColor: Theme.of(context).colorScheme.error),
                onPressed: () => _delete(context, ref),
                icon: const Icon(Icons.delete_outline_rounded, size: 20),
                label: Text(context.tr('Delete this fee structure')),
              ),
            ),
      onSubmit: (v, _) async {
        final body = feeStructureBody(v, editing: editing);
        final api = ref.read(apiProvider);
        editing ? await api.put(ApiConstants.feeStructure(jId(s)), body: body) : await api.post(ApiConstants.feeStructures, body: body);
      },
      onSaved: editing
          ? null
          : (context, v, picked) => showSuccessSheet(
                context,
                title: context.tr('Fee structure saved'),
                message: context.tr('{name}: {amount}, {often}. Next, make the bills under Fee collection.', {
                  'name': '${v['name']}',
                  'amount': fmtMoney(v['amount'] as num?),
                  'often': context.tr(_label(frequencyLabels, '${v['frequency']}')),
                }),
                area: Area.marigold,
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
          return ListView(padding: underFab(context), children: [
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
