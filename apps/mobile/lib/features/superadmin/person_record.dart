/// Super admin → All users → one person: their school record, only for reading.
/// The website's "School record" section shows the same (GET /super-admin/users/:id/data):
/// a student's attendance, results and fees; a teacher's classes and work; a parent's children
/// and dues; a principal's or office person's school and latest activity. The server writes
/// every opening of it into the audit log.
library;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../constants/api_constants.dart';
import '../../core/json.dart';
import '../../core/repo.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../attendance/attendance_view.dart' show attendanceColor;
import '../common/report_charts.dart';
import '../common/widgets.dart';
import '../school/admin_parts.dart';
import 'audit_labels.dart';

/// "Class 5 – A" from a row that carries `class` and `section`.
String _classOf(BuildContext context, dynamic row) => context.clsSec(jStr(row, ['class.name']), jStr(row, ['section.name']));

/// What a bill is for: the fee's name and, for a monthly bill, its month.
String _billName(BuildContext context, Json b) {
  final name = context.named(jStr(b, ['name'], context.tr('Fee')));
  final period = jStr(b, ['period']);
  if (RegExp(r'^\d{4}-\d{2}$').hasMatch(period)) {
    return dotted([name, '${fmtMonthShort(period, context.lang)} ${ltr(period.substring(0, 4))}'], rtl: context.isUrdu);
  }
  return name;
}

class PersonRecord extends ConsumerStatefulWidget {
  const PersonRecord({super.key, required this.id, required this.onOpenPerson});
  final String id;

  /// Opens another person's profile (a parent of the student, a child of the parent).
  final void Function(String id, String name) onOpenPerson;

  @override
  ConsumerState<PersonRecord> createState() => _PersonRecordState();
}

class _PersonRecordState extends ConsumerState<PersonRecord> {
  late Future<Cached> _load = _fetch();

  Future<Cached> _fetch() => ref.read(repoProvider).fetch(ApiConstants.superUserData(widget.id));

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Column(key: const Key('person-record'), crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionTitle(context.tr('School record'), icon: Icons.school_rounded, area: Area.pine),
      Padding(
        padding: const EdgeInsetsDirectional.only(start: 4, end: 4, bottom: 10),
        child: IconWords(Icons.visibility_rounded, context.tr('Only for reading. Each time this record is opened, it is noted in the audit log.')),
      ),
      FutureBuilder<Cached>(
        future: _load,
        builder: (context, snap) {
          if (snap.connectionState != ConnectionState.done) {
            return const Column(children: [SkeletonBox(height: 96), SizedBox(height: 10), SkeletonBox(height: 96)]);
          }
          if (snap.hasError || snap.data == null) {
            return AppCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(context.tr('The school record could not be loaded.'), style: t.textTheme.bodyMedium),
                const SizedBox(height: 6),
                OutlinedButton.icon(
                  key: const Key('person-record-retry'),
                  onPressed: () => setState(() {
                    _load = _fetch();
                  }),
                  icon: const Icon(Icons.refresh_rounded, size: 18),
                  label: Text(context.tr('Try again')),
                ),
              ]),
            );
          }
          final d = snap.data!.map;
          final student = asJson(d['student']), teacher = asJson(d['teacher']), parent = asJson(d['parent']), staff = asJson(d['staff']);
          if (student.isNotEmpty) return _StudentRecord(student, widget.onOpenPerson);
          if (teacher.isNotEmpty) return _TeacherRecord(teacher);
          if (parent.isNotEmpty) return _ParentRecord(parent, widget.onOpenPerson);
          if (staff.isNotEmpty) return _StaffRecord(staff);
          return AppCard(
            child: Text(
              context.tr(jStr(d, ['user.role']) == 'SUPER_ADMIN'
                  ? 'This is an Acadivo team account. It has no school record; its actions are in the audit log.'
                  : 'There is no school record for this kind of account.'),
              style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant),
            ),
          );
        },
      ),
    ]);
  }
}

/// A small heading inside the record.
class _Sub extends StatelessWidget {
  const _Sub(this.text);
  final String text;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsetsDirectional.only(start: 4, top: 16, bottom: 6),
      child: Text(text, style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.onSurfaceVariant)),
    );
  }
}

