/// "What needs you now": works out, from a role's dashboard answer, the few
/// things waiting for that person today. Pure (no widgets), so it is unit-tested.
library;

import 'package:flutter/widgets.dart' show IconData;

import '../../core/areas.dart';
import '../../core/json.dart';
import '../../core/school_day.dart';
import '../../l10n/l10n.dart';
import '../../models/user.dart';

class Need {
  const Need(this.id, this.feature, this.text, this.action, [this.args = const {}]);

  /// Stable id of the row ("attendance-unmarked").
  final String id;

  /// Feature id the row opens; its area gives the colour and the icon.
  final String feature;

  /// English sentence with `{placeholders}` (translate with `context.tr(text, args)`).
  final String text;

  /// English verb on the action pill.
  final String action;
  final Map<String, Object?> args;

  Area get area => featureStyle(feature).area;
  IconData get icon => featureStyle(feature).icon;
}

String _n(int n, String one, String many) => n == 1 ? one : many;

/// A brand-new school: the first steps, in the order they have to be done (classes before
/// teachers and students, who are placed in them). Only for a count the dashboard really
/// sends as 0, so an answer without it never shows a step.
List<Need> _setupNeeds(Json data, {required bool office}) {
  final counts = asJson(data['counts']);
  bool none(String key) => counts.containsKey(key) && jInt(counts, [key]) == 0;
  final out = <Need>[];
  if (none('classes')) {
    out.add(Need('setup-classes', 'classes', trKey('Start here: add your classes and sections'), trKey('Add')));
  }
  if (none('teachers')) {
    out.add(Need('setup-teachers', 'people', trKey('No teachers yet. Add your teachers.'), trKey('Add')));
  }
  if (none('students')) {
    out.add(Need('setup-students', office ? 'new-student' : 'people', trKey('No students yet. Admit your first student.'), trKey('Add')));
  }
  return out;
}