/// One card of the record: a tinted icon and label on top, the fact below.
class _Tile extends StatelessWidget {
  const _Tile({super.key, required this.area, required this.icon, required this.label, required this.child});
  final Area area;
  final IconData icon;
  final String label;
  final Widget child;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(bottom: 10),
      child: AppCard(
        padding: const EdgeInsetsDirectional.fromSTEB(14, 12, 14, 14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            AreaIcon.soft(area, icon, size: 30),
            const SizedBox(width: 10),
            Expanded(child: Text(label, style: t.textTheme.labelLarge?.copyWith(color: t.colorScheme.onSurfaceVariant))),
          ]),
          const SizedBox(height: 10),
          child,
        ]),
      ),
    );
  }
}

class _Quiet extends StatelessWidget {
  const _Quiet(this.text);
  final String text;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    return Text(text, style: t.textTheme.bodyMedium?.copyWith(color: t.colorScheme.onSurfaceVariant));
  }
}

class _StudentRecord extends StatelessWidget {
  const _StudentRecord(this.s, this.onOpen);
  final Json s;
  final void Function(String id, String name) onOpen;

  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final sc = t.colorScheme;
    final lang = context.lang;
    final sum = asJson(jAny(s, ['attendance.summary']));
    final days = jList(jAny(s, ['attendance.days'])).reversed.toList();
    final results = jList(s['results']);
    final latest = results.isEmpty ? null : results.first;
    final totals = asJson(jAny(s, ['fees.totals']));
    final bills = jList(jAny(s, ['fees.records']));
    final balance = jNum(totals, ['balance']) ?? 0;
    final overdue = jNum(totals, ['overdue']) ?? 0;
    final paid = jNum(totals, ['paid']) ?? 0;
    final nextDue = jDate(s, ['fees.nextDue.dueDate']);
    final parents = jList(s['parents']);
    final total = jInt(sum, ['total']);
    final pct = jNum(sum, ['percentage']) ?? 0;
    String term(Json r) => '${context.tr(statusLabel(jStr(r, ['term'])))} · ${ltr(jStr(r, ['academicYear']))}';

    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _Tile(
        key: const Key('record-attendance'),
        area: Area.leaf,
        icon: Icons.event_available_rounded,
        label: context.tr('Attendance this month'),
        child: total == 0
            ? _Quiet(context.tr('Not marked yet this month'))
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  ProgressRing(percent: pct, size: 56, stroke: 6, color: (pct >= 75 ? Tone.good : (pct >= 60 ? Tone.warn : Tone.bad)).color(sc)),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Text(
                      context.tr('{present} of {total} days present', {'present': fmtCount(jInt(sum, ['present']) + jInt(sum, ['late'])), 'total': fmtCount(total)}),
                      style: t.textTheme.bodyLarge,
                    ),
                  ),
                ]),
                if (days.isNotEmpty) ...[
                  const SizedBox(height: 12),
                  Wrap(spacing: 6, runSpacing: 6, children: [
                    for (final day in days)
                      Semantics(
                        label: '${fmtDayMonth(jDate(day, ['date']), lang)}: ${context.tr(statusLabel(jStr(day, ['status'])))}',
                        excludeSemantics: true,
                        child: Container(
                          width: 28,
                          height: 28,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(color: attendanceColor(jStr(day, ['status'])), borderRadius: BorderRadius.circular(8)),
                          child: Text('${jDate(day, ['date'])?.day ?? ''}', style: const TextStyle(color: Colors.white, fontSize: 11, fontWeight: FontWeight.w700, height: 1)),
                        ),
                      ),
                  ]),
                  const SizedBox(height: 8),
                  _Quiet(context.tr('{present} present · {absent} absent · {late} late · {leave} leave', {
                    'present': fmtCount(jInt(sum, ['present'])),
                    'absent': fmtCount(jInt(sum, ['absent'])),
                    'late': fmtCount(jInt(sum, ['late'])),
                    'leave': fmtCount(jInt(sum, ['leave']) + jInt(sum, ['excused'])),
                  })),
                ],
              ]),
      ),
      _Tile(
        key: const Key('record-result'),
        area: Area.violet,
        icon: Icons.workspace_premium_rounded,
        label: context.tr('Latest result'),
        child: latest == null
            ? _Quiet(context.tr('No result yet'))
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Wrap(crossAxisAlignment: WrapCrossAlignment.end, spacing: 10, children: [
                  Text(ltr(fmtPercent(jNum(latest, ['percentage']))), style: t.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800)),
                  if (jStr(latest, ['grade']).isNotEmpty)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 3),
                      child: Text(context.tr('Grade {grade}', {'grade': ltrIsolate(jStr(latest, ['grade']))}), style: t.textTheme.titleSmall),
                    ),
                ]),
                const SizedBox(height: 2),
                _Quiet(term(latest)),
              ]),
      ),
      _Tile(
        key: const Key('record-fees'),
        area: Area.marigold,
        icon: Icons.account_balance_wallet_rounded,
        label: context.tr('Fees'),
        child: bills.isEmpty
            ? _Quiet(context.tr('No fee bills yet'))
            : balance <= 0
                ? IconWords(Icons.check_circle_rounded, context.tr('Nothing to pay'), color: Tone.good.color(sc), bold: true)
                : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    _Quiet(context.tr('Still to pay')),
                    Text(fmtMoney(balance), style: t.textTheme.headlineSmall?.copyWith(fontWeight: FontWeight.w800, color: overdue > 0 ? sc.error : null)),
                    if (overdue > 0)
                      _Quiet(context.tr('{amount} is late', {'amount': fmtMoney(overdue)}))
                    else if (nextDue != null)
                      _Quiet(context.tr('Due {date}', {'date': fmtDate(nextDue, lang)})),
                  ]),
      ),
      if (results.isNotEmpty) ...[
        _Sub(context.tr('Results')),
        RowGroup(indent: 14, children: [
          for (final r in results)
            ListRow(
              title: term(r),
              subtitle: dotted([
                context.tr('{got} of {total} marks', {'got': fmtCount(jNum(r, ['obtainedMarks'])), 'total': fmtCount(jNum(r, ['totalMarks']))}),
                if (jInt(r, ['rank']) > 0) context.tr('Position {n}', {'n': fmtCount(jInt(r, ['rank']))}),
                if (r['isPublished'] == false) context.tr('Not shown to the family yet'),
              ], rtl: context.isUrdu),
              trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text(ltr(fmtPercent(jNum(r, ['percentage']))), style: t.textTheme.titleSmall),
                if (jStr(r, ['status']).isNotEmpty) ...[const SizedBox(height: 2), StatusChip(jStr(r, ['status']))],
              ]),
              chevron: false,
            ),
        ]),
      ],
      if (bills.isNotEmpty) ...[
        _Sub(context.tr('Latest fee bills')),
        RowGroup(indent: 14, children: [
          for (final b in bills)
            ListRow(
              title: _billName(context, b),
              subtitle: jDate(b, ['dueDate']) == null ? null : context.tr('Due {date}', {'date': fmtDate(jDate(b, ['dueDate']), lang)}),
              trailing: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                Text(fmtMoney((jNum(b, ['balance']) ?? 0) > 0 ? jNum(b, ['balance']) : jNum(b, ['finalAmount'])), style: t.textTheme.titleSmall),
                const SizedBox(height: 2),
                StatusChip(b['isOverdue'] == true ? 'OVERDUE' : jStr(b, ['status'])),
              ]),
              chevron: false,
            ),
        ]),
        if (paid > 0) Padding(padding: const EdgeInsetsDirectional.only(start: 4, top: 6), child: _Quiet(context.tr('Paid so far: {amount}', {'amount': fmtMoney(paid)}))),
      ],
      _Sub(context.tr('Parents')),
      if (parents.isEmpty)
        Padding(padding: const EdgeInsetsDirectional.only(start: 4), child: _Quiet(context.tr('No parent is linked to this student.')))
      else
        RowGroup(key: const Key('record-parents'), children: [
          for (final p in parents)
            PersonRow(
              name: jStr(p, ['name']),
              subtitle: dotted([
                context.tr(statusLabel(jStr(p, ['relation']))),
                if (p['isPrimary'] == true) context.tr('Main contact'),
              ], rtl: context.isUrdu),
              uniqueId: jStr(p, ['phone', 'uniqueId']),
              avatar: Avatar(name: jStr(p, ['name']), radius: 20),
              onTap: jId(p).isEmpty ? null : () => onOpen(jId(p), jStr(p, ['name'])),
            ),
        ]),
    ]);
  }
}

/// Small number tiles, two to a row.
class _Numbers extends StatelessWidget {
  const _Numbers(this.items);
  final List<(String label, num? value, bool warn)> items;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final sc = t.colorScheme;
    Widget cell((String, num?, bool) it) => Container(
          padding: const EdgeInsetsDirectional.fromSTEB(12, 10, 12, 10),
          decoration: BoxDecoration(color: sc.surfaceContainerHighest.withValues(alpha: 0.5), borderRadius: BorderRadius.circular(14)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(fmtCount(it.$2), style: t.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800, color: it.$3 && (it.$2 ?? 0) > 0 ? Tone.warn.color(sc) : null)),
            const SizedBox(height: 2),
            Text(it.$1, style: t.textTheme.bodySmall?.copyWith(color: sc.onSurfaceVariant), maxLines: 2, overflow: TextOverflow.ellipsis),
          ]),
        );
    return Column(children: [
      for (var i = 0; i < items.length; i += 2)
        Padding(
          padding: const EdgeInsets.only(bottom: 8),
          child: IntrinsicHeight(
            child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Expanded(child: cell(items[i])),
              const SizedBox(width: 8),
              Expanded(child: i + 1 < items.length ? cell(items[i + 1]) : const SizedBox.shrink()),
            ]),
          ),
        ),
    ]);
  }
}