/// The waiting things for [role], most urgent first. [data] is the role's
/// dashboard answer; for a parent pass the selected [child] (with its `stats`)
/// and the number of [readyReports] for that child.
List<Need> needsFor(UserRole role, Json data, {Json? child, int readyReports = 0, DateTime? now}) {
  final out = <Need>[];
  // On the school's rest day nobody is asked for attendance (it can still be marked from its screen).
  final schoolDay = restDayToday(data, now: now) == null;
  switch (role) {
    case UserRole.teacher:
      final unmarked = <String>{
        for (final c in jList(jAt(data, 'today.classes')))
          if (!jBool(c, ['attendanceMarked'])) '${jStr(c, ['classId', 'class.id'])}/${jStr(c, ['sectionId', 'section.id'])}',
      }.length;
      if (unmarked > 0 && schoolDay) {
        out.add(Need(
            'attendance-unmarked',
            'attendance',
            _n(unmarked, trKey('1 class still needs attendance today'), trKey('{n} classes still need attendance today')),
            trKey('Mark'),
            {'n': unmarked}));
      }
      final q = jInt(data, ['stats.pendingQuestions']);
      if (q > 0) {
        out.add(Need('questions', 'qa',
            _n(q, trKey('1 question is waiting for your answer'), trKey('{n} questions are waiting for your answer')), trKey('Answer'), {'n': q}));
      }
      final hw = jInt(data, ['stats.homeworkToGrade']);
      if (hw > 0) {
        out.add(Need('homework-check', 'homework',
            _n(hw, trKey('1 homework is handed in and waiting to be checked'), trKey('{n} homework are handed in and waiting to be checked')), trKey('Check'), {'n': hw}));
      }
      final rr = jInt(data, ['stats.pendingReportRequests']);
      if (rr > 0) {
        out.add(Need('report-requests', 'reports',
            _n(rr, trKey('1 parent asked for a progress report'), trKey('{n} parents asked for a progress report')), trKey('See'), {'n': rr}));
      }

    case UserRole.student:
      final late = jInt(data, ['homework.overdue']);
      final todo = jInt(data, ['homework.pending']);
      if (late > 0) {
        out.add(Need('homework-late', 'homework',
            _n(late, trKey('1 homework is late. Hand it in now.'), trKey('{n} homework are late. Hand them in now.')), trKey('See'), {'n': late}));
      }
      if (todo > 0) {
        out.add(Need('homework-todo', 'homework', _n(todo, trKey('1 homework to do'), trKey('{n} homework to do')), trKey('See'), {'n': todo}));
      }
      final due = jNum(data, ['fees.outstanding']) ?? 0;
      if (due > 0) {
        out.add(Need('fee-due', 'fees', trKey('Fee to pay: {amount}'), trKey('See'), {'amount': ltrIsolate(fmtMoney(due))}));
      }

    case UserRole.parent:
      if (child == null || child.isEmpty) break;
      final stats = asJson(child['stats']);
      final name = jStr(child, ['firstName'], jName(child));
      if (jStr(stats, ['attendance.today.status']).toUpperCase() == 'ABSENT') {
        out.add(Need('child-absent', 'attendance', trKey('{name} is marked absent today'), trKey('See'), {'name': name}));
      }
      final hw = jInt(stats, ['homework.pending']) + jInt(stats, ['homework.overdue']);
      if (hw > 0) {
        out.add(Need('child-homework', 'homework',
            _n(hw, trKey('{name} has 1 homework not done'), trKey('{name} has {n} homework not done')), trKey('See'), {'name': name, 'n': hw}));
      }
      final due = jNum(stats, ['fees.outstanding']) ?? 0;
      if (due > 0) {
        out.add(Need(
            'fee-due',
            'fees',
            jInt(stats, ['fees.overdueCount']) > 0 ? trKey('Fee of {amount} is overdue') : trKey('Fee to pay: {amount}'),
            trKey('See'),
            {'amount': ltrIsolate(fmtMoney(due))}));
      }
      if (readyReports > 0) {
        out.add(Need('report-ready', 'reports', trKey('A progress report is ready to read'), trKey('See')));
      }

    case UserRole.principal:
      out.addAll(_setupNeeds(data, office: false));
      final notMarked = jInt(data, ['attendanceToday.notMarked']);
      if (notMarked > 0 && schoolDay) {
        out.add(Need('attendance-unmarked', 'attendance',
            _n(notMarked, trKey('1 student has no attendance today'), trKey('{n} students have no attendance yet today')), trKey('See'), {'n': notMarked}));
      }
      final def = jInt(data, ['fees.defaulters']);
      if (def > 0) {
        out.add(Need('defaulters', 'defaulters',
            _n(def, trKey('1 student has an unpaid fee'), trKey('{n} students have unpaid fees')), trKey('See'), {'n': def}));
      }
      final quiet = jInt(data, ['teachers.inactive7d']);
      if (quiet > 0) {
        out.add(Need('teachers-quiet', 'teacher-activity',
            _n(quiet, trKey('1 teacher did not use the app this week'), trKey('{n} teachers did not use the app this week')), trKey('See'), {'n': quiet}));
      }

    case UserRole.admin:
      out.addAll(_setupNeeds(data, office: true));
      final notMarked = jInt(data, ['today.sectionsNotMarked']);
      if (notMarked > 0 && schoolDay) {
        out.add(Need('attendance-unmarked', 'attendance', trKey('{n} sections have not marked attendance today'), trKey('See'), {'n': notMarked}));
      }
      final due = jNum(data, ['fees.pendingAmount']) ?? 0;
      if (due > 0) {
        out.add(Need('fee-collect', 'fee-collection', trKey('Fee to collect: {amount}'), trKey('Collect'), {'amount': ltrIsolate(fmtMoney(due))}));
      }
      final waiting = jInt(data, ['accounts.awaitingPasswordSetup']);
      if (waiting > 0) {
        out.add(Need('no-password', 'people', trKey('{n} users have not set a password yet'), trKey('See'), {'n': waiting}));
      }

    case UserRole.superAdmin:
      // A brand-new platform: the first job is the first school.
      if (asJson(data['schools']).containsKey('total') && jInt(data, ['schools.total']) == 0) {
        out.add(Need('first-school', 'schools', trKey('No school yet. Add the first one with its principal.'), trKey('Add')));
      }
      final pending = jInt(data, ['schools.pending']);
      if (pending > 0) {
        out.add(Need('schools-pending', 'schools',
            _n(pending, trKey('1 school is waiting for approval'), trKey('{n} schools are waiting for approval')), trKey('See'), {'n': pending}));
      }
      final ending = jInt(data, ['subscriptionsExpiringIn30Days']);
      if (ending > 0) {
        out.add(Need('plans-ending', 'plans',
            _n(ending, trKey('1 school plan ends within 30 days'), trKey('{n} school plans end within 30 days')), trKey('See'), {'n': ending}));
      }

    case UserRole.cashier || UserRole.superCashier:
      // The drawer itself is the first card of the home screen; these are what else waits.
      final ending = jInt(data, ['expiring.schools']);
      if (role == UserRole.superCashier && ending > 0) {
        out.add(Need('plans-ending', 'plan-schools',
            _n(ending, trKey('1 school plan ends soon'), trKey('{n} school plans end soon')), trKey('See'), {'n': ending}));
      }
      final unconfirmed = jInt(data, ['unconfirmedSessions']);
      if (unconfirmed > 0) {
        out.add(Need('drawer-unconfirmed', 'cash-drawer',
            _n(unconfirmed, trKey('1 closed drawer: hand its cash to the office'), trKey('{n} closed drawers: hand their cash to the office')), trKey('See'), {'n': unconfirmed}));
      }
      final asked = jInt(data, ['pendingReversals']);
      if (asked > 0) {
        out.add(Need('reversals-waiting', role == UserRole.cashier ? 'cash-receipts' : 'plan-payments',
            _n(asked, trKey('1 take-back request is with the office'), trKey('{n} take-back requests are with the office')), trKey('See'), {'n': asked}));
      }

    case UserRole.driver || UserRole.alumni || UserRole.unknown:
      break;
  }
  return out;
}