class _TeacherRecord extends StatelessWidget {
  const _TeacherRecord(this.tch);
  final Json tch;
  @override
  Widget build(BuildContext context) {
    final ct = asJson(tch['classTeacherOf']);
    final assignments = jList(tch['assignments']);
    final a = asJson(tch['activity']);
    num? n(String k) => jNum(a, [k]);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      if (ct.isNotEmpty)
        Align(
          alignment: AlignmentDirectional.centerStart,
          child: FactPill(Icons.school_rounded, context.tr('Class teacher of {name}', {'name': _classOf(context, ct)}), area: Area.pine),
        ),
      _Sub(context.tr('Teaches')),
      if (assignments.isEmpty)
        Padding(padding: const EdgeInsetsDirectional.only(start: 4), child: _Quiet(context.tr('No class or subject given yet.')))
      else
        Wrap(key: const Key('record-teaches'), spacing: 8, runSpacing: 8, children: [
          for (final x in assignments)
            FactPill(Icons.menu_book_rounded, dotted([context.subj(jStr(x, ['subject.name'])), _classOf(context, x)], rtl: context.isUrdu), area: Area.sky),
        ]),
      if (a.isNotEmpty) ...[
        _Sub(context.tr('Last 30 days')),
        _Numbers([
          (context.tr('Sign-ins'), n('logins'), false),
          (context.tr('Attendance marked'), n('attendanceSessionsMarked'), false),
          (context.tr('Homework given'), n('homeworkPosted'), false),
          (context.tr('Homework checked'), n('submissionsGraded'), false),
          (context.tr('Questions answered'), n('questionsAnswered'), false),
          (context.tr('Messages sent'), n('messagesSent'), false),
          (context.tr('Reports sent'), n('reportsSent'), false),
          (context.tr('Reports waiting'), n('reportRequestsPending'), true),
        ]),
      ],
    ]);
  }
}

class _ParentRecord extends StatelessWidget {
  const _ParentRecord(this.p, this.onOpen);
  final Json p;
  final void Function(String id, String name) onOpen;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final sc = t.colorScheme;
    final children = jList(p['children']);
    if (children.isEmpty) return Padding(padding: const EdgeInsetsDirectional.only(start: 4), child: _Quiet(context.tr('No child is linked to this parent.')));
    final balance = jNum(p, ['totals.balance']) ?? 0;
    final overdue = jNum(p, ['totals.overdue']) ?? 0;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      RowGroup(key: const Key('record-children'), children: [
        for (final c in children)
          Builder(builder: (context) {
            final due = jNum(c, ['fees.balance']) ?? 0;
            final late = (jNum(c, ['fees.overdue']) ?? 0) > 0;
            return ListRow(
              leading: Avatar(name: jStr(c, ['name']), radius: 20),
              title: jStr(c, ['name']),
              subtitle: dotted([
                _classOf(context, c),
                if (jInt(c, ['attendance.total']) > 0) context.tr('{n} present', {'n': ltr('${(jNum(c, ['attendance.percentage']) ?? 0).round()}%')}),
              ], rtl: context.isUrdu),
              trailing: due > 0
                  ? Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.end, children: [
                      Text(fmtMoney(due), style: t.textTheme.titleSmall?.copyWith(color: late ? sc.error : null)),
                      Text(context.tr('Still to pay'), style: t.textTheme.bodySmall?.copyWith(color: sc.onSurfaceVariant)),
                    ])
                  : StatusChip('Nothing to pay', tone: Tone.good),
              onTap: jId(c).isEmpty ? null : () => onOpen(jId(c), jStr(c, ['name'])),
            );
          }),
      ]),
      if (children.length > 1 && balance > 0) ...[
        const SizedBox(height: 10),
        AppCard(
          key: const Key('record-total-due'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _Quiet(context.tr('All children together, still to pay')),
            const SizedBox(height: 2),
            Text(fmtMoney(balance), style: t.textTheme.titleLarge?.copyWith(fontWeight: FontWeight.w800)),
            if (overdue > 0) Text(context.tr('{amount} is late', {'amount': fmtMoney(overdue)}), style: t.textTheme.bodySmall?.copyWith(color: sc.error)),
          ]),
        ),
      ],
    ]);
  }
}

class _StaffRecord extends StatelessWidget {
  const _StaffRecord(this.s);
  final Json s;
  @override
  Widget build(BuildContext context) {
    final t = Theme.of(context);
    final school = asJson(s['school']);
    final a = asJson(s['activity']);
    final recent = jList(a['recent']);
    const did = {'CREATE': 'Added: {item}', 'UPDATE': 'Changed: {item}', 'DELETE': 'Removed: {item}'};
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      _Sub(context.tr('Their school')),
      _Numbers([
        (context.tr('Students'), jNum(school, ['students']), false),
        (context.tr('Teachers'), jNum(school, ['teachers']), false),
        (context.tr('Parents'), jNum(school, ['parents']), false),
        (context.tr('Classes'), jNum(school, ['classes']), false),
      ]),
      _Sub(context.tr('Last 30 days')),
      _Numbers([
        (context.tr('Sign-ins'), jNum(a, ['logins']), false),
        (context.tr('Things added or changed'), jNum(a, ['actions']), false),
      ]),
      _Sub(context.tr('What they did last')),
      if (recent.isEmpty)
        Padding(padding: const EdgeInsetsDirectional.only(start: 4), child: _Quiet(context.tr('Nothing added or changed yet.')))
      else
        AppCard(
          key: const Key('record-recent'),
          padding: const EdgeInsetsDirectional.fromSTEB(14, 6, 14, 6),
          child: Column(children: [
            for (final r in recent)
              Padding(
                padding: const EdgeInsets.symmetric(vertical: 7),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(
                    child: Text(
                      did[jStr(r, ['action'])] == null
                          ? auditItemLabel(r['entityType'], urdu: context.isUrdu)
                          : context.tr(did[jStr(r, ['action'])]!, {'item': bidiIsolate(auditItemLabel(r['entityType'], urdu: context.isUrdu))}),
                      style: t.textTheme.bodyMedium,
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text(fmtAgo(jDate(r, ['createdAt']), context.lang), style: t.textTheme.bodySmall?.copyWith(color: t.colorScheme.onSurfaceVariant)),
                ]),
              ),
          ]),
        ),
    ]);
  }
}
